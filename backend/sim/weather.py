"""Dış hava: çevrimdışı sentetik üreteç veya indirilmiş Open-Meteo parçaları. Çıktı: saatlik {T, Td, rad, cloud(0-1)}.
shortcut: konum profilleri kaba kış tahmini (gerçek veri gelince cached() kullanılmalı); Kocaeli değil, plan Bölüm 2 arketipleri."""
import glob
import json
import math
import os
import random

LOC = {  # lat, lon, kış ort. T, günlük salınım, ort. bulutluluk
    "bafra": (41.55, 35.90, 6.5, 3.0, 0.7), "ankara": (39.95, 32.85, 0.5, 5.0, 0.5), "antalya": (36.90, 30.70, 10.0, 4.0, 0.4)}


def synthetic(name, days=14, seed=0, doy=15):
    lat, lon, mean, amp, cl = LOC[name]
    r = random.Random(seed)
    dec = math.radians(-23.45 * math.cos(math.radians(360 / 365 * (doy + 10))))
    W = {"T": [], "Td": [], "rad": [], "cloud": []}
    dT, c = 0.0, cl
    for d in range(days):
        dT = 0.8 * dT + r.gauss(0, 3.0)  # günlük sıcaklık sapması (AR1)
        for h in range(24):
            if h % 6 == 0:
                c = min(1.0, max(0.0, cl + 0.85 * (c - cl) + r.gauss(0, 0.2)))  # bulut/sis dönemleri
            hr = (h + lon / 15 + 24 - 12) % 24 - 12 if False else ((h + lon / 15) % 24) - 12  # yerel güneş saati (UTC varsayımı)
            se = math.sin(math.radians(lat)) * math.sin(dec) + math.cos(math.radians(lat)) * math.cos(dec) * math.cos(math.radians(15 * hr))
            T = mean + dT + amp * math.sin(2 * math.pi * (hr - 9) / 24)
            W["T"].append(T)
            W["rad"].append(max(0.0, 1000 * 0.7 * se * (1 - 0.75 * c ** 3)))
            W["cloud"].append(c)
            W["Td"].append(T - (0.5 + 6 * (1 - c)))  # bulutlu/sisli = çiy noktasına yakın
    return W


def cached(name, start=0, days=14, d=os.path.join(os.path.dirname(__file__), "data", "cache")):
    """fetch_weather.py'nin indirdiği parçalardan; shortcut: parçalar arası boşluk (kış sonu→kış başı) denetlenmez, ilk kışın içinde kal."""
    rows = [x for f in sorted(glob.glob(os.path.join(d, name + "_*.json"))) for x in json.load(open(f, encoding="utf-8"))]
    rows = rows[start:start + days * 24]
    return {"T": [x["temperature_2m"] for x in rows], "Td": [x["dew_point_2m"] for x in rows],
            "rad": [x["shortwave_radiation"] for x in rows], "cloud": [x["cloud_cover"] / 100 for x in rows]}
