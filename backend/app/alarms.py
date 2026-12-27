"""Karar katmanı: VPD tahmini + son yaprak sonucu -> alarm önceliği, öneriler ve alarm olayı kaydı."""
import asyncio
import json
import os
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

from app import notify
from app.advice import advise
from app.lettuce import TZ
from app.ml.forecast import alarm_series, blocks

NOTIFIED = os.path.join(os.path.dirname(os.path.dirname(__file__)), "data", "last_notified.json")  # API yeniden başlayınca aynı alarm tekrar gönderilmesin
LEAF_TTL_H, LEAF_MOIST_MIN = 24, 0.5


def alarm_priority(alarm, leaf, now):
    """Karar düzeyinde birleştirme (form, 11. bölüm): iklim alarmı açıkken son 24 saatteki güvenilir yaprak sonucu
    neme bağlı hastalığı >= 0,5 olasılıkla gösteriyorsa öncelik yükselir. Alarm kararı her zaman iklim kuralındadır."""
    if not alarm:
        return "none"
    fresh = leaf["time"] is not None and (now - leaf["time"]).total_seconds() <= LEAF_TTL_H * 3600
    return "high" if fresh and leaf["moist_prob"] >= LEAF_MOIST_MIN else "normal"


def alarm_text(a, tips, recorded):
    t = a["opened_at"] if isinstance(a["opened_at"], datetime) else datetime.fromisoformat(a["opened_at"])
    vpd = f"{a['min_pred_vpd']:.2f}".replace(".", ",")
    return "\n".join([
        "Nem alarmı" + (" (yüksek öncelik: yaprakta neme bağlı hastalık belirtisi)" if a["priority"] == "high" else ""),
        *(["GEÇMİŞ KAYIT, gerçek alarm değil"] if recorded else []),
        f"Açılış: {t.astimezone(ZoneInfo(TZ)):%d.%m.%Y %H:%M} (sera saati)",
        f"6 saatlik VPD tahmini en düşük {vpd} kPa",
        *(f"Öneri: {x}" for x in tips)])


class AlarmService:
    HISTORY_H = 14 * 24

    def __init__(self, db, forecaster, source):
        self.db, self.forecaster, self.source = db, forecaster, source
        self._acked = {}  # shortcut: kayıt oynatılırken "gördüm" onayı yalnız bellekte; canlı kaynak bağlanırsa alarm_events kullanılır

    def _predict(self, end_date):
        return self.forecaster.predict(self.source.window(end_date))

    async def forecast(self, end_date=None):
        try:
            return {"status": "success", **await asyncio.to_thread(self._predict, end_date)}
        except Exception as e:
            return {"status": "error", "message": str(e)}

    def advice(self, active):
        """Son bir saatin ekipman durumu ve iç sıcaklıkla öneri listesi."""
        if not active:
            return []
        return advise(active, self.source.scada()["facility"]["temperature_c"], self.source.runtime_last_hours(1))

    async def today(self):
        """Bugünkü tahmin + yaprak önceliği + öneriler (Overview kartları)."""
        r = await self.forecast()
        if r["status"] != "success":
            return r
        leaf = await self.db.latest_leaf()
        r["priority"] = alarm_priority(r["alarm_active"], leaf, datetime.now(timezone.utc))
        r["leaf_moist_prob"] = leaf["moist_prob"]
        r["advice"] = await asyncio.to_thread(self.advice, r["alarm_active"])
        return r

    async def sync(self):
        """Alarm geçişini olaylara yazar; veri hatasında olaya dokunmaz. Geçmiş kayıt oynatılırken yazılmaz: gerçek alarm değildir."""
        if self.source.recorded:
            return
        r = await self.forecast()
        if r["status"] == "success":
            pr = alarm_priority(r["alarm_active"], await self.db.latest_leaf(), datetime.now(timezone.utc))
            await self.db.sync_alarm(r["alarm_active"], pr, r["predicted_vpd_6h"])

    async def notify(self, send=notify.send, path=NOTIFIED):
        """Yeni açılan ya da önceliği yükselen alarmı bir kez bildirir; gönderilemezse sonraki turda yeniden dener.
        shortcut: alarm olaylarını okur; canlı kaynakta veritabanı yokken bildirim gitmez, sistem veritabanısız çalışacaksa ele alınmalı."""
        a = next(iter(await self.list(1)), None)
        if not a or a["closed_at"] or a["acknowledged_at"]:
            return False
        try:
            with open(path) as f:
                last = json.load(f)
        except (FileNotFoundError, ValueError):
            last = {}
        if last.get("id") == a["id"] and (last["priority"] == "high" or a["priority"] != "high"):
            return False
        tips = await asyncio.to_thread(self.advice, True)
        if not await asyncio.to_thread(send, alarm_text(a, tips, self.source.recorded)):
            return False
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "w") as f:
            json.dump({"id": a["id"], "priority": a["priority"]}, f)
        return True

    def _replayed(self, leaf, date=None):
        """Oynatılan kaydın son 14 günündeki alarmlar, yeniden eskiye (alarm_events ile aynı biçim).
        date: yalnız o güne değen alarmlar; gece yarısını aşan alarmın kapanışı görünsün diye ertesi günle birlikte hesaplanır."""
        end = str(datetime.fromisoformat(date).date() + timedelta(days=1)) if date else None
        times, preds = self.forecaster.series(self.source.window(end, self.HISTORY_H))
        out = []
        for s, e in blocks(alarm_series(preds, times)):
            if date and not str(times[s].date()) <= date <= str(times[e].date()):
                continue
            is_open = e == len(times) - 1
            i = int(times[s].timestamp() // 3600)
            out.append({"id": i, "opened_at": times[s].isoformat(), "closed_at": None if is_open else times[e + 1].isoformat(),
                        "priority": alarm_priority(True, leaf, datetime.now(timezone.utc)) if is_open and not date else "normal",
                        "min_pred_vpd": round(float(preds[s:e + 1].min()), 3), "acknowledged_at": self._acked.get(i)})
        return out[::-1]

    async def list(self, limit, date=None):
        if not self.source.recorded:  # shortcut: canlı kaynakta date yok sayılır; canlı kaynak bağlanırsa list_alarms'a tarih süzgeci ekle
            return await self.db.list_alarms(limit)
        return (await asyncio.to_thread(self._replayed, await self.db.latest_leaf(), date))[:limit]

    async def ack(self, alarm_id, date=None):
        if not self.source.recorded:
            return await self.db.ack_alarm(alarm_id)
        found = any(a["id"] == alarm_id for a in await self.list(200, date))
        if found:
            self._acked.setdefault(alarm_id, datetime.now(timezone.utc).isoformat())
        return found


if __name__ == "__main__":
    t = datetime(2026, 1, 1, tzinfo=timezone.utc)
    leaf = {"time": t, "moist_prob": 0.8}
    assert alarm_priority(False, leaf, t) == "none"
    assert alarm_priority(True, leaf, t + timedelta(hours=23)) == "high"
    assert alarm_priority(True, leaf, t + timedelta(hours=25)) == "normal"  # bayat yaprak sonucu
    assert alarm_priority(True, {"time": t, "moist_prob": 0.3}, t) == "normal"
    assert alarm_priority(True, {"time": None, "moist_prob": None}, t) == "normal"

    from types import SimpleNamespace
    from app.lettuce import lettuce
    from app.ml.forecast import forecaster

    async def none():
        return {"time": None, "moist_prob": None}

    async def replay():  # db yalnız yaprak sonucunu verir: sync/list/ack alarm_events'e dokunursa AttributeError
        a = AlarmService(SimpleNamespace(latest_leaf=none), forecaster, lettuce)
        assert (await a.today())["status"] == "success"
        await a.sync()
        ev = await a.list(200)
        assert ev and len({e["id"] for e in ev}) == len(ev) and all(e["closed_at"] is None or e["closed_at"] > e["opened_at"] for e in ev)
        assert await a.ack(ev[-1]["id"]) and not await a.ack(-1)
        assert (await a.list(200))[-1]["acknowledged_at"]
        for x in ev:  # gün gün istenen liste, 14 günlük listeyle aynı alarmları vermeli
            if x["closed_at"] and x is not ev[-1]:
                day = await a.list(200, x["opened_at"][:10])
                assert x["id"] in [d["id"] for d in day] and all(d["opened_at"][:10] <= x["opened_at"][:10] for d in day)
        assert ev[-1]["id"] not in [d["id"] for d in await a.list(200, lettuce.info()["last_day"])]
        print(len(ev), "alarm / 14 gün;", ev[0])

    async def notifications(path):
        a = AlarmService(None, forecaster, lettuce)
        ev = {"id": 1, "opened_at": "2022-02-17T20:00:00+01:00", "closed_at": None, "priority": "normal", "min_pred_vpd": 0.12, "acknowledged_at": None}
        sent = []

        async def one(_):
            return [ev]
        a.list = one
        ok = lambda t: sent.append(t) or True
        assert not await a.notify(lambda t: False, path)  # gönderilemedi: işaretlenmez
        assert await a.notify(ok, path) and not await a.notify(ok, path), "aynı alarm bir kez"
        assert "GEÇMİŞ KAYIT" in sent[0] and "17.02.2022 20:00" in sent[0] and "0,12" in sent[0]
        ev["priority"] = "high"
        assert await a.notify(ok, path) and not await a.notify(ok, path), "öncelik yükselince bir kez daha"
        ev["priority"] = "normal"
        assert not await a.notify(ok, path)
        ev.update(id=2, acknowledged_at="x")
        assert not await a.notify(ok, path), "görülen alarm gönderilmez"
        ev.update(acknowledged_at=None, closed_at="x")
        assert not await a.notify(ok, path)
        print(sent[0])

    asyncio.run(replay())
    import tempfile
    with tempfile.TemporaryDirectory() as tmp:
        asyncio.run(notifications(os.path.join(tmp, "d", "n.json")))
    print("OK")
