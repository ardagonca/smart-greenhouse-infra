"""Kış kayması deneyi (yol haritası madde 2): Verdify'ın saatlik arşivindeki ekipman çalışma süreleri modele eklenince
kış alarmları iyileşiyor mu?

    docker exec greenhouse_api python winter_eval.py        -> app/ml/winter_eval.json

Bölme (önceden sabit): son 14 gün KİLİTLİ TEST, ondan önceki 14 gün DOĞRULAMA. Aday seçimi yalnız doğrulama MAE'sine göre;
test sonuçları seçimi etkilemez. Her eğitim, değerlendirilen dönemden GAP saat önce biter.
"""
import io
import json
import os

import numpy as np
import pandas as pd
import requests
from sklearn.ensemble import HistGradientBoostingRegressor

from app.ml.forecast import GAP, HOR, THR, WIN, alarm_series, tab
from app import public_data as pdata
from eval_models import alarm_eval, lead_summary, metrics, paired_diff

CACHE = os.path.join(os.path.dirname(__file__), "data", "verdify_history.csv")
OUT = os.path.join(os.path.dirname(__file__), "app", "ml", "winter_eval.json")
BASE = ["temp", "hum", "vpd"]
EQUIP = ["heat", "fog", "vent", "fan"]  # saatlik çalışma dakikası (geçmiş 24 saat; geleceği görmez)
CANDS = {"A: yalnız iç iklim (canlı model)": (BASE, None),
         "B: + ekipman": (BASE + EQUIP, None),
         "C: + ekipman + giriş havası": (BASE + EQUIP + ["intake"], None),
         "C+w: C, son verilere ağırlık": (BASE + EQUIP + ["intake"], 30)}  # yarılanma süresi (gün)
TEST_D = VAL_D = 14
ALL = BASE + EQUIP + ["intake"]


def history():
    """Günlük 30 günlük arşivlerden ~25 günde bir dosya alınıp birleştirilir (yeni dosya aynı saati düzeltirse o kazanır)."""
    if os.path.exists(CACHE) and (pd.Timestamp.now() - pd.Timestamp(os.path.getmtime(CACHE), unit="s")).total_seconds() < 6 * 3600:
        return pd.read_csv(CACHE, parse_dates=["t"])
    m = requests.get(f"{pdata.LAB}/static/data/hourly-performance/manifest.json", headers=pdata.H, timeout=30).json()
    files = m["archives"][::25] + [m["archives"][-1]]  # en yeniden en eskiye
    parts = [pd.read_csv(io.StringIO(requests.get(pdata.LAB + f["url"], headers=pdata.H, timeout=60).text)) for f in files]
    df = pd.concat(parts[::-1])  # eskiden yeniye: drop_duplicates(keep="last") en yeni dosyayı tutar
    df["t"] = pd.to_datetime(df["hour_start_utc"], utc=True)
    df = df.drop_duplicates("t", keep="last").sort_values("t")
    os.makedirs(os.path.dirname(CACHE), exist_ok=True)
    df.to_csv(CACHE, index=False)
    return df


def frame(raw):
    c = lambda f: (f - 32) * 5 / 9
    g = lambda *cols: sum(raw[k].fillna(0) for k in cols if k in raw)
    df = pd.DataFrame({"temp": c(raw["temp_avg_f"]), "vpd": raw["vpd_avg_kpa"], "intake": c(raw["temp_intake_f"]),
                       "heat": g("runtime_heat1_min", "runtime_heat2_min"), "fog": g("runtime_fog_min", "runtime_mister_any_min"),
                       "vent": g("runtime_vent_min"), "fan": g("runtime_fan1_min", "runtime_fan2_min")}).set_index(raw["t"].values)
    df.index = pd.DatetimeIndex(df.index, tz="UTC")
    df["hum"] = [pdata.rh_from(t, v) if t == t and v == v else np.nan for t, v in zip(df["temp"], df["vpd"])]
    df = df.asfreq("h")
    clim = ["temp", "hum", "vpd", "intake"]
    df[clim] = df[clim].interpolate(limit=3)
    return df


def make(df, feats):
    """Örnek saatleri tüm adaylarda aynı olsun diye geçerlilik, en geniş özellik kümesine göre belirlenir."""
    a, need = df[feats].values, df[ALL].values
    fut = df["vpd"].rolling(HOR).mean().shift(-HOR).values
    idx = np.array([i for i in range(WIN, len(df) - HOR) if not np.isnan(need[i - WIN + 1:i + 1]).any() and not np.isnan(fut[i])])
    return np.stack([a[i - WIN + 1:i + 1] for i in idx]), fut[idx], df.index[idx], df["vpd"].values[idx]


def fit_pred(X, y, t, tr, te, half_life):
    w = None if half_life is None else 0.5 ** ((t[tr][-1] - t[tr]).days.values / half_life)
    m = HistGradientBoostingRegressor(max_iter=200, learning_rate=0.05, random_state=0).fit(tab(X[tr], t[tr]), y[tr], sample_weight=w)
    return m.predict(tab(X[te], t[te]))


def block(y, p, t, cur):
    al = alarm_series(p, t)
    r = {k: round(float(v), 3) for k, v in metrics(y, p).items()}
    r.update({k: round(float(v), 3) for k, v in alarm_eval(y, p, t, True).items()})
    r["alarm_hours"] = int(al.sum())
    r["alarm_hit_rate"] = round(float((y[al] < THR).mean()), 3) if al.any() else None  # alarmlı saatlerin kaçında gelecek 6 sa gerçekten < eşik
    r["lead"] = lead_summary(cur, al, t)
    return r, al


def main():
    df = frame(history())
    end = df.index[-1]
    test_start = end - pd.Timedelta(days=TEST_D)
    val_start = test_start - pd.Timedelta(days=VAL_D)
    out = {"data": [str(df.index[0]), str(end)], "val": [str(val_start), str(test_start)], "test": [str(test_start), str(end)],
           "rule": "aday seçimi yalnız doğrulama MAE'si", "candidates": {}}
    preds = {}
    for name, (feats, hl) in CANDS.items():
        X, y, t, cur = make(df, feats)
        va = np.where((t > val_start) & (t <= test_start - pd.Timedelta(hours=HOR)))[0]  # doğrulama hedefi teste taşmasın
        te = np.where(t > test_start)[0]
        tr_v = np.where(t <= t[va[0]] - pd.Timedelta(hours=GAP))[0]
        tr_t = np.where(t <= t[te[0]] - pd.Timedelta(hours=GAP))[0]
        val, _ = block(y[va], fit_pred(X, y, t, tr_v, va, hl), t[va], cur[va])
        p = fit_pred(X, y, t, tr_t, te, hl)
        test, _ = block(y[te], p, t[te], cur[te])
        preds[name] = (y[te], p, t[te])
        out["candidates"][name] = {"feats": feats, "half_life_d": hl, "n_train": int(len(tr_t)), "val": val, "test": test}
        print(f"{name:32s} val MAE {val['MAE']:.3f} | test MAE {test['MAE']:.3f} MCC {test['MCC']} isabet {test['alarm_hit_rate']} "
              f"yanlış alarm/hf {test['false_alarms_per_week']} alarm saati {test['alarm_hours']} erkenlik {test['lead']}")
    best = min(out["candidates"], key=lambda k: out["candidates"][k]["val"]["MAE"])
    base = next(iter(CANDS))
    out["selected"] = best
    yb, pb, tb = preds[base]
    ys, ps, ts = preds[best]
    assert (tb == ts).all(), "adaylar aynı test saatlerinde karşılaştırılmalı"
    days = ((ts - ts[0]).total_seconds() // 86400).astype(int)
    out["selected_minus_base"] = paired_diff(ys, ps, pb, days * 7)  # 14 günde haftalık blok 2 tane kalır; günlük blok için gün*7 verilir
    print("seçilen:", best, "| seçilen - A:", out["selected_minus_base"])
    tmp = OUT + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, indent=1)
    os.replace(tmp, OUT)


if __name__ == "__main__":
    main()
