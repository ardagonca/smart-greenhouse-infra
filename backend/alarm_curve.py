"""Olasılıksal alarm ve ödünleşim eğrisi (yol haritası madde 3).

    docker exec greenhouse_api python alarm_curve.py        -> app/ml/alarm_curve.json

Bölme winter_eval.py ile aynı ve önceden sabit: son 14 gün KİLİTLİ TEST, ondan önceki 14 gün DOĞRULAMA, her eğitim GAP saat önce biter.
Kural: prob = Φ((THR - tahmin)/sigma); K_ON ardışık saat prob >= p_on ise alarm açılır, prob < p_on/2 olunca kapanır.
p_on seçimi (teste bakmadan, yalnız doğrulamada): yanlış alarm/hafta <= mevcut kuralın doğrulamadaki değeri olan noktalar
arasında early_ge1h en yüksek olan; eşitlikte daha az yanlış alarm, sonra daha yüksek p_on.
"""
import json

import numpy as np
import pandas as pd
from scipy.special import ndtr

from app.ml.forecast import GAP, HOR, K_ON, THR, alarm_series
from eval_models import lead_summary, runs
from winter_eval import BASE, OUT as _W, TEST_D, VAL_D, fit_pred, frame, history, make

OUT = _W.replace("winter_eval", "alarm_curve")
GRID = [round(0.05 * i, 2) for i in range(2, 19)]  # 0.10 .. 0.90


def prob_alarm(prob, times, p_on):
    """alarm_series ile aynı yapı (saat boşluğunda sıfırlama); eşik olasılık üzerinde, kapanış p_on/2."""
    on, cnt, out = False, 0, np.zeros(len(prob), bool)
    for i, v in enumerate(prob):
        if i > 0 and (times[i] - times[i - 1]) != pd.Timedelta(hours=1):
            on, cnt = False, 0
        cnt = cnt + 1 if v >= p_on else 0
        if not on and cnt >= K_ON:
            on = True
        elif on and v < p_on / 2:
            on = False
        out[i] = on
    return out


def score(y, al, t, cur):
    lab = y < THR
    weeks = (t[-1] - t[0]).days / 7
    fa = sum(not lab[s:e + 1].any() for s, e in runs(al, t))
    r = lead_summary(cur, al, t)
    return {"false_alarms_per_week": round(fa / weeks, 3), "caught": r["caught"], "median_lead_h": r["median_lead_h"],
            "early_ge1h": r["early_ge1h"], "events": r["events"], "alarm_hours": int(al.sum()),
            "alarm_hit_rate": round(float(lab[al].mean()), 3) if al.any() else None}


def select(curve, cur_fa):
    ok = [c for c in curve if c["val"]["false_alarms_per_week"] <= cur_fa] or [min(curve, key=lambda c: c["val"]["false_alarms_per_week"])]
    return max(ok, key=lambda c: (c["val"]["early_ge1h"], -c["val"]["false_alarms_per_week"], c["p_on"]))


def sigma_of(X, y, t, tr):
    """forecast.train() ile aynı: eğitimin son %15'i (araya GAP) doğrulama kalıntısı."""
    cut = int(len(tr) * 0.85)
    va = tr[cut:]
    return float(np.std(y[va] - fit_pred(X, y, t, tr[:cut - GAP], va, None)))


def main():
    df = frame(history())
    end = df.index[-1]
    test_start = end - pd.Timedelta(days=TEST_D)
    val_start = test_start - pd.Timedelta(days=VAL_D)
    X, y, t, cur = make(df, BASE)
    va = np.where((t > val_start) & (t <= test_start - pd.Timedelta(hours=HOR)))[0]
    te = np.where(t > test_start)[0]
    per = {}
    for name, ix in (("val", va), ("test", te)):
        tr = np.where(t <= t[ix[0]] - pd.Timedelta(hours=GAP))[0]
        p, s = fit_pred(X, y, t, tr, ix, None), sigma_of(X, y, t, tr)
        per[name] = (ix, p, ndtr((THR - p) / s), s)
    S = lambda name, al: score(y[per[name][0]], al, t[per[name][0]], cur[per[name][0]])
    curve = [{"p_on": g, **{n: S(n, prob_alarm(per[n][2], t[per[n][0]], g)) for n in per}} for g in GRID]
    current = {n: S(n, alarm_series(per[n][1], t[per[n][0]])) for n in per}
    sel = select(curve, current["val"]["false_alarms_per_week"])
    assert sel["val"]["false_alarms_per_week"] <= current["val"]["false_alarms_per_week"] or sel is min(curve, key=lambda c: c["val"]["false_alarms_per_week"])
    out = {"val": [str(val_start), str(test_start)], "test": [str(test_start), str(end)], "k_on": K_ON, "p_off": "p_on / 2",
           "sigma": {n: round(per[n][3], 3) for n in per}, "rule": "val: yanlış alarm/hf <= mevcut kural, en yüksek early_ge1h",
           "curve": curve, "current": current, "selected": sel}
    print("mevcut kural   val", current["val"], "\n               test", current["test"])
    print("seçilen p_on", sel["p_on"], "\n  val ", sel["val"], "\n  test", sel["test"])
    tmp = OUT + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, indent=1)
    import os
    os.replace(tmp, OUT)


if __name__ == "__main__":
    main()
