import time

import chess
import pytest

from app import game_analysis
from app.evaluation import AnalysisSettings, EvalScore, win_percent_from_cp
from app.game_analysis import GameAnalysisManager
from app.game_db import connect_games
from app.game_service import get_game, get_mistakes, import_pgn, list_games
from app.stockfish_engine import EngineLine, EngineUnavailableError, GameBusyError

GAME = """[Event "Manager test"]
[White "White"]
[Black "Black"]
[Result "*"]

1. f3 e5 *
"""

START = chess.STARTING_FEN


def line(cp: int, pv: list[str]) -> EngineLine:
    return EngineLine(
        score=EvalScore(cp=cp, mate=None, win=win_percent_from_cp(cp)),
        pv_uci=list(pv),
    )


def responses_pair():
    return [
        [line(20, ["e2e4"]), line(15, ["d2d4"]), line(-100, ["g1f3"])],
        [line(-300, ["c7c5"]), line(-280, ["e7e5"])],
        [line(500, ["d2d4"])],
    ]


class ScriptedRunner:
    def __init__(self, responses):
        self.responses = list(responses)
        self.closed = False

    def analyse(self, fen, movetime_ms, multipv=1):
        if not self.responses:
            raise AssertionError("неожиданный вызов движка")
        item = self.responses.pop(0)
        if isinstance(item, Exception):
            raise item
        return item

    def close(self):
        self.closed = True


class GatedRunner(ScriptedRunner):
    def __init__(self, responses, started, release):
        super().__init__(responses)
        self.started = started
        self.release = release

    def analyse(self, fen, movetime_ms, multipv=1):
        self.started.set()
        if not self.release.wait(timeout=3):
            raise AssertionError("тест не отпустил движок")
        return super().analyse(fen, movetime_ms, multipv)


def wait_for(predicate, timeout=5.0):
    deadline = time.time() + timeout
    while time.time() < deadline:
        value = predicate()
        if value:
            return value
        time.sleep(0.01)
    raise AssertionError("условие не выполнилось вовремя")


def setup_game(tmp_path):
    db = tmp_path / "games.sqlite"
    con = connect_games(db)
    ids, _, _ = import_pgn(con, GAME)
    con.close()
    return db, ids[0]


def read_summary(db, game_id):
    con = connect_games(db)
    try:
        return get_game(con, game_id)
    finally:
        con.close()


def wait_status(db, game_id, wanted):
    def check():
        summary = read_summary(db, game_id)
        if summary and summary.get("analysis") and summary["analysis"]["status"] == wanted:
            return summary
        return None

    return wait_for(check)


def test_manager_full_cycle_and_reanalysis(tmp_path):
    db, game_id = setup_game(tmp_path)
    created = []

    def factory(_path):
        runner = ScriptedRunner(responses_pair())
        created.append(runner)
        return runner

    manager = GameAnalysisManager(db, runner_factory=factory)
    try:
        settings = AnalysisSettings(movetime_ms=120)
        manager.start_analysis(game_id, settings)
        summary = wait_status(db, game_id, "done")
        assert summary["analysis"]["total"] == 3
        assert summary["analysis"]["progress"] == 3
        assert summary["analysis"]["movetime_ms"] == 120
        assert summary["analysis"]["analyzed_at"] is not None
        assert summary["analysis"]["counts"] == {"inaccuracy": 0, "mistake": 1, "blunder": 1}
        assert created[0].closed is True
        assert manager.is_active(game_id) is False

        con = connect_games(db)
        mistakes = get_mistakes(con, game_id)
        assert [m["color"] for m in mistakes] == ["white", "black"]
        white = mistakes[0]
        assert white["played_uci"] == "f2f3" and white["best_uci"] == "e2e4"
        assert white["accepted_ucis"] == ["e2e4", "d2d4"]
        assert white["pv_san"] == ["e4"]
        assert white["classification"] == "mistake"
        assert white["loss"] > 20 and white["win_before"] > white["win_after"]

        # Повторный анализ с другими настройками заменяет ошибки и параметры.
        conn = connect_games(db)
        ids, _, _ = import_pgn(
            conn,
            """[Event "Manager test 2"]
[White "White"]
[Black "Black"]
[Result "*"]

1. f3 e5 *
""",
        )
        conn.close()
        game2 = ids[0]
        created_responses = [
            # Ошибок нет: все сыгранные ходы совпадают с лучшими.
            [line(0, ["f2f3"])],
            [line(0, ["e7e5"])],
            [line(0, ["d2d4"])],
        ]

        def factory2(_path):
            runner = ScriptedRunner(created_responses)
            created.append(runner)
            return runner

        manager2 = GameAnalysisManager(db, runner_factory=factory2)
        try:
            manager2.start_analysis(
                game2,
                AnalysisSettings(side="white", inaccuracy=5, mistake=10, blunder=15, movetime_ms=100),
            )
            wait_for(lambda: manager2.is_active(game2) is False)
            s = get_game(connect_games(db), game2)
            assert s["analysis"]["status"] == "done"
            assert s["analysis"]["counts"] == {"inaccuracy": 0, "mistake": 0, "blunder": 0}
            con = connect_games(db)
            assert get_mistakes(con, game2) == []
            # Первая партия не затронута.
            assert len(get_mistakes(con, game_id)) == 2
        finally:
            manager2.close()
    finally:
        manager.close()


def test_manager_reanalysis_replaces_old_mistakes(tmp_path):
    db, game_id = setup_game(tmp_path)
    runners = [
        ScriptedRunner(responses_pair()),
        ScriptedRunner([[line(0, ["f2f3"])], [line(0, ["e7e5"])], [line(0, ["d2d4"])]]),
    ]
    calls = {"n": 0}

    def factory(_path):
        runner = runners[calls["n"]]
        calls["n"] += 1
        return runner

    manager = GameAnalysisManager(db, runner_factory=factory)
    try:
        settings = AnalysisSettings(movetime_ms=100)
        manager.start_analysis(game_id, settings)
        wait_status(db, game_id, "done")
        con = connect_games(db)
        assert len(get_mistakes(con, game_id)) == 2
        con.close()

        manager.start_analysis(game_id, settings)
        wait_status(db, game_id, "done")
        sentinel = wait_for(
            lambda: (
                True
                if get_game(con := connect_games(db), game_id)["analysis"]["counts"]
                == {"inaccuracy": 0, "mistake": 0, "blunder": 0}
                else None
            )
        )
        assert sentinel is True
        con = connect_games(db)
        assert get_mistakes(con, game_id) == []
        assert calls["n"] == 2
    finally:
        manager.close()


def test_manager_busy_while_analyzing(tmp_path):
    db, game_id = setup_game(tmp_path)
    started = __import__("threading").Event()
    release = __import__("threading").Event()
    manager = GameAnalysisManager(
        db,
        runner_factory=lambda _path: GatedRunner(responses_pair(), started, release),
    )
    try:
        manager.start_analysis(game_id, AnalysisSettings(movetime_ms=100))
        assert started.wait(timeout=3)
        assert manager.is_active(game_id) is True
        with pytest.raises(GameBusyError):
            manager.start_analysis(game_id, AnalysisSettings(movetime_ms=100))
        release.set()
        wait_for(lambda: manager.is_active(game_id) is False)
        s = get_game(connect_games(db), game_id)
        assert s["analysis"]["status"] == "done"
    finally:
        release.set()
        manager.close()


def test_manager_engine_error_marks_error(tmp_path):
    db, game_id = setup_game(tmp_path)
    manager = GameAnalysisManager(
        db,
        runner_factory=lambda _path: ScriptedRunner([EngineUnavailableError("движок упал")]),
    )
    try:
        manager.start_analysis(game_id, AnalysisSettings(movetime_ms=100))
        s = wait_status(db, game_id, "error")
        assert "движок упал" in (s["analysis"]["error"] or "")
        assert s["analysis"]["counts"] == {"inaccuracy": 0, "mistake": 0, "blunder": 0}
    finally:
        manager.close()


def test_manager_unavailable_engine_raises(monkeypatch, tmp_path):
    db, game_id = setup_game(tmp_path)
    monkeypatch.setattr(game_analysis, "find_stockfish", lambda _explicit=None: None)
    monkeypatch.setattr(
        game_analysis,
        "engine_status",
        lambda _explicit=None: _status(False, None, "Stockfish не найден: подсказка"),
    )
    manager = GameAnalysisManager(db, stockfish_path=tmp_path / "missing.exe")
    try:
        with pytest.raises(EngineUnavailableError, match="подсказка"):
            manager.start_analysis(game_id, AnalysisSettings())
        # Статус не должен стать queued/analyzing.
        s = get_game(connect_games(db), game_id)
        assert s["analysis"] is None
    finally:
        manager.close()


def _status(available, path, error):
    from app.stockfish_engine import EngineStatus

    return EngineStatus(available=available, path=path, error=error)


def test_manager_recovers_interrupted_on_start(tmp_path):
    db, game_id = setup_game(tmp_path)
    con = connect_games(db)
    con.execute(
        "INSERT INTO game_analyses (game_id, status, progress, total) VALUES (?, 'analyzing', 1, 3)",
        (game_id,),
    )
    con.commit()
    con.close()
    manager = GameAnalysisManager(db)
    try:
        s = get_game(connect_games(db), game_id)
        assert s["analysis"]["status"] == "error"
        assert "перезапуск" in (s["analysis"]["error"] or "").lower()
    finally:
        manager.close()
