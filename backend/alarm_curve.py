"""Nem alarmının eşiği: marul kaydındaki uzun nemli dönemlere göre seçim ve ayrı deneyde sınama.
    docker exec greenhouse_api python alarm_curve.py        -> app/ml/alarm_curve.json

Olay: en az 3 ardışık saat nem >= %90. Alarm: K_ON ardışık saat tahmin < eşik ile açılır, tahmin > eşik + 0,1 olunca kapanır.
Yanlış alarm: açıkken ya da kapandıktan sonraki 6 saatte hiç olay görülmeyen alarm bloğu.
Seçim kuralı: 2. deneyde olayların en az %90'ını yakalayan EN KÜÇÜK eşik. 1. deney yalnız sonucu raporlamak için kullanılır.
Tahminler hep diğer deneyle eğitilmiş modelden gelir. Aynı kural, karşılaştırma için GBM tahminiyle ve o anki VPD ile de çalıştırılır.
"""
import json
import os

import numpy as np

from app.ml.forecast import HOR, K_ON, THR, alarm_series, blocks, dataset, stack

RH, MIN_H, CATCH = 90, 3, 0.9
GRID = [round(0.05 * i, 2) for i in range(3, 17)]  # 0.15 .. 0.80 kPa


def score(parts, thr):
    """parts: [(tahmin, nem, zamanlar)] bölme başına; toplam sayılar üzerinden oranlar."""
    n = caught = early = false = on = hours = 0
    for p, hum, t in parts:
        al = alarm_series(p, t, thr)
        ev = [(s, e) for s, e in blocks(hum >= RH) if e - s + 1 >= MIN_H]
        n += len(ev)
        caught += sum(al[s:e + 1].any() for s, e in ev)
        early += sum(s > 0 and al[s - 1:s + 1].all() for s, _ in ev)  # olay başlarken en az 1 saattir açık
        false += sum(not any(s <= b + HOR and e >= a for s, e in ev) for a, b in blocks(al))
        on += al.sum()
        hours += len(al)
    return {"events": n, "caught": round(caught / n, 3), "early_ge1h": round(early / n, 3),
            "false_alarms_per_week": round(false / (hours / 168), 2), "alarm_share": round(float(on / hours), 3)}


def select(curve):
    return next(c for c in curve if c["val"]["caught"] >= CATCH)


def curve_of(val, test):
    return [{"thr": g, "val": score(val, g), "test": score(test, g)} for g in GRID]


def main():
    from app.ml.cnn_lstm import fit
    from eval_models import fit_gbm, tab
    data = {e: list(dataset(e).values()) for e in (1, 2)}
    pred, gbm, now = {}, {}, {}
    for test, train in ((1, 2), (2, 1)):
        m, g = fit(*stack(data[train])), fit_gbm([a[:3] for a in data[train]])
        with_hum = lambda f: [(f(X, t), X[:, -1, 1], t) for X, _, t, _ in data[test]]
        pred[test], gbm[test] = with_hum(lambda X, t: m.predict(X)), with_hum(lambda X, t: g.predict(tab(X, t)))
        now[test] = with_hum(lambda X, t: X[:, -1, 2])
    curve = curve_of(pred[2], pred[1])
    sel, base, old = select(curve), select(curve_of(now[2], now[1])), select(curve_of(gbm[2], gbm[1]))
    for c in curve:
        print(c)
    print("seçilen:", sel, "\naynı kural, GBM:", old, "\naynı kural, anlık VPD:", base)
    if sel["thr"] != THR:
        print(f"UYARI: canlı eşik {THR}, seçilen {sel['thr']} (app/ml/forecast.py)")
    out = {"event": f"at least {MIN_H} hours with humidity ≥ {RH}%", "rule": f"the lowest threshold that catches at least {CATCH * 100:.0f}% of the events in experiment 2",
           "k_on": K_ON, "curve": curve, "selected": sel, "instant": base, "gbm": old}
    with open(os.path.join("app", "ml", "alarm_curve.json"), "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, indent=1)


def _selftest():
    import pandas as pd
    t = pd.date_range("2026-01-01", periods=60, freq="h")
    hum, p = np.full(60, 70.0), np.full(60, 1.0)
    hum[20:25], hum[40:42] = 95, 95  # 5 saatlik olay; 2 saatlik olan sayılmaz
    p[17:25], p[50:55] = 0.2, 0.2  # biri olaydan 2 saat önce açılır, diğeri boşuna
    r = score([(p, hum, t)], 0.4)
    assert (r["events"], r["caught"], r["early_ge1h"]) == (1, 1.0, 1.0) and r["false_alarms_per_week"] == 2.8, r
    print("alarm_curve OK")


if __name__ == "__main__":
    _selftest()
    main()
