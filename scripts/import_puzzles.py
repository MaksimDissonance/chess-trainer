"""Импорт задач Lichess из .zst в SQLite.

Запуск из корня репозитория:
    python scripts/import_puzzles.py
"""

from __future__ import annotations

import argparse
import sys
import time
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(REPO_ROOT / "backend"))

from app.importer import import_puzzles  # noqa: E402


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Импорт задач Lichess в SQLite")
    parser.add_argument(
        "--zst",
        type=Path,
        default=REPO_ROOT / "data" / "lichess_db_puzzle.csv.zst",
        help="путь к lichess_db_puzzle.csv.zst",
    )
    parser.add_argument(
        "--db",
        type=Path,
        default=REPO_ROOT / "data" / "puzzles.sqlite",
        help="куда сохранить SQLite-базу",
    )
    args = parser.parse_args(argv)

    started = time.time()
    print(f"Читаю {args.zst} ...", flush=True)
    stats = import_puzzles(args.zst, args.db)
    print(
        f"Готово за {time.time() - started:.1f} с: строк {stats.total_rows}, "
        f"битых {stats.bad_rows}, задач с тактическими приёмами {stats.eligible}, "
        f"записей training {stats.motif_rows}, записей opening_training {stats.opening_rows}",
        flush=True,
    )
    print(f"База: {args.db}", flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
