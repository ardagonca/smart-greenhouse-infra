"""Verdify serasının (Colorado) herkese açık saatlik arşivi: yalnız "model başka serada da çalışıyor mu" sınaması için.

Nem ve çiy noktası, sıcaklık ve VPD'den hesaplanır (Tetens/Magnus).
"""
import io
import math

import pandas as pd
import requests

LAB = "https://lab.verdify.ai"
H = {"User-Agent": "Mozilla/5.0"}
TZ = "America/Denver"
# Saatlik CSV sütunları -> kodun kullandığı adlar (Verdify Aralık 2026'da adresi ve adları değiştirdi)
HOURLY_COLS = {"hour_utc": "hour_start_utc", "temp_f": "temp_avg_f", "vpd_kpa": "vpd_avg_kpa"}


def hourly():
    """Verdify'ın tüm saatlik geçmişi (Ağustos 2025'ten bu yana)."""
    r = requests.get(f"{LAB}/static/data/verdify-hourly.csv", headers=H, timeout=60)
    r.raise_for_status()
    df = pd.read_csv(io.StringIO(r.text)).rename(columns=HOURLY_COLS)
    df["t"] = pd.to_datetime(df["hour_start_utc"], utc=True)
    return df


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
