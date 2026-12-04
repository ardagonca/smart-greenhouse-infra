"""API ile birlikte çalışan arka plan döngüleri: veritabanı yeniden bağlanma, önbellek ısıtma, alarm kaydı, model yenileme."""
import asyncio
import os
import subprocess
import sys
import time

BACKEND_DIR = os.path.join(os.path.dirname(__file__), "..")
EVAL_JSON = os.path.join(os.path.dirname(__file__), "ml", "eval_results.json")


class Scheduler:
    ALARM_EVERY = 300  # sn
    RETRAIN_DAYS = 7  # tahmin modeli bu kadar günden eskiyse kendiliğinden yeniden eğitilir
    IDLE_AFTER = 300  # sn: arayüzden bu kadar istek gelmezse Verdify'ı boşuna yorma

    def __init__(self, db, verdify, alarms, forecaster):
        self.db, self.verdify, self.alarms, self.forecaster = db, verdify, alarms, forecaster
        self.last_hit = time.time()
        self._tasks = []

    def touch(self):
        self.last_hit = time.time()

    def start(self):
        self._tasks = [asyncio.create_task(c) for c in (self._db_retry(), self._warm(), self._alarm(), self._retrain())]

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

    async def _warm(self):
        """Önbelleği (panel TTL 30 sn, arşiv CSV 10 dk) arka planda sıcak tut; kullanıcı isteği soğuk indirmeyi beklemesin."""
        v = self.verdify
        while True:
            if time.time() - self.last_hit <= self.IDLE_AFTER:
                for fn in (v.latest_conditions, v.weather_latest, v.monitoring_charts, v.dew_trend, v.kpi_24h,
                           v.equipment_hours, v.crop_stress):
                    try:
                        await asyncio.to_thread(fn)
                    except Exception as e:
                        print(f"warm {fn.__name__}: {e}")
            await asyncio.sleep(25)

    async def _alarm(self):
        """Alarm geçişlerini arayüzden bağımsız kaydeder (alarm_events)."""
        await asyncio.sleep(30)
        while True:
            try:
                await self.alarms.sync()
            except Exception as e:
                print(f"alarm_loop: {e}")
            await asyncio.sleep(self.ALARM_EVERY)

    async def _retrain(self):
        """VPD tahmin modelini yaşına göre kendi kendine yeniler. Hata olursa eski model kalır."""
        await asyncio.sleep(60)  # açılış yükü bitsin
        max_age = self.RETRAIN_DAYS * 86400
        while True:
            try:
                if self.forecaster.age_seconds() > max_age:
                    await asyncio.to_thread(self.forecaster.train)
                if not os.path.exists(EVAL_JSON) or time.time() - os.path.getmtime(EVAL_JSON) > max_age:
                    # ayrı süreç: dakikalarca süren torch eğitimi API'yi kilitlemesin
                    await asyncio.to_thread(subprocess.run, [sys.executable, "eval_models.py"], check=True, timeout=3600,
                                            cwd=BACKEND_DIR, capture_output=True)
            except Exception as e:
                print(f"retrain: {e}")
            await asyncio.sleep(3600)
