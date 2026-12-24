"""Nem alarmı açıkken ekipman durumuna göre karar desteği önerileri. Hiçbir şeyi çalıştırmaz."""
import math

ON_MIN = 5  # dk/saat: bunun altı "kapalı" sayılır


def es(t):
    """Doygun buhar basıncı, kPa (Tetens; public_data.rh_from ile aynı sabitler)."""
    return 0.6108 * math.exp(17.27 * t / (t + 237.3))


def heat_gain(t, dt=1.0):
    """Mutlak nem sabitken sıcaklığı dt artırmanın VPD etkisi: VPD = es(T) - e  =>  Δ = es(T+dt) - es(T)."""
    return es(t + dt) - es(t)


def advise(active, temp_c, runtime):
    """runtime: son saatte açık kalma dakikaları {heat, vent, screen}. En fazla 2 öneri."""
    if not active:
        return []
    out = []
    if runtime.get("heat", 0) < ON_MIN and temp_c is not None:
        out.append(f"Isıtma kapalı: sıcaklığı 1 °C artırmak VPD'yi yaklaşık +{heat_gain(temp_c):.2f} kPa yükseltir")
    if runtime.get("vent", 0) < ON_MIN:
        out.append("Havalandırma pencereleri kapalı: nemli havayı dışarı atmak için aralanması önerilir")
    if runtime.get("screen", 0) >= ON_MIN:
        out.append("Enerji perdesi kapalı: nem perde altında birikir, bir miktar aralanması önerilir")
    return out[:2]


if __name__ == "__main__":
    # 20 °C: es=2.339, 21 °C: es=2.486 -> +0.147 kPa
    assert abs(heat_gain(20) - 0.147) < 0.002
    assert advise(False, 20, {}) == []
    a = advise(True, 20, {"heat": 0, "vent": 0, "screen": 60})
    assert len(a) == 2 and "Isıtma kapalı" in a[0] and "pencereleri kapalı" in a[1]
    assert advise(True, 20, {"heat": 30, "vent": 60, "screen": 60})[0].startswith("Enerji perdesi")
    assert advise(True, 20, {"heat": 30, "vent": 60, "screen": 0}) == []
    print("advice OK")
