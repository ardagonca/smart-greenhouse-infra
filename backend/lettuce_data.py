"""Marul serası veri setini hazırlar (bir kez çalışır; çıktılar git'te durur).
    python lettuce_data.py        -> app/ml/lettuce_climate.csv.gz, lettuce_weather.csv.gz, lettuce_harvest.json   (openpyxl gerekir)

Kaynak: 3rd Autonomous Greenhouse Challenge, Wageningen University & Research, Bleiswijk (Hollanda), 2022.
https://doi.org/10.4121/21960932.v1  Lisans: CC BY 4.0. 6 bölme x 2 deney, 5 dakikalık. Zaman damgaları yerel saattir
(güneş ışınımının ağırlık merkezi: Şubat-Mart 12,9, Mayıs-Haziran 13,7).
Arşivler 45 GB (çoğu fotoğraf): yalnız gereken .xlsx dosyaları HTTP Range ile okunur.
"""
import io
import json
import os
import re
import zipfile

import pandas as pd
import requests

API = "https://data.4tu.nl/v2/articles/21960932"
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "app", "ml")
CLIMATE = {"Tair": "temp", "Rhair": "hum", "CO2air": "co2", "VentLee": "vent_lee", "VentWind": "vent_wind",
           "EnScr": "screen", "Tpipe": "pipe", "Tleaf_ridder": "leaf"}  # AssimLight alınmadı: gece ışık ölçümü sıfırken de %100 yazıyor
WEATHER = {"Tout": "temp", "Rhout": "hum", "Iglob": "solar", "Windsp": "wind", "Winddir": "wdir", "Rain": "rain"}


class Remote(io.RawIOBase):
    """Uzaktaki zip'i indirmeden okumak için aranabilir dosya (HTTP Range, 1 MB tampon)."""

    def __init__(self, url, size):
        self.url, self.size, self.pos, self.buf, self.at, self.s = url, size, 0, b"", 0, requests.Session()

    def seekable(self):
        return True

    def tell(self):
        return self.pos

    def seek(self, off, whence=0):
        self.pos = off + (0, self.pos, self.size)[whence]
        return self.pos

    def read(self, n=-1):
        n = self.size - self.pos if n < 0 else min(n, self.size - self.pos)
        if n and not (self.at <= self.pos and self.pos + n <= self.at + len(self.buf)):
            r = self.s.get(self.url, headers={"Range": f"bytes={self.pos}-{min(self.pos + max(n, 1 << 20), self.size) - 1}"}, timeout=120, stream=True)
            if r.status_code != 206:
                raise OSError(f"Range desteklenmiyor: HTTP {r.status_code}")  # 24 GB'lık gövdeyi indirme
            self.at, self.buf = self.pos, r.content
        d = self.buf[self.pos - self.at:self.pos - self.at + n]
        self.pos += len(d)
        return d


def table(raw, cols):
    """İlk satır birimdir. Sütun adlarında sondaki boşluklar var; zaman 5 dakikaya yuvarlanır."""
    d = pd.read_excel(raw)
    d.columns = [str(c).strip() for c in d.columns]
    d = d.iloc[1:]
    t = pd.to_datetime(d["Date"]).dt.round("5min")
    return d[list(cols)].apply(pd.to_numeric, errors="coerce").rename(columns=cols).round(1).assign(t=t).drop_duplicates("t")


def harvest(raw):
    """Hasat ölçümü: bitki sayısı, Botrytis görülen bitki ('x'), uç yanıklığı ortalaması; dikim ve hasat günü."""
    x = pd.read_excel(raw, sheet_name=None, header=None)
    h = next(v for k, v in x.items() if "final" in k.lower())
    dens = next(v for k, v in x.items() if "ensity" in k)
    r = next(i for i in range(6) if any("Botrytis" in str(c) for c in h.iloc[i]))
    col = lambda name: h.iloc[r + 2:, next(i for i, c in enumerate(h.iloc[r]) if name in str(c).lower())]
    plants = pd.to_numeric(h.iloc[r + 2:, 0], errors="coerce").notna()
    bot = col("botrytis")[plants].astype(str).str.strip().str.lower()
    return {"planted": str(pd.to_datetime(dens.iloc[2:, 0]).min().date()),
            "harvested": re.search(r"\d{4}-\d\d-\d\d", " ".join(map(str, h.iloc[0]))).group(),
            "plants": int(plants.sum()), "botrytis": int((bot == "x").sum()), "botrytis_blank": int((bot == "nan").sum()),
            "tipburn_mean": round(float(pd.to_numeric(col("burn")[plants], errors="coerce").mean()), 2)}


def main():
    climate, weather, crops = [], [], []
    for exp, f in enumerate(requests.get(API, timeout=60).json()["files"], 1):
        z = zipfile.ZipFile(Remote(f["download_url"], f["size"]))
        for n in sorted(z.namelist()):
            name, team = n.split("/")[-1], n.split("/")[-2]
            if name == "GreenhouseClimate.xlsx":
                d = table(io.BytesIO(z.read(n)), CLIMATE)
                climate.append(d[d["hum"].between(1, 100) & d["temp"].between(-5, 50)].assign(exp=exp, team=team))
            elif name == "Weather.xlsx":
                weather.append(table(io.BytesIO(z.read(n)), WEATHER).assign(exp=exp))
            elif name == "GreenhouseCrop.xlsx":
                crops.append({"exp": exp, "team": team, **harvest(io.BytesIO(z.read(n)))})
    c, w = pd.concat(climate), pd.concat(weather)
    c[["exp", "team", "t", *CLIMATE.values()]].to_csv(os.path.join(OUT, "lettuce_climate.csv.gz"), index=False)
    w[["exp", "t", *WEATHER.values()]].to_csv(os.path.join(OUT, "lettuce_weather.csv.gz"), index=False)
    with open(os.path.join(OUT, "lettuce_harvest.json"), "w", encoding="utf-8") as fh:
        json.dump(crops, fh, ensure_ascii=False, indent=1)
    print(len(c), "iklim satırı,", len(w), "hava satırı,", len(crops), "hasat")


if __name__ == "__main__":
    main()
