"""Tek bölmeli sera iklimi, 1 dakikalık adım, zemin alanı başına (m²). Durum: iç sıcaklık T (°C), mutlak nem AH (g/m³).
shortcut: tüm katsayılar kaba tahmin, KALİBRE DEĞİL (plan Bölüm 7); sonuçlar mutlak değil göreli okunmalı, kabin verisiyle fit.py'de uydurulacak."""
import math

COVERS = {"pe1": 6.2, "pe2": 4.0, "pc": 3.5, "glass": 6.5, "cabin": 1.5}  # U, W/m²K (plan Bölüm 4; cabin = tahmin, kaynak yok)
P = dict(h=3.0, Ac=1.3, C=150e3, tau=0.7, hi=8.0, ach=0.5, q_heat=100.0, sky_dT=4.0)  # h: V/A m; C: etkin ısı kapasitesi J/m²K


def es_hpa(T):
    return 6.1094 * math.exp(17.625 * T / (T + 243.04))


def ah_sat(T):  # g/m³
    return es_hpa(T) * 216.74 / (273.15 + T)


def rh(T, ah):
    return max(0.0, min(100.0, 100 * ah / ah_sat(T)))


def dew(T, ah):  # çiy noktası, Magnus; AH'den buhar basıncı
    e = max(ah * (273.15 + T) / 216.74, 1e-3)
    g = math.log(e / 6.1094)
    return 243.04 * g / (17.625 - g)


def step(T, ah, o, cover="pe2", t_set=10.0, dt=60.0, p=P, heat=None, vent=0.0, fog=0.0, light=0.0):
    """o = dış koşul {T, Td, rad, cloud}. Dönüş: T, ah, ısıtıcı gücü (W/m²), yoğuşan su (g/m²)."""
    U = COVERS[cover] if isinstance(cover, str) else cover  # sayı verilirse doğrudan U (kalibrasyon için)
    sky = p["sky_dT"] * (1 - o["cloud"]) * (o["rad"] < 5)  # gece açık gökte örtü havadan soğuk
    To = o["T"] - sky
    tc = T - U / p["hi"] * (T - To)  # örtü iç yüzey sıcaklığı
    ao = ah_sat(o["Td"])
    q_h = p["q_heat"] * heat if heat is not None else (p["q_heat"] if T < t_set else 0.0)  # heat: ölçülü ısıtıcı oranı 0-1 (kalibrasyon); yoksa termostat
    flow = (p["ach"] + p.get("vent_ach", 20.0) * vent) * p["h"] / 3600  # m/s eşdeğeri (m³/m²/s)
    E = p.get("e_rad", 1e-5) * o["rad"] + 3e-4 + p.get("fog_g", 0.01) * fog  # terleme + sisleme g/m²/s
    ah_n = ah + dt * (E - flow * (ah - ao)) / p["h"]
    cond = 0.0
    if ah_n > ah_sat(tc):  # örtüde doygunluk aşılırsa fazlası 5 dk zaman sabitiyle yoğuşur
        cond = (ah_n - ah_sat(tc)) * p["h"] * min(1.0, dt / 300)
        ah_n -= cond / p["h"]
    q = p["tau"] * o["rad"] + p.get("q_light", 0.0) * light + q_h - U * p["Ac"] * (T - To) - 1.2 * 1005 * flow * (T - o["T"]) + 2450 * cond / dt  # W/m²
    return T + dt * q / p["C"], max(ah_n, 0.0), q_h, cond


def run(w, cover="pe2", t_set=10.0, T0=None, ah0=None):
    """w: saatlik dış hava {T, Td, rad, cloud} listeleri. Dakikalık simüle eder, saatlik+dakikalık iç seri döner."""
    n = len(w["T"])
    T, ah = (w["T"][0] + 8 if T0 is None else T0), (ah_sat(w["Td"][0]) if ah0 is None else ah0)
    out = []
    for i in range(n - 1):
        for m in range(60):
            f = m / 60
            o = {k: w[k][i] * (1 - f) + w[k][i + 1] * f for k in w}
            T, ah, qh, c = step(T, ah, o, cover, t_set)
            out.append((T, ah, qh, c))
    return out  # dakikalık (T, AH, ısıtıcı W/m², yoğuşma g/m²)
