from __future__ import annotations

import random
import sqlite3

import chess

from .config import ANY_MOTIF, MOTIF_IDS, MOTIFS
from .schemas import PuzzleOut

MOTIF_TITLES: dict[str, str] = {m.id: m.title for m in MOTIFS}


def count_puzzles(con: sqlite3.Connection, motif: str, difficulty: str) -> int:
    row = con.execute(
        "SELECT n FROM training_counts WHERE motif = ? AND difficulty = ?",
        (motif, difficulty),
    ).fetchone()
    return int(row["n"]) if row is not None else 0


def _fetch_by_seq(
    con: sqlite3.Connection, motif: str, difficulty: str, seq: int
) -> sqlite3.Row | None:
    return con.execute(
        """
        SELECT p.id, p.fen, p.moves, p.rating, p.themes, p.game_url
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
    rng = rng or random
    n = count_puzzles(con, motif, difficulty)
    if n == 0:
        return None
    # seq плотный (0..n-1), поэтому len(exclude)+1 последовательных попыток
    # гарантированно находят неисключённую задачу, если она есть.
    start = rng.randrange(n)
    for offset in range(min(n, len(exclude) + 1)):
        row = _fetch_by_seq(con, motif, difficulty, (start + offset) % n)
        if row is not None and row["id"] not in exclude:
            return row
    # Все задачи выборки в exclude — возвращаем случайную, чтобы не зависнуть.
    return _fetch_by_seq(con, motif, difficulty, rng.randrange(n))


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
