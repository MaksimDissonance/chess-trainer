from __future__ import annotations

import math
import random
import sqlite3
from collections.abc import Callable

import chess

from .config import (
    ANY_MOTIF,
    DIFFICULTY_BY_ID,
    MAX_RATING,
    MIN_RATING,
    MOTIF_IDS,
    MOTIFS,
)
from .openings import OPENING_BY_ID, get_situation, situation_key
from .schemas import OpeningPuzzleOut, PuzzleOut

MOTIF_TITLES: dict[str, str] = {m.id: m.title for m in MOTIFS}

_PUZZLE_COLUMNS = "p.id, p.fen, p.moves, p.rating, p.themes, p.game_url"

MIN_SOLUTION_MOVES = 1
MAX_SOLUTION_MOVES = 5
_SOLUTION_MOVES_ATTEMPTS = 600


def puzzle_solution_moves(row: sqlite3.Row) -> int:
    """Сколько ходов делает игрок в решении задачи.

    В puzzles.moves лежат все ходы задачи, включая первый ход соперника;
    ходов игрока — половина общего числа полуходов.
    """
    return len(str(row["moves"]).split()) // 2


def _moves_accept(solution_moves: int | None) -> Callable[[sqlite3.Row], bool] | None:
    if solution_moves is None:
        return None
    return lambda row: puzzle_solution_moves(row) == solution_moves


def _has_table(con: sqlite3.Connection, name: str) -> bool:
    row = con.execute(
        "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?", (name,)
    ).fetchone()
    return row is not None


def _moves_count_rows(
    con: sqlite3.Connection,
    table: str,
    key_column: str,
    key_value: str,
    moves: int,
    min_rating: int,
    max_rating: int,
) -> list[tuple[int, int]]:
    rows = con.execute(
        f"SELECT rating, n FROM {table} WHERE {key_column} = ? AND moves = ? "
        "AND rating BETWEEN ? AND ? ORDER BY rating",
        (key_value, moves, min_rating, max_rating),
    ).fetchall()
    return [(int(row["rating"]), int(row["n"])) for row in rows]


def _pick_by_seq_filtered(
    n: int,
    fetch_by_seq: Callable[[int], sqlite3.Row | None],
    exclude: set[str],
    rng: random.Random | None,
    accept: Callable[[sqlite3.Row], bool],
) -> sqlite3.Row | None:
    """Случайная выборка по seq с отбором по числу ходов (rejection sampling)."""
    if n == 0:
        return None
    rng = rng or random
    for _ in range(_SOLUTION_MOVES_ATTEMPTS):
        row = fetch_by_seq(rng.randrange(n))
        if row is not None and row["id"] not in exclude and accept(row):
            return row
    return None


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
    solution_moves: int | None = None,
) -> sqlite3.Row | None:
    n = count_puzzles(con, motif, difficulty)
    fetch = lambda seq: _fetch_training(con, motif, difficulty, seq)
    if solution_moves is not None and _has_table(con, "moves_rating_index"):
        preset = DIFFICULTY_BY_ID.get(difficulty)
        if preset is not None:
            return pick_puzzle_by_rating(
                con, motif, preset.min_rating, preset.max_rating, exclude, rng, solution_moves
            )
    accept = _moves_accept(solution_moves)
    if accept is not None:
        return _pick_by_seq_filtered(n, fetch, exclude, rng, accept)
    return _pick_by_seq(n, fetch, exclude, rng)


def fetch_puzzle_by_id(con: sqlite3.Connection, puzzle_id: str) -> sqlite3.Row | None:
    return con.execute(
        f"SELECT {_PUZZLE_COLUMNS} FROM puzzles p WHERE p.id = ?", (puzzle_id,)
    ).fetchone()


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
    solution_moves: int | None = None,
) -> sqlite3.Row | None:
    n = count_opening_puzzles(con, opening_id, situation_id, difficulty)
    fetch = lambda seq: _fetch_opening(con, opening_id, situation_id, difficulty, seq)
    if solution_moves is not None and _has_table(con, "opening_moves_rating_index"):
        preset = DIFFICULTY_BY_ID.get(difficulty)
        if preset is not None:
            return pick_opening_puzzle_by_rating(
                con,
                opening_id,
                situation_id,
                preset.min_rating,
                preset.max_rating,
                exclude,
                rng,
                solution_moves,
            )
    accept = _moves_accept(solution_moves)
    if accept is not None:
        return _pick_by_seq_filtered(n, fetch, exclude, rng, accept)
    return _pick_by_seq(n, fetch, exclude, rng)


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


# ---------- Произвольный диапазон рейтинга ----------


def _rating_count_rows(
    con: sqlite3.Connection, table: str, key_column: str, key_value: str, min_rating: int, max_rating: int
) -> list[tuple[int, int]]:
    rows = con.execute(
        f"SELECT rating, n FROM {table} WHERE {key_column} = ? AND rating BETWEEN ? AND ? ORDER BY rating",
        (key_value, min_rating, max_rating),
    ).fetchall()
    return [(int(row["rating"]), int(row["n"])) for row in rows]


def _pick_by_rating(
    count_rows: list[tuple[int, int]],
    fetch_at: Callable[[int, int], sqlite3.Row | None],
    exclude: set[str],
    rng: random.Random | None,
    accept: Callable[[sqlite3.Row], bool] | None = None,
    allow_excluded: bool = True,
) -> sqlite3.Row | None:
    """Взвешенный случайный выбор задачи из диапазона рейтинга.

    count_rows = [(рейтинг, число задач)] по возрастанию рейтинга. Задачи внутри
    одного рейтинга пронумерованы плотно (seq 0..n-1). Без accept — прежнее
    детерминированное скольжение по кругу; с accept (фильтр по числу ходов) —
    rejection sampling до 600 попыток.
    """
    total = sum(n for _, n in count_rows)
    if total == 0:
        return None
    rng = rng or random

    def fetch_position(position: int) -> sqlite3.Row | None:
        for rating, n in count_rows:
            if position < n:
                return fetch_at(rating, position)
            position -= n
        return None

    if accept is None:
        start = rng.randrange(total)
        for offset in range(min(total, len(exclude) + 1)):
            row = fetch_position((start + offset) % total)
            if row is not None and row["id"] not in exclude:
                return row
        if allow_excluded:
            return fetch_position(rng.randrange(total))
        return None

    for _ in range(_SOLUTION_MOVES_ATTEMPTS):
        row = fetch_position(rng.randrange(total))
        if row is not None and row["id"] not in exclude and accept(row):
            return row
    if allow_excluded:
        for _ in range(_SOLUTION_MOVES_ATTEMPTS):
            row = fetch_position(rng.randrange(total))
            if row is not None and accept(row):
                return row
    return None


def pick_puzzle_by_rating(
    con: sqlite3.Connection,
    motif: str,
    min_rating: int,
    max_rating: int,
    exclude: set[str],
    rng: random.Random | None = None,
    solution_moves: int | None = None,
) -> sqlite3.Row | None:
    if solution_moves is not None and _has_table(con, "moves_rating_index"):
        count_rows = _moves_count_rows(
            con, "moves_rating_counts", "motif", motif, solution_moves, min_rating, max_rating
        )

        def fetch_moves_at(rating: int, seq: int) -> sqlite3.Row | None:
            return con.execute(
                f"""
                SELECT {_PUZZLE_COLUMNS}
                FROM moves_rating_index t
                JOIN puzzles p ON p.id = t.puzzle_id
                WHERE t.motif = ? AND t.moves = ? AND t.rating = ? AND t.seq = ?
                """,
                (motif, solution_moves, rating, seq),
            ).fetchone()

        return _pick_by_rating(count_rows, fetch_moves_at, exclude, rng)

    count_rows = _rating_count_rows(con, "rating_counts", "motif", motif, min_rating, max_rating)

    def fetch_at(rating: int, seq: int) -> sqlite3.Row | None:
        return con.execute(
            f"""
            SELECT {_PUZZLE_COLUMNS}
            FROM rating_index t
            JOIN puzzles p ON p.id = t.puzzle_id
            WHERE t.motif = ? AND t.rating = ? AND t.seq = ?
            """,
            (motif, rating, seq),
        ).fetchone()

    return _pick_by_rating(
        count_rows, fetch_at, exclude, rng, accept=_moves_accept(solution_moves)
    )


def pick_opening_puzzle_by_rating(
    con: sqlite3.Connection,
    opening_id: str,
    situation_id: str,
    min_rating: int,
    max_rating: int,
    exclude: set[str],
    rng: random.Random | None = None,
    solution_moves: int | None = None,
) -> sqlite3.Row | None:
    key = situation_key(opening_id, situation_id)
    if solution_moves is not None and _has_table(con, "opening_moves_rating_index"):
        moves_rows = _moves_count_rows(
            con,
            "opening_moves_rating_counts",
            "situation",
            key,
            solution_moves,
            min_rating,
            max_rating,
        )

        def fetch_moves_at(rating: int, seq: int) -> sqlite3.Row | None:
            return con.execute(
                f"""
                SELECT {_PUZZLE_COLUMNS}
                FROM opening_moves_rating_index t
                JOIN puzzles p ON p.id = t.puzzle_id
                WHERE t.situation = ? AND t.moves = ? AND t.rating = ? AND t.seq = ?
                """,
                (key, solution_moves, rating, seq),
            ).fetchone()

        return _pick_by_rating(moves_rows, fetch_moves_at, exclude, rng)

    count_rows = _rating_count_rows(
        con, "opening_rating_counts", "situation", key, min_rating, max_rating
    )

    def fetch_at(rating: int, seq: int) -> sqlite3.Row | None:
        return con.execute(
            f"""
            SELECT {_PUZZLE_COLUMNS}
            FROM opening_rating_index t
            JOIN puzzles p ON p.id = t.puzzle_id
            WHERE t.situation = ? AND t.rating = ? AND t.seq = ?
            """,
            (key, rating, seq),
        ).fetchone()

    return _pick_by_rating(
        count_rows, fetch_at, exclude, rng, accept=_moves_accept(solution_moves)
    )


ADAPTIVE_WINDOW = 200
ADAPTIVE_SIGMA = 80.0


def _pick_near_rating(
    count_rows: list[tuple[int, int]],
    target: float,
    fetch_at: Callable[[int, int], sqlite3.Row | None],
    exclude: set[str],
    rng: random.Random | None,
    sigma: float,
    allow_excluded: bool = False,
    accept: Callable[[sqlite3.Row], bool] | None = None,
) -> sqlite3.Row | None:
    """Случайный рейтинг с гауссовым весом вокруг цели и случайная задача внутри рейтинга."""
    if not count_rows:
        return None
    rng = rng or random
    weights = [n * math.exp(-0.5 * ((r - target) / sigma) ** 2) for r, n in count_rows]
    if sum(weights) <= 0:
        weights = [float(n) for _, n in count_rows]
    for _ in range(3):
        rating, n = rng.choices(count_rows, weights=weights, k=1)[0]
        for _ in range(min(n, 20)):
            row = fetch_at(rating, rng.randrange(n))
            if (
                row is not None
                and row["id"] not in exclude
                and (accept is None or accept(row))
            ):
                return row
        if n <= 200:
            for seq in range(n):
                row = fetch_at(rating, seq)
                if (
                    row is not None
                    and row["id"] not in exclude
                    and (accept is None or accept(row))
                ):
                    return row
    result = _pick_by_rating(
        count_rows,
        fetch_at,
        exclude,
        rng,
        accept=accept,
        allow_excluded=allow_excluded or accept is None,
    )
    if result is None:
        return None
    if accept is not None and not accept(result):
        return None
    if result["id"] in exclude and not allow_excluded:
        return None
    return result


def _pick_near_rating_with_fallback(
    fetch_rows: Callable[[int, int], list[tuple[int, int]]],
    target: float,
    fetch_at: Callable[[int, int], sqlite3.Row | None],
    exclude: set[str],
    rng: random.Random | None,
    sigma: float,
    window: int,
    allow_excluded: bool,
    accept: Callable[[sqlite3.Row], bool] | None = None,
) -> sqlite3.Row | None:
    lo = max(MIN_RATING, int(target) - window)
    hi = min(MAX_RATING, int(target) + window)
    window_rows = fetch_rows(lo, hi)
    if window_rows:
        row = _pick_near_rating(
            window_rows, target, fetch_at, exclude, rng, sigma, accept=accept
        )
        if row is not None:
            return row
    full_rows = fetch_rows(MIN_RATING, MAX_RATING)
    if full_rows and full_rows != window_rows:
        row = _pick_near_rating(
            full_rows, target, fetch_at, exclude, rng, sigma, accept=accept
        )
        if row is not None:
            return row
    elif window_rows and not full_rows:
        return None
    if allow_excluded and full_rows:
        return _pick_near_rating(
            full_rows,
            target,
            fetch_at,
            exclude,
            rng,
            sigma,
            allow_excluded=True,
            accept=accept,
        )
    return None


def pick_puzzle_near_rating(
    con: sqlite3.Connection,
    motif: str,
    target: float,
    exclude: set[str],
    rng: random.Random | None = None,
    sigma: float = ADAPTIVE_SIGMA,
    window: int = ADAPTIVE_WINDOW,
    allow_excluded: bool = False,
    solution_moves: int | None = None,
) -> sqlite3.Row | None:
    """Задача тактики около target: рейтинги в окне ±window, вес по близости к цели."""
    if solution_moves is not None and _has_table(con, "moves_rating_index"):

        def fetch_moves_at(rating: int, seq: int) -> sqlite3.Row | None:
            return con.execute(
                f"""
                SELECT {_PUZZLE_COLUMNS}
                FROM moves_rating_index t
                JOIN puzzles p ON p.id = t.puzzle_id
                WHERE t.motif = ? AND t.moves = ? AND t.rating = ? AND t.seq = ?
                """,
                (motif, solution_moves, rating, seq),
            ).fetchone()

        return _pick_near_rating_with_fallback(
            lambda lo, hi: _moves_count_rows(
                con, "moves_rating_counts", "motif", motif, solution_moves, lo, hi
            ),
            target,
            fetch_moves_at,
            exclude,
            rng,
            sigma,
            window,
            allow_excluded,
        )

    def fetch_at(rating: int, seq: int) -> sqlite3.Row | None:
        return con.execute(
            f"""
            SELECT {_PUZZLE_COLUMNS}
            FROM rating_index t
            JOIN puzzles p ON p.id = t.puzzle_id
            WHERE t.motif = ? AND t.rating = ? AND t.seq = ?
            """,
            (motif, rating, seq),
        ).fetchone()

    return _pick_near_rating_with_fallback(
        lambda lo, hi: _rating_count_rows(con, "rating_counts", "motif", motif, lo, hi),
        target,
        fetch_at,
        exclude,
        rng,
        sigma,
        window,
        allow_excluded,
        accept=_moves_accept(solution_moves),
    )


def pick_opening_puzzle_near_rating(
    con: sqlite3.Connection,
    opening_id: str,
    situation_id: str,
    target: float,
    exclude: set[str],
    rng: random.Random | None = None,
    sigma: float = ADAPTIVE_SIGMA,
    window: int = ADAPTIVE_WINDOW,
    allow_excluded: bool = False,
    solution_moves: int | None = None,
) -> sqlite3.Row | None:
    key = situation_key(opening_id, situation_id)
    if solution_moves is not None and _has_table(con, "opening_moves_rating_index"):

        def fetch_moves_at(rating: int, seq: int) -> sqlite3.Row | None:
            return con.execute(
                f"""
                SELECT {_PUZZLE_COLUMNS}
                FROM opening_moves_rating_index t
                JOIN puzzles p ON p.id = t.puzzle_id
                WHERE t.situation = ? AND t.moves = ? AND t.rating = ? AND t.seq = ?
                """,
                (key, solution_moves, rating, seq),
            ).fetchone()

        return _pick_near_rating_with_fallback(
            lambda lo, hi: _moves_count_rows(
                con,
                "opening_moves_rating_counts",
                "situation",
                key,
                solution_moves,
                lo,
                hi,
            ),
            target,
            fetch_moves_at,
            exclude,
            rng,
            sigma,
            window,
            allow_excluded,
        )

    def fetch_at(rating: int, seq: int) -> sqlite3.Row | None:
        return con.execute(
            f"""
            SELECT {_PUZZLE_COLUMNS}
            FROM opening_rating_index t
            JOIN puzzles p ON p.id = t.puzzle_id
            WHERE t.situation = ? AND t.rating = ? AND t.seq = ?
            """,
            (key, rating, seq),
        ).fetchone()

    return _pick_near_rating_with_fallback(
        lambda lo, hi: _rating_count_rows(
            con, "opening_rating_counts", "situation", key, lo, hi
        ),
        target,
        fetch_at,
        exclude,
        rng,
        sigma,
        window,
        allow_excluded,
        accept=_moves_accept(solution_moves),
    )


def count_opening_puzzles_in_range(
    con: sqlite3.Connection,
    opening_id: str,
    situation_id: str,
    min_rating: int,
    max_rating: int,
) -> int:
    row = con.execute(
        "SELECT COALESCE(SUM(n), 0) AS total FROM opening_rating_counts "
        "WHERE situation = ? AND rating BETWEEN ? AND ?",
        (situation_key(opening_id, situation_id), min_rating, max_rating),
    ).fetchone()
    return int(row["total"]) if row is not None else 0
