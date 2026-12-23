from datetime import datetime, timezone
from typing import Optional
from sqlalchemy import (
    Boolean, DateTime, ForeignKey, Integer,
    String, Text, UniqueConstraint
)
from sqlalchemy.orm import Mapped, mapped_column

from constants import Phase
from database import Base


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


def _cascade(table: str) -> ForeignKey:
    return ForeignKey(f"{table}.id", ondelete="CASCADE")


# ---------------------------------------------------------------- content library
class Startup(Base):
    __tablename__ = "startups"
    id: Mapped[int] = mapped_column(primary_key=True)
    slug: Mapped[str] = mapped_column(String(64), unique=True)
    name: Mapped[str] = mapped_column(String(100))
    description: Mapped[str] = mapped_column(Text)
    start_price: Mapped[int] = mapped_column(Integer)               # P0
    after_description_price: Mapped[int] = mapped_column(Integer)   # P1
    last_turn: Mapped[int] = mapped_column(Integer)                 # len(news) + 1


class News(Base):
    __tablename__ = "news"
    __table_args__ = (UniqueConstraint("startup_id", "position", name="uq_news_position"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    startup_id: Mapped[int] = mapped_column(_cascade("startups"), index=True)
    position: Mapped[int] = mapped_column(Integer)   # 0-based; turn = position + 2
    price: Mapped[int] = mapped_column(Integer)      # price revealed after this news' turn
    text: Mapped[str] = mapped_column(Text)


class Insider(Base):
    __tablename__ = "insiders"
    id: Mapped[int] = mapped_column(primary_key=True)
    startup_id: Mapped[int] = mapped_column(_cascade("startups"), index=True)
    turn: Mapped[int] = mapped_column(Integer)
    text: Mapped[str] = mapped_column(Text)


# ---------------------------------------------------------------- game instance
class Game(Base):
    __tablename__ = "games"
    id: Mapped[int] = mapped_column(primary_key=True)
    room_code: Mapped[str] = mapped_column(String(8), unique=True)
    phase: Mapped[str] = mapped_column(String(12), default=Phase.LOBBY.value)
    turn_no: Mapped[int] = mapped_column(Integer, default=0)
    turns_total: Mapped[int] = mapped_column(Integer)
    turn_seconds: Mapped[int] = mapped_column(Integer)
    phase_ends_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    countdown_ends_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    phase_changed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class GameStartup(Base):
    __tablename__ = "game_startups"
    game_id: Mapped[int] = mapped_column(_cascade("games"), primary_key=True)
    startup_id: Mapped[int] = mapped_column(_cascade("startups"), primary_key=True)


class Team(Base):
    __tablename__ = "teams"
    __table_args__ = (UniqueConstraint("game_id", "name", name="uq_team_name_per_game"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    game_id: Mapped[int] = mapped_column(_cascade("games"), index=True)
    name: Mapped[str] = mapped_column(String(30))
    token_hash: Mapped[str] = mapped_column(String(64), unique=True)
    cash: Mapped[int] = mapped_column(Integer)
    ready: Mapped[bool] = mapped_column(Boolean, default=False)


class Holding(Base):
    __tablename__ = "holdings"
    team_id: Mapped[int] = mapped_column(_cascade("teams"), primary_key=True)
    startup_id: Mapped[int] = mapped_column(_cascade("startups"), primary_key=True)
    shares: Mapped[int] = mapped_column(Integer, default=0)


class TeamInsider(Base):
    __tablename__ = "team_insiders"
    team_id: Mapped[int] = mapped_column(_cascade("teams"), primary_key=True)
    insider_id: Mapped[int] = mapped_column(_cascade("insiders"), primary_key=True)


class Snapshot(Base):
    __tablename__ = "snapshots"
    team_id: Mapped[int] = mapped_column(_cascade("teams"), primary_key=True)
    turn_no: Mapped[int] = mapped_column(Integer, primary_key=True)
    cash: Mapped[int] = mapped_column(Integer)
    shares_value: Mapped[int] = mapped_column(Integer)
    score: Mapped[int] = mapped_column(Integer)
    rank: Mapped[int] = mapped_column(Integer)


class TurnGain(Base):
    __tablename__ = "turn_gains"
    team_id: Mapped[int] = mapped_column(_cascade("teams"), primary_key=True)
    turn_no: Mapped[int] = mapped_column(Integer, primary_key=True)
    startup_id: Mapped[int] = mapped_column(_cascade("startups"), primary_key=True)
    shares: Mapped[int] = mapped_column(Integer)
    gain: Mapped[int] = mapped_column(Integer)
