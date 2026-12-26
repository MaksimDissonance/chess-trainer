"""Glicko-2 без внешних зависимостей и оценка результата решения задачи.

Один ответ на задачу = один рейтинговый период (противник — задача с RD 80).
Формулы по Mark Glickman, «Example of the Glicko-2 system» (2013).
"""

from __future__ import annotations

import math
from dataclasses import dataclass

SCALE = 173.7178
INITIAL_RATING = 1500.0
INITIAL_RD = 350.0
INITIAL_VOLATILITY = 0.06
# Потолок волатильности: без него один ответ на задачу с рейтингом сильно выше
# текущего разгоняет Glicko-2 до скачка рейтинга на сотни пунктов за раз.
MAX_VOLATILITY = 0.12
MIN_VOLATILITY = 0.03
MIN_RD = 30.0
MAX_RD = 350.0
MIN_RATING = 100.0
MAX_RATING = 3500.0
# Один ответ не должен двигать рейтинг больше чем на 250 пунктов (защита от
# ручного диапазона, где задача может быть на 1000+ пунктов выше/ниже игрока).
MAX_CHANGE_PER_ATTEMPT = 250.0
PUZZLE_RD = 80.0
TAU = 0.5
_EPSILON = 1e-6


@dataclass(frozen=True)
class GlickoRating:
    rating: float
    rd: float
    volatility: float

    @classmethod
    def initial(cls, rating: float) -> GlickoRating:
        return cls(rating=float(rating), rd=INITIAL_RD, volatility=INITIAL_VOLATILITY)


def _g(phi: float) -> float:
    return 1.0 / math.sqrt(1.0 + 3.0 * phi * phi / (math.pi * math.pi))


def _expected(mu: float, mu_j: float, g: float) -> float:
    return 1.0 / (1.0 + math.exp(-g * (mu - mu_j)))


def update_rating(
    state: GlickoRating,
    opponent_rating: float,
    score: float,
    opponent_rd: float = PUZZLE_RD,
) -> GlickoRating:
    """Новое состояние Glicko-2 после одного ответа (score в [0, 1])."""
    score = min(1.0, max(0.0, float(score)))
    mu = (state.rating - 1500.0) / SCALE
    phi = max(state.rd, MIN_RD) / SCALE
    mu_j = (opponent_rating - 1500.0) / SCALE
    phi_j = max(opponent_rd, MIN_RD) / SCALE

    g = _g(phi_j)
    expected = _expected(mu, mu_j, g)
    variance = 1.0 / (g * g * expected * (1.0 - expected))
    delta = variance * g * (score - expected)

    sigma = max(state.volatility, 1e-6)
    a = math.log(sigma * sigma)

    def f(x: float) -> float:
        ex = math.exp(x)
        d = phi * phi + ex
        return (ex * (delta * delta - phi * phi - ex)) / (2.0 * d * d) - (x - a) / (TAU * TAU)

    big_a = a
    if delta * delta > phi * phi + variance:
        big_b = math.log(delta * delta - phi * phi - variance)
    else:
        k = 1
        while f(a - k * TAU) < 0.0 and k < 100:
            k += 1
        big_b = a - k * TAU

    f_a = f(big_a)
    f_b = f(big_b)
    while abs(big_b - big_a) > _EPSILON:
        big_c = big_a + (big_a - big_b) * f_a / (f_b - f_a)
        f_c = f(big_c)
        if f_c * f_b <= 0.0:
            big_a = big_b
            f_a = f_b
        else:
            f_a /= 2.0
        big_b = big_c
        f_b = f_c

    sigma_new = math.exp(big_a / 2.0)
    sigma_new = min(MAX_VOLATILITY, max(MIN_VOLATILITY, sigma_new))
    phi_star = math.sqrt(phi * phi + sigma_new * sigma_new)
    phi_new = 1.0 / math.sqrt(1.0 / (phi_star * phi_star) + 1.0 / variance)
    mu_new = mu + phi_new * phi_new * g * (score - expected)

    raw_rating = mu_new * SCALE + 1500.0
    change = min(MAX_CHANGE_PER_ATTEMPT, max(-MAX_CHANGE_PER_ATTEMPT, raw_rating - state.rating))
    rating = min(MAX_RATING, max(MIN_RATING, state.rating + change))
    rd = min(MAX_RD, max(MIN_RD, phi_new * SCALE))
    return GlickoRating(rating=rating, rd=rd, volatility=sigma_new)


def performance_score(result: str, duration_ms: int) -> float:
    """Оценка ответа с поправкой на скорость.

    clean: 1.0 до 30 с, к 90 с снижается до 0.7; mistakes: 0.5 до 60 с, к 120 с — 0.35;
    revealed: 0.
    """
    ms = max(0, int(duration_ms))
    if result == "clean":
        if ms <= 30_000:
            return 1.0
        return 1.0 - 0.3 * min(1.0, (ms - 30_000) / 60_000)
    if result == "mistakes":
        if ms <= 60_000:
            return 0.5
        return 0.5 - 0.15 * min(1.0, (ms - 60_000) / 60_000)
    return 0.0


def time_target_shift(avg_ms: float | None) -> int:
    """Поправка цели по среднему времени решения категории."""
    if avg_ms is None:
        return 0
    if avg_ms < 15_000:
        return 50
    if avg_ms > 60_000:
        return -50
    return 0
