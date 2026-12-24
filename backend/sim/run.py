"""python -m sim.run [konum] [örtü] [tohum]   örn: python -m sim.run bafra pe1 0
Sentetik (veya --cached) kış haftalarını simüle eder; dakikalık gerçek risk olaylarını ve saatlik ortalamanın göreceğini karşılaştırır (plan W11)."""
import sys

from . import model, risks, weather


def go(loc="bafra", cover="pe2", seed=0, days=14, t_set=10.0, w=None):
    w = w or weather.synthetic(loc, days, seed)
    sim = model.run(w, cover, t_set)
    ev = risks.events(sim, risks.thresholds(seed))
    hr = [(sum(x[0] for x in sim[i:i + 60]) / 60, sum(x[1] for x in sim[i:i + 60]) / 60) for i in range(0, len(sim) - 59, 60)]
    sys_wet = risks.runs([model.rh(t, a) >= 90 for t, a in hr], 3)  # sistemin görebildiği: saatlik ort. RH>=%90, 3 saat
    return sim, ev, sys_wet, hr


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    loc, cover, seed = (sys.argv[1:4] + ["bafra", "pe2", "0"][len(sys.argv) - 1:])[:3] if len(sys.argv) > 1 else ("bafra", "pe2", "0")
    sim, ev, sys_wet, hr = go(loc, cover, int(seed))
    t = [x[0] for x in sim]
    print(f"{loc} {cover} tohum {seed}: iç T min {min(t):.1f} / ort {sum(t) / len(t):.1f} °C, ısıtıcı {sum(x[2] for x in sim) / len(sim):.0f} W/m² ort.")
    for k, v in ev.items():
        print(f"  {k:9s} {len(v)} olay, toplam {sum(d for _, d in v) / 60:.1f} saat")
    print(f"  saatlik ort. RH>=%90 >=3 saat: {len(sys_wet)} bölüm (sistemin görebildiği)")
