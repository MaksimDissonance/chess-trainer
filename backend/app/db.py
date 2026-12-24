from __future__ import annotations

import os
import sqlite3
from pathlib import Path


class PuzzleDBError(RuntimeError):
    """База задач недоступна."""


def default_db_path() -> Path:
    env = os.environ.get("CHESS_TRAINER_DB")
    if env:
        return Path(env)
    return Path(__file__).resolve().parents[2] / "data" / "puzzles.sqlite"


def connect(db_path: Path) -> sqlite3.Connection:
    db_path = Path(db_path)
    if not db_path.exists():
        raise PuzzleDBError(
            f"База задач не найдена: {db_path}. Запустите: python scripts/import_puzzles.py"
        )
    uri = f"{db_path.resolve().as_uri()}?mode=ro"
    con = sqlite3.connect(uri, uri=True)
    con.row_factory = sqlite3.Row
    return con
