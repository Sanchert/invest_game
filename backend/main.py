import asyncio
import logging
import os
import secrets
import time
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Optional

from fastapi import Body, Depends, FastAPI, Header, Request, Cookie, Response
from fastapi.responses import JSONResponse, FileResponse
from fastapi.staticfiles import StaticFiles
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy.orm import Session
from sqlalchemy import select, func

import game as game_engine
import models as models  # noqa: F401  (registers the tables)
import rules as rules
from database import Base, engine as db_engine, get_db
from constants import ErrorCode
from game import GameError
from config import public_url
from schemas import (BoardOut, ConfigOut, CreateGameIn, CreateGameOut, InsiderBought, JoinIn,
                     JoinOut, MeOut, TradeIn)

logging.basicConfig(level=logging.INFO)
log = logging.getLogger("invest")

ADMIN_KEY = os.environ.get("ADMIN_KEY", "")
HOST_TOKEN = os.environ.get("HOST_TOKEN", "")
PUBLIC_URL = public_url(os.environ)
CONTENT_DIR = Path(__file__).parent / "content"

async def timer_loop() -> None:
    while True:
        try:
            await asyncio.to_thread(game_engine.tick_all)
        except Exception:
            log.exception("timer loop error")
        await asyncio.sleep(1)


@asynccontextmanager
async def lifespan(app: FastAPI):
    Base.metadata.create_all(db_engine)
    game_engine.seed_from_dir(CONTENT_DIR)
    task = asyncio.create_task(timer_loop())
    try:
        yield
    finally:
        task.cancel()


app = FastAPI(title="Invest Game", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["https://investgamefrontend.onrender.com"],  # точный адрес, без слэша в конце
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "DELETE", "OPTIONS"],
    allow_headers=["*"],
)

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


TeamToken = Header(default=None, alias="X-Team-Token")


@app.get("/api/health")
def health():
    return {"status": "ok"}

@app.get("/api/startups")
def list_startups(db: Session = Depends(get_db), host_session: Optional[str] = Cookie(None)):
    # Проверка, что это ведущий
    if not HOST_TOKEN or not host_session or not secrets.compare_digest(host_session, HOST_TOKEN):
        raise GameError(ErrorCode.FORBIDDEN, "Only the host can view the library.", 403)
    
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
    host_session: Optional[str] = Cookie(None)
):
    # Проверка, что это ведущий
    if not HOST_TOKEN or not host_session or not secrets.compare_digest(host_session, HOST_TOKEN):
        raise GameError(ErrorCode.FORBIDDEN, "Only the host can edit the library.", 403)
        
    try:
        pack = rules.validate_pack({"startups": [body]})
        game_engine.import_pack(db, pack)
        return {"status": "ok"}
    except ValueError as exc:
        raise GameError(ErrorCode.INVALID_PACK, str(exc), 422)
    except GameError:
        db.rollback()
        raise # Пробрасываем ошибку дальше, чтобы FastAPI отдал правильный статус и текст (например, 409 Conflict)
    except Exception as e:
        db.rollback()
        raise GameError(ErrorCode.INVALID_PACK, str(e), 500)

@app.delete("/api/startups/{slug}")
def delete_startup(
    slug: str, 
    db: Session = Depends(get_db), 
    host_session: Optional[str] = Cookie(None)
):
    # Проверка прав
    if not HOST_TOKEN or not host_session or not secrets.compare_digest(host_session, HOST_TOKEN):
        raise GameError(ErrorCode.FORBIDDEN, "Only the host can delete startups.", 403)

    startup = db.query(models.Startup).filter_by(slug=slug).first()
    if not startup:
        raise GameError(ErrorCode.NOT_FOUND, "Startup not found.", 404)

    # Проверка, не используется ли стартап в незавершенной игре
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

@app.get("/api/auth/me")
def auth_me(
    response: Response,
    host_token: Optional[str] = None,  # Из URL: ?host_token=...
    host_session: Optional[str] = Cookie(None),  # Из Cookie
    x_team_token: Optional[str] = Header(None, alias="X-Team-Token")  # Из заголовка игрока
):
    # 1. Проверка ведущего по URL-токену (магическая ссылка)
    if HOST_TOKEN and host_token and secrets.compare_digest(host_token, HOST_TOKEN):
        # Ставим HttpOnly куку на 12 часов
        response.set_cookie(
            key="host_session", 
            value=HOST_TOKEN, 
            httponly=True, 
            samesite="none",
            secure=True,
            max_age=12 * 3600
        )
        return {"role": "host"}
    
    # 2. Проверка ведущего по куке (при перезагрузке страницы)
    if HOST_TOKEN and host_session and secrets.compare_digest(host_session, HOST_TOKEN):
        return {"role": "host"}
    
    # 3. Проверка игрока
    if x_team_token:
        return {"role": "player"}
        
    # 4. Гость (обычный игрок, который еще не ввел код)
    return {"role": "guest"}


@app.get("/api/games/active")
def list_active_games(db: Session = Depends(get_db), host_session: Optional[str] = Cookie(None)):
    if not HOST_TOKEN or not host_session or not secrets.compare_digest(host_session, HOST_TOKEN):
        raise GameError(ErrorCode.FORBIDDEN, "Only the host can view active games.", 403)
    
    # Ищем игры, которые еще не завершены
    games = db.query(models.Game).filter(models.Game.phase != "FINISHED").all()
    return [{"room_code": g.room_code, "phase": g.phase} for g in games]

@app.post("/api/games/{code}/finish")
def force_finish_game(code: str, db: Session = Depends(get_db), host_session: Optional[str] = Cookie(None)):
    if not HOST_TOKEN or not host_session or not secrets.compare_digest(host_session, HOST_TOKEN):
        raise GameError(ErrorCode.FORBIDDEN, "Only the host can finish games.", 403)
    
    game = db.query(models.Game).filter(models.Game.room_code == code).first()
    if game:
        game.phase = "FINISHED"
        db.commit()
    return {"status": "ok"}

@app.get("/api/config", response_model=ConfigOut)
def client_config(db: Session = Depends(get_db)):
    return ConfigOut(public_url=PUBLIC_URL, **game_engine.library_stats(db))


@app.post("/api/games", response_model=CreateGameOut)
def create_game(body: CreateGameIn, request: Request, db: Session = Depends(get_db), host_session: Optional[str] = Cookie(None)):
    if not HOST_TOKEN or not host_session or not secrets.compare_digest(host_session, HOST_TOKEN):
        raise GameError(ErrorCode.FORBIDDEN, "Only the host can create a game.", 403)
    _rate_limit_create(request.client.host if request.client else "unknown")
    # Передаем список слагов вместо числа
    game = game_engine.create_game(db, body.turns, body.turn_seconds, body.startup_slugs)
    return CreateGameOut(room_code=game.room_code, turns_total=game.turns_total,
                         turn_seconds=game.turn_seconds, startups_count=len(body.startup_slugs))


@app.get("/api/games/{code}/board", response_model=BoardOut)
def board(code: str, db: Session = Depends(get_db), host_session: Optional[str] = Cookie(None)):
    game = game_engine.get_game_by_code(db, code)
    return game_engine.build_board(db, game)


@app.post("/api/games/{code}/join", response_model=JoinOut)
def join(code: str, body: JoinIn, db: Session = Depends(get_db)):
    team, token = game_engine.join_game(db, code, body.name)
    return JoinOut(team_id=team.id, name=team.name, token=token)


@app.get("/api/games/{code}/me", response_model=MeOut)
def me(code: str, token: Optional[str] = TeamToken, db: Session = Depends(get_db)):
    game = game_engine.get_game_by_code(db, code)
    team = game_engine.team_by_token(db, game, token)
    game_engine.heartbeat(team.id)
    return game_engine.build_me(db, game, team)


@app.post("/api/games/{code}/ready", status_code=204)
def ready(code: str, token: Optional[str] = TeamToken, db: Session = Depends(get_db)):
    game_engine.set_ready(db, code, token, True)


@app.post("/api/games/{code}/unready", status_code=204)
def unready(code: str, token: Optional[str] = TeamToken, db: Session = Depends(get_db)):
    game_engine.set_ready(db, code, token, False)


@app.post("/api/games/{code}/leave", status_code=204)
def leave(code: str, token: Optional[str] = TeamToken, db: Session = Depends(get_db)):
    game_engine.leave_game(db, code, token)


@app.post("/api/games/{code}/trade", response_model=MeOut)
def trade(code: str, body: TradeIn, token: Optional[str] = TeamToken, db: Session = Depends(get_db)):
    return game_engine.trade(db, code, token, body.startup_id, body.shares)


@app.post("/api/games/{code}/insider", response_model=InsiderBought)
def insider(code: str, token: Optional[str] = TeamToken, db: Session = Depends(get_db)):
    return game_engine.buy_insider(db, code, token)


@app.post("/api/admin/content")
def import_content(payload: dict = Body(...),
                   x_admin_key: str = Header(default="", alias="X-Admin-Key"),
                   host_session: Optional[str] = Cookie(None), db: Session = Depends(get_db)):
    # Проверка: либо это ведущий (по куке), либо админ (по ключу)
    is_host = HOST_TOKEN and host_session and secrets.compare_digest(host_session, HOST_TOKEN)
    is_admin = ADMIN_KEY and secrets.compare_digest(x_admin_key.encode(), ADMIN_KEY.encode())
    if not is_host and not is_admin:
        raise GameError(ErrorCode.FORBIDDEN, "Only the host can import content.", 403)
    try:
        startups = rules.validate_pack(payload)
    except ValueError as exc:
        raise GameError(ErrorCode.INVALID_PACK, str(exc), 422)
    return game_engine.import_pack(db, startups)


# --- Отдача фронтенда (React) ---
# Путь к папке dist (на два уровня выше backend)
FRONTEND_DIR = Path(__file__).parent.parent / "frontend" / "dist"

# Если папка существует, подключаем её
if FRONTEND_DIR.exists():
    # Отдаем статику (js, css, картинки)
    app.mount("/assets", StaticFiles(directory=FRONTEND_DIR / "assets"), name="assets")

    # Отдаем index.html для любых других путей (SPA-роутинг)
    @app.get("/{full_path:path}")
    async def serve_spa(full_path: str):
        # Если путь начинается с api, но не совпал с эндпоинтами выше — возвращаем 404
        if full_path.startswith("api/"):
            return JSONResponse(status_code=404, content={"detail": "API route not found"})
            
        file_path = FRONTEND_DIR / full_path
        # Если запрашивают конкретный файл (например, favicon.ico) и он есть — отдаем его
        if file_path.is_file():
            return FileResponse(file_path)
            
        # Иначе отдаем index.html (React сам разберется с роутингом)
        return FileResponse(FRONTEND_DIR / "index.html")
