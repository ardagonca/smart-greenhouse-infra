"""6 saatlik VPD tahmini (yalnız iç ortam: sıcaklık, nem, VPD; saatlik) + nem alarmı kuralı.

Model gelecekteki ham VPD'yi tahmin eder, risk = tahmin < THR kuralı.
Olasılık, doğrulama kalıntılarının std'si (sigma) ile normal dağılım varsayımından gelir.
Eğitim: marul serası kaydının 2. deneyi (6 bölme). Arayüzde oynatılan 1. deney eğitimde hiç görülmez.
    docker exec greenhouse_api python -m app.ml.forecast
"""
import os
from math import erf, sqrt

import joblib
import numpy as np
import pandas as pd
from sklearn.ensemble import HistGradientBoostingRegressor

WIN, HOR = 24, 6
THR, K_ON, OFF = 0.45, 2, 0.55  # alarm: K_ON ardışık saat tahmin<THR ile açılır, tahmin>OFF olunca kapanır; THR seçimi: alarm_curve.py
TRAIN_EXP = 2
FEATS = ["temp", "hum", "vpd"]
PATH = os.path.join(os.path.dirname(__file__), "forecast_gbm.joblib")


def make(df):
    """Her örnek t anı: girdi geçmiş 24 saat, hedef t+1..t+6 ortalama VPD. Dönüş: X, y, satır numaraları."""
    a = df[FEATS].values
    fut = df["vpd"].rolling(HOR).mean().shift(-HOR).values
    idx = [i for i in range(WIN, len(df) - HOR) if not np.isnan(a[i - WIN + 1:i + 1]).any() and not np.isnan(fut[i])]
    return np.stack([a[i - WIN + 1:i + 1] for i in idx]), fut[idx], np.array(idx)


def tab(X, times):
    """Gecikmeli özellikler (ağaç modeli için). times: seranın yerel saati."""
    cur = X[:, -1, :]
    lags = [X[:, -1 - l, :] for l in (1, 3, 6, 12, 23)]
    roll = X[:, -6:, :].mean(1)
    hr = times.hour.values + 0.0
    return np.hstack([cur, *lags, roll, np.sin(2 * np.pi * hr / 24)[:, None], np.cos(2 * np.pi * hr / 24)[:, None]])


def alarm_series(p, times, thr=THR, off=None):
    """Histerezisli alarm; saat boşluğu olan yerde durum sıfırlanır. off verilmezse thr + 0,1."""
    off = thr + 0.1 if off is None else off
    on, cnt, out = False, 0, np.zeros(len(p), bool)
    for i, v in enumerate(p):
        if i > 0 and (times[i] - times[i - 1]) != pd.Timedelta(hours=1):
            on, cnt = False, 0
        cnt = cnt + 1 if v < thr else 0
        if not on and cnt >= K_ON:
            on = True
        elif on and v > off:
            on = False
        out[i] = on
    return out


def blocks(flag):
    """Ardışık True bloklarının (başlangıç, bitiş) indeksleri."""
    e = np.flatnonzero(np.diff(np.r_[False, flag, False].astype(int)))
    return list(zip(e[::2], e[1::2] - 1))


def gbm():
    return HistGradientBoostingRegressor(max_iter=200, learning_rate=0.05, random_state=0)


def dataset(exp):
    """Bir deneyin 6 bölmesi: {bölme: (X, y, zamanlar, saatlik tablo)}; bölmeler birbirine karışmaz."""
    from app.lettuce import harvests, hourly, season
    out = {}
    for e, team in harvests():
        if e == exp:
            h = hourly(season(e, team))
            X, y, i = make(h)
            out[team] = (X, y, h.index[i], h)
    return out


def fit(parts):
    """parts: [(X, y, zamanlar), ...]"""
    return gbm().fit(np.vstack([tab(X, t) for X, _, t in parts]), np.concatenate([y for _, y, _ in parts]))


class VpdForecaster:
    def __init__(self, path=PATH):
        self.path = path
        self._bundle = None

    @property
    def bundle(self):
        if self._bundle is None:
            if not os.path.exists(self.path):
                raise ValueError("Tahmin modeli eğitilmemiş (python -m app.ml.forecast)")
            self._bundle = joblib.load(self.path)
        return self._bundle

    def train(self):
        parts = [(X, y, t) for X, y, t, _ in dataset(TRAIN_EXP).values()]
        cut = [int(len(y) * 0.85) for _, y, _ in parts]  # her bölmenin son %15'i sigma için; araya pencere + ufuk kadar boşluk
        m = fit([(X[:c - WIN - HOR], y[:c - WIN - HOR], t[:c - WIN - HOR]) for (X, y, t), c in zip(parts, cut)])
        sigma = float(np.std(np.concatenate([y[c:] - m.predict(tab(X[c:], t[c:])) for (X, y, t), c in zip(parts, cut)])))
        n = sum(len(y) for _, y, _ in parts)
        joblib.dump({"model": fit(parts), "sigma": sigma, "trained_on": f"marul, {TRAIN_EXP}. deney", "n": n}, self.path)
        self._bundle = None  # sonraki tahmin yeni dosyayı yükler
        print(f"Eğitildi: n={n} sigma={sigma:.3f} kPa")

    def series(self, df):
        """Saatlik tablo -> (zamanlar, tahminler); 24 saatlik penceresi eksik saatler atlanır."""
        a = df[FEATS].values
        pos = [i for i in range(WIN - 1, len(df)) if not np.isnan(a[i - WIN + 1:i + 1]).any()]
        if not pos or pos[-1] != len(df) - 1:
            raise ValueError("Son 24 saatte yeterli ölçüm yok")
        return df.index[pos], self.bundle["model"].predict(tab(np.stack([a[i - WIN + 1:i + 1] for i in pos]), df.index[pos]))

    def predict(self, df):
        """df: 'şu an'a kadarki saatlik tablo (en az 24 saat). Alarm durumu geçmişe (histerezis) bağlı olduğu için tüm pencere tahmin edilir."""
        from app.ml.infection import daily
        times, preds = self.series(df)
        pred = float(preds[-1])
        alarm = bool(alarm_series(preds, times)[-1])
        prob = 0.5 * (1 + erf((THR - pred) / (self.bundle["sigma"] * sqrt(2))))
        days = daily(df)
        return {"infection": days[-1] if days else None,  # mildiyö enfeksiyon koşulu (BREMCAST uyarlaması), son yerel gün
                "risk_probability": prob, "is_high_risk": alarm, "alarm_active": alarm, "predicted_vpd_6h": pred, "vpd_threshold": THR,
                "as_of": times[-1].isoformat()}


forecaster = VpdForecaster()


if __name__ == "__main__":
    forecaster.train()
