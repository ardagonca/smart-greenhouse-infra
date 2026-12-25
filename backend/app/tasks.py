"""API ile birlikte çalışan arka plan döngüleri: veritabanı yeniden bağlanma ve alarm kaydı."""
import asyncio

from app import notify


class Scheduler:
    ALARM_EVERY = 300  # sn

    def __init__(self, db, alarms):
        self.db, self.alarms = db, alarms
        self._tasks = []

    def start(self):
        self._tasks = [asyncio.create_task(c) for c in (self._db_retry(), self._alarm())]

    def stop(self):
        for t in self._tasks:
            t.cancel()

    async def _db_retry(self):
        """Açılışta veritabanına ulaşılamadıysa dakikada bir yeniden dener."""
        while not self.db.connected:
            await asyncio.sleep(60)
            try:
                await self.db.connect()
            except Exception as e:
                print(f"db retry: {type(e).__name__}")

    async def _alarm(self):
        """Alarm geçişlerini arayüzden bağımsız kaydeder (alarm_events) ve bildirir."""
        await asyncio.sleep(30)
        while True:
            try:
                await self.alarms.sync()
                if notify.enabled:
                    await self.alarms.notify()
            except Exception as e:
                print(f"alarm_loop: {e}")
            await asyncio.sleep(self.ALARM_EVERY)
