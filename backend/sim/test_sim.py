"""python -m sim.test_sim   (backend/ içinden)"""
from . import model, risks, run, weather

# belirlenimcilik
assert weather.synthetic("ankara", 3, 1) == weather.synthetic("ankara", 3, 1)
assert weather.synthetic("ankara", 3, 1) != weather.synthetic("ankara", 3, 2)
# fizik: ısıtıcısız, güneşsiz, kapalı hava: iç sıcaklık dışarıya tek yönlü yaklaşır, RH ve çiy noktası geçerli
w = {"T": [0.0] * 30, "Td": [-3.0] * 30, "rad": [0.0] * 30, "cloud": [1.0] * 30}
s = model.run(w, "pe1", t_set=-99, T0=15.0, ah0=model.ah_sat(12.0))
T = [x[0] for x in s]
assert all(a >= b - 1e-9 for a, b in zip(T, T[1:])) and T[-1] < T[0] - 3, (T[0], T[-1])
assert all(0 <= model.rh(x[0], x[1]) <= 100 and model.dew(x[0], x[1]) <= x[0] + 1e-6 for x in s[::30])
# yoğuşma: sıcak nemli iç hava soğuk örtüye değince su çöker
assert sum(x[3] for x in s) > 0
# termostat: ısıtıcı varken sıcaklık eşik civarında kalır
h = model.run({"T": [-5.0] * 30, "Td": [-8.0] * 30, "rad": [0.0] * 30, "cloud": [1.0] * 30}, "pe2", 10.0, 10.0)
assert min(x[0] for x in h) > 9.0
# uçtan uca: aynı tohum aynı sonuç
a, b = run.go("bafra", "pe1", 3, 3), run.go("bafra", "pe1", 3, 3)
assert a[1] == b[1]
assert risks.runs([False, True, True, True, False], 3) == [(1, 3)] and risks.runs([True, True, False], 3) == []
print("sim testleri geçti")
