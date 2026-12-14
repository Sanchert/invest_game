import os
import sys
from sqlalchemy import create_engine, event
from sqlalchemy.orm import DeclarativeBase, sessionmaker
from pathlib import Path

# Определяем, где сохранять базу данных
if getattr(sys, 'frozen', False):
    # Если это EXE, сохраняем рядом с exe-файлом
    DB_PATH = Path(sys.executable).parent / "game.db"
else:
    # Если запуск из исходников, сохраняем в корне проекта
    DB_PATH = Path(__file__).parent.parent / "game.db"

# Используем SQLite. check_same_thread=False нужен для работы с FastAPI (многопоточность)
engine = create_engine(
    f"sqlite:///{DB_PATH}",
    connect_args={"check_same_thread": False},
    pool_pre_ping=True
)

# Включаем WAL (Write-Ahead Logging) и внешние ключи для SQLite при каждом подключении
@event.listens_for(engine, "connect")
def set_sqlite_pragma(dbapi_connection, connection_record):
    cursor = dbapi_connection.cursor()
    cursor.execute("PRAGMA journal_mode=WAL;")
    cursor.execute("PRAGMA foreign_keys=ON;")
    cursor.close()

SessionLocal = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)

class Base(DeclarativeBase):
    pass

def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()