from pathlib import Path

import chess
import chess.engine
import pytest

from app import stockfish_engine
from app.evaluation import EvalScore
from app.stockfish_engine import (
    EngineLine,
    EngineUnavailableError,
    InvalidFenError,
    LiveEvaluator,
    StockfishRunner,
    find_stockfish,
    score_from_pov,
)

START_FEN = chess.STARTING_FEN
CHECKMATE_FEN = "rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3"


def test_find_stockfish_explicit_path(tmp_path, monkeypatch):
    monkeypatch.delenv("STOCKFISH_PATH", raising=False)
    exe = tmp_path / "my-stockfish.exe"
    exe.write_text("x")
    assert find_stockfish(exe) == exe


def test_find_stockfish_env_path(tmp_path, monkeypatch):
    exe = tmp_path / "env-stockfish.exe"
    exe.write_text("x")
    monkeypatch.setenv("STOCKFISH_PATH", str(exe))
    assert find_stockfish() == exe


def test_find_stockfish_data_dir(tmp_path, monkeypatch):
    monkeypatch.delenv("STOCKFISH_PATH", raising=False)
    monkeypatch.setattr(stockfish_engine, "STOCKFISH_DIR", tmp_path)
    monkeypatch.setattr(stockfish_engine.shutil, "which", lambda _name: None)
    nested = tmp_path / "nested" / "stockfish-windows.exe"
    nested.parent.mkdir()
    nested.write_text("x")
    assert find_stockfish() == nested


def test_find_stockfish_none(tmp_path, monkeypatch):
    monkeypatch.delenv("STOCKFISH_PATH", raising=False)
    monkeypatch.setattr(stockfish_engine, "STOCKFISH_DIR", tmp_path / "empty")
    monkeypatch.setattr(stockfish_engine.shutil, "which", lambda _name: None)
    assert find_stockfish() is None
    status = stockfish_engine.engine_status()
    assert status.available is False
    assert status.path is None
    assert "download_stockfish" in (status.error or "")


def test_score_from_pov_white_and_black():
    white_cp = score_from_pov(chess.engine.PovScore(chess.engine.Cp(120), chess.WHITE))
    assert white_cp.cp == 120 and white_cp.mate is None and white_cp.win > 50

    black_cp = score_from_pov(chess.engine.PovScore(chess.engine.Cp(120), chess.BLACK))
    assert black_cp.cp == -120 and black_cp.win < 50

    white_mate = score_from_pov(chess.engine.PovScore(chess.engine.Mate(3), chess.WHITE))
    assert white_mate == EvalScore(cp=None, mate=3, win=100.0)

    black_mate = score_from_pov(chess.engine.PovScore(chess.engine.Mate(2), chess.BLACK))
    assert black_mate == EvalScore(cp=None, mate=-2, win=0.0)


class FakeSimpleEngine:
    def __init__(self, responses):
        self.responses = responses
        self.calls = []
        self.configured = None
        self.quit_called = False

    def configure(self, options):
        self.configured = options

    def analyse(self, board, limit, multipv=1):
        self.calls.append((board.fen(), limit.time, multipv))
        response = self.responses[-1]
        if isinstance(response, Exception):
            raise response
        return response

    def quit(self):
        self.quit_called = True


def test_stockfish_runner_analyse_with_fake_engine(monkeypatch):
    info = {
        "pv": [chess.Move.from_uci("e2e4"), chess.Move.from_uci("e7e5")],
        "score": chess.engine.PovScore(chess.engine.Cp(35), chess.WHITE),
    }
    fake = FakeSimpleEngine([info])
    monkeypatch.setattr(chess.engine.SimpleEngine, "popen_uci", staticmethod(lambda _path: fake))
    runner = StockfishRunner("stockfish.exe")
    assert fake.configured == {"Threads": 1, "Hash": 64}

    lines = runner.analyse(START_FEN, 250, multipv=1)
    assert len(lines) == 1
    assert lines[0].pv_uci == ["e2e4", "e7e5"]
    assert lines[0].score.cp == 35
    assert fake.calls[0] == (START_FEN, 0.25, 1)

    # Терминальная позиция не отправляется в движок.
    assert runner.analyse(CHECKMATE_FEN, 250, multipv=3) == []
    assert len(fake.calls) == 1

    with pytest.raises(InvalidFenError):
        runner.analyse("not a fen", 100)

    runner.close()
    assert fake.quit_called is True


def test_stockfish_runner_multipv_list_and_error(monkeypatch):
    lines_info = [
        {
            "pv": [chess.Move.from_uci("d2d4")],
            "score": chess.engine.PovScore(chess.engine.Cp(30), chess.WHITE),
        },
        {
            "pv": [chess.Move.from_uci("g1f3")],
            "score": chess.engine.PovScore(chess.engine.Cp(20), chess.WHITE),
        },
    ]
    fake = FakeSimpleEngine([lines_info])
    monkeypatch.setattr(chess.engine.SimpleEngine, "popen_uci", staticmethod(lambda _path: fake))
    runner = StockfishRunner("stockfish.exe")
    lines = runner.analyse(START_FEN, 100, multipv=3)
    assert [line.pv_uci for line in lines] == [["d2d4"], ["g1f3"]]
    assert fake.calls[0][2] == 3

    monkeypatch.setattr(
        fake, "analyse", lambda *_args, **_kwargs: (_ for _ in ()).throw(RuntimeError("boom"))
    )
    with pytest.raises(EngineUnavailableError):
        runner.analyse(START_FEN, 100)


def test_stockfish_runner_popen_failure(monkeypatch):
    def boom(_path):
        raise RuntimeError("no binary")

    monkeypatch.setattr(chess.engine.SimpleEngine, "popen_uci", staticmethod(boom))
    with pytest.raises(EngineUnavailableError):
        StockfishRunner("missing.exe")


class FakeRunner:
    created = 0
    analyse_calls = []

    def __init__(self, path):
        FakeRunner.created += 1
        self.path = path
        self.closed = False

    def analyse(self, fen, movetime_ms, multipv=1):
        FakeRunner.analyse_calls.append((fen, movetime_ms, multipv))
        return [
            EngineLine(
                score=EvalScore(cp=42 if fen == START_FEN else -17, mate=None, win=55.0),
                pv_uci=["e2e4"],
            )
        ]

    def close(self):
        self.closed = True


def test_live_evaluator_cache_race_and_errors(monkeypatch, tmp_path):
    FakeRunner.created = 0
    FakeRunner.analyse_calls = []
    monkeypatch.setattr(stockfish_engine, "StockfishRunner", FakeRunner)
    exe = tmp_path / "stockfish.exe"
    monkeypatch.setattr(stockfish_engine, "find_stockfish", lambda _explicit=None: exe)

    evaluator = LiveEvaluator(explicit_path=exe, movetime_ms=180)
    first = evaluator.evaluate(START_FEN)
    assert first.cp == 42
    second = evaluator.evaluate(START_FEN)
    assert second == first
    assert len(FakeRunner.analyse_calls) == 1
    assert FakeRunner.analyse_calls[0][1] == 180
    assert FakeRunner.analyse_calls[0][2] == 1

    # Терминальная позиция — без движка.
    mate = evaluator.evaluate(CHECKMATE_FEN)
    assert mate.win == 0.0 and mate.mate == 0
    # Невозможная позиция (король под шахом не в свой ход) — нейтральная оценка без движка.
    illegal = evaluator.evaluate("7k/5KP1/8/8/8/8/8/8 w - - 0 1")
    assert illegal == EvalScore(cp=0, mate=None, win=50.0)
    assert len(FakeRunner.analyse_calls) == 1

    with pytest.raises(InvalidFenError):
        evaluator.evaluate("bad fen")

    # Лучший ход для продолжения варианта: движок возвращает ход, SAN и FEN после него.
    evaluator._cache.clear()
    FakeRunner.analyse_calls = []
    move = evaluator.best_move("rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1", 250)
    assert move.best_uci == "e2e4" and move.best_san == "e4"
    assert move.fen_after.startswith("rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b")
    assert FakeRunner.analyse_calls[-1][1] == 250
    with pytest.raises(InvalidFenError, match="завершена"):
        evaluator.best_move(CHECKMATE_FEN, 100)
    with pytest.raises(InvalidFenError):
        evaluator.best_move("bad fen", 100)

    monkeypatch.setattr(stockfish_engine, "find_stockfish", lambda _explicit=None: None)
    evaluator2 = LiveEvaluator(explicit_path=None)
    with pytest.raises(EngineUnavailableError):
        evaluator2.evaluate(START_FEN)
