import asyncio
import hashlib
import logging
import os
import re
import secrets
import shutil
import signal
import sys
import time
import unicodedata
import uuid

from pathlib import Path
from contextlib import asynccontextmanager, suppress
from pathlib import Path
from typing import Optional

from fastapi import Body, Depends, FastAPI, Header, Request, File, UploadFile
from fastapi.responses import JSONResponse, FileResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from fastapi.middleware.cors import CORSMiddleware

from sqlalchemy.orm import Session
from sqlalchemy import select, func

import game as game_engine
import models as models
import rules as rules
from config import public_url
from constants import ErrorCode
from database import Base, engine as db_engine, get_db
from game import GameError
from schemas import (
    BoardOut, ConfigOut, CreateGameIn, CreateGameOut,
    InsiderBought, JoinIn, JoinOut, MeOut, TradeIn
)
from security import get_current_user, require_host
from sse import broadcaster


logging.basicConfig(level=logging.INFO)
log = logging.getLogger("invest")

RESERVED_WIN_NAMES = {
    "CON", "PRN", "AUX", "NUL",
    *(f"COM{i}" for i in range(1, 10)),
    *(f"LPT{i}" for i in range(1, 10)),
}
VALID_NAME_RE = re.compile(r"^[0-9A-Za-z\u0400-\u04FF_.\-]+$")

def validate_media_filename(filename: str) -> Optional[str]:
    """Возвращает текст ошибки или None, если имя допустимо."""
    name = Path(filename or "").name  # отсекаем любой путь
    if not name:
        return "Пустое имя файла."
    if "/" in filename or "\\" in filename:
        return "Путь в имени файла запрещён — укажите только имя."

    stem = Path(name).stem
    ext = Path(name).suffix.lower()

    if not stem:
        return "Имя файла не может быть пустым."
    if len(stem) > 64:
        return f"Слишком длинное имя ({len(stem)} символов, максимум 64)."
    if not VALID_NAME_RE.match(stem):
        return (
            "Имя содержит недопустимые символы. Разрешены буквы (латиница/кириллица), "
            "цифры, '_', '-', '.'. Пробелы и <>:\"/\\|?* запрещены."
        )
    if stem.startswith((".", "-")):
        return "Имя не может начинаться с точки или дефиса."
    if stem.endswith((".", " ", "-")):
        return "Имя не может заканчиваться точкой, пробелом или дефисом."
    if stem.upper() in RESERVED_WIN_NAMES:
        return f"«{stem}» — зарезервированное имя Windows, выберите другое."
    if ext not in ALLOWED_MEDIA_EXT:
        return "Поддерживаются только png, jpg, jpeg, webp, gif."
    return None

ADMIN_KEY = os.environ.get("ADMIN_KEY", "")
HOST_TOKEN = os.environ.get("HOST_TOKEN", "")
PUBLIC_URL = public_url(os.environ)

ALLOWED_MEDIA_EXT = {".png", ".jpg", ".jpeg", ".webp", ".gif"}
MAX_MEDIA_BYTES = 5 * 1024 * 1024

if getattr(sys, 'frozen', False):
    # Если это EXE, ищем контент во временной папке PyInstaller
    MEDIA_DIR = Path(sys.executable).parent / "media"
    CONTENT_DIR = Path(sys._MEIPASS) / "backend" / "content"
    FRONTEND_DIR = Path(sys._MEIPASS) / "frontend" / "dist"
else:
    # Если запуск из исходников
    MEDIA_DIR = Path(__file__).parent.parent / "media"
    CONTENT_DIR = Path(__file__).parent / "content"
    FRONTEND_DIR = Path(__file__).parent.parent / "frontend" / "dist"

MEDIA_DIR.mkdir(parents=True, exist_ok=True)


async def timer_loop() -> None:
    try:
        while True:
                try:
                    await asyncio.to_thread(game_engine.tick_all)
                except Exception:
                    log.exception("timer loop error")
                await asyncio.sleep(1)
    except asyncio.CancelledError:
        print("Таймер игры корректно остановлен.")
        raise


@asynccontextmanager
async def lifespan(app: FastAPI):
    Base.metadata.create_all(db_engine)
    game_engine.seed_from_dir(CONTENT_DIR)
    seed_media()
    log.info(f"Загрузка контента из: {CONTENT_DIR}")
    game_engine.seed_from_dir(CONTENT_DIR)
    broadcaster.set_loop(asyncio.get_running_loop()) # <--- ДОБАВИТЬ
    task = asyncio.create_task(timer_loop())
    try:
        yield
    finally:
        task.cancel()
        with suppress(asyncio.CancelledError):
            await asyncio.wait_for(task, timeout=3.0)  # не ждём вечно
        log.info("timer_loop stopped")


app = FastAPI(title="Invest Game", lifespan=lifespan)
FRONTEND_ORIGINS = [
    origin.strip()
    for origin in os.environ.get(
        "FRONTEND_ORIGINS",
        "http://localhost:5173,http://127.0.0.1:5173"
    ).split(",")
    if origin.strip()
]

app.add_middleware(
    CORSMiddleware,
    allow_origins=FRONTEND_ORIGINS,
    allow_credentials=False,  # Bearer-токен, cookie больше не нужны
    allow_methods=["GET", "POST", "PUT", "DELETE", "OPTIONS"],
    allow_headers=["*"],
)

app.mount("/media", StaticFiles(directory=MEDIA_DIR), name="media")

@app.middleware("http")
async def security_headers(request: Request, call_next):
    response = await call_next(request)
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["Referrer-Policy"] = "no-referrer"
    response.headers["Permissions-Policy"] = "geolocation=(), microphone=(), camera=()"
    # CSP — аккуратно, чтобы не сломать React
    response.headers["Content-Security-Policy"] = (
        "default-src 'self'; "
        "script-src 'self' 'unsafe-inline'; "
        "style-src 'self' 'unsafe-inline'; "
        "img-src 'self' data:; "
        "connect-src 'self' https://investgamebackend.onrender.com; "
        "frame-ancestors 'none'"
    )
    return response


@app.exception_handler(GameError)
async def game_error_handler(_request: Request, exc: GameError):
    return JSONResponse(status_code=exc.status,
                        content={"code": exc.code, "message": exc.message})


# Anyone can create a room, so keep it from being used to flood the database.
_create_hits: dict = {}


def _rate_limit_create(ip: str, limit: int = 10, window: int = 60) -> None:
    now = time.monotonic()
    hits = [h for h in _create_hits.get(ip, []) if now - h < window]
    if len(hits) >= limit:
        raise GameError(ErrorCode.RATE_LIMITED, "Too many games created. Try again in a minute.", 429)
    hits.append(now)
    _create_hits[ip] = hits


_auth_hits: dict = {}

def _rate_limit_auth(ip: str, limit: int = 30, window: int = 60) -> None:
    now = time.monotonic()
    hits = [h for h in _auth_hits.get(ip, []) if now - h < window]
    if len(hits) >= limit:
        raise GameError(ErrorCode.RATE_LIMITED, "Too many auth attempts.", 429)
    hits.append(now)
    _auth_hits[ip] = hits


@app.get("/api/health")
def health():
    return {"status": "ok"}


@app.post("/api/system/shutdown")
async def shutdown_server(host: dict = Depends(require_host)):
    async def _shutdown():
        # Ждем 0.5 сек, чтобы HTTP-ответ успел дойти до браузера
        await asyncio.sleep(0.5)
        log.info("Получен запрос на остановку сервера. Завершаем работу...")
        try:
            # На Windows это работает, если процесс в той же консоли
            os.kill(os.getpid(), signal.SIGINT) 
        except Exception as e:
            log.error(f"Не удалось послать SIGINT: {e}. Жесткое завершение.")
            os._exit(0) # Запасной вариант

    # Запускаем остановку в фоне
    asyncio.create_task(_shutdown())
    return {"status": "shutting_down"}


@app.get("/api/auth/me")
def auth_me(
    request: Request,
    user: dict = Depends(get_current_user),
    x_team_token: Optional[str] = Header(None, alias="X-Team-Token")
):
    _rate_limit_auth(request.client.host if request.client else "unknown")
    role = user.get("role", "guest")
    if role == "guest" and x_team_token:
        return {"role": "player"}
    return {"role": role}


@app.get("/api/startups")
def list_startups(db: Session = Depends(get_db), host: dict = Depends(require_host)):
    # Проверка хоста автоматически происходит в Depends(require_host)
    startups = db.query(models.Startup).all()
    result = []
    for s in startups:
        prices = db.query(models.StartupPrice).filter_by(startup_id=s.id).order_by(models.StartupPrice.step).all()
        news = db.query(models.News).filter_by(startup_id=s.id).order_by(models.News.turn).all()
        insiders = db.query(models.Insider).filter_by(startup_id=s.id).order_by(models.Insider.turn).all()
        
        result.append({
            "slug": s.slug,
            "name": s.name,
            "description": s.description,
            "prices": [p.price for p in prices],
            "news": [{"turn": n.turn, "text": n.text} for n in news],
            "insiders": [{"turn": i.turn, "text": i.text} for i in insiders]
        })
    return result

@app.post("/api/startups")
def save_startup(
    body: dict = Body(...), 
    db: Session = Depends(get_db), 
    host: dict = Depends(require_host)
):
    try:
        pack = rules.validate_pack({"startups": [body]})
        game_engine.import_pack(db, pack)
        return {"status": "ok"}
    except ValueError as exc:
        raise GameError(ErrorCode.INVALID_PACK, str(exc), 422)
    except GameError:
        db.rollback()
        raise
    except Exception as e:
        db.rollback()
        raise GameError(ErrorCode.INVALID_PACK, str(e), 500)

@app.delete("/api/startups/{slug}")
def delete_startup(
    slug: str, 
    db: Session = Depends(get_db), 
    host: dict = Depends(require_host)
):
    startup = db.query(models.Startup).filter_by(slug=slug).first()
    if not startup:
        raise GameError(ErrorCode.NOT_FOUND, "Startup not found.", 404)

    running = db.scalar(
        select(func.count()).select_from(models.GameStartup)
        .join(models.Game, models.Game.id == models.GameStartup.game_id)
        .where(models.GameStartup.startup_id == startup.id, models.Game.phase != "FINISHED")
    )
    if running:
        raise GameError(
            ErrorCode.FORBIDDEN, 
            f"'{slug}' используется в незавершенной игре. Завершите игру, чтобы удалить.", 
            409
        )

    db.delete(startup)
    db.commit()
    return {"status": "ok"}


@app.get("/api/games/active")
def list_active_games(db: Session = Depends(get_db), host: dict = Depends(require_host)):
    games = db.query(models.Game).filter(models.Game.phase != "FINISHED").all()
    return [{"room_code": g.room_code, "phase": g.phase} for g in games]


@app.get("/api/games/{code}/stream")
async def stream_game(code: str, request: Request):
    queue = broadcaster.connect(code)
    async def event_generator():
        try:
            while True:
                if await request.is_disconnected():
                    break
                try:
                    message = await asyncio.wait_for(queue.get(), timeout=15.0)
                    yield message
                except asyncio.TimeoutError:
                    yield ": keep-alive\n\n"
        except asyncio.CancelledError:
            pass
        finally:
            broadcaster.disconnect(code, queue)
            
    return StreamingResponse(event_generator(), media_type="text/event-stream")


@app.post("/api/games/{code}/finish")
def force_finish_game(code: str, db: Session = Depends(get_db), host: dict = Depends(require_host)):
    game = db.query(models.Game).filter(models.Game.room_code == code).first()
    if game:
        game.phase = "FINISHED"
        db.commit()
        broadcaster.broadcast(code, {"type": "update"})
    return {"status": "ok"}

@app.get("/api/config", response_model=ConfigOut)
def client_config(db: Session = Depends(get_db)):
    return ConfigOut(public_url=PUBLIC_URL, **game_engine.library_stats(db))


@app.post("/api/games", response_model=CreateGameOut)
def create_game(
    body: CreateGameIn, 
    request: Request, 
    db: Session = Depends(get_db), 
    host: dict = Depends(require_host)
):
    _rate_limit_create(request.client.host if request.client else "unknown")
    game = game_engine.create_game(db, body.turns, body.turn_seconds, body.startup_slugs)
    return CreateGameOut(room_code=game.room_code, turns_total=game.turns_total,
                         turn_seconds=game.turn_seconds, startups_count=len(body.startup_slugs))


@app.get("/api/games/{code}/board", response_model=BoardOut)
def board(code: str, db: Session = Depends(get_db)):
    # Доска доступна всем (в том числе игрокам и зрителям)
    game = game_engine.get_game_by_code(db, code)
    return game_engine.build_board(db, game)


@app.post("/api/games/{code}/join", response_model=JoinOut)
def join(code: str, body: JoinIn, db: Session = Depends(get_db)):
    team, token = game_engine.join_game(db, code, body.name)
    broadcaster.broadcast(code, {"type": "update"})
    return JoinOut(team_id=team.id, name=team.name, token=token)


TeamToken = Header(default=None, alias="X-Team-Token")

@app.get("/api/games/{code}/me", response_model=MeOut)
def me(code: str, token: Optional[str] = TeamToken, db: Session = Depends(get_db)):
    game = game_engine.get_game_by_code(db, code)
    team = game_engine.team_by_token(db, game, token)
    game_engine.heartbeat(team.id)
    return game_engine.build_me(db, game, team)


@app.post("/api/games/{code}/ready", status_code=204)
def ready(code: str, token: Optional[str] = TeamToken, db: Session = Depends(get_db)):
    game_engine.set_ready(db, code, token, True)
    broadcaster.broadcast(code, {"type": "update"})


@app.post("/api/games/{code}/unready", status_code=204)
def unready(code: str, token: Optional[str] = TeamToken, db: Session = Depends(get_db)):
    game_engine.set_ready(db, code, token, False)
    broadcaster.broadcast(code, {"type": "update"})


@app.post("/api/games/{code}/leave", status_code=204)
def leave(code: str, token: Optional[str] = TeamToken, db: Session = Depends(get_db)):
    game_engine.leave_game(db, code, token)
    broadcaster.broadcast(code, {"type": "update"})


@app.post("/api/games/{code}/trade", response_model=MeOut)
def trade(code: str, body: TradeIn, token: Optional[str] = TeamToken, db: Session = Depends(get_db)):
    return game_engine.trade(db, code, token, body.startup_id, body.shares)


@app.post("/api/games/{code}/insider", response_model=InsiderBought)
def insider(code: str, token: Optional[str] = TeamToken, db: Session = Depends(get_db)):
    result = game_engine.buy_insider(db, code, token)
    broadcaster.broadcast(code, {"type": "update"})
    return result


@app.post("/api/admin/content")
def import_content(
    payload: dict = Body(...),
    x_admin_key: str = Header(default="", alias="X-Admin-Key"),
    user: dict = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    # Проверка: либо это ведущий (по JWT), либо админ (по ключу)
    is_host = user.get("role") == "host"
    is_admin = ADMIN_KEY and secrets.compare_digest(x_admin_key.encode(), ADMIN_KEY.encode())
    
    if not is_host and not is_admin:
        raise GameError(ErrorCode.FORBIDDEN, "Only the host can import content.", 403)
        
    try:
        startups = rules.validate_pack(payload)
    except ValueError as exc:
        raise GameError(ErrorCode.INVALID_PACK, str(exc), 422)
    return game_engine.import_pack(db, startups)

def seed_media() -> None:
    seed_dir = CONTENT_DIR / "media"
    if not seed_dir.exists():
        return
    for p in seed_dir.iterdir():
        if p.is_file():
            dest = MEDIA_DIR / p.name
            if not dest.exists():
                shutil.copy2(p, dest)


def _find_existing_media(data: bytes) -> Optional[str]:
    size = len(data)
    digest = hashlib.sha256(data).hexdigest()
    for p in MEDIA_DIR.iterdir():
        if not p.is_file():
            continue
        if p.suffix.lower() not in ALLOWED_MEDIA_EXT:
            continue
        try:
            if p.stat().st_size != size:
                continue
            if hashlib.sha256(p.read_bytes()).hexdigest() == digest:
                return p.name
        except OSError:
            continue
    return None


@app.post("/api/media")
async def upload_media(
    file: UploadFile = File(...),
    host: dict = Depends(require_host),
):
    err = validate_media_filename(file.filename or "")
    if err:
        raise GameError(ErrorCode.INVALID_PACK, err, 422)

    data = await file.read()
    if len(data) > MAX_MEDIA_BYTES:
        raise GameError(ErrorCode.INVALID_PACK, "Файл слишком большой (максимум 5 МБ).", 413)

    # 1. Тот же файл уже есть в `media/`, возвращаем существующий путь
    existing = _find_existing_media(data)
    if existing:
        return {"path": f"media/{existing}", "deduplicated": True}

    # 2. Имя занято другим содержимым, добавляем короткий хеш
    name = Path(file.filename or "").name
    stem, ext = Path(name).stem, Path(name).suffix.lower()
    candidate = f"{stem}{ext}"
    if (MEDIA_DIR / candidate).exists():
        digest8 = hashlib.sha256(data).hexdigest()[:8]
        candidate = f"{stem}-{digest8}{ext}"

    (MEDIA_DIR / candidate).write_bytes(data)
    return {"path": f"media/{candidate}", "renamed": candidate != f"{stem}{ext}"}


if FRONTEND_DIR.exists():
    app.mount("/assets", StaticFiles(directory=FRONTEND_DIR / "assets"), name="assets")

    @app.get("/{full_path:path}")
    async def serve_spa(full_path: str):
        if full_path.startswith("api/"):
            return JSONResponse(status_code=404, content={"detail": "API route not found"})
            
        file_path = FRONTEND_DIR / full_path
        if file_path.is_file():
            return FileResponse(file_path)
            
        return FileResponse(FRONTEND_DIR / "index.html")