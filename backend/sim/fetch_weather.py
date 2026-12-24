"""Aşama 0: Open-Meteo arşivinden kış saatlik hava verisini bir kez çekip CSV'ye yazar (sonra çevrimdışı kullanılır).
    python -m sim.fetch_weather            -> sim/data/<konum>.csv + güncellik raporu
Kaynak: Open-Meteo (CC BY 4.0, ticari olmayan). Var olan CSV tekrar indirilmez."""
import csv
import json
import os
import time
import urllib.request
from datetime import date, timedelta

LOCS = {"bafra": (41.55, 35.90), "ankara": (39.95, 32.85), "antalya": (36.90, 30.70)}
VARS = "temperature_2m,relative_humidity_2m,dew_point_2m,shortwave_radiation,wind_speed_10m,cloud_cover"
OUT = os.path.join(os.path.dirname(__file__), "data")
WINTERS = range(2015, 2025)  # 2015/16 ... 2024/25 (Aralık-Şubat)


def get(lat, lon, a, b):
    u = f"https://archive-api.open-meteo.com/v1/archive?latitude={lat}&longitude={lon}&start_date={a}&end_date={b}&hourly={VARS}&timezone=UTC"
    for k in range(6):  # servis yavaş/kesintili olabiliyor
        try:
            with urllib.request.urlopen(u, timeout=25) as r:
                h = json.load(r)["hourly"]
            break
        except (OSError, ValueError):
            if k == 5:
                raise
            time.sleep(3 * (k + 1))
    return [dict(zip(h, v)) for v in zip(*h.values())]


def freshness(lat, lon):
    """Son 30 günü ister, değeri dolu olan son saati döndürür (arşivin gecikmesi)."""
    rows = get(lat, lon, date.fromordinal(date.today().toordinal() - 30).isoformat(), date.today().isoformat())
    ok = [r["time"] for r in rows if r["temperature_2m"] is not None]
    return ok[-1] if ok else None


if __name__ == "__main__":
    os.makedirs(OUT, exist_ok=True)
    for name, (lat, lon) in LOCS.items():
        p = os.path.join(OUT, name + ".csv")
        if not os.path.exists(p):
            rows = []
            for y in WINTERS:  # 10 günlük parça: sunucu büyük yanıtta takılıyor (~65 KB'ta)
                d, end = date(y, 12, 1), date(y + 1, 2, 28 if (y + 1) % 4 else 29)
                while d <= end:
                    e = min(d + timedelta(days=9), end)
                    c = os.path.join(OUT, "cache", f"{name}_{d}.json")  # parça önbelleği: kesilince kaldığı yerden sürer
                    if os.path.exists(c):
                        part = json.load(open(c, encoding="utf-8"))
                    else:
                        part = get(lat, lon, d.isoformat(), e.isoformat())
                        os.makedirs(os.path.dirname(c), exist_ok=True)
                        json.dump(part, open(c, "w", encoding="utf-8"))
                    rows += part
                    d = e + timedelta(days=1)
            with open(p, "w", newline="", encoding="utf-8") as f:
                w = csv.DictWriter(f, rows[0].keys())
                w.writeheader()
                w.writerows(rows)
        n = sum(1 for _ in open(p, encoding="utf-8")) - 1
        print(f"{name}: {n} saat -> {p} | arşivde son dolu saat: {freshness(lat, lon)} (bugün {date.today()})")
