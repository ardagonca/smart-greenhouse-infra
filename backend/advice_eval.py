"""Öneri değerlendirmesi (yol haritası madde 4): Verdify'ın gerçek iklim denetleyicisi, VPD < 0,8 saatlerinde bizim önerimizle aynı
yönde mi davrandı?

    docker exec greenhouse_api python advice_eval.py        -> app/ml/advice_eval.json

Kısıtlar: nedensellik ölçülmez (yalnız yön uyumu); Verdify denetleyicisi de bir referans, "doğru" değil; öneri saatlik ortalama
VPD'ye göre kurulur (canlı sistem 6 saat ilerisini tahmin eder); taban oran, aynı ön koşulu sağlayan ama VPD >= 0,8 olan saatlerin uyumudur.
"""
import json
import os

from app.advice import FOG_MIN, HEAT_MIN
from winter_eval import frame, history

OUT = os.path.join(os.path.dirname(__file__), "app", "ml", "advice_eval.json")
THR = 0.8


def rates(df):
    nxt = lambda c: df[c].shift(-1).rolling(2).mean().shift(-1)  # sonraki 2 saatin ortalaması (h+1, h+2)
    low = df["vpd"] < THR
    ok = df[["vpd", "heat", "fog", "vent", "fan"]].notna().all(axis=1) & nxt("fog").notna()
    # tür: (ön koşul = önerinin üretildiği durum, uyum = denetleyici önerilen yönde hareket etti)
    types = {"sisleme_durdur": (df["fog"] >= FOG_MIN, nxt("fog") < df["fog"]),
             "isitma_ac": (df["heat"] < HEAT_MIN, nxt("heat") >= df["heat"] + HEAT_MIN),
             "havalandirma_ac": ((df["vent"] < 1) & (df["fan"] < 1), nxt("vent") + nxt("fan") >= 1)}
    out = {}
    for k, (pre, agree) in types.items():
        r = {}
        for name, m in (("oneri_saatleri", ok & low & pre), ("taban_vpd_yuksek", ok & ~low & pre)):
            r[name] = {"n": int(m.sum()), "uyum": round(float(agree[m].mean()), 3) if m.sum() else None}
        out[k] = r
    return out


if __name__ == "__main__":
    df = frame(history())
    res = {"esik_vpd": THR, "saat_sayisi": int(len(df)), "vpd_alti_saat": int((df["vpd"] < THR).sum()),
           "aralik": [str(df.index[0]), str(df.index[-1])], "sonuc": rates(df),
           "not": "Uyum = denetleyicinin sonraki 2 saatte önerilen yönde hareketi (sisleme azaldı, ısıtma >= +5 dk arttı, havalandırma/fan açıldı). "
                  "Nedensellik değil; taban oran karşılaştırma içindir."}
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump(res, f, ensure_ascii=False, indent=1)
    print(json.dumps(res, ensure_ascii=False, indent=1))
