from __future__ import annotations

import random
import sqlite3
from collections.abc import Callable

import chess

from .config import ANY_MOTIF, MOTIF_IDS, MOTIFS
from .openings import OPENING_BY_ID, get_situation, situation_key
from .schemas import OpeningPuzzleOut, PuzzleOut

MOTIF_TITLES: dict[str, str] = {m.id: m.title for m in MOTIFS}

_PUZZLE_COLUMNS = "p.id, p.fen, p.moves, p.rating, p.themes, p.game_url"


def _pick_by_seq(
    n: int,
    fetch_by_seq: Callable[[int], sqlite3.Row | None],
    exclude: set[str],
    rng: random.Random | None,
) -> sqlite3.Row | None:
    """Случайная строка по плотному seq 0..n-1 с соблюдением exclude.

    seq плотный, поэтому len(exclude)+1 последовательных попыток гарантированно
    находят неисключённую задачу, если она есть. Если исключена вся выборка —
    возвращается случайная строка, чтобы не зависнуть.
    """
    if n == 0:
        return None
    rng = rng or random
    start = rng.randrange(n)
    for offset in range(min(n, len(exclude) + 1)):
        row = fetch_by_seq((start + offset) % n)
        if row is not None and row["id"] not in exclude:
            return row
    return fetch_by_seq(rng.randrange(n))


def count_puzzles(con: sqlite3.Connection, motif: str, difficulty: str) -> int:
    row = con.execute(
        "SELECT n FROM training_counts WHERE motif = ? AND difficulty = ?",
        (motif, difficulty),
    ).fetchone()
    return int(row["n"]) if row is not None else 0


def _fetch_training(con: sqlite3.Connection, motif: str, difficulty: str, seq: int) -> sqlite3.Row | None:
    return con.execute(
        f"""
        SELECT {_PUZZLE_COLUMNS}
        FROM training t
        JOIN puzzles p ON p.id = t.puzzle_id
        WHERE t.motif = ? AND t.difficulty = ? AND t.seq = ?
        """,
        (motif, difficulty, seq),
    ).fetchone()


def pick_puzzle(
    con: sqlite3.Connection,
    motif: str,
    difficulty: str,
    exclude: set[str],
    rng: random.Random | None = None,
) -> sqlite3.Row | None:
    n = count_puzzles(con, motif, difficulty)
    return _pick_by_seq(n, lambda seq: _fetch_training(con, motif, difficulty, seq), exclude, rng)


def build_puzzle(row: sqlite3.Row, requested_motif: str, difficulty: str) -> PuzzleOut:
    uci = row["moves"].split()
    if not uci:
        raise ValueError("пустой список ходов")

    board = chess.Board(row["fen"])
    board.push(chess.Move.from_uci(uci[0]))

    themes = row["themes"].split()
    if requested_motif == ANY_MOTIF:
        motif: str | None = next((m for m in MOTIF_IDS if m in themes), None)
    else:
        motif = requested_motif

    return PuzzleOut(
        id=row["id"],
        fen=board.fen(),
        moves=uci[1:],
        rating=row["rating"],
        themes=themes,
        motif=motif,
        motif_title=MOTIF_TITLES.get(motif, "Тактика"),
        difficulty=difficulty,
        side_to_move="white" if board.turn == chess.WHITE else "black",
        game_url=row["game_url"],
    )


# ---------- Дебюты ----------


def count_opening_puzzles(
    con: sqlite3.Connection, opening_id: str, situation_id: str, difficulty: str
) -> int:
    row = con.execute(
        "SELECT n FROM opening_counts WHERE situation = ? AND difficulty = ?",
        (situation_key(opening_id, situation_id), difficulty),
    ).fetchone()
    return int(row["n"]) if row is not None else 0


def _fetch_opening(
    con: sqlite3.Connection, opening_id: str, situation_id: str, difficulty: str, seq: int
) -> sqlite3.Row | None:
    return con.execute(
        f"""
        SELECT {_PUZZLE_COLUMNS}
        FROM opening_training t
        JOIN puzzles p ON p.id = t.puzzle_id
        WHERE t.situation = ? AND t.difficulty = ? AND t.seq = ?
        """,
        (situation_key(opening_id, situation_id), difficulty, seq),
    ).fetchone()


def pick_opening_puzzle(
    con: sqlite3.Connection,
    opening_id: str,
    situation_id: str,
    difficulty: str,
    exclude: set[str],
    rng: random.Random | None = None,
) -> sqlite3.Row | None:
    n = count_opening_puzzles(con, opening_id, situation_id, difficulty)
    return _pick_by_seq(
        n, lambda seq: _fetch_opening(con, opening_id, situation_id, difficulty, seq), exclude, rng
    )


def build_opening_puzzle(
    row: sqlite3.Row, opening_id: str, situation_id: str, difficulty: str
) -> OpeningPuzzleOut:
    opening = OPENING_BY_ID[opening_id]
    situation = get_situation(opening_id, situation_id)
    if situation is None:
        raise ValueError(f"неизвестная ситуация {opening_id}/{situation_id}")
    base = build_puzzle(row, ANY_MOTIF, difficulty)
    return OpeningPuzzleOut(
        **base.model_dump(),
        opening_id=opening.id,
        opening_title=opening.title,
        situation_id=situation.id,
        situation_title=situation.title,
    )
