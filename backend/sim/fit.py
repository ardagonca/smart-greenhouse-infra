"""Aşama B: modelin YAPISINI Verdify'ın (Colorado, orkide) gerçek iç iklimiyle sınar.
    py -m sim.fit      (pandas gerekir; ham veri: data/verdify_history.csv, dış hava: data/cache/denver_*.json)
Her 6 saatte bir ölçülen iç durumdan başlayıp, o saatlerin dış havası ve GERÇEK ekipman süreleriyle (ısıtıcı, havalandırma, sisleme) 6 saat ileri simüle eder, ölçümle karşılaştırır.
Rastgele arama: eğitim = 1 Eki-15 Kas, test = 16-30 Kas (uydurmada görülmedi). Colorado'ya özgü sonuçtur; Türkiye parametresi vermez."""
import glob
import json
import os
import random
import sys

import numpy as np
import pandas as pd

from . import model

D = os.path.join(os.path.dirname(__file__), "data")
H = 6


def load():
    v = pd.read_csv(os.path.join(os.path.dirname(D), "..", "data", "verdify_history.csv"), parse_dates=["t"]).set_index("t")
    v.index = pd.DatetimeIndex(v.index).tz_convert("UTC")
    rows = [x for f in sorted(glob.glob(os.path.join(D, "cache", "denver_*.json"))) for x in json.load(open(f, encoding="utf-8"))]
    w = pd.DataFrame(rows).assign(t=lambda d: pd.to_datetime(d["time"], utc=True)).set_index("t")
    T = (v["temp_avg_f"] - 32) * 5 / 9
    rh = (1 - v["vpd_avg_kpa"] / (0.6108 * np.exp(17.27 * T / (T + 237.3)))) * 100
    m = lambda c: v[c].fillna(0).clip(0, 60) / 60  # noqa: E731
    df = pd.DataFrame({"T": T, "RH": rh, "heat": (m("runtime_heat1_min") + m("runtime_heat2_min")).clip(0, 1), "vent": m("runtime_vent_min"),
                       "light": (m("runtime_grow_light_main_min") + m("runtime_grow_light_grow_min")).clip(0, 1), "fog": m("runtime_fog_min") + m("runtime_mister_any_min"), "To": w["temperature_2m"], "Td": w["dew_point_2m"],
                       "rad": w["shortwave_radiation"], "cloud": w["cloud_cover"] / 100}).dropna()
    return df.loc["2026-10-01":"2026-11-30"]


def predict(df, q, dt=300.0):
    """Her 6 saatlik pencere için ölçülen başlangıçtan ileri simülasyon -> (T hatası, RH hatası) listeleri."""
    p = {**model.P, "C": q[0], "ach": q[2], "q_heat": q[3], "tau": q[4], "e_rad": q[5], "q_light": q[6]}
    eT, eR = [], []
    for i in range(0, len(df) - H, H):
        w = df.iloc[i:i + H + 1]
        T, ah = w["T"].iloc[0], model.ah_sat(w["T"].iloc[0]) * w["RH"].iloc[0] / 100
        for h in range(H):
            a, b = w.iloc[h], w.iloc[h + 1]
            for k in range(int(3600 / dt)):
                f = k * dt / 3600
                o = {"T": a.To * (1 - f) + b.To * f, "Td": a.Td * (1 - f) + b.Td * f, "rad": a.rad * (1 - f) + b.rad * f, "cloud": a.cloud}
                T, ah, _, _ = model.step(T, ah, o, q[1], dt=dt, p=p, heat=a.heat, vent=a.vent, fog=a.fog, light=a.light)
            eT.append(T - b["T"])
            eR.append(model.rh(T, ah) - b["RH"])
    return np.array(eT), np.array(eR)


def rmse(x):
    return float(np.sqrt(np.mean(np.square(x))))


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    df = load()
    tr, te = df.loc[:"2026-11-15"], df.loc["2026-11-16":]
    print(f"{len(tr)} saat eğitim, {len(te)} saat test")
    rng = random.Random(0)
    lo, hi = [30e3, 0.5, 0.02, 20, 0.1, 0.2e-5, 0], [2e6, 8.0, 3.0, 400, 0.8, 3e-5, 150]
    best, bs = None, 1e9
    for n in range(120):
        q = [rng.uniform(a, b) for a, b in zip(lo, hi)] if best is None or n < 40 else \
            [min(max(x + rng.gauss(0, 0.1 * (b - a)), a), b) for x, a, b in zip(best, lo, hi)]
        eT, eR = predict(tr, q)
        sc = rmse(eT) + 0.05 * rmse(eR)
        if sc < bs:
            best, bs = q, sc
    names = ["C J/m²K", "U W/m²K", "ach 1/sa", "ısıtıcı W/m²", "tau", "e_rad", "lamba W/m²"]
    print("uydurulan:", {n: round(x, 6) for n, x in zip(names, best)})
    for nm, d in (("eğitim", tr), ("test", te)):
        eT, eR = predict(d, best)
        base = [d["T"].iloc[i + h] - d["T"].iloc[i] for i in range(0, len(d) - H, H) for h in range(1, H + 1)]  # taban: başlangıç sıcaklığı değişmez
        print(f"{nm}: 6 saatlik ileri simülasyon T RMSE {rmse(eT):.2f} K | RH RMSE {rmse(eR):.1f} %RH | taban (değişmez) T {rmse(base):.2f} K")
