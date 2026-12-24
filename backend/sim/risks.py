"""İç gerçek (simülatörün bildiği): dakikalık yaprak ıslaklığı ve risk olayları. Sistem bunu GÖRMEZ (plan Bölüm 6, döngüsellik kuralı).
Eşikler araştırmadaki aralıklardan seçilir, marula özgü değil (plan Bölüm 3); r.thr ile rastgeleleştirilir."""
import random

from .model import dew, rh


def thresholds(seed):
    r = random.Random(seed)
    return dict(leaf_dT=r.uniform(0.3, 1.5), mild_h=r.uniform(2, 3), botry_h=r.uniform(3, 6), frost=r.uniform(-2, 0), tip_rh=r.uniform(90, 95))


def runs(flags, minutes):
    """Art arda True dakikaların (başlangıç, uzunluk dk) listesi, en az `minutes` uzun olanlar."""
    out, s = [], None
    for i, f in enumerate(flags + [False]):
        if f and s is None:
            s = i
        elif not f and s is not None:
            if i - s >= minutes:
                out.append((s, i - s))
            s = None
    return out


def events(sim, th):
    """sim: model.run çıktısı (dakikalık T, AH, ...). Dönüş: {risk: [(başlangıç dk, süre dk), ...]}."""
    Tl = [x[0] - th["leaf_dT"] * (x[3] > 0 or rh(x[0], x[1]) > 85) for x in sim]  # yaprak ıslakken/nemliyken havadan soğuk
    wet = [Tl[i] <= dew(x[0], x[1]) + 0.05 for i, x in enumerate(sim)]
    ok = lambda lo, hi: [lo <= x[0] <= hi for x in sim]  # noqa: E731
    both = lambda a, b: [p and q for p, q in zip(a, b)]  # noqa: E731
    return {"mildiyo": runs(both(wet, ok(10, 22)), int(th["mild_h"] * 60)),
            "botrytis": runs(both(wet, ok(5, 22)), int(th["botry_h"] * 60)),
            "don": runs([t <= th["frost"] for t in Tl], 30),
            "tipburn": runs([rh(x[0], x[1]) >= th["tip_rh"] for x in sim], 240)}
