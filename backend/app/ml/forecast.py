"""6 saatlik VPD tahmini (yalnız iç ortam: sıcaklık, nem, VPD; saatlik) + nem alarmı kuralı.

Model (CNN-LSTM, cnn_lstm.py) gelecekteki ham VPD'yi tahmin eder, risk = tahmin < THR kuralı.
Olasılık, doğrulama kalıntılarının std'si (sigma) ile normal dağılım varsayımından gelir.
Eğitim: marul serası kaydının 2. deneyi (6 bölme). Arayüzde oynatılan 1. deney eğitimde hiç görülmez.
    docker exec greenhouse_api python -m app.ml.forecast
"""
import json
import os
from math import erf, sqrt

import numpy as np
import onnxruntime as ort
import pandas as pd

WIN, HOR = 24, 6
THR, K_ON, OFF = 0.40, 2, 0.50  # alarm: K_ON ardışık saat tahmin<THR ile açılır, tahmin>OFF olunca kapanır; THR seçimi: alarm_curve.py
TRAIN_EXP = 2
FEATS = ["temp", "hum", "vpd"]
PATH = os.path.join(os.path.dirname(__file__), "forecast_cnn.onnx")
META = os.path.join(os.path.dirname(__file__), "forecast_cnn.json")


def make(df):
    """Her örnek t anı: girdi geçmiş 24 saat, hedef t+1..t+6 ortalama VPD. Dönüş: X, y, satır numaraları."""
    a = df[FEATS].values
    fut = df["vpd"].rolling(HOR).mean().shift(-HOR).values
    idx = [i for i in range(WIN, len(df) - HOR) if not np.isnan(a[i - WIN + 1:i + 1]).any() and not np.isnan(fut[i])]
    return np.stack([a[i - WIN + 1:i + 1] for i in idx]), fut[idx], np.array(idx)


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


def stack(parts):
    """[(X, y, ...), ...] -> tek X, y"""
    return np.vstack([a[0] for a in parts]), np.concatenate([a[1] for a in parts])


class VpdForecaster:
    def __init__(self, path=PATH):
        self.path = path
        self._bundle = None

    @property
    def bundle(self):
        if self._bundle is None:
            if not os.path.exists(self.path):
                raise ValueError("Tahmin modeli eğitilmemiş (python -m app.ml.forecast)")
            with open(META, encoding="utf-8") as f:
                self._bundle = {"model": ort.InferenceSession(self.path, providers=["CPUExecutionProvider"]), **json.load(f)}
        return self._bundle

    def predict_x(self, X):
        """(n, 24, 3) ham pencere -> n tahmin (kPa)"""
        return self.bundle["model"].run(None, {"x": X.astype(np.float32)})[0]

    def train(self):
        from app.ml.cnn_lstm import export, fit  # torch yalnız eğitimde gerekir
        parts = [a[:2] for a in dataset(TRAIN_EXP).values()]
        cut = [int(len(y) * 0.85) for _, y in parts]  # her bölmenin son %15'i sigma için; araya pencere + ufuk kadar boşluk
        m = fit(*stack([(X[:c - WIN - HOR], y[:c - WIN - HOR]) for (X, y), c in zip(parts, cut)]))
        Xv, yv = stack([(X[c:], y[c:]) for (X, y), c in zip(parts, cut)])
        sigma = float(np.std(yv - m.predict(Xv)))
        X, y = stack(parts)
        m = fit(X, y)
        export(m, self.path, WIN, len(FEATS))
        with open(META, "w", encoding="utf-8") as f:
            json.dump({"sigma": sigma, "trained_on": f"marul, {TRAIN_EXP}. deney", "n": len(y)}, f, ensure_ascii=False)
        self._bundle = None  # sonraki tahmin yeni dosyayı yükler
        diff = float(np.abs(self.predict_x(X[:500]) - m.predict(X[:500])).max())
        assert diff < 1e-4, f"ONNX ile torch çıktısı farklı: {diff}"
        print(f"Eğitildi: n={len(y)} sigma={sigma:.3f} kPa")

    def series(self, df):
        """Saatlik tablo -> (zamanlar, tahminler); 24 saatlik penceresi eksik saatler atlanır."""
        a = df[FEATS].values
        pos = [i for i in range(WIN - 1, len(df)) if not np.isnan(a[i - WIN + 1:i + 1]).any()]
        if not pos or pos[-1] != len(df) - 1:
            raise ValueError("Son 24 saatte yeterli ölçüm yok")
        return df.index[pos], self.predict_x(np.stack([a[i - WIN + 1:i + 1] for i in pos]))

    def check(self, df):
        """Tahmin tuttu mu: her saatte, o saatte biten 6 saatin ölçülen ortalama VPD'si ve 6 saat önce yapılmış tahmini.
        Son 6 saatlik tahminin ölçümü henüz yoktur (actual None)."""
        times, preds = self.series(df)
        fc = pd.Series(preds, times + pd.Timedelta(hours=HOR))
        act = df["vpd"].rolling(HOR).mean().reindex(fc.index)
        ok = act.notna()
        humid, said = act[ok] < THR, fc[ok] < THR
        return {"rows": [{"time": t.isoformat(), "forecast": round(float(p), 3), "actual": round(float(a), 3) if o else None}
                         for t, p, a, o in zip(fc.index, fc, act, ok)],
                "mae": round(float((fc - act)[ok].abs().mean()), 3) if ok.any() else None,
                "humid": int(humid.sum()), "caught": int((humid & said).sum()), "false": int((said & ~humid).sum())}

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
