"""Karar katmanı: VPD tahmini + son yaprak sonucu -> alarm önceliği, öneriler ve alarm olayı kaydı."""
import asyncio
from datetime import datetime, timedelta, timezone

from app.advice import advise

LEAF_TTL_H, LEAF_MOIST_MIN = 24, 0.5


def alarm_priority(alarm, leaf, now):
    """Karar düzeyinde birleştirme (form, 11. bölüm): iklim alarmı açıkken son 24 saatteki güvenilir yaprak sonucu
    neme bağlı hastalığı >= 0,5 olasılıkla gösteriyorsa öncelik yükselir. Alarm kararı her zaman iklim kuralındadır."""
    if not alarm:
        return "none"
    fresh = leaf["time"] is not None and (now - leaf["time"]).total_seconds() <= LEAF_TTL_H * 3600
    return "high" if fresh and leaf["moist_prob"] >= LEAF_MOIST_MIN else "normal"


class AlarmService:
    def __init__(self, db, forecaster, verdify):
        self.db, self.forecaster, self.verdify = db, forecaster, verdify

    async def forecast(self, end_date=None):
        try:
            return {"status": "success", **await asyncio.to_thread(self.forecaster.predict, end_date)}
        except Exception as e:
            return {"status": "error", "message": str(e)}

    def advice(self, active):
        """Verdify'ın canlı iç sıcaklığı ve son saatlik ekipman çalışma süreleriyle öneri listesi."""
        if not active:
            return []
        _, last, _ = self.verdify.runtime_last_hours(1)
        return advise(active, self.verdify.zones_now()["center"]["temp_c"], last)

    async def today(self):
        """Bugünkü tahmin + yaprak önceliği + öneriler (Overview kartları)."""
        r = await self.forecast()
        if r["status"] != "success":
            return r
        leaf = await self.db.latest_leaf()
        r["priority"] = alarm_priority(r["alarm_active"], leaf, datetime.now(timezone.utc))
        r["leaf_moist_prob"] = leaf["moist_prob"]
        try:
            r["advice"] = await asyncio.to_thread(self.advice, r["alarm_active"])
        except Exception as e:  # Verdify erişilemezse tahmin yanıtı yine de dönsün
            print(f"advice: {e}")
            r["advice"] = []
        return r

    async def sync(self):
        """Alarm geçişini olaylara yazar; veri hatasında olaya dokunmaz."""
        r = await self.forecast()
        if r["status"] == "success":
            pr = alarm_priority(r["alarm_active"], await self.db.latest_leaf(), datetime.now(timezone.utc))
            await self.db.sync_alarm(r["alarm_active"], pr, r["predicted_vpd_6h"])


if __name__ == "__main__":
    t = datetime(2026, 1, 1, tzinfo=timezone.utc)
    leaf = {"time": t, "moist_prob": 0.8}
    assert alarm_priority(False, leaf, t) == "none"
    assert alarm_priority(True, leaf, t + timedelta(hours=23)) == "high"
    assert alarm_priority(True, leaf, t + timedelta(hours=25)) == "normal"  # bayat yaprak sonucu
    assert alarm_priority(True, {"time": t, "moist_prob": 0.3}, t) == "normal"
    assert alarm_priority(True, {"time": None, "moist_prob": None}, t) == "normal"
    print("OK")
