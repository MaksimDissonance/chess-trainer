import math

import chess
import pytest

from app.evaluation import (
    AnalysisSettings,
    EvalScore,
    classify_loss,
    terminal_eval,
    validate_settings,
    win_percent,
    win_percent_from_cp,
)

# Мат на f2/ферзём h4 (1.f3 e5 2.g4 Qh4#): белые получили мат.
FOOLS_MATE = "rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3"
# Пат: чёрный король h8, белые Qf7+Kg6, ход чёрных.
STALEMATE = "7k/5Q2/6K1/8/8/8/8/8 b - - 0 1"


def test_win_percent_from_cp_basic():
    assert win_percent_from_cp(0) == 50.0
    assert win_percent_from_cp(100) > 50.0
    assert win_percent_from_cp(-100) < 50.0
    assert math.isclose(win_percent_from_cp(100) + win_percent_from_cp(-100), 100.0)
    assert win_percent_from_cp(10_000) == 100.0
    assert win_percent_from_cp(-10_000) == pytest.approx(0.0, abs=1e-9)


def test_win_percent_mate():
    assert win_percent(None, 3) == 100.0
    assert win_percent(None, -2) == 0.0
    assert win_percent(None, 0) == 0.0
    assert win_percent(0, None) == 50.0


def test_terminal_eval_checkmate_and_stalemate():
    mate = terminal_eval(chess.Board(FOOLS_MATE))
    assert mate == EvalScore(cp=None, mate=0, win=0.0)
    stale = terminal_eval(chess.Board(STALEMATE))
    assert stale == EvalScore(cp=0, mate=None, win=50.0)
    assert terminal_eval(chess.Board()) is None


def test_classify_loss_boundaries():
    assert classify_loss(9.99, 10, 20, 30) is None
    assert classify_loss(10, 10, 20, 30) == "inaccuracy"
    assert classify_loss(19.99, 10, 20, 30) == "inaccuracy"
    assert classify_loss(20, 10, 20, 30) == "mistake"
    assert classify_loss(30, 10, 20, 30) == "blunder"
    assert classify_loss(80, 10, 20, 30) == "blunder"


def test_classify_loss_custom_thresholds():
    assert classify_loss(4, 5, 10, 15) is None
    assert classify_loss(5, 5, 10, 15) == "inaccuracy"
    assert classify_loss(12, 5, 10, 15) == "mistake"
    assert classify_loss(15, 5, 10, 15) == "blunder"


def test_validate_settings_ok_and_defaults():
    settings = validate_settings("both", 10, 20, 30, 500)
    assert settings == AnalysisSettings("both", 10.0, 20.0, 30.0, 500)
    assert validate_settings("white", 0.5, 0.5, 100, 100).side == "white"


@pytest.mark.parametrize(
    "args",
    [
        ("bad", 10, 20, 30, 500),
        ("both", 0, 20, 30, 500),
        ("both", 25, 20, 30, 500),
        ("both", 10, 35, 30, 500),
        ("both", 10, 20, 101, 500),
        ("both", 10, 20, 30, 50),
        ("both", 10, 20, 30, 5001),
        ("both", float("nan"), 20, 30, 500),
    ],
)
def test_validate_settings_rejects_bad_values(args):
    with pytest.raises(ValueError):
        validate_settings(*args)
