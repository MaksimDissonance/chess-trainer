from __future__ import annotations

import os
import sqlite3
from pathlib import Path

SCHEMA = """
CREATE TABLE IF NOT EXISTS games (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    fingerprint TEXT NOT NULL UNIQUE,
    white TEXT NOT NULL,
    black TEXT NOT NULL,
    white_elo INTEGER,
    black_elo INTEGER,
    result TEXT NOT NULL DEFAULT '*',
    event TEXT,
    site TEXT,
    date TEXT,
    eco TEXT,
    opening TEXT,
    start_fen TEXT NOT NULL,
    moves_json TEXT NOT NULL,
    imported_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS game_analyses (
    game_id INTEGER PRIMARY KEY REFERENCES games(id) ON DELETE CASCADE,
    status TEXT NOT NULL CHECK (status IN ('queued', 'analyzing', 'done', 'error')),
    progress INTEGER NOT NULL DEFAULT 0,
    total INTEGER NOT NULL DEFAULT 0,
    side TEXT NOT NULL DEFAULT 'both',
    inaccuracy REAL NOT NULL DEFAULT 10,
    mistake REAL NOT NULL DEFAULT 20,
    blunder REAL NOT NULL DEFAULT 30,
    movetime_ms INTEGER NOT NULL DEFAULT 500,
    analyzed_at TEXT,
    error TEXT
);

CREATE TABLE IF NOT EXISTS game_mistakes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    game_id INTEGER NOT NULL REFERENCES games(id) ON DELETE CASCADE,
    ply INTEGER NOT NULL,
    move_number INTEGER NOT NULL,
    color TEXT NOT NULL CHECK (color IN ('white', 'black')),
    played_uci TEXT NOT NULL,
    played_san TEXT NOT NULL,
    best_uci TEXT NOT NULL,
    best_san TEXT NOT NULL,
    accepted_json TEXT NOT NULL,
    fen TEXT NOT NULL,
    eval_before_cp INTEGER,
    eval_before_mate INTEGER,
    eval_after_cp INTEGER,
    eval_after_mate INTEGER,
    win_before REAL NOT NULL,
    win_after REAL NOT NULL,
    loss REAL NOT NULL,
    classification TEXT NOT NULL CHECK (classification IN ('inaccuracy', 'mistake', 'blunder')),
    pv_json TEXT NOT NULL,
    hint_text TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_game_mistakes_game ON game_mistakes(game_id, ply);

CREATE TABLE IF NOT EXISTS coach_explanations (
    cache_key TEXT PRIMARY KEY,
    game_id INTEGER REFERENCES games(id) ON DELETE CASCADE,
    ply INTEGER,
    kind TEXT NOT NULL,
    payload_json TEXT NOT NULL,
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_coach_game ON coach_explanations(game_id);
"""


def default_games_db_path() -> Path:
    env = os.environ.get("CHESS_TRAINER_GAMES_DB")
    if env:
        return Path(env)
    return Path(__file__).resolve().parents[2] / "data" / "games.sqlite"


def connect_games(db_path: Path) -> sqlite3.Connection:
    """Открывает (и при необходимости создаёт) базу партий и анализа."""
    path = Path(db_path)
    path.parent.mkdir(parents=True, exist_ok=True)
    con = sqlite3.connect(path, timeout=15.0)
    con.row_factory = sqlite3.Row
    con.execute("PRAGMA foreign_keys = ON")
    con.execute("PRAGMA busy_timeout = 5000")
    try:
        con.execute("PRAGMA journal_mode = WAL")
    except sqlite3.Error:
        pass
    con.executescript(SCHEMA)
    con.commit()
    return con


def init_games_db(db_path: Path) -> None:
    con = connect_games(db_path)
    try:
        con.commit()
    finally:
        con.close()
