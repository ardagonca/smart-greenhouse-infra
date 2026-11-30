"""OOF olasılıklarında sıcaklık ölçekleme (temperature scaling) + ECE. Çalıştır:
python backend/ml_vision/calibrate.py [oof_convnext.npz]  -> app/ml/lettuce_calibration.json, ml_vision/out/reliability.png"""
import json, os, sys
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
CONF_MIN = 0.7
GRID = np.linspace(0.3, 5.0, 471)


def softmax_t(logp, T):
    z = logp / T
    z = np.exp(z - z.max(1, keepdims=True))
    return z / z.sum(1, keepdims=True)


def fit_T(P, Y):
    """NLL'yi en aza indiren T; model çıktısı olasılık olduğu için log P logit yerine geçer (softmax kayma-değişmez)."""
    lp = np.log(np.clip(P, 1e-9, 1))
    nll = [-np.log(softmax_t(lp, T)[np.arange(len(Y)), Y] + 1e-12).mean() for T in GRID]
    return float(GRID[int(np.argmin(nll))])


def ece(P, Y, bins=10):
    conf, ok = P.max(1), P.argmax(1) == Y
    e = 0.0
    for lo in np.linspace(0, 1, bins, endpoint=False):
        m = (conf > lo) & (conf <= lo + 1 / bins)
        if m.any():
            e += m.mean() * abs(ok[m].mean() - conf[m].mean())
    return float(e)


def stats(P, Y):
    conf, ok = P.max(1), P.argmax(1) == Y
    c = conf >= CONF_MIN
    return {"ece": ece(P, Y), "acc_conf": float(ok[c].mean()) if c.any() else None, "answered": float(c.mean())}


def macro_f1(Y, pr):
    f = []
    for k in range(int(Y.max()) + 1):
        tp = ((pr == k) & (Y == k)).sum()
        f.append(2 * tp / max((pr == k).sum() + (Y == k).sum(), 1))
    return float(np.mean(f))


def crossfit(P, Y, k=5, seed=0):
    """Her katlama kendi dışındaki verilerle bulunan T ile ölçeklenir; ECE(sonra) T'nin görmediği veride ölçülür."""
    idx = np.random.RandomState(seed).permutation(len(Y))
    out = np.zeros_like(P)
    lp = np.log(np.clip(P, 1e-9, 1))
    for f in np.array_split(idx, k):
        tr = np.setdiff1d(idx, f)
        out[f] = softmax_t(lp[f], fit_T(P[tr], Y[tr]))
    return out


if __name__ == "__main__":
    # self-check: sabit-aşırı-güvenli sentetik veride T>1 çıkmalı, argmax değişmemeli
    rs = np.random.RandomState(1)
    Ys = rs.randint(0, 3, 2000)
    Ls = rs.randn(2000, 3) * 2
    Ls[np.arange(2000), np.where(rs.rand(2000) < 0.7, Ys, rs.randint(0, 3, 2000))] += 6
    Ps = softmax_t(Ls, 0.5)
    Ts = fit_T(Ps, Ys)
    assert (softmax_t(np.log(Ps), Ts).argmax(1) == Ps.argmax(1)).all()
    assert ece(softmax_t(np.log(Ps), Ts), Ys) <= ece(Ps, Ys) + 1e-9
    assert abs(softmax_t(np.log(Ps), 1.0) - Ps).max() < 1e-9

    d = np.load(sys.argv[1] if len(sys.argv) > 1 else r"C:\Users\Arda\ml-vision\lettuce\oof_convnext.npz")
    P, Y = d["P"].astype(np.float64), d["Y"]
    T = fit_T(P, Y)
    Pc = crossfit(P, Y)
    b, a = stats(P, Y), stats(Pc, Y)
    assert (Pc.argmax(1) == P.argmax(1)).all()  # T sınıf sırasını değiştirmez -> F1 aynı
    res = {"T": round(T, 3), "n": int(len(Y)), "bins": 10, "conf_min": CONF_MIN, "cv": "5-kat rastgele (grup bilgisi OOF dosyasında yok; gruplar zaten tekil temsilci)",
           "ece_before": round(b["ece"], 4), "ece_after": round(a["ece"], 4),
           "acc_conf_before": round(b["acc_conf"], 4), "acc_conf_after": round(a["acc_conf"], 4),
           "answered_before": round(b["answered"], 4), "answered_after": round(a["answered"], 4),
           "unsure_before": round(1 - b["answered"], 4), "unsure_after": round(1 - a["answered"], 4),
           "macro_f1": round(macro_f1(Y, P.argmax(1)), 4), "macro_f1_after": round(macro_f1(Y, Pc.argmax(1)), 4)}
    print(json.dumps(res, indent=1))
    with open(os.path.join(HERE, "..", "app", "ml", "lettuce_calibration.json"), "w", encoding="utf-8") as f:
        json.dump(res, f, indent=1, ensure_ascii=False)
    try:
        import matplotlib; matplotlib.use("Agg")
        import matplotlib.pyplot as plt
        os.makedirs(os.path.join(HERE, "out"), exist_ok=True)
        fig, ax = plt.subplots(figsize=(4, 4), dpi=80)
        ax.plot([0, 1], [0, 1], "k:")
        for name, Q in (("önce", P), ("sonra (çapraz)", Pc)):
            conf, ok = Q.max(1), Q.argmax(1) == Y
            bx = np.minimum((conf * 10).astype(int), 9)
            xs = [(conf[bx == i].mean(), ok[bx == i].mean()) for i in range(10) if (bx == i).any()]
            ax.plot(*zip(*xs), "o-", label=name)
        ax.set_xlabel("güven"); ax.set_ylabel("doğruluk"); ax.legend(); fig.tight_layout()
        fig.savefig(os.path.join(HERE, "out", "reliability.png"))
    except ImportError:
        pass
    print("OK")
