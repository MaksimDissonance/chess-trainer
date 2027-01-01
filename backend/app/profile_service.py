from __future__ import annotations

import sqlite3
from datetime import datetime, timezone
from statistics import median

from .config import MOTIF_IDS, MOTIFS
from .glicko import (
    INITIAL_RD,
    INITIAL_VOLATILITY,
    GlickoRating,
    performance_score,
    update_rating,
)
from .openings import OPENING_BY_ID
from .schemas import (
    AttemptIn,
    AttemptResultOut,
    DepthMedianOut,
    ProfileCategoryOut,
    ProfileOut,
    TrainingStatsOut,
)

DEFAULT_CHESS_COM_RATING = 1200
MIN_CHESS_COM_RATING = 100
MAX_CHESS_COM_RATING = 3500
MAX_DURATION_MS = 3_600_000
MAX_SOLUTION_MOVES = 10
RATED_KINDS: frozenset[str] = frozenset({"tactics", "opening"})
UNRATED_KINDS: frozenset[str] = frozenset({"theory", "game_mistakes"})
VALID_KINDS = RATED_KINDS | UNRATED_KINDS
VALID_RESULTS: frozenset[str] = frozenset({"clean", "mistakes", "revealed"})

MOTIF_TITLES: dict[str, str] = {m.id: m.title for m in MOTIFS}


def tactic_category(motif: str) -> str:
    return f"tactics:{motif}"


RATED_CATEGORIES: tuple[str, ...] = (
    "tactics",
    "openings",
    *(tactic_category(m) for m in MOTIF_IDS),
)

CATEGORY_TITLES: dict[str, str] = {
    "tactics": "Тактика",
    "openings": "Дебютные задачи",
    "theory": "Теория дебютов",
    "game_mistakes": "Тренировка ошибок",
    **{tactic_category(m): MOTIF_TITLES[m] for m in MOTIF_IDS},
}


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _validate_rating(rating: int) -> int:
    if isinstance(rating, bool) or not isinstance(rating, int):
        raise ValueError("Рейтинг chess.com должен быть целым числом")
    if not (MIN_CHESS_COM_RATING <= rating <= MAX_CHESS_COM_RATING):
        raise ValueError(
            f"Рейтинг chess.com должен быть от {MIN_CHESS_COM_RATING} до {MAX_CHESS_COM_RATING}"
        )
    return rating


def get_chess_com_rating(con: sqlite3.Connection) -> int:
    row = con.execute("SELECT value FROM settings WHERE key = 'chess_com_rating'").fetchone()
    if row is None:
        con.execute(
            "INSERT OR IGNORE INTO settings(key, value) VALUES ('chess_com_rating', ?)",
            (str(DEFAULT_CHESS_COM_RATING),),
        )
        con.commit()
        return DEFAULT_CHESS_COM_RATING
    try:
        return int(row["value"])
    except (TypeError, ValueError):
        return DEFAULT_CHESS_COM_RATING


def _ensure_ratings(con: sqlite3.Connection) -> int:
    chess_rating = get_chess_com_rating(con)
    existing = {
        row["category"] for row in con.execute("SELECT category FROM ratings").fetchall()
    }
    missing = [cat for cat in RATED_CATEGORIES if cat not in existing]
    if missing:
        now = _now()
        con.executemany(
            "INSERT INTO ratings(category, rating, rd, volatility, updated_at) VALUES (?, ?, ?, ?, ?)",
            [(cat, float(chess_rating), INITIAL_RD, INITIAL_VOLATILITY, now) for cat in missing],
        )
        con.commit()
    return chess_rating


def load_rating_states(con: sqlite3.Connection) -> dict[str, GlickoRating]:
    _ensure_ratings(con)
    return {
        row["category"]: GlickoRating(
            rating=float(row["rating"]),
            rd=float(row["rd"]),
            volatility=float(row["volatility"]),
        )
        for row in con.execute("SELECT category, rating, rd, volatility FROM ratings").fetchall()
    }


def _attempt_aggregates(con: sqlite3.Connection) -> dict[str, dict[str, float | int | None]]:
    """Сводка по категориям попыток: всего, решено, среднее время (без revealed), последнее время."""
    result: dict[str, dict[str, float | int | None]] = {}
    for row in con.execute(
        """
        SELECT category,
               COUNT(*) AS attempts,
               SUM(CASE WHEN result != 'revealed' THEN 1 ELSE 0 END) AS solved,
               AVG(CASE WHEN result != 'revealed' THEN duration_ms END) AS avg_ms
        FROM attempts
        GROUP BY category
        """
    ).fetchall():
        result[row["category"]] = {
            "attempts": int(row["attempts"]),
            "solved": int(row["solved"] or 0),
            "avg_ms": float(row["avg_ms"]) if row["avg_ms"] is not None else None,
            "last_ms": None,
        }
    for row in con.execute(
        """
        SELECT a.category, a.duration_ms
        FROM attempts a
        JOIN (SELECT category, MAX(id) AS max_id FROM attempts GROUP BY category) last
          ON last.max_id = a.id
        """
    ).fetchall():
        result[row["category"]]["last_ms"] = int(row["duration_ms"])

    # Приёмы: агрегаты по motif внутри kind='tactics'.
    for row in con.execute(
        """
        SELECT motif,
               COUNT(*) AS attempts,
               SUM(CASE WHEN result != 'revealed' THEN 1 ELSE 0 END) AS solved,
               AVG(CASE WHEN result != 'revealed' THEN duration_ms END) AS avg_ms
        FROM attempts
        WHERE kind = 'tactics' AND motif IS NOT NULL
        GROUP BY motif
        """
    ).fetchall():
        result[tactic_category(row["motif"])] = {
            "attempts": int(row["attempts"]),
            "solved": int(row["solved"] or 0),
            "avg_ms": float(row["avg_ms"]) if row["avg_ms"] is not None else None,
            "last_ms": None,
        }
    for row in con.execute(
        """
        SELECT a.motif, a.duration_ms
        FROM attempts a
        JOIN (
            SELECT motif, MAX(id) AS max_id FROM attempts
            WHERE kind = 'tactics' AND motif IS NOT NULL GROUP BY motif
        ) last ON last.max_id = a.id
        """
    ).fetchall():
        result[tactic_category(row["motif"])]["last_ms"] = int(row["duration_ms"])
    return result


def training_stats(con: sqlite3.Connection) -> TrainingStatsOut:
    """Процессные метрики тактики.

    Свежая попытка — первое обращение к задаче (puzzle_id), повторная — все последующие.
    «Решено» здесь значит «не открывал решение» (clean или mistakes) — как в остальном профиле.
    Медиана времени считается по отвеченным попыткам с известной глубиной (solution_moves).
    """
    rows = con.execute(
        """
        SELECT puzzle_id, result, duration_ms, solution_moves
        FROM attempts
        WHERE kind = 'tactics'
        ORDER BY id
        """
    ).fetchall()
    fresh_attempts = fresh_solved = repeat_attempts = repeat_solved = 0
    seen: set[str] = set()
    durations_by_moves: dict[int, list[int]] = {}
    for row in rows:
        puzzle_id = row["puzzle_id"]
        is_repeat = puzzle_id is not None and puzzle_id in seen
        if puzzle_id is not None:
            seen.add(puzzle_id)
        answered = row["result"] != "revealed"
        if is_repeat:
            repeat_attempts += 1
            if answered:
                repeat_solved += 1
        else:
            fresh_attempts += 1
            if answered:
                fresh_solved += 1
        moves = row["solution_moves"]
        if answered and moves is not None:
            durations_by_moves.setdefault(int(moves), []).append(int(row["duration_ms"]))
    depth_medians = [
        DepthMedianOut(
            moves=moves,
            attempts=len(values),
            median_ms=round(median(values)),
        )
        for moves, values in sorted(durations_by_moves.items())
    ]
    return TrainingStatsOut(
        fresh_attempts=fresh_attempts,
        fresh_solved=fresh_solved,
        repeat_attempts=repeat_attempts,
        repeat_solved=repeat_solved,
        depth_medians=depth_medians,
    )


def get_profile(con: sqlite3.Connection) -> ProfileOut:
    chess_rating = _ensure_ratings(con)
    states = {
        row["category"]: (float(row["rating"]), float(row["rd"]))
        for row in con.execute("SELECT category, rating, rd FROM ratings").fetchall()
    }
    aggregates = _attempt_aggregates(con)

    def make(key: str, rated: bool) -> ProfileCategoryOut:
        agg = aggregates.get(key, {})
        attempts = int(agg.get("attempts", 0) or 0)
        solved = int(agg.get("solved", 0) or 0)
        avg_ms = agg.get("avg_ms")
        last_ms = agg.get("last_ms")
        if rated:
            rating_value, rd_value = states.get(key, (float(chess_rating), INITIAL_RD))
        else:
            rating_value, rd_value = 0.0, 0.0
        return ProfileCategoryOut(
            key=key,
            title=CATEGORY_TITLES.get(key, key),
            rated=rated,
            rating=round(rating_value),
            rd=round(rd_value),
            attempts=attempts,
            solved=solved,
            avg_time_ms=round(avg_ms) if avg_ms is not None else None,
            last_duration_ms=int(last_ms) if last_ms is not None else None,
        )

    categories: list[ProfileCategoryOut] = [
        make("tactics", True),
        make("openings", True),
        *(make(tactic_category(m), True) for m in MOTIF_IDS),
        make("theory", False),
        make("game_mistakes", False),
    ]
    total_row = con.execute("SELECT COUNT(*) AS n FROM attempts").fetchone()
    solved_row = con.execute(
        """
        SELECT COUNT(*) AS n FROM attempts
        WHERE kind IN ('tactics', 'opening', 'game_mistakes') AND result != 'revealed'
        """
    ).fetchone()
    return ProfileOut(
        chess_com_rating=chess_rating,
        total_attempts=int(total_row["n"]) if total_row is not None else 0,
        total_solved=int(solved_row["n"]) if solved_row is not None else 0,
        categories=categories,
        training_stats=training_stats(con),
    )


def set_chess_com_rating(con: sqlite3.Connection, rating: int) -> ProfileOut:
    rating = _validate_rating(rating)
    _ensure_ratings(con)
    con.execute(
        "INSERT INTO settings(key, value) VALUES ('chess_com_rating', ?) "
        "ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        (str(rating),),
    )
    aggregates = _attempt_aggregates(con)
    now = _now()
    for category in RATED_CATEGORIES:
        attempts = int(aggregates.get(category, {}).get("attempts", 0) or 0)
        if attempts == 0:
            con.execute(
                "UPDATE ratings SET rating = ?, rd = ?, volatility = ?, updated_at = ? "
                "WHERE category = ?",
                (float(rating), INITIAL_RD, INITIAL_VOLATILITY, now, category),
            )
    con.commit()
    return get_profile(con)


def _validate_attempt(data: AttemptIn) -> None:
    if data.kind not in VALID_KINDS:
        raise ValueError(f"Неизвестный тип задачи: {data.kind}")
    if data.result not in VALID_RESULTS:
        raise ValueError(f"Неизвестный результат: {data.result}")
    if isinstance(data.duration_ms, bool) or not isinstance(data.duration_ms, int):
        raise ValueError("Время решения должно быть целым числом миллисекунд")
    if data.duration_ms < 0 or data.duration_ms > MAX_DURATION_MS:
        raise ValueError(f"Время решения должно быть от 0 до {MAX_DURATION_MS} мс")
    if data.motif is not None and data.motif not in MOTIF_IDS:
        raise ValueError(f"Неизвестный приём: {data.motif}")
    if data.opening_id is not None and data.opening_id not in OPENING_BY_ID:
        raise ValueError(f"Неизвестный дебют: {data.opening_id}")
    if data.solution_moves is not None:
        if isinstance(data.solution_moves, bool) or not isinstance(data.solution_moves, int):
            raise ValueError("Число ходов в решении должно быть целым числом")
        if not (1 <= data.solution_moves <= MAX_SOLUTION_MOVES):
            raise ValueError(f"Число ходов в решении должно быть от 1 до {MAX_SOLUTION_MOVES}")
    if data.kind in RATED_KINDS:
        if data.puzzle_rating is None:
            raise ValueError("Для рейтинговой задачи нужен рейтинг задачи (puzzle_rating)")
        if not (100 <= data.puzzle_rating <= 4000):
            raise ValueError("Рейтинг задачи должен быть от 100 до 4000")


def record_attempt(con: sqlite3.Connection, data: AttemptIn) -> AttemptResultOut:
    _validate_attempt(data)
    _ensure_ratings(con)
    score = performance_score(data.result, data.duration_ms)
    now = _now()

    if data.kind == "tactics":
        categories = ["tactics"]
        if data.motif is not None:
            categories.append(tactic_category(data.motif))
        primary = "tactics"
    elif data.kind == "opening":
        categories = ["openings"]
        primary = "openings"
    else:
        categories = []
        primary = data.kind

    states = load_rating_states(con)
    primary_before = states[primary] if primary in states else None
    primary_after = primary_before

    for category in categories:
        state = states[category]
        after = update_rating(state, float(data.puzzle_rating or 0), score)
        con.execute(
            "UPDATE ratings SET rating = ?, rd = ?, volatility = ?, updated_at = ? "
            "WHERE category = ?",
            (after.rating, after.rd, after.volatility, now, category),
        )
        if category == primary:
            primary_after = after

    con.execute(
        """
        INSERT INTO attempts(
            created_at, kind, category, motif, opening_id, puzzle_id, puzzle_rating,
            result, duration_ms, score, rating_before, rating_after, rd_before, rd_after,
            solution_moves
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            now,
            data.kind,
            primary,
            data.motif if data.kind == "tactics" else None,
            data.opening_id if data.kind == "opening" else None,
            data.puzzle_id,
            data.puzzle_rating,
            data.result,
            data.duration_ms,
            score,
            primary_before.rating if primary_before else None,
            primary_after.rating if primary_after else None,
            primary_before.rd if primary_before else None,
            primary_after.rd if primary_after else None,
            data.solution_moves if data.kind == "tactics" else None,
        ),
    )
    con.commit()
    return AttemptResultOut(profile=get_profile(con), score=round(score, 4))


def reset_profile(con: sqlite3.Connection) -> ProfileOut:
    chess_rating = get_chess_com_rating(con)
    con.execute("DELETE FROM attempts")
    con.execute("DELETE FROM ratings")
    con.execute(
        "INSERT INTO settings(key, value) VALUES ('chess_com_rating', ?) "
        "ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        (str(chess_rating),),
    )
    con.commit()
    _ensure_ratings(con)
    return get_profile(con)


def category_attempt_counts(con: sqlite3.Connection) -> dict[str, int]:
    """Число попыток по категориям (включая приёмы `tactics:<motif>`)."""
    return {
        key: int(agg.get("attempts", 0) or 0)
        for key, agg in _attempt_aggregates(con).items()
    }


def recent_avg_duration_ms(
    con: sqlite3.Connection, kind: str, motif: str | None = None
) -> float | None:
    rows = con.execute(
        """
        SELECT duration_ms FROM attempts
        WHERE kind = ? AND result != 'revealed' AND (? IS NULL OR motif = ?)
        ORDER BY id DESC LIMIT 5
        """,
        (kind, motif, motif),
    ).fetchall()
    if not rows:
        return None
    return sum(float(row["duration_ms"]) for row in rows) / len(rows)


def attempted_puzzle_ids(con: sqlite3.Connection, kind: str) -> set[str]:
    rows = con.execute(
        "SELECT DISTINCT puzzle_id FROM attempts WHERE kind = ? AND puzzle_id IS NOT NULL",
        (kind,),
    ).fetchall()
    return {str(row["puzzle_id"]) for row in rows}
