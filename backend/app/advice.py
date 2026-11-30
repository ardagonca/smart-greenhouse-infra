"""VPD alarmı (hava fazla nemli, VPD < eşik) açıkken ekipman durumuna göre karar desteği önerileri. Hiçbir şeyi çalıştırmaz."""
import math

FOG_MIN = 5   # dk/saat: bu kadar sisleme "çalışıyor" sayılır
HEAT_MIN = 5  # dk/saat: bu kadar altı "ısıtma kapalı" sayılır


def es(t):
    """Doygun buhar basıncı, kPa (Tetens; public_data.rh_from ile aynı sabitler)."""
    return 0.6108 * math.exp(17.27 * t / (t + 237.3))


def heat_gain(t, dt=1.0):
    """Mutlak nem sabitken sıcaklığı dt artırmanın VPD etkisi: VPD = es(T) - e  =>  Δ = es(T+dt) - es(T)."""
    return es(t + dt) - es(t)


def advise(active, temp_c, runtime):
    """runtime: son saatte ekipman dakikaları {heat1, heat2, fog, mister_any, vent, fan1, fan2}. En fazla 2 öneri."""
    if not active:
        return []
    g = lambda *k: sum(runtime.get(x) or 0 for x in k)
    out = []
    fog = g("fog", "mister_any")
    if fog >= FOG_MIN:
        out.append(f"Sisleme son 1 saatte {fog:.0f} dk çalıştı: durdurulması önerilir")
    if g("heat1", "heat2") < HEAT_MIN and temp_c is not None:
        out.append(f"Isıtma kapalı: sıcaklığı 1 °C artırmak VPD'yi yaklaşık +{heat_gain(temp_c):.2f} kPa yükseltir")
    if len(out) < 2 and g("vent") < 1 and g("fan1", "fan2") < 1:
        out.append("Havalandırma ve fanlar kapalı: nemli havayı dışarı atmak için açılması önerilir")
    return out[:2]


def advice_now(active):
    """Verdify'ın canlı iç sıcaklığı ve son saatlik ekipman çalışma süreleriyle öneri listesi."""
    if not active:
        return []
    from app import public_data as pdata
    _, last, _ = pdata.runtime_last_hours(1)
    return advise(active, pdata.zones_now()["center"]["temp_c"], last)


if __name__ == "__main__":
    # 20 °C: es=2.339, 21 °C: es=2.486 -> +0.147 kPa; fiziksel doğrulama: RH sabit mutlak nemle VPD farkı
    assert abs(heat_gain(20) - 0.147) < 0.002
    t, vpd = 20.0, 0.5
    e = es(t) - vpd
    assert abs((es(t + 1) - e) - (vpd + heat_gain(t))) < 1e-9
    assert advise(False, 20, {}) == []
    a = advise(True, 20, {"fog": 12, "heat1": 0, "heat2": 0, "vent": 0})
    assert len(a) == 2 and "12 dk" in a[0] and "Isıtma kapalı" in a[1]
    assert advise(True, 20, {"heat1": 30}) == ["Havalandırma ve fanlar kapalı: nemli havayı dışarı atmak için açılması önerilir"]
    assert advise(True, 20, {"heat1": 30, "vent": 10}) == []
    print("advice OK")
