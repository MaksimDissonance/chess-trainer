"""Достраивает в data/puzzles.sqlite индексы по числу ходов в решении (1..5).

Нужен для баз, импортированных до появления фильтра «ходов в решении». Повторный
запуск безопасен: таблицы пересоздаются. Новые импорты строят индексы сами.

Запуск из корня репозитория:
    python scripts/build_moves_indexes.py
"""

from __future__ import annotations

import argparse
import sqlite3
import sys
import time
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(REPO_ROOT / "backend"))

from app.importer import build_moves_indexes  # noqa: E402

MOVES_TABLES_SCHEMA = """
CREATE TABLE IF NOT EXISTS moves_rating_index(
    motif TEXT NOT NULL, moves INTEGER NOT NULL, rating INTEGER NOT NULL,
    seq INTEGER NOT NULL, puzzle_id TEXT NOT NULL,
    PRIMARY KEY(motif, moves, rating, seq)
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS moves_rating_counts(
    motif TEXT NOT NULL, moves INTEGER NOT NULL, rating INTEGER NOT NULL, n INTEGER NOT NULL,
    PRIMARY KEY(motif, moves, rating)
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS opening_moves_rating_index(
    situation TEXT NOT NULL, moves INTEGER NOT NULL, rating INTEGER NOT NULL,
    seq INTEGER NOT NULL, puzzle_id TEXT NOT NULL,
    PRIMARY KEY(situation, moves, rating, seq)
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS opening_moves_rating_counts(
    situation TEXT NOT NULL, moves INTEGER NOT NULL, rating INTEGER NOT NULL, n INTEGER NOT NULL,
    PRIMARY KEY(situation, moves, rating)
) WITHOUT ROWID;
"""


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Индексы задач по числу ходов решения")
    parser.add_argument(
        "--db",
        type=Path,
        default=REPO_ROOT / "data" / "puzzles.sqlite",
        help="путь к puzzles.sqlite",
    )
    args = parser.parse_args(argv)
    if not args.db.exists():
        print(f"База не найдена: {args.db}", file=sys.stderr)
        return 1
    started = time.time()
    con = sqlite3.connect(args.db)
    try:
        con.executescript(MOVES_TABLES_SCHEMA)
        build_moves_indexes(con)
        counts = {
            table: con.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0]
            for table in (
                "moves_rating_index",
                "opening_moves_rating_index",
            )
        }
    finally:
        con.close()
    print(
        f"Готово за {time.time() - started:.1f} с: "
        f"moves_rating_index {counts['moves_rating_index']}, "
        f"opening_moves_rating_index {counts['opening_moves_rating_index']}",
        flush=True,
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
