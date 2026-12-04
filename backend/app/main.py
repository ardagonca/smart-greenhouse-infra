import asyncio
import json
import os
from contextlib import asynccontextmanager

from fastapi import FastAPI, File, UploadFile, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from app.alarms import AlarmService
from app.db import database as db
from app.ml.forecast import forecaster
from app.public_data import verdify
from app.tasks import Scheduler
from app.vision import leaf_diagnoser

ML_DIR = os.path.join(os.path.dirname(__file__), "ml")
MAX_UPLOAD = 5_000_000


class ConnectionManager:
    """Canlı sensör yayını için açık WebSocket istemcileri."""

    def __init__(self):
        self.clients = set()

    async def connect(self, ws: WebSocket):
        await ws.accept()
        self.clients.add(ws)

    def disconnect(self, ws: WebSocket):
        self.clients.discard(ws)

    async def broadcast(self, message: dict):
        text = json.dumps(message)
        for ws in list(self.clients):
            try:
                await ws.send_text(text)
            except Exception:
                self.clients.discard(ws)


class ProfileIn(BaseModel):
    name: str = Field(min_length=1, max_length=50)
    email: str | None = Field(default=None, max_length=120, pattern=r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


alarms = AlarmService(db, forecaster, verdify)
scheduler = Scheduler(db, verdify, alarms, forecaster)
ws_manager = ConnectionManager()


@asynccontextmanager
async def lifespan(_app):
    await db.connect()
    scheduler.start()
    yield
    scheduler.stop()
    await db.close()


app = FastAPI(lifespan=lifespan)
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_credentials=True, allow_methods=["*"], allow_headers=["*"])


@app.exception_handler(ValueError)
async def value_error_handler(request, exc):
    return JSONResponse(status_code=400, content={"detail": str(exc)})


@app.middleware("http")
async def touch(request, call_next):
    scheduler.touch()
    return await call_next(request)


def _ml_json(name):
    """app/ml altındaki değerlendirme çıktısı; betiği henüz çalıştırılmadıysa data=None."""
    try:
        with open(os.path.join(ML_DIR, name), encoding="utf-8") as f:
            return {"data": json.load(f)}
    except FileNotFoundError:
        return {"data": None}


async def _thread(fn, *args):
    """Bloklayan (requests/pandas) çağrı thread havuzunda: event loop kilitlenmez."""
    return {"data": await asyncio.to_thread(fn, *args)}


@app.get("/")
def read_root():
    return {"message": "Greenhouse AI API is running."}


# --- Telemetri ve canlı yayın ---
@app.post("/api/telemetry")
async def api_telemetry(payload: dict):
    """Köprünün ilettiği sensör ölçümü: veritabanına yazılır ve arayüze canlı yayınlanır."""
    if not db.connected:  # kaydedilemeyecek mesaja "success" deme; köprü yeniden denesin
        return JSONResponse(status_code=503, content={"detail": "Veritabanı bağlı değil"})
    await ws_manager.broadcast({"type": "sensor_update", "data": payload})
    try:
        await db.insert_metrics(payload)
    except (ValueError, TypeError) as e:  # bozuk ölçüm: yeniden denemek düzeltmez, köprü atar
        return JSONResponse(status_code=422, content={"detail": f"Geçersiz ölçüm: {e}"})
    except Exception:  # bağlantı/DNS: kaydedilmedi, köprü diske alıp sonra yeniden göndersin
        return JSONResponse(status_code=503, content={"detail": "Ölçüm veritabanına yazılamadı"})
    return {"status": "success"}


@app.websocket("/ws")
async def websocket_endpoint(websocket: WebSocket):
    await ws_manager.connect(websocket)
    try:
        while True:
            await websocket.receive_text()  # bağlantıyı açık tut
    except WebSocketDisconnect:
        ws_manager.disconnect(websocket)


# --- Tahmin ve alarmlar ---
@app.get("/api/ml/predict_today")
async def api_ml_predict_today():
    return await alarms.today()


@app.get("/api/ml/predict_date")
async def api_ml_predict_date(date: str):
    return await alarms.forecast(date)


@app.get("/api/alarms")
async def api_alarms(limit: int = 20):
    return await db.list_alarms(max(1, min(limit, 200)))


@app.post("/api/alarms/{alarm_id}/ack")
async def api_alarm_ack(alarm_id: int):
    if not await db.ack_alarm(alarm_id):
        return JSONResponse(status_code=404, content={"detail": "alarm bulunamadı"})
    return {"ok": True}


@app.get("/api/ml/compare")
def api_ml_compare():  # eval_models.py: zaman bazlı model karşılaştırması
    return _ml_json("eval_results.json")


@app.get("/api/ml/alarm_curve")
def api_ml_alarm_curve():  # alarm_curve.py: olasılıksal alarm ödünleşim eğrisi
    return _ml_json("alarm_curve.json")


@app.get("/api/demo/replay")
def api_demo_replay():  # simulate.py --demo: gerçek geçmiş olayın saat saat tekrarı
    return _ml_json("demo_replay.json")


# --- Ölçümler: Verdify canlı; erişilemezse veritabanındaki saatlik arşiv ---
@app.get("/api/analytics/historical")
async def api_historical_data(hours: int = 24):
    return {"data": await db.historical(max(1, min(hours, 720)))}  # en fazla 30 gün


@app.get("/api/conditions/latest")
async def api_latest_conditions():
    return {"data": await asyncio.to_thread(verdify.latest_conditions) or await db.latest()}


@app.get("/api/conditions/date")
async def api_conditions_by_date(date: str):
    return {"data": await db.daily_average(date)}


@app.get("/api/trends/date")
async def api_trends_by_date(date: str):
    return {"data": await db.daily_trends(date)}


@app.get("/api/weather/latest")
async def api_latest_weather():
    return {"data": await asyncio.to_thread(verdify.weather_latest) or await db.latest_outdoor_weather()}


@app.get("/api/weather/solar-trend")
async def api_solar_trend(range: str = "day"):
    return await _thread(verdify.solar_trend, range)


@app.get("/api/weather/dew-trend")
async def api_dew_trend():
    return await _thread(verdify.dew_trend)


@app.get("/api/monitoring/charts")
async def api_monitoring_charts(days: int = 7):
    return await _thread(verdify.monitoring_charts, days)


@app.get("/api/monitoring/kpi")
async def api_monitoring_kpi():
    return await _thread(verdify.kpi_24h)


@app.get("/api/monitoring/equipment")
async def api_monitoring_equipment():
    return await _thread(verdify.equipment_hours)


@app.get("/api/monitoring/scada")
async def api_monitoring_scada():
    return await asyncio.to_thread(verdify.scada)


@app.get("/api/crops/stress")
async def api_crop_stress():
    return await _thread(verdify.crop_stress)


@app.get("/api/greenhouse/info")
async def api_greenhouse_info():  # sera adı, aktif ürün, bugünkü enerji; 5 dk önbellek
    return await _thread(verdify.greenhouse_info)


# --- Profil ---
@app.get("/api/profile")
async def api_get_profile():
    return {"data": await db.get_profile()}


@app.put("/api/profile")
async def api_put_profile(p: ProfileIn):
    if not db.connected:
        return JSONResponse(status_code=503, content={"detail": "Veritabanı bağlı değil"})
    return {"data": await db.update_profile(p.name.strip(), p.email or None)}


# --- Görüntü: yaprak teşhisi ve Verdify gözlemleri ---
@app.get("/api/vision/crop-health")
async def api_vision_crop_health():
    return await asyncio.to_thread(verdify.crop_health)


@app.get("/api/vision/history")
async def api_vision_history(limit: int = 50):
    return {"data": await db.list_leaf(max(1, min(limit, 500)))}


@app.post("/api/vision/inspect-leaf")
async def api_vision_inspect_leaf(file: UploadFile = File(...)):
    contents = await file.read(MAX_UPLOAD + 1)
    if len(contents) > MAX_UPLOAD:
        return JSONResponse(status_code=413, content={"detail": "Dosya 5 MB'dan büyük"})
    r = await asyncio.to_thread(leaf_diagnoser.diagnose, contents)  # model çalışırken event loop kilitlenmesin
    if r.get("source") == "onnx":
        await db.insert_leaf(file.filename, r)  # form: dosya adı, zaman ve model sonucu veritabanında tutulur
    return r
