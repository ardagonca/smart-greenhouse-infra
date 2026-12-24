"""Marul serası kaydı (Wageningen, Bleiswijk, 2022): eğitim verisi ve kabin kurulana kadar arayüzün veri kaynağı.

Kayıt, saatleri korunup tarihi tam gün kaydırılarak bugünmüş gibi oynatılır: serada saat 14:05 ise kayıttaki bir günün 14:05'i görünür.
Gerçek tarih her yanıtta `recorded` alanıyla verilir. Kaynak ve lisans: lettuce_data.py (CC BY 4.0).
Kayıtta olmayan değerler (enerji sayacı, yağış olasılığı, lamba ve sisleme durumu) uydurulmaz; None döner.
"""
import functools
import json
import math
import os

import numpy as np
import pandas as pd

from app.public_data import dew_c, rh_from

ML = os.path.join(os.path.dirname(__file__), "ml")
TZ = "Europe/Amsterdam"
EXP, TEAM = 1, "cva"  # oynatılan bölme: kış deneyinin en nemlisi; tahmin modeli bu deneyi eğitimde görmez (forecast.TRAIN_EXP)
WARMUP_D = 14  # oynatma kaydın 14. gününden başlar: geçmiş grafikleri en az iki hafta dolu olsun
ANCHOR = pd.Timestamp("2026-12-24")  # döngünün başladığı gün
PIPE_ON = 5  # °C: ısıtma borusu havadan bu kadar sıcaksa ısıtma çalışıyor sayılır (kayıtta ayrı ısıtıcı durumu yok)
VENT_ON = 1  # %: pencere açıklığı
EQUIP = {"heat": "Isıtma borusu", "vent": "Havalandırma pencereleri", "screen": "Enerji perdesi"}
ZONES = {"cva": "Bölme 1", "koala": "Bölme 2", "digital-cucumbers": "Bölme 3", "reference": "Bölme 4 (uzman)"}


def es(t):
    """Doygun buhar basıncı, kPa (Tetens; public_data.rh_from ile aynı sabitler)."""
    return 0.6108 * np.exp(17.27 * t / (t + 237.3))


@functools.lru_cache(maxsize=1)
def climate():
    """5 dakikalık iklim, {(deney, bölme): DataFrame}; index yerel saat (dilimsiz)."""
    d = pd.read_csv(os.path.join(ML, "lettuce_climate.csv.gz"), parse_dates=["t"])
    d["vpd"] = es(d["temp"]) * (1 - d["hum"] / 100)
    d["vent"] = d[["vent_lee", "vent_wind"]].max(axis=1)
    return {k: g.set_index("t").sort_index().drop(columns=["exp", "team"]) for k, g in d.groupby(["exp", "team"])}


@functools.lru_cache(maxsize=1)
def weather():
    d = pd.read_csv(os.path.join(ML, "lettuce_weather.csv.gz"), parse_dates=["t"])
    return {k: g.set_index("t").sort_index().drop(columns="exp") for k, g in d.groupby("exp")}


@functools.lru_cache(maxsize=1)
def harvests():
    with open(os.path.join(ML, "lettuce_harvest.json"), encoding="utf-8") as f:
        return {(h["exp"], h["team"]): h for h in json.load(f)}


def season(exp, team):
    """Yalnız dikimden hasada kadar (öncesi ve sonrası boş sera)."""
    h = harvests()[exp, team]
    return climate()[exp, team].loc[h["planted"]:pd.Timestamp(h["harvested"]) - pd.Timedelta("5min")]


def hourly(d):
    """5 dakikalık -> saatlik ortalama, dilimli yerel saat; en fazla 3 saatlik boşluk doldurulur."""
    h = d[["temp", "hum", "vpd"]].resample("h").mean().interpolate(limit=3)
    return h.tz_localize(TZ, ambiguous=True, nonexistent="shift_forward")


def _f(c):
    return None if c is None or pd.isna(c) else round(c * 9 / 5 + 32, 2)  # API sıcaklığı °F taşır (sensör hattıyla aynı birim)


def _r(v, n=1):
    return None if v is None or pd.isna(v) else round(float(v), n)


class LettuceReplay:
    recorded = True  # geçmiş kayıt: alarm geçişleri veritabanına yazılmaz

    def _shift(self, now=None):
        """(şu an yerel dilimsiz, 5 dk'ya yuvarlı; kaydı bugüne taşıyan gün farkı)."""
        now = (now or pd.Timestamp.now(tz=TZ)).tz_localize(None).floor("5min")
        h = harvests()[EXP, TEAM]
        first = pd.Timestamp(h["planted"]) + pd.Timedelta(days=WARMUP_D)
        n = (pd.Timestamp(h["harvested"]) - first).days
        day = first + pd.Timedelta(days=(now.normalize() - ANCHOR).days % n)
        return now, now.normalize() - day

    def _past(self, team=TEAM, now=None):
        """Kaydın 'şu ana' kadarki kısmı, bugünün tarihlerine kaydırılmış."""
        now, sh = self._shift(now)
        d = season(EXP, team).loc[:now - sh]
        return d.set_axis(d.index + sh)

    def _weather(self, now=None):
        now, sh = self._shift(now)
        d = weather()[EXP].loc[:now - sh]
        return d.set_axis(d.index + sh)

    def window(self, end_date=None, hours=72):
        """Tahmin girdisi: saatlik, KAYDIN KENDİ tarihleriyle (gün doğumu gibi mevsim hesapları doğru kalsın);
        içinde bulunulan (tamamlanmamış) saat hariç. end_date: gösterilen takvimde o günün sonuna kadar."""
        now, sh = self._shift()
        d = self._past()
        end = min(now.floor("h"), pd.Timestamp(end_date) + pd.Timedelta(days=1)) if end_date else now.floor("h")
        d = d[(d.index < end) & (d.index >= end - pd.Timedelta(hours=hours))]
        if d.empty:
            raise ValueError("Bu tarih için kayıt yok")
        return hourly(d.set_axis(d.index - sh))

    def recorded_at(self, t):
        """Gösterilen anın gerçek kayıt zamanı."""
        return (pd.Timestamp(t) - self._shift()[1]).isoformat()

    def shown_at(self, t):
        """window() zamanı -> ekranda gösterilen an."""
        return (pd.Timestamp(t).tz_localize(None) + self._shift()[1]).tz_localize(TZ, ambiguous=True, nonexistent="shift_forward").isoformat()

    # ---------- Overview ----------
    def latest_conditions(self):
        d = self._past()
        r = d.iloc[-1]
        return {"time": d.index[-1].tz_localize(TZ).isoformat(), "recorded": self.recorded_at(d.index[-1]), "temperature": _f(r.temp),
                "humidity": _r(r.hum), "vpd": _r(r.vpd, 2), "dew_point": _f(dew_c(r.temp, r.hum)), "co2_ppm": _r(r.co2, 0)}

    def _day(self, date):
        d = self._past()
        return d[d.index.strftime("%Y-%m-%d") == date]

    def daily_average(self, date):
        d = self._day(date)
        if d.empty:
            return None
        m = d[["temp", "hum", "vpd", "co2"]].mean()
        return {"recorded": self.recorded_at(d.index[0]), "temperature": _f(m.temp), "humidity": _r(m.hum), "vpd": _r(m.vpd, 2),
                "dew_point": _f(dew_c(m.temp, m.hum)), "co2_ppm": _r(m.co2, 0)}

    def daily_trends(self, date):
        d = self._day(date)
        return [{"time": t.strftime("%H:%M"), "temperature": _f(r.temp), "humidity": _r(r.hum), "vpd": _r(r.vpd, 2)}
                for t, r in d[["temp", "hum", "vpd"]].resample("h").mean().dropna().iterrows()]

    def historical(self, hours=24):
        h = hourly(self._past()).tail(hours)
        return [{"time": t.isoformat(), "temp": _f(r.temp), "hum": _r(r.hum), "vpd": _r(r.vpd, 2), "risk": None} for t, r in h.iterrows()]

    def info(self):
        h = harvests()[EXP, TEAM]
        now, sh = self._shift()
        age = (now - sh - pd.Timestamp(h["planted"])).days
        return {"name": "Marul serası", "recorded": self.recorded_at(now), "source": "Wageningen Üniversitesi, Bleiswijk (Hollanda)",
                "crop": {"name": "Marul", "zone": ZONES[TEAM], "planted_date": h["planted"], "day": age,
                         "days_total": (pd.Timestamp(h["harvested"]) - pd.Timestamp(h["planted"])).days}}

    # ---------- Hava ----------
    def weather_latest(self):
        d = self._weather()
        r = d.iloc[-1]
        sector = math.log2(r.wdir) if r.wdir > 0 else math.nan  # 1=K, 2=KD, 4=D ... 128=KB (8 yön; 18 Şubat 2022 batı fırtınası 64 ve 32 verir)
        return {"time": d.index[-1].tz_localize(TZ).isoformat(), "recorded": self.recorded_at(d.index[-1]), "temperature_c": _r(r.temp),
                "humidity": _r(r.hum), "wind_speed_kmh": _r(r.wind * 3.6), "wind_direction_deg": sector * 45 if float(sector).is_integer() else None,
                "raining": bool(r.rain), "solar_irradiance_w_m2": _r(r.solar, 0)}

    def solar_trend(self, rng):
        """day: son 24 saat saatlik ortalama; week/month: günlük tepe değeri (ortalama geceyi de içerdiği için düz çizgi çıkıyordu)."""
        s = self._weather()["solar"].dropna()
        if rng in ("week", "month"):
            d = s[s.index < self._shift()[0].normalize()].resample("D").max().tail(7 if rng == "week" else 30)
            return [{"time": i.strftime("%m-%d"), "value": _r(v)} for i, v in d.items()]
        return [{"time": i.strftime("%H:%M"), "value": _r(v)} for i, v in s.resample("h").mean().dropna().tail(24).items()]

    def dew_trend(self):
        d = self._weather()[["temp", "hum"]].resample("h").mean().dropna().tail(24)
        return [{"name": i.strftime("%H:%M"), "current": _r(dew_c(r.temp, r.hum)), "baseline": _r(r.temp)} for i, r in d.iterrows()]

    # ---------- Monitoring ----------
    @staticmethod
    def _on(d):
        """Ekipman açık mı (5 dakikalık satır başına)."""
        return pd.DataFrame({"heat": d["pipe"] > d["temp"] + PIPE_ON, "vent": d["vent"] > VENT_ON, "screen": d["screen"] > 50})

    def runtime_last_hours(self, n=24):
        """Son n saatte ekipman başına açık kalma süresi (dk)."""
        d = self._past()
        on = self._on(d[d.index > d.index[-1] - pd.Timedelta(hours=n)])
        return {k: int(v) * 5 for k, v in on.sum().items()}

    def kpi_24h(self):
        d, w = self._past()[["temp", "hum", "vpd"]].resample("h").mean().tail(24), self._weather()["solar"].resample("h").mean()
        return [{"time": t.strftime("%H:%M"), "temp": _r(r.temp), "vpd": _r(r.vpd, 2), "dew": _r(dew_c(r.temp, r.hum)), "solar": _r(w.get(t), 0)}
                for t, r in d.dropna().iterrows()]

    def monitoring_charts(self, days=7):
        days = max(1, min(int(days), 30))
        d = self._past()
        h = d["vpd"].resample("h").mean().dropna().tail(days * 24)
        bins = (h / 0.1).apply(math.floor).div(10).round(1).value_counts().sort_index()
        rt = self._on(d).resample("D").sum().tail(days) * 5
        heat = d["vpd"].resample("h").mean().dropna().tail(max(days, 14) * 24)
        z = pd.DataFrame({k: self._past(k)["temp"].resample("h").mean().tail(24) for k in ZONES})
        return {"days": days, "vpd_histogram": [{"bin": float(b), "hours": int(n)} for b, n in bins.items()],
                "runtime_daily": [{"day": t.strftime("%m-%d"), **{k: int(v) for k, v in r.items()}} for t, r in rt.iterrows()],
                "equipment": EQUIP, "zones": ZONES,
                "zones_24h": [{"time": t.strftime("%H:%M"), **{k: _r(v) for k, v in r.items()}} for t, r in z.iterrows()],
                "vpd_heatmap": [{"day": t.strftime("%m-%d"), "hour": t.hour, "vpd": _r(v, 2)} for t, v in heat.items()], "timezone": TZ}

    def _events(self, limit=10):
        """Ekipmanın açılıp kapandığı anlar, yeniden eskiye."""
        on = self._on(self._past().tail(48 * 12))
        flips = on[on.ne(on.shift()).any(axis=1)].iloc[1:].index[::-1]
        ev = [{"time": t.strftime("%Y-%m-%d %H:%M"), "message": f"{EQUIP[k]} {'açıldı' if on.at[t, k] else 'kapandı'}"}
              for t in flips[:limit] for k in on if on.at[t, k] != on[k].shift()[t]]
        return ev[:limit]

    def scada(self):
        cur = {k: self._past(k).iloc[-1] for k in ZONES}
        me, last, day = cur[TEAM], self._past().tail(1), self.runtime_last_hours(24)
        on = self._on(last).iloc[-1]
        detail = {"heat": f"Boru sıcaklığı {_r(me['pipe'])} °C" if me["pipe"] > 0 else "Boruda sıcak su dolaşmıyor", "vent": f"Açıklık %{_r(me['vent'], 0):.0f}", "screen": f"Kapalılık %{_r(me['screen'], 0):.0f}"}
        return {"actuators": [{"id": k, "name": n, "status": ("OPEN" if on[k] else "CLOSED") if k == "vent" else ("RUNNING" if on[k] else "IDLE"),
                               "runtime_min": day[k], "description": detail[k]} for k, n in EQUIP.items()],
                "zones": [{"id": k, "name": ZONES[k], "temperature_c": _r(r.temp), "humidity_pct": _r(r.hum), "vpd_kpa": _r(r.vpd, 2)} for k, r in cur.items()],
                "facility": {"temperature_c": _r(me.temp), "humidity_pct": _r(me.hum), "vpd_kpa": _r(me.vpd, 2), "co2_ppm": _r(me.co2, 0),
                             "dew_point_c": _r(dew_c(me.temp, me.hum)), "solar_irradiance_w_m2": self.weather_latest()["solar_irradiance_w_m2"]},
                "logs": self._events(), "recorded": self.recorded_at(last.index[-1]), "time": last.index[-1].tz_localize(TZ).isoformat()}


lettuce = LettuceReplay()


def _selftest():
    now = pd.Timestamp("2026-12-24 14:07", tz=TZ)
    t, sh = lettuce._shift(now)
    assert t == pd.Timestamp("2026-12-24 14:05") and t - sh == pd.Timestamp("2022-02-17 14:05")
    d = lettuce._past(now=now)
    assert d.index[-1] == t, "gelecek sızmamalı"
    n = (pd.Timestamp("2022-03-18") - pd.Timestamp("2022-02-17")).days
    assert lettuce._shift(now + pd.Timedelta(days=n))[0] - lettuce._shift(now + pd.Timedelta(days=n))[1] == pd.Timestamp("2022-02-17 14:05"), "döngü başa dönmeli"
    assert lettuce._shift(now - pd.Timedelta(days=1))[0] - lettuce._shift(now - pd.Timedelta(days=1))[1] == pd.Timestamp("2022-03-17 14:05")
    r = climate()[EXP, TEAM].dropna(subset=["vpd"]).iloc[1000]
    assert abs(rh_from(r.temp, r.vpd) - r.hum) < 0.1
    assert len(harvests()) == 12 and all(len(season(*k)) > 5000 for k in harvests())
    print("lettuce OK")


if __name__ == "__main__":
    _selftest()
