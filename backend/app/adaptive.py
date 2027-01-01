"""Адаптивный подбор задач: рейтинг тренажёра, рейтинг chess.com и время решения."""

from __future__ import annotations

import random
import sqlite3

from .config import ANY_MOTIF, MAX_RATING, MIN_RATING, MOTIF_IDS
from .glicko import GlickoRating, time_target_shift
from .profile_service import (
    attempted_puzzle_ids,
    category_attempt_counts,
    load_rating_states,
    recent_avg_duration_ms,
    tactic_category,
)
from .puzzle_service import pick_opening_puzzle_near_rating, pick_puzzle_near_rating


def motif_weights(
    states: dict[str, GlickoRating], attempts: dict[str, int]
) -> dict[str, float]:
    """Вес приёма: слабые приёмы (рейтинг ниже общего) выпадают чаще, новые — с бонусом."""
    overall = states["tactics"].rating
    weights: dict[str, float] = {}
    for motif in MOTIF_IDS:
        state = states[tactic_category(motif)]
        weight = 2.0 ** ((overall - state.rating) / 200.0)
        weight = min(4.0, max(0.25, weight))
        if attempts.get(tactic_category(motif), 0) == 0:
            weight *= 1.5
        weights[motif] = weight
    return weights


def _choose_motif(weights: dict[str, float], rng: random.Random) -> str:
    motifs = list(weights.keys())
    return rng.choices(motifs, weights=[weights[m] for m in motifs], k=1)[0]


def _target(rating: float, avg_ms: float | None) -> int:
    return min(MAX_RATING, max(MIN_RATING, int(round(rating)) + time_target_shift(avg_ms)))


def choose_adaptive_tactics(
    db_con: sqlite3.Connection,
    profile_con: sqlite3.Connection,
    motif: str,
    exclude: set[str],
    rng: random.Random | None = None,
    solution_moves: int | None = None,
) -> tuple[sqlite3.Row | None, str, int]:
    """Возвращает (строка задачи, выбранный приём, цель рейтинга)."""
    rng = rng or random.Random()
    states = load_rating_states(profile_con)
    attempts = category_attempt_counts(profile_con)
    attempted = attempted_puzzle_ids(profile_con, "tactics")

    if motif == ANY_MOTIF:
        weights = motif_weights(states, attempts)
        primary = _choose_motif(weights, rng)
        order = [primary, *sorted(
            (m for m in MOTIF_IDS if m != primary), key=lambda m: weights[m], reverse=True
        )]
    else:
        primary = motif
        order = [motif]

    last_target = _target(states[tactic_category(primary)].rating, None)
    for chosen in order:
        avg_ms = recent_avg_duration_ms(profile_con, "tactics", chosen)
        target = _target(states[tactic_category(chosen)].rating, avg_ms)
        last_target = target
        row = pick_puzzle_near_rating(
            db_con, chosen, target, exclude | attempted, rng, solution_moves=solution_moves
        )
        if row is None:
            row = pick_puzzle_near_rating(
                db_con, chosen, target, exclude, rng, solution_moves=solution_moves
            )
        if row is None:
            row = pick_puzzle_near_rating(
                db_con,
                chosen,
                target,
                exclude,
                rng,
                allow_excluded=True,
                solution_moves=solution_moves,
            )
        if row is not None:
            return row, chosen, target
    return None, primary, last_target


def choose_adaptive_opening(
    db_con: sqlite3.Connection,
    profile_con: sqlite3.Connection,
    opening_id: str,
    situation_id: str,
    exclude: set[str],
    rng: random.Random | None = None,
    solution_moves: int | None = None,
) -> tuple[sqlite3.Row | None, int]:
    rng = rng or random.Random()
    states = load_rating_states(profile_con)
    attempted = attempted_puzzle_ids(profile_con, "opening")
    avg_ms = recent_avg_duration_ms(profile_con, "opening")
    target = _target(states["openings"].rating, avg_ms)
    row = pick_opening_puzzle_near_rating(
        db_con,
        opening_id,
        situation_id,
        target,
        exclude | attempted,
        rng,
        solution_moves=solution_moves,
    )
    if row is None:
        row = pick_opening_puzzle_near_rating(
            db_con,
            opening_id,
            situation_id,
            target,
            exclude,
            rng,
            solution_moves=solution_moves,
        )
    if row is None:
        row = pick_opening_puzzle_near_rating(
            db_con,
            opening_id,
            situation_id,
            target,
            exclude,
            rng,
            allow_excluded=True,
            solution_moves=solution_moves,
        )
    return row, target
