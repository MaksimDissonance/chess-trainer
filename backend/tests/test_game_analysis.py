import json

import chess
import pytest

from app.evaluation import AnalysisSettings, EvalScore, win_percent_from_cp
from app.game_analysis import (
    accepted_moves_from_lines,
    analyze_game,
    build_hint,
    move_loss,
    pv_to_san,
)
from app.stockfish_engine import EngineLine

START = chess.STARTING_FEN


def line(cp: int | None = None, pv: list[str] | None = None, mate: int | None = None) -> EngineLine:
    if mate is not None:
        score = EvalScore(cp=None, mate=mate, win=100.0 if mate > 0 else 0.0)
    else:
        cp = 0 if cp is None else cp
        score = EvalScore(cp=cp, mate=None, win=win_percent_from_cp(cp))
    return EngineLine(score=score, pv_uci=list(pv or []))


class QueueRunner:
    def __init__(self, responses: list[list[EngineLine]]):
        self.responses = list(responses)
        self.calls: list[tuple[str, int, int]] = []
        self.closed = False

    def analyse(self, fen: str, movetime_ms: int, multipv: int = 1) -> list[EngineLine]:
        self.calls.append((fen, movetime_ms, multipv))
        if not self.responses:
            raise AssertionError("неожиданный вызов движка")
        return self.responses.pop(0)

    def close(self) -> None:
        self.closed = True


def test_move_loss_both_colors():
    before = EvalScore(cp=100, mate=None, win=win_percent_from_cp(100))
    after = EvalScore(cp=-200, mate=None, win=win_percent_from_cp(-200))
    # Белые потеряли много, чёрные — приобрели.
    assert move_loss(before, after, chess.WHITE) > 20
    assert move_loss(before, after, chess.BLACK) == 0


def test_accepted_moves_from_lines_respects_threshold():
    lines = [
        line(0, ["e2e4"]),
        line(-20, ["d2d4"]),
        line(-400, ["g1f3"]),
    ]
    assert accepted_moves_from_lines(lines, chess.WHITE, 10) == ["e2e4", "d2d4"]
    assert accepted_moves_from_lines([], chess.WHITE, 10) == []
    assert accepted_moves_from_lines([line(0, [])], chess.WHITE, 10) == []


def test_pv_to_san_limit_and_invalid_tail():
    pv = [
        "e2e4",
        "e7e5",
        "g1f3",
        "b8c6",
        "f1b5",
        "a7a6",
        "b5a4",
        "g8f6",
        "e1g1",
        "f8e7",
        "f1e1",
        "b7b5",
    ]
    sans = pv_to_san(chess.Board(), pv, limit=10)
    assert len(sans) == 10
    assert sans[:4] == ["e4", "e5", "Nf3", "Nc6"]
    assert sans[8] == "O-O"
    assert pv_to_san(chess.Board(), ["e2e4", "e2e4", "e7e5"]) == ["e4"]


def test_build_hint_variants():
    board = chess.Board()
    assert build_hint(board, chess.Move.from_uci("e2e4")) == "Присмотритесь к ходу пешки."
    assert "e4" not in build_hint(board, chess.Move.from_uci("e2e4"))

    # 1.e4 e5 2.Qh5 Nc6 3.Bc4 Nf6 — ферзь берет f7 с матом.
    for san in ("e4", "e5", "Qh5", "Nc6", "Bc4", "Nf6"):
        board.push_san(san)
    capture_check = build_hint(board, chess.Move.from_uci("h5f7"))
    assert "ферзя" in capture_check
    assert "есть взятие" in capture_check
    assert "возможен шах" in capture_check
    assert "Qxf7" not in capture_check
    assert "f7" not in capture_check

    # Рокировка.
    board = chess.Board()
    for san in ("e4", "e5", "Nf3", "Nc6", "Bc4", "Bc5"):
        board.push_san(san)
    assert build_hint(board, chess.Move.from_uci("e1g1")) == "Подумайте о рокировке."

    # Превращение.
    promo = chess.Board("8/P7/8/8/8/8/7k/4K3 w - - 0 1")
    hint = build_hint(promo, chess.Move.from_uci("a7a8q"))
    assert "пешки" in hint and "превратиться" in hint
    assert "a8" not in hint


def test_analyze_game_classifies_both_sides_and_accepted_moves():
    moves = [
        {"uci": "f2f3", "san": "f3"},
        {"uci": "e7e5", "san": "e5"},
    ]
    responses = [
        # До хода белых: лучший e4 (+0.20), d4 (+0.15) в пределах порога, Nf3 (−1.00) нет.
        [line(20, ["e2e4", "e7e5"]), line(15, ["d2d4"]), line(-100, ["g1f3"])],
        # После f3 (ход чёрных): лучший у чёрных c5 при оценке белых −300.
        [line(-300, ["c7c5"]), line(-280, ["e7e5"])],
        # После e5 (ход белых): белые резко выигрывают +500.
        [line(500, ["d2d4"])],
    ]
    progress: list[tuple[int, int]] = []
    runner = QueueRunner(responses)
    settings = AnalysisSettings(side="both", inaccuracy=10, mistake=20, blunder=30, movetime_ms=250)
    mistakes = analyze_game(START, moves, runner, settings, progress=lambda a, b: progress.append((a, b)))

    assert progress == [(1, 3), (2, 3), (3, 3)]
    assert len(runner.calls) == 3
    assert all(call[1] == 250 and call[2] == 3 for call in runner.calls)
    assert [m["ply"] for m in mistakes] == [0, 1]
    white, black = mistakes
    assert white["color"] == "white" and white["move_number"] == 1
    assert white["played_uci"] == "f2f3" and white["played_san"] == "f3"
    assert white["best_uci"] == "e2e4" and white["best_san"] == "e4"
    assert white["classification"] == "mistake"
    assert white["eval_before_cp"] == 20 and white["eval_after_cp"] == -300
    assert white["win_before"] == pytest.approx(win_percent_from_cp(20), abs=0.01)
    assert white["win_after"] == pytest.approx(win_percent_from_cp(-300), abs=0.01)
    assert white["loss"] == pytest.approx(white["win_before"] - white["win_after"], abs=0.01)
    assert json.loads(white["accepted_json"]) == ["e2e4", "d2d4"]
    assert json.loads(white["pv_json"]) == ["e4", "e5"]
    assert white["hint_text"] == "Присмотритесь к ходу пешки."
    assert white["fen"] == START

    assert black["color"] == "black" and black["move_number"] == 1
    assert black["played_uci"] == "e7e5" and black["best_uci"] == "c7c5"
    assert black["classification"] == "blunder"
    # Для чёрных win% инвертируется относительно белой перспективы.
    assert black["win_before"] == pytest.approx(100 - win_percent_from_cp(-300), abs=0.01)
    assert black["win_after"] == pytest.approx(100 - win_percent_from_cp(500), abs=0.01)
    assert black["loss"] == pytest.approx(black["win_before"] - black["win_after"], abs=0.01)
    assert black["eval_before_cp"] == -300 and black["eval_after_cp"] == 500


def test_analyze_game_side_filter_and_custom_thresholds():
    moves = [{"uci": "f2f3", "san": "f3"}, {"uci": "e7e5", "san": "e5"}]
    responses = [
        [line(20, ["e2e4"])],
        [line(-300, ["c7c5"]), line(-280, ["e7e5"])],
        [line(500, ["d2d4"])],
    ]
    # Только белые.
    white_only = analyze_game(
        START, moves, QueueRunner(list(responses)), AnalysisSettings(side="white")
    )
    assert [m["color"] for m in white_only] == ["white"]
    # Только чёрные.
    black_only = analyze_game(
        START, moves, QueueRunner(list(responses)), AnalysisSettings(side="black")
    )
    assert [m["color"] for m in black_only] == ["black"]
    # Кастомные пороги: потеря белых (~28) — ошибка при пороге 20, зевок при пороге 25.
    custom = analyze_game(
        START,
        moves,
        QueueRunner(list(responses)),
        AnalysisSettings(side="white", inaccuracy=5, mistake=20, blunder=40),
    )
    assert custom[0]["classification"] == "mistake"
    custom_blunder = analyze_game(
        START,
        moves,
        QueueRunner(list(responses)),
        AnalysisSettings(side="white", inaccuracy=5, mistake=20, blunder=25),
    )
    assert custom_blunder[0]["classification"] == "blunder"


def test_analyze_game_played_best_move_is_not_error():
    moves = [{"uci": "e2e4", "san": "e4"}, {"uci": "e7e5", "san": "e5"}]
    responses = [
        [line(0, ["e2e4"])],
        [line(-10, ["e7e5"])],
        [line(-10, ["g1f3"])],
    ]
    runner = QueueRunner(responses)
    assert analyze_game(START, moves, runner, AnalysisSettings()) == []
    assert len(runner.calls) == 3


def test_analyze_game_terminal_mate_skips_engine_for_final_position():
    moves = [
        {"uci": "f2f3", "san": "f3"},
        {"uci": "e7e5", "san": "e5"},
        {"uci": "g2g4", "san": "g4"},
        {"uci": "d8h4", "san": "Qh4#"},
    ]
    responses = [
        [line(0, ["f2f3"])],
        [line(0, ["e7e5"])],
        [line(0, ["g2g4"])],
        [line(0, ["d8h4", "e1f2"])],
    ]
    progress: list[tuple[int, int]] = []
    runner = QueueRunner(responses)
    mistakes = analyze_game(
        START, moves, runner, AnalysisSettings(), progress=lambda a, b: progress.append((a, b))
    )
    assert mistakes == []
    # 5 позиций всего, финальный мат — без движка, значит 4 вызова.
    assert len(runner.calls) == 4
    assert progress == [(1, 5), (2, 5), (3, 5), (4, 5), (5, 5)]


def test_analyze_game_missing_engine_line_raises():
    runner = QueueRunner([[]])
    with pytest.raises(RuntimeError, match="не вернул ход"):
        analyze_game(START, [{"uci": "e2e4", "san": "e4"}], runner, AnalysisSettings())
