from __future__ import annotations

import os
import sqlite3
from pathlib import Path

SCHEMA = """
CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ratings (
    category TEXT PRIMARY KEY,
    rating REAL NOT NULL,
    rd REAL NOT NULL,
    volatility REAL NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS attempts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    created_at TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('tactics', 'opening', 'theory', 'game_mistakes')),
    category TEXT NOT NULL,
    motif TEXT,
    opening_id TEXT,
    puzzle_id TEXT,
    puzzle_rating INTEGER,
    result TEXT NOT NULL CHECK (result IN ('clean', 'mistakes', 'revealed')),
    duration_ms INTEGER NOT NULL,
    score REAL,
    rating_before REAL,
    rating_after REAL,
    rd_before REAL,
    rd_after REAL,
    solution_moves INTEGER
);

CREATE INDEX IF NOT EXISTS idx_attempts_kind ON attempts(kind, motif);
CREATE INDEX IF NOT EXISTS idx_attempts_puzzle ON attempts(kind, puzzle_id);
"""

# Колонки, появившиеся после первых версий: добавляются в уже существующую базу.
_ATTEMPTS_MIGRATIONS: tuple[tuple[str, str], ...] = (
    ("solution_moves", "INTEGER"),
)


def default_profile_db_path() -> Path:
    env = os.environ.get("CHESS_TRAINER_PROFILE_DB")
    if env:
        return Path(env)
    return Path(__file__).resolve().parents[2] / "data" / "profile.sqlite"


def connect_profile(db_path: Path) -> sqlite3.Connection:
    """Открывает (и при необходимости создаёт) локальную базу профиля."""
    path = Path(db_path)
    path.parent.mkdir(parents=True, exist_ok=True)
    con = sqlite3.connect(path, timeout=15.0)
    con.row_factory = sqlite3.Row
    con.executescript(SCHEMA)
    _migrate_attempts(con)
    con.commit()
    return con


def _migrate_attempts(con: sqlite3.Connection) -> None:
    existing = {row["name"] for row in con.execute("PRAGMA table_info(attempts)").fetchall()}
    changed = False
    for column, column_type in _ATTEMPTS_MIGRATIONS:
        if column not in existing:
            con.execute(f"ALTER TABLE attempts ADD COLUMN {column} {column_type}")
            changed = True
    if changed:
        con.commit()
