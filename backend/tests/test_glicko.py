import pytest

from app.glicko import (
    GlickoRating,
    INITIAL_RD,
    INITIAL_VOLATILITY,
    MIN_RD,
    performance_score,
    time_target_shift,
    update_rating,
)


def test_clean_win_same_rating_raises_rating_and_lowers_rd():
    state = GlickoRating.initial(1500)
    updated = update_rating(state, 1500, 1.0)
    assert updated.rating > 1500
    assert updated.rd < INITIAL_RD
    assert updated.rd >= MIN_RD
    assert updated.volatility > 0


def test_revealed_loss_lowers_rating():
    state = GlickoRating.initial(1500)
    updated = update_rating(state, 1500, 0.0)
    assert updated.rating < 1500
    assert updated.rd < INITIAL_RD


def test_half_score_against_weaker_puzzle_lowers_rating():
    state = GlickoRating.initial(2000)
    updated = update_rating(state, 1500, 0.5)
    assert updated.rating < 2000


def test_win_against_stronger_puzzle_gains_more():
    state = GlickoRating.initial(1500)
    same = update_rating(state, 1500, 1.0)
    harder = update_rating(state, 1900, 1.0)
    assert harder.rating > same.rating


def test_loss_against_stronger_puzzle_drops_less():
    state = GlickoRating.initial(1500)
    same = update_rating(state, 1500, 0.0)
    harder = update_rating(state, 1900, 0.0)
    assert harder.rating > same.rating


def test_extreme_upset_after_loss_streak_does_not_explode():
    state = GlickoRating.initial(1200)
    for _ in range(30):
        state = update_rating(state, 900, 0.0)
    assert state.rating < 500
    updated = update_rating(state, 1500, 1.0)
    assert state.rating < updated.rating < state.rating + 150
    assert updated.rd < 200
    assert updated.volatility <= 0.12


def test_change_per_attempt_is_capped():
    state = GlickoRating.initial(1500)
    won = update_rating(state, 3000, 1.0)
    lost = update_rating(state, 300, 0.0)
    assert won.rating == pytest.approx(1750.0)
    assert lost.rating == pytest.approx(1250.0)
    # обычный около-равный ответ меняет рейтинг меньше потолка
    normal = update_rating(state, 1500, 1.0)
    assert 1500 < normal.rating < 1750


def test_rating_stays_within_bounds():
    high = GlickoRating.initial(3490)
    assert update_rating(high, 400, 1.0).rating <= 3500
    low = GlickoRating.initial(110)
    assert update_rating(low, 3300, 0.0).rating >= 100


@pytest.mark.parametrize(
    "result,ms,expected",
    [
        ("clean", 10_000, 1.0),
        ("clean", 30_000, 1.0),
        ("clean", 60_000, 0.85),
        ("clean", 90_000, 0.7),
        ("clean", 200_000, 0.7),
        ("mistakes", 30_000, 0.5),
        ("mistakes", 60_000, 0.5),
        ("mistakes", 90_000, 0.425),
        ("mistakes", 120_000, 0.35),
        ("mistakes", 200_000, 0.35),
        ("revealed", 5_000, 0.0),
    ],
)
def test_performance_score(result, ms, expected):
    assert performance_score(result, ms) == pytest.approx(expected)


@pytest.mark.parametrize(
    "avg_ms,expected",
    [(None, 0), (10_000, 50), (14_999, 50), (15_000, 0), (30_000, 0), (60_000, 0), (60_001, -50), (90_000, -50)],
)
def test_time_target_shift(avg_ms, expected):
    assert time_target_shift(avg_ms) == expected
