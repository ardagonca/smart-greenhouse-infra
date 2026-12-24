"""6 saatlik VPD tahmini: marul kaydında deney dışarıda bırakarak değerlendirme + başka serada (Verdify) sınama.
Çalıştır: docker exec greenhouse_api python eval_models.py        -> app/ml/eval_results.json

Protokol (sızıntı önlemleri):
- Hedef: t+1..t+6 ortalama VPD; girdi: t'ye kadar 24 saat. Risk = hedef < THR (kural tahmin üzerinde).
- 1. deneyle (kış) eğit, 2. deneyde (ilkbahar) sına; sonra tersi. Aynı deneyin bölmeleri aynı havayı paylaştığı için birlikte ayrılır.
- Ölçekleme/normalizasyon yalnız eğitim deneyinden. Hiperparametreler sabit, test üzerinde ayar YOK.
- Güven aralığı: deney-hafta blok bootstrap (aynı haftanın 6 bölmesi tek blok; bölmeler bağımsız sayılmaz).
- Verdify: orkide ağırlıklı, Colorado'da, başka bir sera. Eğitime hiç girmez; canlı model (yalnız 2. deney) olduğu gibi uygulanır.
"""
import json
import os

import numpy as np
import pandas as pd
import torch
import torch.nn as nn
from sklearn.metrics import average_precision_score, matthews_corrcoef, precision_score, recall_score

from app import public_data
from app.ml.forecast import HOR, THR, dataset, fit, forecaster, make, tab

BOOT, SEEDS = 400, (0, 1, 2)


class Net(nn.Module):
    def __init__(self, f):
        super().__init__()
        self.conv = nn.Sequential(nn.Conv1d(f, 32, 3, padding=1), nn.ReLU())
        self.lstm = nn.LSTM(32, 32, batch_first=True)
        self.out = nn.Linear(32, 1)

    def forward(self, x):
        h = self.conv(x.transpose(1, 2)).transpose(1, 2)
        return self.out(self.lstm(h)[0][:, -1]).squeeze(-1)


def fit_cnn_lstm(Xtr, ytr, Xte):
    """3 tohumun ortalaması; normalizasyon yalnızca eğitimden."""
    mu, sd = Xtr.reshape(-1, Xtr.shape[2]).mean(0), Xtr.reshape(-1, Xtr.shape[2]).std(0) + 1e-6
    ym, ys = ytr.mean(), ytr.std() + 1e-6
    f = lambda x: torch.tensor((x - mu) / sd, dtype=torch.float32)
    xt, yt, xe = f(Xtr), torch.tensor((ytr - ym) / ys, dtype=torch.float32), f(Xte)
    outs = []
    for s in SEEDS:
        torch.manual_seed(s)
        m = Net(Xtr.shape[2])
        opt = torch.optim.Adam(m.parameters(), 2e-3)
        for _ in range(25):
            perm = torch.randperm(len(xt))
            for b in range(0, len(xt), 128):
                ix = perm[b:b + 128]
                opt.zero_grad()
                nn.functional.mse_loss(m(xt[ix]), yt[ix]).backward()
                opt.step()
        with torch.no_grad():
            outs.append(m(xe).numpy() * ys + ym)
    return np.mean(outs, 0)


def metrics(y, p):
    lab, pred = y < THR, p < THR
    ok = lab.any() and (~lab).any()
    return dict(MAE=np.abs(y - p).mean(), PRAUC=average_precision_score(lab, -p) if ok else np.nan,
                prec=precision_score(lab, pred, zero_division=0), rec=recall_score(lab, pred, zero_division=0),
                MCC=matthews_corrcoef(lab, pred) if ok else np.nan)


def _boot(weeks, fn, keys):
    """Hafta blokları yeniden örneklenir; fn(satırlar) -> ölçüler. %95 aralık."""
    rng = np.random.default_rng(0)
    groups = [np.where(weeks == w)[0] for w in np.unique(weeks)]
    draws = [fn(np.concatenate([groups[i] for i in rng.integers(0, len(groups), len(groups))])) for _ in range(BOOT)]
    return {k: [round(float(np.nanpercentile([d[k] for d in draws], q)), 3) for q in (2.5, 97.5)] for k in keys}


def ci(y, p, weeks, keys=("MAE", "PRAUC", "rec", "MCC")):
    return _boot(weeks, lambda ix: metrics(y[ix], p[ix]), keys)


def paired_diff(y, pa, pb, weeks, keys=("MAE", "PRAUC", "MCC")):
    """İki modelin farkı (a - b), aynı haftalar üzerinde eşli. Aralık 0'ı içermiyorsa fark anlamlıdır
    (ayrı ayrı aralıkların örtüşmesi bunu göstermez)."""
    d = lambda ix: {k: metrics(y[ix], pa[ix])[k] - metrics(y[ix], pb[ix])[k] for k in keys}
    full, c = d(np.arange(len(y))), _boot(weeks, d, keys)
    return {k: {"diff": round(float(full[k]), 3), "ci": c[k]} for k in keys}


def _round(m):
    return {k: round(float(v), 3) for k, v in m.items()}


def main():
    data = {e: list(dataset(e).values()) for e in (1, 2)}
    Y, W, P, folds = [], [], {k: [] for k in ("persistence", "saatlik klimatoloji", "GBM", "CNN-LSTM")}, []
    for test, train in ((1, 2), (2, 1)):
        tr = [(X, y, t) for X, y, t, _ in data[train]]
        Xtr, ytr = np.vstack([a[0] for a in tr]), np.concatenate([a[1] for a in tr])
        hod = pd.Series(ytr).groupby(np.concatenate([a[2].hour.values for a in tr])).mean()
        m = fit(tr)
        X, y = np.vstack([a[0] for a in data[test]]), np.concatenate([a[1] for a in data[test]])
        p = {"persistence": X[:, -1, 2], "saatlik klimatoloji": hod.reindex(np.concatenate([a[2].hour.values for a in data[test]])).values,
             "GBM": np.concatenate([m.predict(tab(a[0], a[2])) for a in data[test]]), "CNN-LSTM": fit_cnn_lstm(Xtr, ytr, X)}
        for k in P:
            P[k].append(p[k])
        Y.append(y)
        W.append(np.concatenate([a[2].isocalendar().week.values.astype(int) for a in data[test]]) + 100 * test)
        folds.append({"train_exp": train, "test_exp": test, "samples": len(y), "risk_rate": round(float((y < THR).mean()), 3),
                      "GBM": _round(metrics(y, p["GBM"])), "persistence": _round(metrics(y, p["persistence"]))})
        print(folds[-1])
    y, wk = np.concatenate(Y), np.concatenate(W)
    P = {k: np.concatenate(v) for k, v in P.items()}
    rows = [{"model": k, **_round(metrics(y, p)), "ci": ci(y, p, wk)} for k, p in P.items()]
    diff = paired_diff(y, P["CNN-LSTM"], P["GBM"], wk)
    for r in rows:
        print(r)
    print("CNN-LSTM - GBM (eşli):", diff, "\nGBM - persistence:", paired_diff(y, P["GBM"], P["persistence"], wk))

    v = public_data.hourly().set_index("t").sort_index()
    v = pd.DataFrame({"temp": (v["temp_avg_f"] - 32) * 5 / 9, "vpd": v["vpd_avg_kpa"]}).resample("h").mean().interpolate(limit=3)
    v["hum"] = [public_data.rh_from(a, b) for a, b in zip(v["temp"], v["vpd"])]
    X, yv, i = make(v)
    pv = forecaster.bundle["model"].predict(tab(X, v.index[i].tz_convert(public_data.TZ)))
    ext = {"name": "Verdify (Colorado, orkide ağırlıklı)", "samples": len(yv), "from": f"{v.index[i][0]:%Y-%m-%d}", "to": f"{v.index[i][-1]:%Y-%m-%d}",
           "risk_rate": round(float((yv < THR).mean()), 3), "GBM": _round(metrics(yv, pv)), "persistence": _round(metrics(yv, X[:, -1, 2]))}
    print("başka sera:", ext)

    out = {"rows": rows, "cnn_minus_gbm": diff, "samples": len(y), "risk_rate": round(float((y < THR).mean()), 3), "folds": folds,
           "compartments": sum(len(d) for d in data.values()), "weeks": len(np.unique(wk)), "threshold": THR, "horizon_h": HOR, "external": ext}
    path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "app", "ml", "eval_results.json")
    with open(path, "w", encoding="utf-8") as fh:
        json.dump(out, fh, ensure_ascii=False, indent=1)


if __name__ == "__main__":
    main()
