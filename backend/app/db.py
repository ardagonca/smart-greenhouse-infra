import asyncio
import asyncpg
import os
import datetime
from dotenv import load_dotenv

load_dotenv()

DB_URL = os.getenv("DB_URL", "postgresql://admin:secret@timescaledb:5432/greenhousedb")
pool = None

async def init_db():
    global pool
    print("Connecting to database...")  # URL şifre içerir, log'a yazma
    for attempt in range(1, 6):  # Supabase geçici zaman aşımı verirse API ölmesin
        try:
            # Supabase session pooler'ın istemci sınırı düşük; varsayılan 10 bağlantı, yeniden başlatmada eski oturumlarla sınırı aşıyordu
            pool = await asyncpg.create_pool(DB_URL, timeout=60, min_size=1, max_size=5)  # yavaş ağda bağlantı 20 sn'yi aşabiliyor
            break
        except Exception as e:
            print(f"DB bağlantısı başarısız ({attempt}/5): {type(e).__name__}: {e}")  # asyncpg hata mesajı şifre içermez
            if attempt == 5:
                # API ayakta kalsın: panelin çoğu Verdify'ın canlı verisini kullanır; pool=None olan fonksiyonlar boş döner
                print("Veritabanı olmadan devam ediliyor; dakikada bir yeniden denenecek.")
                return
            await asyncio.sleep(5)

    async with pool.acquire() as conn:
        # Create table with Roadmap Phase 3.2 Schema + AI results
        await conn.execute('''
            CREATE TABLE IF NOT EXISTS sensor_metrics (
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
            );
        ''')
        # Aynı (sensor, saat) iki yazıcıdan kopya girmişti: en son eklenen kalır, sonra benzersizlik kuralı konur
        await conn.execute('''
            DELETE FROM sensor_metrics a USING sensor_metrics b
            WHERE a.sensor_id = b.sensor_id AND a.time = b.time AND a.ctid < b.ctid;
        ''')
        await conn.execute('CREATE UNIQUE INDEX IF NOT EXISTS sensor_metrics_sensor_time_uq ON sensor_metrics (sensor_id, time);')
        # Tek kullanıcılı profil (giriş sistemi yok): id=1 satırı hep var
        await conn.execute('''
            CREATE TABLE IF NOT EXISTS user_profile (
                id INTEGER PRIMARY KEY CHECK (id = 1),
                name VARCHAR(50) NOT NULL,
                email VARCHAR(120),
                role VARCHAR(30) NOT NULL DEFAULT 'Admin'
            );
        ''')
        # Yaprak fotoğrafı sonuçları (form: dosya adı, çekim zamanı ve model sonucu tutulur); karar katmanı son güvenilir sonucu okur
        await conn.execute('''
            CREATE TABLE IF NOT EXISTS leaf_diagnosis (
                id BIGSERIAL PRIMARY KEY,
                time TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                filename VARCHAR(255),
                top_class VARCHAR(40) NOT NULL,
                confidence REAL NOT NULL,
                confident BOOLEAN NOT NULL,
                moist_prob REAL NOT NULL
            );
        ''')
        # Alarm geçmişi: açılış/kapanış ve kullanıcı "gördüm" onayı
        await conn.execute('''
            CREATE TABLE IF NOT EXISTS alarm_events (
                id BIGSERIAL PRIMARY KEY,
                opened_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                closed_at TIMESTAMPTZ,
                priority VARCHAR(10) NOT NULL,
                min_pred_vpd REAL,
                acknowledged_at TIMESTAMPTZ
            );
        ''')
        await conn.execute("INSERT INTO user_profile (id, name) VALUES (1, 'Arda') ON CONFLICT (id) DO NOTHING")
        print("Table sensor_metrics initialized.")

async def close_db():
    global pool
    if pool:
        await pool.close()

async def insert_metrics(data_dict: dict, ai_risk_score: float = None, is_high_risk: bool = None):
    if pool is None:
        return
        
    try:
        # Parsing timestamp if string
        time_val = data_dict.get('timestamp')
        if isinstance(time_val, str):
            time_val = datetime.datetime.fromisoformat(time_val.replace('Z', '+00:00'))
        elif not time_val:
            time_val = datetime.datetime.now(datetime.timezone.utc)
            
        async with pool.acquire() as conn:
            await conn.execute('''
                INSERT INTO sensor_metrics (time, sensor_id, temperature, humidity, co2_ppm, vpd, dew_point, leaf_wetness, ai_risk_score, is_high_risk)
                VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
            ON CONFLICT (sensor_id, time) DO NOTHING
            ''',
            time_val,
            data_dict.get('sensor_id', 'UNKNOWN'),
            *(None if data_dict.get(k) is None else f(data_dict[k])  # eksik ölçüm NULL kalır, 0 yazılmaz
              for k, f in (('temperature', float), ('humidity', float), ('co2_ppm', int), ('vpd', float),
                           ('dew_point', float), ('leaf_wetness', float))),
            ai_risk_score, 
            is_high_risk)
    except Exception as e:
        print(f"DB Insert Error: {e}")
        raise  # çağıran karar versin: bağlantı hatasında köprü ölçümü diske alıp yeniden gönderir

async def get_historical_data(hours: int = 24):
    """
    Fetches aggregated historical data for the frontend charts.
    """
    if pool is None:
        return []
    
    query = f'''
        SELECT 
            date_trunc('hour', time) AS bucket,
            AVG(temperature) as avg_temp,
            AVG(humidity) as avg_hum,
            AVG(vpd) as avg_vpd,
            MAX(ai_risk_score) as max_risk
        FROM sensor_metrics
        WHERE time > NOW() - INTERVAL '{hours} hours'
        GROUP BY bucket
        ORDER BY bucket ASC;
    '''
    
    async with pool.acquire() as conn:
        records = await conn.fetch(query)
        
    return [
        {
            "time": r["bucket"].isoformat(),
            "temp": r["avg_temp"],
            "hum": r["avg_hum"],
            "vpd": r["avg_vpd"],
            "risk": r["max_risk"]
        }
        for r in records
    ]

async def get_latest_data():
    """
    Fetches the single latest row from the database.
    """
    if pool is None:
        return None
    
    query = '''
        SELECT *
        FROM sensor_metrics
        ORDER BY time DESC
        LIMIT 1;
    '''
    
    async with pool.acquire() as conn:
        record = await conn.fetchrow(query)
        
    if record:
        return dict(record)
    return None

async def get_latest_outdoor_weather():
    if pool is None:
        return None
        
    query = '''
        SELECT *
        FROM outdoor_weather_data
        ORDER BY time DESC
        LIMIT 1;
    '''
    
    async with pool.acquire() as conn:
        record = await conn.fetchrow(query)
        
    if record:
        return dict(record)
    return None

async def get_daily_average(date_str: str):
    """
    Fetches the daily average metrics for a specific YYYY-MM-DD date.
    """
    if pool is None:
        return None
        
    query = '''
        SELECT 
            AVG(temperature) as temperature,
            AVG(humidity) as humidity,
            AVG(co2_ppm) as co2_ppm,
            AVG(vpd) as vpd,
            MAX(ai_risk_score) as ai_risk_score,
            BOOL_OR(is_high_risk) as is_high_risk
        FROM sensor_metrics
        WHERE DATE(time AT TIME ZONE 'America/Denver') = $1::DATE;  -- gün, seranın yerel saatine göre
    '''
    
    try:
        parsed_date = datetime.datetime.strptime(date_str, "%Y-%m-%d").date()
    except ValueError:
        return None

    async with pool.acquire() as conn:
        record = await conn.fetchrow(query, parsed_date)
        
    if record and record['temperature'] is not None: # check if any data was found
        return dict(record)
    return None

async def get_daily_trends(date_str: str):
    """
    Fetches the hourly metrics for a specific YYYY-MM-DD date.
    """
    if pool is None:
        return []
        
    try:
        parsed_date = datetime.datetime.strptime(date_str, "%Y-%m-%d").date()
    except ValueError:
        return []

    query = '''
        SELECT 
            time AT TIME ZONE 'America/Denver' as time,
            temperature,
            humidity,
            vpd
        FROM sensor_metrics
        WHERE DATE(time AT TIME ZONE 'America/Denver') = $1::DATE
        ORDER BY time ASC;
    '''
    
    async with pool.acquire() as conn:
        records = await conn.fetch(query, parsed_date)
        
    return [
        {
            "time": r["time"].strftime("%H:%M"),
            "temperature": round(r["temperature"], 1) if r["temperature"] else None,
            "humidity": round(r["humidity"], 1) if r["humidity"] else None,
            "vpd": round(r["vpd"], 2) if r["vpd"] else None
        }
        for r in records
    ]


async def insert_leaf(filename, r):
    if pool is None:
        return
    try:
        async with pool.acquire() as conn:
            await conn.execute("INSERT INTO leaf_diagnosis (filename, top_class, confidence, confident, moist_prob) VALUES ($1, $2, $3, $4, $5)",
                               (filename or "")[:255], r["top3"][0]["class"], r["confidence"], r["confident"], r["moist_prob"])
    except Exception as e:
        print(f"Leaf insert error: {e}")


async def list_leaf(limit=50):
    """Son yaprak kontrolleri (yeniden eskiye); veritabanı yoksa boş."""
    if pool is None:
        return []
    async with pool.acquire() as conn:
        rows = await conn.fetch("SELECT time, top_class, confidence, confident, moist_prob FROM leaf_diagnosis ORDER BY time DESC LIMIT $1", limit)
    return [dict(r) for r in rows]


async def get_latest_leaf():
    """Son güvenilir ("emin değilim" olmayan) yaprak sonucu; yoksa boş kayıt. Önceliği yalnız bu yükseltebilir."""
    if pool is not None:
        async with pool.acquire() as conn:
            r = await conn.fetchrow("SELECT time, moist_prob FROM leaf_diagnosis WHERE confident ORDER BY time DESC LIMIT 1")
        if r:
            return {"time": r["time"], "moist_prob": r["moist_prob"]}
    return {"time": None, "moist_prob": None}


async def sync_alarm(active, priority, pred_vpd):
    """Alarm durumunu olaylara yansıtır: yoksa aç, açıkken öncelik yükselt/min VPD güncelle, bitince kapat."""
    if pool is None:
        return
    async with pool.acquire() as conn:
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


async def list_alarms(limit=20):
    if pool is None:
        return []
    async with pool.acquire() as conn:
        rows = await conn.fetch("SELECT id, opened_at, closed_at, priority, min_pred_vpd, acknowledged_at FROM alarm_events "
                                "ORDER BY id DESC LIMIT $1", limit)
    return [dict(r) for r in rows]


async def ack_alarm(alarm_id):
    """True: onaylandı (ya da zaten onaylıydı); False: kayıt yok / veritabanı yok."""
    if pool is None:
        return False
    async with pool.acquire() as conn:
        r = await conn.fetchrow("UPDATE alarm_events SET acknowledged_at = COALESCE(acknowledged_at, NOW()) WHERE id = $1 RETURNING id", alarm_id)
    return r is not None


async def get_profile():
    if pool is None:
        return None
    async with pool.acquire() as conn:
        r = await conn.fetchrow("SELECT name, email, role FROM user_profile WHERE id = 1")
    return dict(r) if r else None

async def update_profile(name: str, email):
    async with pool.acquire() as conn:
        r = await conn.fetchrow("UPDATE user_profile SET name = $1, email = $2 WHERE id = 1 RETURNING name, email, role", name, email)
    return dict(r)
