import asyncio
import datetime
import os

import asyncpg
from dotenv import load_dotenv

load_dotenv()

SCHEMA = (
    '''CREATE TABLE IF NOT EXISTS sensor_metrics (
        time TIMESTAMPTZ NOT NULL,
        sensor_id VARCHAR(50) NOT NULL,
        temperature DOUBLE PRECISION,
        humidity DOUBLE PRECISION,
        co2_ppm INTEGER,
        vpd DOUBLE PRECISION,
        dew_point DOUBLE PRECISION,
        leaf_wetness DOUBLE PRECISION,
        ai_risk_score DOUBLE PRECISION,
        is_high_risk BOOLEAN
    );''',
    # Aynı (sensor, saat) iki yazıcıdan kopya girmişti: en son eklenen kalır, sonra benzersizlik kuralı konur
    '''DELETE FROM sensor_metrics a USING sensor_metrics b
       WHERE a.sensor_id = b.sensor_id AND a.time = b.time AND a.ctid < b.ctid;''',
    'CREATE UNIQUE INDEX IF NOT EXISTS sensor_metrics_sensor_time_uq ON sensor_metrics (sensor_id, time);',
    # Tek kullanıcılı profil (giriş sistemi yok): id=1 satırı hep var
    '''CREATE TABLE IF NOT EXISTS user_profile (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        name VARCHAR(50) NOT NULL,
        email VARCHAR(120),
        role VARCHAR(30) NOT NULL DEFAULT 'Admin'
    );''',
    # Yaprak fotoğrafı sonuçları (form: dosya adı, çekim zamanı ve model sonucu tutulur); karar katmanı son güvenilir sonucu okur
    '''CREATE TABLE IF NOT EXISTS leaf_diagnosis (
        id BIGSERIAL PRIMARY KEY,
        time TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        filename VARCHAR(255),
        top_class VARCHAR(40) NOT NULL,
        confidence REAL NOT NULL,
        confident BOOLEAN NOT NULL,
        moist_prob REAL NOT NULL
    );''',
    # Alarm geçmişi: açılış/kapanış ve kullanıcı "gördüm" onayı
    '''CREATE TABLE IF NOT EXISTS alarm_events (
        id BIGSERIAL PRIMARY KEY,
        opened_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        closed_at TIMESTAMPTZ,
        priority VARCHAR(10) NOT NULL,
        min_pred_vpd REAL,
        acknowledged_at TIMESTAMPTZ
    );''',
    "INSERT INTO user_profile (id, name) VALUES (1, 'Arda') ON CONFLICT (id) DO NOTHING",
)
METRIC_COLS = (('temperature', float), ('humidity', float), ('co2_ppm', int), ('vpd', float), ('dew_point', float), ('leaf_wetness', float))


def _parse_date(s):
    try:
        return datetime.datetime.strptime(s, "%Y-%m-%d").date()
    except ValueError:
        return None


class Database:
    """asyncpg havuzu ve tüm sorgular. Bağlantı yoksa (pool=None) okuma metotları boş döner, API ayakta kalır."""

    def __init__(self, url):
        self.url = url
        self.pool = None

    @property
    def connected(self):
        return self.pool is not None

    async def connect(self):
        print("Connecting to database...")  # URL şifre içerir, log'a yazma
        for attempt in range(1, 6):  # Supabase geçici zaman aşımı verirse API ölmesin
            try:
                # Supabase session pooler'ın istemci sınırı düşük; varsayılan 10 bağlantı, yeniden başlatmada eski oturumlarla sınırı aşıyordu
                self.pool = await asyncpg.create_pool(self.url, timeout=60, min_size=1, max_size=5)  # yavaş ağda bağlantı 20 sn'yi aşabiliyor
                break
            except Exception as e:
                print(f"DB bağlantısı başarısız ({attempt}/5): {type(e).__name__}: {e}")  # asyncpg hata mesajı şifre içermez
                if attempt == 5:
                    # panelin çoğu Verdify'ın canlı verisini kullanır; çağıran dakikada bir yeniden dener
                    print("Veritabanı olmadan devam ediliyor; dakikada bir yeniden denenecek.")
                    return
                await asyncio.sleep(5)
        async with self.pool.acquire() as conn:
            for sql in SCHEMA:
                await conn.execute(sql)
        print("Tables initialized.")

    async def close(self):
        if self.pool:
            await self.pool.close()

    async def _fetch(self, sql, *args):
        if self.pool is None:
            return []
        async with self.pool.acquire() as conn:
            return await conn.fetch(sql, *args)

    async def _fetchrow(self, sql, *args):
        if self.pool is None:
            return None
        async with self.pool.acquire() as conn:
            return await conn.fetchrow(sql, *args)

    # ---------- Sensör ölçümleri ----------
    async def insert_metrics(self, data):
        """Hata yukarı fırlatılır: bağlantı hatasında köprü ölçümü diske alıp yeniden gönderir."""
        if self.pool is None:
            return
        t = data.get('timestamp')
        if isinstance(t, str):
            t = datetime.datetime.fromisoformat(t.replace('Z', '+00:00'))
        elif not t:
            t = datetime.datetime.now(datetime.timezone.utc)
        vals = [None if data.get(k) is None else f(data[k]) for k, f in METRIC_COLS]  # eksik ölçüm NULL kalır, 0 yazılmaz
        try:
            async with self.pool.acquire() as conn:
                await conn.execute('''
                    INSERT INTO sensor_metrics (time, sensor_id, temperature, humidity, co2_ppm, vpd, dew_point, leaf_wetness)
                    VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
                    ON CONFLICT (sensor_id, time) DO NOTHING''', t, data.get('sensor_id', 'UNKNOWN'), *vals)
        except Exception as e:
            print(f"DB Insert Error: {e}")
            raise

    async def historical(self, hours=24):
        """Saatlik ortalamalar (grafikler için)."""
        rows = await self._fetch('''
            SELECT date_trunc('hour', time) AS bucket, AVG(temperature) AS t, AVG(humidity) AS h, AVG(vpd) AS v, MAX(ai_risk_score) AS r
            FROM sensor_metrics WHERE time > NOW() - make_interval(hours => $1)
            GROUP BY bucket ORDER BY bucket''', int(hours))
        return [{"time": r["bucket"].isoformat(), "temp": r["t"], "hum": r["h"], "vpd": r["v"], "risk": r["r"]} for r in rows]

    async def latest(self):
        r = await self._fetchrow("SELECT * FROM sensor_metrics ORDER BY time DESC LIMIT 1")
        return dict(r) if r else None

    async def latest_outdoor_weather(self):
        r = await self._fetchrow("SELECT * FROM outdoor_weather_data ORDER BY time DESC LIMIT 1")
        return dict(r) if r else None

    async def daily_average(self, date_str):
        """YYYY-MM-DD günü ortalamaları; gün, seranın yerel saatine göre. Veri yoksa None."""
        d = _parse_date(date_str)
        if d is None:
            return None
        r = await self._fetchrow('''
            SELECT AVG(temperature) AS temperature, AVG(humidity) AS humidity, AVG(co2_ppm) AS co2_ppm, AVG(vpd) AS vpd,
                   MAX(ai_risk_score) AS ai_risk_score, BOOL_OR(is_high_risk) AS is_high_risk
            FROM sensor_metrics WHERE DATE(time AT TIME ZONE 'America/Denver') = $1::DATE''', d)
        return dict(r) if r and r['temperature'] is not None else None

    async def daily_trends(self, date_str):
        """YYYY-MM-DD gününün ölçümleri (yerel saat)."""
        d = _parse_date(date_str)
        if d is None:
            return []
        rows = await self._fetch('''
            SELECT time AT TIME ZONE 'America/Denver' AS time, temperature, humidity, vpd
            FROM sensor_metrics WHERE DATE(time AT TIME ZONE 'America/Denver') = $1::DATE ORDER BY time''', d)
        rnd = lambda v, n: round(v, n) if v else None
        return [{"time": r["time"].strftime("%H:%M"), "temperature": rnd(r["temperature"], 1),
                 "humidity": rnd(r["humidity"], 1), "vpd": rnd(r["vpd"], 2)} for r in rows]

    # ---------- Yaprak sonuçları ----------
    async def insert_leaf(self, filename, r):
        if self.pool is None:
            return
        try:
            async with self.pool.acquire() as conn:
                await conn.execute("INSERT INTO leaf_diagnosis (filename, top_class, confidence, confident, moist_prob) VALUES ($1, $2, $3, $4, $5)",
                                   (filename or "")[:255], r["top3"][0]["class"], r["confidence"], r["confident"], r["moist_prob"])
        except Exception as e:
            print(f"Leaf insert error: {e}")

    async def list_leaf(self, limit=50):
        """Son yaprak kontrolleri (yeniden eskiye)."""
        rows = await self._fetch("SELECT time, top_class, confidence, confident, moist_prob FROM leaf_diagnosis ORDER BY time DESC LIMIT $1", limit)
        return [dict(r) for r in rows]

    async def latest_leaf(self):
        """Son güvenilir ("emin değilim" olmayan) yaprak sonucu; yoksa boş kayıt. Önceliği yalnız bu yükseltebilir."""
        r = await self._fetchrow("SELECT time, moist_prob FROM leaf_diagnosis WHERE confident ORDER BY time DESC LIMIT 1")
        return {"time": r["time"], "moist_prob": r["moist_prob"]} if r else {"time": None, "moist_prob": None}

    # ---------- Alarm olayları ----------
    async def sync_alarm(self, active, priority, pred_vpd):
        """Alarm durumunu olaylara yansıtır: yoksa aç, açıkken öncelik yükselt/min VPD güncelle, bitince kapat."""
        if self.pool is None:
            return
        async with self.pool.acquire() as conn:
            async with conn.transaction():
                row = await conn.fetchrow("SELECT id FROM alarm_events WHERE closed_at IS NULL ORDER BY id DESC LIMIT 1")
                if not active:
                    if row:
                        await conn.execute("UPDATE alarm_events SET closed_at = NOW() WHERE id = $1", row["id"])
                elif row:  # öncelik yalnız yükselir (yaprak sonucu eskiyince olay "normal"e düşmesin)
                    await conn.execute("UPDATE alarm_events SET priority = CASE WHEN priority = 'high' THEN 'high' ELSE $2::varchar END, "
                                       "min_pred_vpd = LEAST(min_pred_vpd, $3) WHERE id = $1", row["id"], priority, pred_vpd)
                else:
                    await conn.execute("INSERT INTO alarm_events (priority, min_pred_vpd) VALUES ($1, $2)", priority, pred_vpd)

    async def list_alarms(self, limit=20):
        rows = await self._fetch("SELECT id, opened_at, closed_at, priority, min_pred_vpd, acknowledged_at FROM alarm_events "
                                 "ORDER BY id DESC LIMIT $1", limit)
        return [dict(r) for r in rows]

    async def ack_alarm(self, alarm_id):
        """True: onaylandı (ya da zaten onaylıydı); False: kayıt yok / veritabanı yok."""
        r = await self._fetchrow("UPDATE alarm_events SET acknowledged_at = COALESCE(acknowledged_at, NOW()) WHERE id = $1 RETURNING id", alarm_id)
        return r is not None

    # ---------- Profil ----------
    async def get_profile(self):
        r = await self._fetchrow("SELECT name, email, role FROM user_profile WHERE id = 1")
        return dict(r) if r else None

    async def update_profile(self, name, email):
        r = await self._fetchrow("UPDATE user_profile SET name = $1, email = $2 WHERE id = 1 RETURNING name, email, role", name, email)
        return dict(r) if r else None


database = Database(os.getenv("DB_URL", "postgresql://admin:secret@timescaledb:5432/greenhousedb"))
