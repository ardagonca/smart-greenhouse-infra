"""Verdify'ın herkese açık kaynakları: Grafana public dashboard panelleri (canlı, ~1 dk), saatlik arşiv CSV'si ve api.verdify.ai.

SQL yok: Grafana'nın anonim /api/ds/query erişimi kapandı (401). Public dashboard yalnızca panellerin hazır sorgularını verir.
Verdify'da bulunmayan veriler (CO2, yağış gözlemi, anlık ekipman durumu) burada UYDURULMAZ; None döner.
Nem ve çiy noktası, sıcaklık ve VPD'den hesaplanır (Tetens/Magnus).
"""
import io
import math
import re
import threading
import time

import pandas as pd
import requests

BASE = "https://graphs.verdify.ai"
TOKEN = "d095b74762a242eaabc947444f31a4a1"  # "Site: Home" public dashboard
CLIMATE = "3d0ec49e80af4fa8a555a5bb8b982a3e"  # "Site: Climate": dış sıcaklık/nem/çiy noktası, gözlenmiş güneş ışınımı
WEATHER = "ff248334e7f24010a0089a1ab76b4573"  # "Greenhouse: Weather": rüzgâr, basınç, bulutluluk (gözlem + tahmin)
EQUIPMENT = "801ea06dc3db4c87912eb6188c8fd81b"  # "Greenhouse — Equipment": 24 sa çalışma süresi
CROPS = "7888b18824aa4c1791659f869d0635d7"  # "Greenhouse — Crops": stres saatleri
LAB = "https://lab.verdify.ai"
API_V1 = "https://api.verdify.ai/api/v1"
GH_ID = "vallery"
H = {"User-Agent": "Mozilla/5.0"}
TZ = "America/Denver"
ZONE_REFS = {"north": "B", "west": "D", "east": "E", "center": "F"}  # panel 40/41'deki ref'ler
EQUIP = ("heat1", "heat2", "fan1", "fan2", "fog", "vent", "grow_light_main", "drip_wall", "drip_center")
# Saatlik CSV sütunları -> kodun kullandığı adlar (Verdify Aralık 2026'da adresi ve adları değiştirdi)
HOURLY_COLS = {"hour_local": "hour_start_local", "hour_utc": "hour_start_utc", "temp_f": "temp_avg_f", "vpd_kpa": "vpd_avg_kpa",
               "heater_min": "runtime_heat1_min", "furnace_min": "runtime_heat2_min", "fan1_min": "runtime_fan1_min", "fan2_min": "runtime_fan2_min",
               "fogger_min": "runtime_fog_min", "vent_min": "runtime_vent_min", "drip_wall_min": "runtime_drip_wall_min",
               "shelf_lamps_min": "runtime_grow_light_main_min"}  # yayınlanan tek lamba hattı (eski arşivde "grow_light_grow")


# ---------- Saf yardımcılar (durum tutmaz) ----------
def hourly():
    """Verdify'ın tüm saatlik geçmişi (Ağustos 2025'ten bu yana), eski sütun adlarıyla."""
    r = requests.get(f"{LAB}/static/data/verdify-hourly.csv", headers=H, timeout=60)
    r.raise_for_status()
    df = pd.read_csv(io.StringIO(r.text)).rename(columns=HOURLY_COLS)
    df["t"] = pd.to_datetime(df["hour_start_utc"], utc=True)
    return df


def _ser(frame, col=None):
    """Panel çerçevesi -> UTC indeksli pandas serisi."""
    if not frame:
        return pd.Series(dtype="float64")
    tcol = next(n for n in frame if n.lower() == "time")
    vcols = [n for n in frame if n != tcol]
    c = col or (vcols[0] if vcols else None)
    if c is None:
        return pd.Series(dtype="float64")
    return pd.Series(frame[c], index=pd.to_datetime(frame[tcol], unit="ms", utc=True), dtype="float64")


def _last(s):
    s = s.dropna()
    return None if s.empty else float(s.iloc[-1])


def _f_to_c(f):
    return None if f is None or pd.isna(f) else (f - 32) * 5 / 9


def _r(v, n=1):
    return None if v is None else round(v, n)


def rh_from(temp_c, vpd):
    if temp_c is None or vpd is None:
        return None
    es = 0.6108 * math.exp(17.27 * temp_c / (temp_c + 237.3))
    return max(0.0, min(100.0, (1 - vpd / es) * 100))


def dew_c(temp_c, rh):
    if temp_c is None or not rh:
        return None
    g = math.log(rh / 100) + 17.27 * temp_c / (237.3 + temp_c)
    return 237.3 * g / (17.27 - g)


class VerdifyClient:
    """Verdify kaynaklarının tek giriş noktası; tüm yanıtlar ortak bir stale-while-revalidate önbellekten geçer."""

    def __init__(self):
        self._cache = {}
        self._refreshing = set()
        self._lock = threading.Lock()

    # ---------- Önbellek ----------
    def _refresh(self, key, ttl, fn, hit):
        try:
            val = fn()
        except Exception as e:
            print(f"public_data {key}: {e}")
            val = hit[1] if hit else None  # hata olursa eski değer; 15 sn yeniden deneme (DNS kesintisinde her istek takılmasın)
            self._cache[key] = (time.time() - ttl + 15, val)
            return val
        finally:
            with self._lock:
                self._refreshing.discard(key)
        self._cache[key] = (time.time(), val)
        return val

    def _cached(self, key, ttl, fn):
        """Süresi dolunca eski değer hemen döner, tazeleme arka planda.
        Böylece istekler Verdify'daki panel indirmelerini (~7 sn) beklemez; yalnız boş önbellekte ilk çağrı bekler."""
        hit = self._cache.get(key)
        if hit and time.time() - hit[0] < ttl:
            return hit[1]
        with self._lock:
            busy = key in self._refreshing
            self._refreshing.add(key)
        if hit:
            if not busy:
                threading.Thread(target=self._refresh, args=(key, ttl, fn, hit), daemon=True).start()
            return hit[1]
        return self._refresh(key, ttl, fn, hit)

    # ---------- Ham kaynaklar ----------
    def panel(self, pid, hours=24, token=TOKEN):
        """{refId: {kolon: [değerler]}}"""
        def go():
            now = int(time.time() * 1000)
            body = {"intervalMs": 60000, "maxDataPoints": 1500,
                    "timeRange": {"from": str(now - hours * 3600 * 1000), "to": str(now), "timezone": "utc"}}
            r = requests.post(f"{BASE}/api/public/dashboards/{token}/panels/{pid}/query", json=body, headers=H, timeout=15)
            r.raise_for_status()
            out = {}
            for ref, v in r.json().get("results", {}).items():
                for f in v.get("frames", []):
                    vals = f["data"]["values"]
                    if vals:
                        out[ref] = dict(zip([x["name"] for x in f["schema"]["fields"]], vals))
            return out
        return self._cached(("panel", token, pid, hours), 30, go) or {}

    def archive(self):
        """Saatlik arşivin son 30 günü (10 dk önbellek)."""
        return self._cached("csv", 600, lambda: hourly().tail(30 * 24))

    @staticmethod
    def _api(path, timeout=10):
        r = requests.get(f"{API_V1}/{path}", headers=H, timeout=timeout)
        r.raise_for_status()
        return r.json()

    def _hourly_local(self, pid, ref):
        s = _ser(self.panel(pid).get(ref))
        return s.resample("h").mean().tz_convert(TZ) if not s.empty else s

    # ---------- Anlık bölge verisi ----------
    def zones_now(self):
        t, v = self.panel(40), self.panel(41)
        tgt = {"west": "West Reconstructed Target", "east": "East Reconstructed Target", "center": "Center Reconstructed Target"}
        out = {}
        for z, ref in ZONE_REFS.items():
            tc = _f_to_c(_last(_ser(t.get(ref))))
            vpd = _last(_ser(v.get(ref)))
            target = _last(_ser(v.get("A"), tgt[z])) if z in tgt and v.get("A") and tgt[z] in v["A"] else None
            out[z] = {"temp_c": tc, "vpd": vpd, "vpd_target": target, "rh": rh_from(tc, vpd)}
        # Merkez kart = ev ortalaması: "Indoor Avg Temp" (panel 2) ve "Indoor VPD" (panel 4)
        ht = _f_to_c(_last(_ser(self.panel(2).get("A"))))
        hv = _last(_ser(self.panel(4).get("A")))
        out["center"].update({"temp_c": ht, "vpd": hv, "rh": rh_from(ht, hv)})
        band = t.get("A", {})
        out["house_target_c"] = _f_to_c(_last(_ser(band, "Reconstructed Target"))) if "Reconstructed Target" in band else None
        out["solar"] = _last(_ser(self.panel(113, 24, CLIMATE).get("A")))  # W/m² (panel 36 "Solar" farklı birimde, 70k+ çıkıyordu)
        return out

    def latest_conditions(self):
        """Overview'daki "Current Conditions" için anlık değerler (sıcaklık °F). Nem/çiy noktası hesaplanır, CO2 yok."""
        ts = _ser(self.panel(2).get("A")).dropna()
        vpd = _last(_ser(self.panel(4).get("A")))
        if ts.empty or vpd is None:
            return None
        tf = float(ts.iloc[-1])
        tc = (tf - 32) * 5 / 9
        rh = rh_from(tc, vpd)
        dc = dew_c(tc, rh)
        return {"time": ts.index[-1].isoformat(), "temperature": tf, "humidity": rh, "vpd": vpd,
                "dew_point": None if dc is None else dc * 9 / 5 + 32, "co2_ppm": None, "ai_risk_score": None, "is_high_risk": None}

    # ---------- Arşivden ekipman ----------
    def runtime_last_hours(self, n=24):
        """(son n saatte toplam dk, son saatte dk, son saat zamanı)"""
        df = self.archive()
        if df is None or df.empty:
            return {}, {}, None
        tail = df.tail(n)
        tot = {e: round(float(tail[f"runtime_{e}_min"].sum()), 1) for e in EQUIP if f"runtime_{e}_min" in df}
        last = {e: float(df.iloc[-1][f"runtime_{e}_min"]) for e in tot if pd.notna(df.iloc[-1][f"runtime_{e}_min"])}  # boş = bilinmiyor
        return tot, last, df.iloc[-1]["hour_start_local"]

    def recent_events(self, limit=10):
        df = self.archive()
        if df is None:
            return []
        ev = []
        for _, r in df.tail(48).iloc[::-1].iterrows():
            for e in EQUIP:
                m = r.get(f"runtime_{e}_min")
                if m and m > 0:
                    ev.append({"time": str(r["hour_start_local"]), "type": e.upper(), "message": f"{e}: {m:.0f} dk çalıştı", "severity": "info"})
            if len(ev) >= limit:
                break
        return ev[:limit]

    # ---------- Monitoring grafik verileri ----------
    def zones_24h(self):
        temps = pd.DataFrame({z: self._hourly_local(40, r) for z, r in ZONE_REFS.items()})
        vpds = pd.DataFrame({z: self._hourly_local(41, r) for z, r in ZONE_REFS.items()})
        if temps.empty:
            return [], []
        band = self.panel(40).get("A", {})

        def series(*names):  # Verdify seri adlarını değiştirebiliyor (ör. "Reconstructed Track Low" -> "Band Low"): ilk bulunan ad
            k = next((n for n in names if n in band), None)
            return _ser(band, k).resample("h").mean().tz_convert(TZ) if k else pd.Series(dtype=float)
        low = series("Band Low", "Reconstructed Track Low")
        high = series("Band High", "Reconstructed Track High")
        tgt = series("Reconstructed Target", "Target")
        r1 = lambda x: None if x is None or pd.isna(x) else round(x, 1)
        c = lambda x: r1(_f_to_c(x))
        zrows, krows = [], []
        for ts in temps.index[-24:]:
            row = temps.loc[ts]
            avg_f = row.mean()
            avg_c = _f_to_c(avg_f)
            vavg = vpds.loc[ts].mean() if ts in vpds.index else None
            rh = rh_from(avg_c, None if vavg is None or pd.isna(vavg) else vavg)
            label = ts.strftime("%H:%M")
            zrows.append({"time": label, **{z: c(row[z]) for z in ZONE_REFS}, "avg": c(avg_f),
                          "low": c(low.get(ts)), "high": c(high.get(ts))})
            krows.append({"time": label, "temp": c(avg_f), "target": c(tgt.get(ts)), "vpd": None if vavg is None or pd.isna(vavg) else round(vavg, 2),
                          "dew": r1(dew_c(avg_c, rh)), "co2": None, "solar": None})
        sol = _ser(self.panel(113, 24, CLIMATE).get("A")).resample("h").mean().tz_convert(TZ)
        for k in krows:
            k["solar"] = next((None if pd.isna(v) else round(v) for ts, v in sol.items() if ts.strftime("%H:%M") == k["time"]), None)
        return zrows, krows

    def kpi_24h(self):
        return self.zones_24h()[1]

    def monitoring_charts(self, days=7):
        days = max(1, min(int(days), 30))
        df = self.archive()
        if df is None:
            return None
        sub = df.tail(days * 24)
        v = sub["vpd_avg_kpa"].dropna()
        bins = (v / 0.1).apply(math.floor) * 0.1
        hist = [{"bin": round(float(b), 1), "hours": int(n)} for b, n in bins.round(1).value_counts().sort_index().items()]
        day = sub["hour_start_local"].str[5:10]
        rt = sub.assign(day=day).groupby("day")[[f"runtime_{e}_min" for e in EQUIP if f"runtime_{e}_min" in sub]].sum().round(1)
        runtime = [{"day": d, **{e: float(rt.loc[d, f"runtime_{e}_min"]) for e in EQUIP if f"runtime_{e}_min" in rt}} for d in rt.index]
        hm = df.tail(max(days, 14) * 24)
        heat = [{"day": r.hour_start_local[5:10], "hour": int(r.hour_start_local[11:13]), "vpd": round(r.vpd_avg_kpa, 2)}
                for r in hm.itertuples() if not pd.isna(r.vpd_avg_kpa)]
        zrows, _ = self.zones_24h()
        return {"days": days, "vpd_histogram": hist, "runtime_daily": runtime, "equipment": list(EQUIP),
                "zones_24h": zrows, "vpd_heatmap": heat, "timezone": TZ}

    # ---------- Weather sekmesi: dış ortam (Site: Climate dashboard'u) ----------
    def solar_trend(self, rng):
        """Gözlenmiş güneş ışınımı (W/m²). day: son 24 saat saatlik ortalama. week/month: son 7/30 TAM günün günlük tepe değeri
        (günlük ortalama geceyi de içerdiği için düz çizgi çıkıyordu; tepe, açık ve bulutlu günleri ayırır). Saatler Denver."""
        s = _ser(self.panel(113, {"week": 24 * 9, "month": 24 * 33}.get(rng, 24), CLIMATE).get("A")).dropna()
        if s.empty:
            return []
        loc = s.tz_convert(TZ)
        if rng in ("week", "month"):
            g = loc.groupby(loc.index.normalize())
            d = g.max()[g.count() >= 86].tail(7 if rng == "week" else 30)  # 15 dk x 96; eksik (kısmi) günleri at
            fmt = "%a" if rng == "week" else "%m-%d"
            return [{"time": i.strftime(fmt), "value": round(v, 1)} for i, v in d.items()]
        h = loc.resample("h").mean().dropna()
        return [{"time": i.strftime("%H:%M"), "value": round(v, 1)} for i, v in h.items()][-24:]

    def weather_latest(self):
        """Dış ortam anlık: sıcaklık, nem, güneş. Yağış gözlemi yok, yalnız olasılık tahmini."""
        ts = _ser(self.panel(9, 24, CLIMATE).get("A")).dropna()
        rh = _last(_ser(self.panel(10, 24, CLIMATE).get("A")))
        sol = _last(_ser(self.panel(113, 24, CLIMATE).get("A")))
        if ts.empty and rh is None:
            return None
        wind = _last(_ser(self.panel(14, 24, WEATHER).get("A")))  # mph
        wdir = _last(_ser(self.panel(41, 24, WEATHER).get("A")))
        pres = _last(_ser(self.panel(15, 24, WEATHER).get("A")))  # hPa
        pp = _ser(self.panel(32, 24, WEATHER).get("A")).dropna()  # yağış olasılığı (%); aynı paneldeki yağmur miktarı serisi saatlerce bayat kalıyor
        fresh = not pp.empty and pd.Timestamp.now(tz="UTC") - pp.index[-1] < pd.Timedelta(hours=2)
        return {"time": None if ts.empty else ts.index[-1].isoformat(), "temperature_c": None if ts.empty else _f_to_c(float(ts.iloc[-1])),
                "humidity": rh, "wind_speed_kmh": None if wind is None else wind * 1.609344, "wind_direction_deg": wdir,
                "pressure_hpa": pres, "precip_prob_pct": float(pp.iloc[-1]) if fresh else None,  # tahmin; yağış gözlemi yayınlanmıyor
                "solar_irradiance_w_m2": sol}

    def dew_trend(self):
        """Dış ortam çiy noktası ve hava sıcaklığı (°C), son 24 saat saatlik."""
        t, rh = _ser(self.panel(9, 24, CLIMATE).get("A")), _ser(self.panel(10, 24, CLIMATE).get("A"))  # panel 9 "D" iç ortamın çiy noktası, kullanılmaz
        if t.empty or rh.empty:
            return []
        t, rh = t.resample("h").mean().tz_convert(TZ), rh.resample("h").mean().tz_convert(TZ)
        return [{"name": i.strftime("%H:%M"), "current": round(dew_c(_f_to_c(t[i]), rh[i]), 1), "baseline": round(_f_to_c(t[i]), 1)}
                for i in t.index[-24:] if i in rh.index and t[i] == t[i] and rh[i] > 0]

    # ---------- Equipment ve Crops dashboard'ları ----------
    def equipment_hours(self):
        """Son 24 saatteki ekipman çalışma süresi (saat). Anlık açık/kapalı durumu yayınlanmıyor."""
        return {next(k for k in fr if k.lower() != "time"): _last(_ser(fr)) for fr in self.panel(10, 24, EQUIPMENT).values()}

    def crop_stress(self):
        """Bugünün VPD/sıcak/soğuk stres saatleri (Crops dashboard'u). Toprak nemi/EC panelleri 0 döndürüyor, o yüzden eklenmedi."""
        return {key: _last(_ser(self.panel(pid, 24, CROPS).get("A")))
                for key, pid in (("vpd_stress_h", 2), ("heat_stress_h", 3), ("cold_stress_h", 4))}

    # ---------- api.verdify.ai: sera kimliği, ürün, enerji, görsel gözlemler ----------
    def greenhouse_info(self):
        """Sera adı, aktif ürün ve bugünkü enerji. Anlık şebeke gücü Verdify'da yok; olmayan alan None döner."""
        def go():
            gh = self._api(f"greenhouses/{GH_ID}")
            crops = [c for c in self._api(f"greenhouses/{GH_ID}/crops") if c.get("is_active")]
            res = self._api("resources/daily")
            health = {h.get("resource"): h.get("detail") or {} for h in res.get("health") or []}
            meter = health.get("energy_partial_meter", {})
            model = next((d for d in health.values() if "modeled_kwh" in d), {})
            crop = crops[0] if crops else None
            return {
                "id": gh.get("id"), "name": gh.get("name"),
                "crop": crop and {k: crop.get(k) for k in ("name", "variety", "zone", "planted_date", "expected_harvest", "stage")},
                "energy": {"date": res.get("date"), "modeled_kwh": model.get("modeled_kwh"),
                           "modeled_kwh_low": model.get("modeled_kwh_low"), "modeled_kwh_high": model.get("modeled_kwh_high"),
                           "measured_partial_kwh": meter.get("measured_kwh"), "meter_coverage_pct": meter.get("meter_coverage_pct")},
            }
        return self._cached("greenhouse_info", 300, go)

    def crop_health(self):
        """Verdify'ın (Gemini) görsel ürün sağlığı gözlemleri. Uç noktalardan biri düşerse o kısım boş kalır."""
        def go():
            crop = {}
            try:
                c = self._api("crops/5", timeout=5)
                crop = {"name": c.get("name"), "variety": c.get("variety"), "stage": c.get("stage"),
                        "zone": (c.get("zone") or "").capitalize() or None}
            except Exception as e:
                print(f"crop details: {e}")
            events = []
            try:
                for rec in self._api("crops/5/health", timeout=5):
                    notes = rec.get("notes", "")
                    low = notes.lower()
                    if "yellow" in low or "stress" in low or "dry" in low:
                        status, badge = "warning", "Stress / Yellowing Warning"
                    elif "bloom" in low or "flower" in low:
                        status, badge = "flowering", "Flowering Active"
                    elif re.search(r"\bir\b", low):  # tam kelime: "air", "their" eşleşmesin
                        status, badge = "night_ir", "Night IR Vision"
                    else:
                        status, badge = "healthy", "Optimal Vigour"
                    events.append({"timestamp": rec.get("ts", ""), "health_score": round((rec.get("health_score") or 0) * 100, 1),
                                   "notes": notes, "source": rec.get("source", "gemini-vision"), "status": status, "badge": badge})
            except Exception as e:
                print(f"vision health: {e}")
            return {"crop": crop, "latest_health_score": events[0]["health_score"] if events else None,
                    "vision_model": "Verdify (Gemini) gözlemleri · yükleme: renk tabanlı ExG kuralı",
                    "total_observations": len(events), "events": events[:25]}
        return self._cached("crop_health", 60, go)

    # ---------- SCADA görünümü ----------
    ACTUATORS = (  # (id, ad, kategori, arşiv anahtarı, açık durum, kapalı durum, açıklama)
        ("heat1", "Isıtıcı 1 (Elektrikli Rezistans)", "heating", "heat1", "RUNNING", "IDLE", "Isıtma ekipmanı"),
        ("heat2", "Isıtıcı 2 (Doğalgaz Kazanı)", "heating", "heat2", "RUNNING", "IDLE", "Isıtma ekipmanı"),
        ("grow_light_main", "Büyütme Işıkları (Grow Lights Main)", "lighting", "grow_light_main", "RUNNING", "IDLE", "Büyütme ışığı"),
        ("irrigation_wall", "Dikey Duvar Sulama (Irrigation Wall)", "irrigation", "drip_wall", "RUNNING", "IDLE", "Sulama hattı"),
        ("vent", "Çatı Havalandırma Menfezleri (Roof Vents)", "ventilation", "vent", "OPEN", "CLOSED", "Çatı havalandırma menfezleri"),
        ("fan1", "Sirkülasyon Fanı 1 (Canopy Airflow)", "ventilation", "fan1", "RUNNING", "STANDBY", "Hava sirkülasyon fanı"),
        ("fog", "Yüksek Basınç Sisleme (Fog / Mister)", "humidity", "fog", "ACTIVE", "STANDBY", "Sisleme ekipmanı"),
    )
    ZONE_NAMES = {"east": "Doğu Bölgesi (East Zone)", "west": "Batı Bölgesi (West Zone)",
                  "north": "Kuzey Bölgesi (North Zone)", "center": "Merkez Sera (Center / Target)"}

    def scada(self):
        """Canlı bölge iklimi (panel) + saatlik arşiv (ekipman). Olmayan veri None kalır."""
        def go():
            runtime, last_hour, archive_hour = self.runtime_last_hours(24)
            zn = self.zones_now()
            # Anlık durum yok: son arşiv saatinde çalıştıysa aktif sayılır (gecikmeli)
            actuators = [{"id": i, "name": name, "category": cat,
                          "status": "UNKNOWN" if key not in last_hour else (on if last_hour[key] > 0 else off),
                          "runtime_min": runtime.get(key), "description": f"{desc} (Verdify ekipman kaydı)."}
                         for i, name, cat, key, on, off, desc in self.ACTUATORS]
            zones = [{"id": z, "name": self.ZONE_NAMES[z], "temperature_c": _r(zn[z]["temp_c"]), "humidity_pct": _r(zn[z]["rh"]),
                      "vpd_kpa": _r(zn[z]["vpd"], 2), "vpd_target": _r(zn[z]["vpd_target"], 2), "status": None}
                     for z in ("east", "west", "north", "center")]
            avg_c, avg_vpd = zn["center"]["temp_c"], zn["center"]["vpd"]  # ev ortalaması
            facility = {"co2_ppm": None, "vpd_kpa": _r(avg_vpd, 2), "dew_point_c": _r(dew_c(avg_c, rh_from(avg_c, avg_vpd))),
                        "solar_irradiance_w_m2": _r(zn["solar"], 0), "pressure_hpa": None, "temp_target_c": _r(zn["house_target_c"]),
                        "soil_temp_c": None, "water_total_gal": None}  # None: Verdify public kaynaklarında yok
            return {"greenhouse_id": GH_ID, "actuators": actuators, "zones": zones, "facility": facility,
                    "logs": self.recent_events(10), "archive_hour": archive_hour, "timestamp": time.strftime("%Y-%m-%d %H:%M:%S")}
        return self._cached("scada", 15, go)


verdify = VerdifyClient()
