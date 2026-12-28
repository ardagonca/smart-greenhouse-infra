"""Marul serası kaydı (Wageningen, Bleiswijk, 2022): eğitim verisi ve arayüzün veri kaynağı.

Kayıt gün gün oynatılır: serada saat şimdi 14:05 ise kayıttaki bir günün 14:05'i "şu an" sayılır.
Yanıtlardaki tüm zamanlar kaydın gerçek tarihidir (2022).
Kaynak ve lisans: lettuce_data.py (CC BY 4.0).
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
MAX_D = 43  # dikimden hasada gün sayısı: geçmiş grafiklerinin en uzun aralığı
PIPE_ON = 5  # °C: ısıtma borusu havadan bu kadar sıcaksa ısıtma çalışıyor sayılır (kayıtta ayrı ısıtıcı durumu yok)
VENT_ON = 1  # %: pencere açıklığı
EQUIP = {"heat": "Heating pipe", "vent": "Vents", "screen": "Energy screen"}
ACT = {"heat": ("on", "off"), "vent": ("opened", "closed"), "screen": ("closed", "opened")}  # _on doğru/yanlış olunca; perde için "çalışıyor" = kapalı
ZONES = {"cva": "Compartment 1", "koala": "Compartment 2", "digital-cucumbers": "Compartment 3", "reference": "Compartment 4 (expert)"}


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

    def _now(self, now=None):
        """Gerçek saat -> kayıtta "şu an" sayılan an (yerel, dilimsiz, 5 dk'ya yuvarlı)."""
        now = (now or pd.Timestamp.now(tz=TZ)).tz_localize(None).floor("5min")
        h = harvests()[EXP, TEAM]
        first = pd.Timestamp(h["planted"]) + pd.Timedelta(days=WARMUP_D)
        n = (pd.Timestamp(h["harvested"]) - first).days
        return first + pd.Timedelta(days=(now.normalize() - ANCHOR).days % n) + (now - now.normalize())

    def _past(self, team=TEAM, now=None):
        """Kaydın 'şu ana' kadarki kısmı."""
        return season(EXP, team).loc[:self._now(now)]

    def _weather(self):
        return weather()[EXP].loc[:self._now()]

    def _until(self, date):
        """Seçilen günü kapsayan kayıt: bugünse şu ana kadar, diğer günlerde (sonrakiler dahil) tamamı."""
        return self._past() if pd.Timestamp(date) == self._now().normalize() else season(EXP, TEAM)

    def window(self, end_date=None, hours=72):
        """Tahmin girdisi: saatlik; tamamlanmamış saat hariç. end_date: o yerel günün sonuna kadar."""
        d, end = self._past(), self._now().floor("h")
        if end_date and pd.Timestamp(end_date) != end.normalize():
            d, end = self._until(end_date), pd.Timestamp(end_date) + pd.Timedelta(days=1)
        d = d[(d.index < end) & (d.index >= end - pd.Timedelta(hours=hours))]
        if d.empty:
            raise ValueError("No recording for this date")
        return hourly(d)

    # ---------- Overview ----------
    def latest_conditions(self):
        d = self._past()
        r = d.iloc[-1]
        return {"time": d.index[-1].tz_localize(TZ).isoformat(), "temperature": _f(r.temp),
                "humidity": _r(r.hum), "vpd": _r(r.vpd, 2), "dew_point": _f(dew_c(r.temp, r.hum)), "co2_ppm": _r(r.co2, 0)}

    def _day(self, date):
        d = self._until(date)
        return d[d.index.strftime("%Y-%m-%d") == date]

    def daily_average(self, date):
        d = self._day(date)
        if d.empty:
            return None
        m = d[["temp", "hum", "vpd", "co2"]].mean()
        return {"time": d.index[0].tz_localize(TZ).isoformat(), "temperature": _f(m.temp), "humidity": _r(m.hum), "vpd": _r(m.vpd, 2),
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
        now = self._now()
        age = (now - pd.Timestamp(h["planted"])).days
        return {"name": "Lettuce greenhouse", "time": now.isoformat(), "first_day": h["planted"], "last_day": str((pd.Timestamp(h["harvested"]) - pd.Timedelta(days=1)).date()),
                "source": "Wageningen University, Bleiswijk (Netherlands)",
                "crop": {"name": "Lettuce", "zone": ZONES[TEAM], "planted_date": h["planted"], "day": age,
                         "days_total": (pd.Timestamp(h["harvested"]) - pd.Timestamp(h["planted"])).days}}

    # ---------- Hava ----------
    def weather_latest(self):
        d = self._weather()
        r = d.iloc[-1]
        sector = math.log2(r.wdir) if r.wdir > 0 else math.nan  # 1=K, 2=KD, 4=D ... 128=KB (8 yön; 18 Şubat 2022 batı fırtınası 64 ve 32 verir)
        return {"time": d.index[-1].tz_localize(TZ).isoformat(), "temperature_c": _r(r.temp),
                "humidity": _r(r.hum), "wind_speed_kmh": _r(r.wind * 3.6), "wind_direction_deg": sector * 45 if float(sector).is_integer() else None,
                "raining": bool(r.rain), "solar_irradiance_w_m2": _r(r.solar, 0)}

    def solar_trend(self, rng):
        """day: son 24 saat saatlik ortalama; week: son 7 tam gün, all: dikimden beri, günlük tepe değeri (ortalama geceyi de içerdiği için düz çizgi çıkıyordu)."""
        s = self._weather()["solar"].dropna()
        if rng in ("week", "all"):
            d = s[harvests()[EXP, TEAM]["planted"]:self._now().normalize() - pd.Timedelta("1min")].resample("D").max().tail(7 if rng == "week" else MAX_D)
            return [{"time": i.strftime("%Y-%m-%d"), "value": _r(v)} for i, v in d.items()]
        return [{"time": i.isoformat(), "value": _r(v)} for i, v in s.resample("h").mean().dropna().tail(24).items()]

    def dew_trend(self):
        d = self._weather()[["temp", "hum"]].resample("h").mean().dropna().tail(24)
        return [{"time": i.isoformat(), "current": _r(dew_c(r.temp, r.hum)), "baseline": _r(r.temp)} for i, r in d.iterrows()]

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
        days = max(1, min(int(days), MAX_D))
        d = self._past()
        h = d["vpd"].resample("h").mean().dropna().tail(days * 24)
        bins = (h / 0.1).apply(math.floor).div(10).round(1).value_counts().sort_index()
        rt = self._on(d).resample("D").sum().tail(days) * 5
        heat = d["vpd"].resample("h").mean().dropna().tail(max(days, 14) * 24)
        z = pd.DataFrame({k: self._past(k)["temp"].resample("h").mean().tail(24) for k in ZONES})
        return {"days": days, "vpd_period": [h.index[0].isoformat(), h.index[-1].isoformat()], "vpd_histogram": [{"bin": float(b), "hours": int(n)} for b, n in bins.items()],
                "runtime_daily": [{"day": t.strftime("%Y-%m-%d"), **{k: int(v) for k, v in r.items()}} for t, r in rt.iterrows()],
                "equipment": EQUIP, "zones": ZONES,
                "zones_24h": [{"time": t.isoformat(), **{k: _r(v) for k, v in r.items()}} for t, r in z.iterrows()],
                "vpd_heatmap": [{"day": t.strftime("%Y-%m-%d"), "hour": t.hour, "vpd": _r(v, 2)} for t, v in heat.items()], "timezone": TZ}

    def _events(self, limit=10):
        """Ekipmanın açılıp kapandığı anlar, yeniden eskiye."""
        on = self._on(self._past().tail(48 * 12))
        flips = on[on.ne(on.shift()).any(axis=1)].iloc[1:].index[::-1]
        ev = [{"time": t.strftime("%Y-%m-%d %H:%M"), "message": f"{EQUIP[k]}: {ACT[k][0 if on.at[t, k] else 1]}"}
              for t in flips[:limit] for k in on if on.at[t, k] != on[k].shift()[t]]
        return ev[:limit]

    def scada(self):
        cur = {k: self._past(k).iloc[-1] for k in ZONES}
        me, last, day = cur[TEAM], self._past().tail(1), self.runtime_last_hours(24)
        on = self._on(last).iloc[-1]
        detail = {"heat": f"Pipe temperature {_r(me['pipe'])} °C" if me["pipe"] > 0 else "No hot water in the pipe", "vent": f"{_r(me['vent'], 0):.0f}% open", "screen": f"{_r(me['screen'], 0):.0f}% closed"}
        return {"actuators": [{"id": k, "name": n, "status": ("OPEN" if on[k] else "CLOSED") if k == "vent" else ("RUNNING" if on[k] else "IDLE"),
                               "runtime_min": day[k], "description": detail[k]} for k, n in EQUIP.items()],
                "zones": [{"id": k, "name": ZONES[k], "temperature_c": _r(r.temp), "humidity_pct": _r(r.hum), "vpd_kpa": _r(r.vpd, 2)} for k, r in cur.items()],
                "facility": {"temperature_c": _r(me.temp), "humidity_pct": _r(me.hum), "vpd_kpa": _r(me.vpd, 2), "co2_ppm": _r(me.co2, 0),
                             "dew_point_c": _r(dew_c(me.temp, me.hum)), "solar_irradiance_w_m2": self.weather_latest()["solar_irradiance_w_m2"]},
                "logs": self._events(), "time": last.index[-1].tz_localize(TZ).isoformat()}


lettuce = LettuceReplay()


def _selftest():
    now = pd.Timestamp("2026-12-24 14:07", tz=TZ)
    t = lettuce._now(now)
    assert t == pd.Timestamp("2022-02-17 14:05")
    assert lettuce._past(now=now).index[-1] == t, "gelecek sızmamalı"
    n = (pd.Timestamp("2022-03-18") - pd.Timestamp("2022-02-17")).days
    assert lettuce._now(now + pd.Timedelta(days=n)) == t, "döngü başa dönmeli"
    assert lettuce._now(now - pd.Timedelta(days=1)) == pd.Timestamp("2022-03-17 14:05")
    i = lettuce.info()
    assert lettuce.daily_average(i["first_day"]) and lettuce.daily_average(i["last_day"]) and not lettuce.daily_average("2022-03-18")
    today = str(lettuce._now().date())
    assert lettuce.window(today).index[-1].tz_localize(None) < lettuce._now(), "bugün seçilince gelecek sızmamalı"
    assert lettuce.info()["crop"]["days_total"] == MAX_D
    assert lettuce.historical(MAX_D * 24)[0]["time"][:10] == i["first_day"] == lettuce.solar_trend("all")[0]["time"]
    assert len(lettuce.solar_trend("week")) == 7 and lettuce.solar_trend("week")[-1]["time"] < today, "yarım gün tepe değeri sayılmasın"
    r = climate()[EXP, TEAM].dropna(subset=["vpd"]).iloc[1000]
    assert abs(rh_from(r.temp, r.vpd) - r.hum) < 0.1
    assert len(harvests()) == 12 and all(len(season(*k)) > 5000 for k in harvests())
    print("lettuce OK")


if __name__ == "__main__":
    _selftest()
