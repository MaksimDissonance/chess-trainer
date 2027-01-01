from __future__ import annotations

import csv
import io
import os
import sqlite3
from dataclasses import dataclass
from pathlib import Path

import zstandard

from .config import (
    ANY_MOTIF,
    DIFFICULTIES,
    MIN_PLAYS,
    MIN_POPULARITY,
    MOTIF_IDS,
    WINNING_THEMES,
)
from .openings import INDEXED_SITUATIONS, situation_key

HEADER = [
    "PuzzleId",
    "FEN",
    "Moves",
    "Rating",
    "RatingDeviation",
    "Popularity",
    "NbPlays",
    "Themes",
    "GameUrl",
    "OpeningTags",
    "DailyDate",
]

BATCH_SIZE = 20_000

SCHEMA = """
CREATE TABLE puzzles(
    id TEXT PRIMARY KEY,
    fen TEXT NOT NULL,
    moves TEXT NOT NULL,
    rating INTEGER NOT NULL,
    rd INTEGER,
    popularity INTEGER NOT NULL,
    nb_plays INTEGER NOT NULL,
    themes TEXT NOT NULL,
    game_url TEXT,
    opening_tags TEXT
) WITHOUT ROWID;

CREATE TABLE training(
    motif TEXT NOT NULL,
    difficulty TEXT NOT NULL,
    seq INTEGER NOT NULL,
    puzzle_id TEXT NOT NULL,
    PRIMARY KEY (motif, difficulty, seq)
) WITHOUT ROWID;

CREATE TABLE training_counts(
    motif TEXT NOT NULL,
    difficulty TEXT NOT NULL,
    n INTEGER NOT NULL,
    PRIMARY KEY (motif, difficulty)
) WITHOUT ROWID;

CREATE TABLE opening_training(
    situation TEXT NOT NULL,
    difficulty TEXT NOT NULL,
    seq INTEGER NOT NULL,
    puzzle_id TEXT NOT NULL,
    PRIMARY KEY (situation, difficulty, seq)
) WITHOUT ROWID;

CREATE TABLE opening_counts(
    situation TEXT NOT NULL,
    difficulty TEXT NOT NULL,
    n INTEGER NOT NULL,
    PRIMARY KEY (situation, difficulty)
) WITHOUT ROWID;

-- Произвольный диапазон рейтинга: плотный seq внутри каждого (мотив, рейтинг)
CREATE TABLE rating_index(
    motif TEXT NOT NULL,
    rating INTEGER NOT NULL,
    seq INTEGER NOT NULL,
    puzzle_id TEXT NOT NULL,
    PRIMARY KEY(motif, rating, seq)
) WITHOUT ROWID;

CREATE TABLE rating_counts(
    motif TEXT NOT NULL,
    rating INTEGER NOT NULL,
    n INTEGER NOT NULL,
    PRIMARY KEY(motif, rating)
) WITHOUT ROWID;

CREATE TABLE opening_rating_index(
    situation TEXT NOT NULL,
    rating INTEGER NOT NULL,
    seq INTEGER NOT NULL,
    puzzle_id TEXT NOT NULL,
    PRIMARY KEY(situation, rating, seq)
) WITHOUT ROWID;

CREATE TABLE opening_rating_counts(
    situation TEXT NOT NULL,
    rating INTEGER NOT NULL,
    n INTEGER NOT NULL,
    PRIMARY KEY(situation, rating)
) WITHOUT ROWID;

-- Те же индексы с разбивкой по числу ходов игрока в решении (1..5):
-- выборка с фильтром «ходов в решении» идёт по этим таблицам без полного сканирования.
CREATE TABLE moves_rating_index(
    motif TEXT NOT NULL,
    moves INTEGER NOT NULL,
    rating INTEGER NOT NULL,
    seq INTEGER NOT NULL,
    puzzle_id TEXT NOT NULL,
    PRIMARY KEY(motif, moves, rating, seq)
) WITHOUT ROWID;

CREATE TABLE moves_rating_counts(
    motif TEXT NOT NULL,
    moves INTEGER NOT NULL,
    rating INTEGER NOT NULL,
    n INTEGER NOT NULL,
    PRIMARY KEY(motif, moves, rating)
) WITHOUT ROWID;

CREATE TABLE opening_moves_rating_index(
    situation TEXT NOT NULL,
    moves INTEGER NOT NULL,
    rating INTEGER NOT NULL,
    seq INTEGER NOT NULL,
    puzzle_id TEXT NOT NULL,
    PRIMARY KEY(situation, moves, rating, seq)
) WITHOUT ROWID;

CREATE TABLE opening_moves_rating_counts(
    situation TEXT NOT NULL,
    moves INTEGER NOT NULL,
    rating INTEGER NOT NULL,
    n INTEGER NOT NULL,
    PRIMARY KEY(situation, moves, rating)
) WITHOUT ROWID;
"""


def build_moves_indexes(con: sqlite3.Connection) -> None:
    """Строит индексы задач по числу ходов игрока в решении (1..5).

    Вызывается после импорта; для уже импортированной базы — скриптом
    scripts/build_moves_indexes.py. Идемпотентна (таблицы пересоздаются).
    """
    moves_expr = "(length(p.moves) - length(replace(p.moves, ' ', '')) + 1) / 2"
    for table in (
        "moves_rating_index",
        "moves_rating_counts",
        "opening_moves_rating_index",
        "opening_moves_rating_counts",
    ):
        con.execute(f"DELETE FROM {table}")
    con.execute(
        f"""
        INSERT INTO moves_rating_index(motif, moves, rating, seq, puzzle_id)
        SELECT motif, moves, rating,
               ROW_NUMBER() OVER (
                   PARTITION BY motif, moves, rating ORDER BY seq
               ) - 1,
               puzzle_id
        FROM (
            SELECT ri.motif AS motif, {moves_expr} AS moves,
                   ri.rating AS rating, ri.seq AS seq, ri.puzzle_id AS puzzle_id
            FROM rating_index ri
            JOIN puzzles p ON p.id = ri.puzzle_id
        )
        WHERE moves BETWEEN 1 AND 5
        """
    )
    con.execute(
        """
        INSERT INTO moves_rating_counts(motif, moves, rating, n)
        SELECT motif, moves, rating, COUNT(*)
        FROM moves_rating_index
        GROUP BY motif, moves, rating
        """
    )
    con.execute(
        f"""
        INSERT INTO opening_moves_rating_index(situation, moves, rating, seq, puzzle_id)
        SELECT situation, moves, rating,
               ROW_NUMBER() OVER (
                   PARTITION BY situation, moves, rating ORDER BY seq
               ) - 1,
               puzzle_id
        FROM (
            SELECT ri.situation AS situation, {moves_expr} AS moves,
                   ri.rating AS rating, ri.seq AS seq, ri.puzzle_id AS puzzle_id
            FROM opening_rating_index ri
            JOIN puzzles p ON p.id = ri.puzzle_id
        )
        WHERE moves BETWEEN 1 AND 5
        """
    )
    con.execute(
        """
        INSERT INTO opening_moves_rating_counts(situation, moves, rating, n)
        SELECT situation, moves, rating, COUNT(*)
        FROM opening_moves_rating_index
        GROUP BY situation, moves, rating
        """
    )
    con.commit()


@dataclass(frozen=True)
class ImportStats:
    total_rows: int
    bad_rows: int
    eligible: int
    motif_rows: int
    opening_rows: int


def _difficulty_for(rating: int) -> str | None:
    for difficulty in DIFFICULTIES:
        if difficulty.min_rating <= rating <= difficulty.max_rating:
            return difficulty.id
    return None


def import_puzzles(zst_path: Path, db_path: Path) -> ImportStats:
    """Потоково читает CSV Lichess (.zst) и строит SQLite-базу тренировочных задач."""
    zst_path = Path(zst_path)
    db_path = Path(db_path)
    if not zst_path.exists():
        raise FileNotFoundError(f"Не найден файл базы задач: {zst_path}")

    db_path.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = db_path.with_name(db_path.name + ".tmp")
    if tmp_path.exists():
        tmp_path.unlink()

    total = bad = eligible = motif_rows = opening_rows = 0
    counters: dict[tuple[str, str], int] = {}
    opening_counters: dict[tuple[str, str], int] = {}
    rating_counters: dict[tuple[str, int], int] = {}
    opening_rating_counters: dict[tuple[str, int], int] = {}
    puzzles_batch: list[tuple] = []
    training_batch: list[tuple] = []
    opening_batch: list[tuple] = []
    rating_batch: list[tuple] = []
    opening_rating_batch: list[tuple] = []

    decompressor = zstandard.ZstdDecompressor()
    con = sqlite3.connect(tmp_path)
    try:
        con.executescript("PRAGMA journal_mode=OFF; PRAGMA synchronous=OFF; PRAGMA temp_store=MEMORY;")
        con.executescript(SCHEMA)

        with open(zst_path, "rb") as fh:
            stream = decompressor.stream_reader(fh, read_across_frames=True)
            text = io.TextIOWrapper(stream, encoding="utf-8", newline="")
            rows = csv.reader(text)
            header = next(rows, None)
            if header != HEADER:
                raise ValueError(f"Неожиданный заголовок CSV: {header!r}")

            for raw in rows:
                if len(raw) != 11:
                    bad += 1
                    continue
                try:
                    rating = int(raw[3])
                    rd = int(raw[4]) if raw[4] else None
                    popularity = int(raw[5])
                    nb_plays = int(raw[6])
                except ValueError:
                    bad += 1
                    continue

                total += 1
                difficulty = _difficulty_for(rating)
                if difficulty is None or popularity < MIN_POPULARITY or nb_plays < MIN_PLAYS:
                    continue

                themes = raw[7].split()
                themes_set = set(themes)
                if not (themes_set & WINNING_THEMES):
                    continue
                found = [m for m in MOTIF_IDS if m in themes_set]
                opening_tags = raw[9].split()
                matched = (
                    [
                        situation_key(opening_id, situation.id)
                        for opening_id, situation in INDEXED_SITUATIONS
                        if situation.matches(set(opening_tags), themes_set)
                    ]
                    if opening_tags
                    else []
                )
                if not found and not matched:
                    continue

                puzzle_id = raw[0]
                puzzles_batch.append(
                    (
                        puzzle_id,
                        raw[1],
                        raw[2],
                        rating,
                        rd,
                        popularity,
                        nb_plays,
                        " ".join(themes),
                        raw[8],
                        " ".join(opening_tags),
                    )
                )
                if found:
                    eligible += 1
                    for motif in (*found, ANY_MOTIF):
                        key = (motif, difficulty)
                        seq = counters.get(key, 0)
                        counters[key] = seq + 1
                        training_batch.append((motif, difficulty, seq, puzzle_id))
                        motif_rows += 1
                        rating_key = (motif, rating)
                        rating_seq = rating_counters.get(rating_key, 0)
                        rating_counters[rating_key] = rating_seq + 1
                        rating_batch.append((motif, rating, rating_seq, puzzle_id))
                for situation in matched:
                    key = (situation, difficulty)
                    seq = opening_counters.get(key, 0)
                    opening_counters[key] = seq + 1
                    opening_batch.append((situation, difficulty, seq, puzzle_id))
                    opening_rows += 1
                    rating_key = (situation, rating)
                    rating_seq = opening_rating_counters.get(rating_key, 0)
                    opening_rating_counters[rating_key] = rating_seq + 1
                    opening_rating_batch.append((situation, rating, rating_seq, puzzle_id))

                if len(puzzles_batch) >= BATCH_SIZE:
                    con.executemany("INSERT INTO puzzles VALUES (?,?,?,?,?,?,?,?,?,?)", puzzles_batch)
                    con.executemany("INSERT INTO training VALUES (?,?,?,?)", training_batch)
                    con.executemany("INSERT INTO opening_training VALUES (?,?,?,?)", opening_batch)
                    con.executemany("INSERT INTO rating_index VALUES (?,?,?,?)", rating_batch)
                    con.executemany("INSERT INTO opening_rating_index VALUES (?,?,?,?)", opening_rating_batch)
                    puzzles_batch.clear()
                    training_batch.clear()
                    opening_batch.clear()
                    rating_batch.clear()
                    opening_rating_batch.clear()

        if puzzles_batch:
            con.executemany("INSERT INTO puzzles VALUES (?,?,?,?,?,?,?,?,?,?)", puzzles_batch)
            con.executemany("INSERT INTO training VALUES (?,?,?,?)", training_batch)
            con.executemany("INSERT INTO opening_training VALUES (?,?,?,?)", opening_batch)
            con.executemany("INSERT INTO rating_index VALUES (?,?,?,?)", rating_batch)
            con.executemany("INSERT INTO opening_rating_index VALUES (?,?,?,?)", opening_rating_batch)
        con.executemany(
            "INSERT INTO training_counts VALUES (?,?,?)",
            [(motif, difficulty, n) for (motif, difficulty), n in counters.items()],
        )
        con.executemany(
            "INSERT INTO opening_counts VALUES (?,?,?)",
            [(situation, difficulty, n) for (situation, difficulty), n in opening_counters.items()],
        )
        con.executemany(
            "INSERT INTO rating_counts VALUES (?,?,?)",
            [(motif, rating, n) for (motif, rating), n in rating_counters.items()],
        )
        con.executemany(
            "INSERT INTO opening_rating_counts VALUES (?,?,?)",
            [(situation, rating, n) for (situation, rating), n in opening_rating_counters.items()],
        )
        con.commit()
        build_moves_indexes(con)
    except Exception:
        con.close()
        if tmp_path.exists():
            tmp_path.unlink()
        raise
    con.close()

    os.replace(tmp_path, db_path)
    return ImportStats(
        total_rows=total,
        bad_rows=bad,
        eligible=eligible,
        motif_rows=motif_rows,
        opening_rows=opening_rows,
    )
