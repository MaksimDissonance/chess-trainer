import threading
import time

import chess
import pytest
from fastapi.testclient import TestClient

from app import game_analysis
from app.evaluation import EvalScore, win_percent_from_cp
from app.game_analysis import GameAnalysisManager
from app.main import create_app
from app.stockfish_engine import (
    EngineLine,
    EngineMove,
    EngineStatus,
    EngineUnavailableError,
    InvalidFenError,
)

GAME_PGN = """[Event "API test"]
[Site "https://www.chess.com/game/live/1"]
[Date "2026.12.25"]
[White "Alice"]
[Black "Bob"]
[Result "*"]
[WhiteElo "1600"]
[BlackElo "1700"]

1. f3 e5 *
"""

TWO_GAMES = GAME_PGN + """
[Event "API test 2"]
[White "Carol"]
[Black "Dave"]
[Result "*"]

1. e4 e5 2. Nf3 Nc6 *
"""

EMPTY_GAME = """[Event "Empty"]
[White "A"]
[Black "B"]
[Result "*"]

"""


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
        if not self.release.wait(timeout=5):
            raise AssertionError("движок не отпустили")
        return super().analyse(fen, movetime_ms, multipv)


class FakeEvaluator:
    def __init__(self, result=None, error=None, move=None, move_error=None):
        self.result = result or EvalScore(cp=42, mate=None, win=54.5)
        self.error = error
        self.calls = []
        self.move = move or EngineMove(
            best_uci="e2e4",
            best_san="e4",
            fen_after="rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1",
        )
        self.move_error = move_error
        self.move_calls = []

    def evaluate(self, fen):
        self.calls.append(fen)
        if self.error is not None:
            raise self.error
        return self.result

    def best_move(self, fen, movetime_ms=300):
        self.move_calls.append((fen, movetime_ms))
        if self.move_error is not None:
            raise self.move_error
        return self.move


def make_client(tmp_path, runner_factory=None, evaluator=None):
    db = tmp_path / "games.sqlite"
    manager = GameAnalysisManager(db, runner_factory=runner_factory)
    client = TestClient(
        create_app(
            games_db_path=db,
            game_manager=manager,
            live_evaluator=evaluator or FakeEvaluator(),
        )
    )
    return client, manager


def wait_game(client, game_id, predicate, timeout=5.0):
    deadline = time.time() + timeout
    last = None
    while time.time() < deadline:
        response = client.get("/api/games")
        assert response.status_code == 200
        games = response.json()["games"]
        last = next((g for g in games if g["id"] == game_id), None)
        if last is not None and predicate(last):
            return last
        time.sleep(0.02)
    raise AssertionError(f"не дождались состояния партии: {last}")


@pytest.fixture
def api(tmp_path):
    client, manager = make_client(
        tmp_path, runner_factory=lambda _path: ScriptedRunner(responses_pair())
    )
    yield client, manager
    manager.close()


def test_import_list_delete_and_duplicates(api):
    client, _ = api
    response = client.post("/api/games/import", json={"pgn": EMPTY_GAME + "\n" + TWO_GAMES})
    assert response.status_code == 200, response.text
    data = response.json()
    assert data["duplicates"] == 0
    assert data["skipped"][0]["index"] == 0
    assert "нет ходов" in data["skipped"][0]["reason"].lower()
    assert len(data["imported"]) == 2
    first = data["imported"][0]
    assert first["white"] == "Alice" and first["black"] == "Bob"
    assert first["whiteElo"] == 1600 and first["blackElo"] == 1700
    assert first["movesCount"] == 2
    assert first["analysis"] is None
    assert first["result"] == "*"
    assert first["event"] == "API test"

    # Повторный импорт — дубли.
    again = client.post("/api/games/import", json={"pgn": TWO_GAMES})
    assert again.status_code == 200
    assert again.json()["imported"] == []
    assert again.json()["duplicates"] == 2

    listing = client.get("/api/games")
    assert listing.status_code == 200
    body = listing.json()
    assert [g["white"] for g in body["games"]] == ["Carol", "Alice"]
    assert body["engine"]["available"] in (True, False)
    assert "path" in body["engine"]

    engine = client.get("/api/games/engine")
    assert engine.status_code == 200
    assert set(engine.json()) == {"available", "path", "error"}

    game_id = first["id"]
    deleted = client.delete(f"/api/games/{game_id}")
    assert deleted.status_code == 200 and deleted.json() == {"deleted": True}
    assert client.delete(f"/api/games/{game_id}").status_code == 404
    assert client.get(f"/api/games/{game_id}/mistakes").status_code == 404


def test_import_errors(api):
    client, _ = api
    assert client.post("/api/games/import", json={"pgn": "   "}).status_code == 422
    bad_only = client.post("/api/games/import", json={"pgn": EMPTY_GAME})
    assert bad_only.status_code == 422
    assert "Не удалось разобрать PGN" in bad_only.json()["detail"]


def test_analyze_flow_and_mistakes(api):
    client, _ = api
    game_id = client.post("/api/games/import", json={"pgn": GAME_PGN}).json()["imported"][0]["id"]

    bad = [
        {"side": "green"},
        {"inaccuracy": 25, "mistake": 20, "blunder": 30},
        {"movetimeMs": 50},
        {"blunder": 101},
    ]
    for payload in bad:
        response = client.post(f"/api/games/{game_id}/analyze", json=payload)
        assert response.status_code == 422, (payload, response.text)

    started = client.post(
        f"/api/games/{game_id}/analyze",
        json={"side": "both", "inaccuracy": 10, "mistake": 20, "blunder": 30, "movetimeMs": 100},
    )
    assert started.status_code == 200, started.text
    assert started.json()["analysis"] is not None
    assert started.json()["analysis"]["status"] in ("queued", "analyzing", "done")

    done = wait_game(
        client,
        game_id,
        lambda g: g["analysis"] is not None and g["analysis"]["status"] == "done",
    )
    analysis = done["analysis"]
    assert analysis["progress"] == 3 and analysis["total"] == 3
    assert analysis["movetimeMs"] == 100
    assert analysis["side"] == "both"
    assert analysis["analyzedAt"]
    assert analysis["counts"] == {"inaccuracy": 0, "mistake": 1, "blunder": 1}

    mistakes_response = client.get(f"/api/games/{game_id}/mistakes")
    assert mistakes_response.status_code == 200
    mistakes_body = mistakes_response.json()
    assert mistakes_body["gameId"] == game_id
    mistakes = mistakes_body["mistakes"]
    assert [m["color"] for m in mistakes] == ["white", "black"]
    white = mistakes[0]
    assert white["playedSan"] == "f3" and white["bestSan"] == "e4"
    assert white["playedUci"] == "f2f3" and white["bestUci"] == "e2e4"
    assert white["acceptedUcis"] == ["e2e4", "d2d4"]
    assert white["pvSan"] == ["e4"]
    assert white["classification"] == "mistake"
    assert white["loss"] > 20
    assert white["evalBeforeCp"] == 20 and white["evalAfterCp"] == -300
    assert white["fen"] == chess.STARTING_FEN
    assert "пешки" in white["hintText"]
    assert white["moveNumber"] == 1 and white["ply"] == 0


def test_analyze_busy_and_delete_conflict(tmp_path):
    started = threading.Event()
    release = threading.Event()
    client, manager = make_client(
        tmp_path,
        runner_factory=lambda _path: GatedRunner(responses_pair(), started, release),
    )
    try:
        game_id = client.post("/api/games/import", json={"pgn": GAME_PGN}).json()["imported"][0]["id"]
        response = client.post(f"/api/games/{game_id}/analyze", json={})
        assert response.status_code == 200
        assert response.json()["analysis"]["status"] in ("queued", "analyzing")
        assert started.wait(timeout=3)

        busy = client.post(f"/api/games/{game_id}/analyze", json={})
        assert busy.status_code == 409
        conflict = client.delete(f"/api/games/{game_id}")
        assert conflict.status_code == 409
        assert "анализ" in conflict.json()["detail"].lower()

        release.set()
        done = wait_game(
            client,
            game_id,
            lambda g: g["analysis"] is not None and g["analysis"]["status"] == "done",
        )
        assert done["id"] == game_id
        assert client.delete(f"/api/games/{game_id}").status_code == 200
    finally:
        release.set()
        manager.close()


def test_analyze_missing_game_404(api):
    client, _ = api
    assert client.post("/api/games/999/analyze", json={}).status_code == 404
    assert client.get("/api/games/999/mistakes").status_code == 404
    assert client.delete("/api/games/999").status_code == 404


def test_analyze_without_engine_returns_503(tmp_path, monkeypatch):
    client, manager = make_client(tmp_path, runner_factory=None)
    try:
        game_id = client.post("/api/games/import", json={"pgn": GAME_PGN}).json()["imported"][0]["id"]
        monkeypatch.setattr(game_analysis, "find_stockfish", lambda _explicit=None: None)
        monkeypatch.setattr(
            game_analysis,
            "engine_status",
            lambda _explicit=None: EngineStatus(False, None, "Stockfish не найден: подсказка"),
        )
        response = client.post(f"/api/games/{game_id}/analyze", json={})
        assert response.status_code == 503
        assert "подсказка" in response.json()["detail"]
        game = client.get("/api/games").json()["games"][0]
        assert game["analysis"] is None
    finally:
        manager.close()


def test_eval_endpoint(tmp_path):
    evaluator = FakeEvaluator()
    client, manager = make_client(tmp_path, runner_factory=lambda _p: ScriptedRunner([]), evaluator=evaluator)
    try:
        response = client.get("/api/eval", params={"fen": chess.STARTING_FEN})
        assert response.status_code == 200
        assert response.json() == {"fen": chess.STARTING_FEN, "cp": 42, "mate": None, "win": 54.5}
        assert evaluator.calls == [chess.STARTING_FEN]
        assert client.get("/api/eval").status_code == 422
    finally:
        manager.close()

    invalid_client, invalid_manager = make_client(
        tmp_path,
        runner_factory=lambda _p: ScriptedRunner([]),
        evaluator=FakeEvaluator(error=InvalidFenError("битый FEN")),
    )
    try:
        response = invalid_client.get("/api/eval", params={"fen": "bad"})
        assert response.status_code == 422
        assert "битый FEN" in response.json()["detail"]
    finally:
        invalid_manager.close()

    missing_client, missing_manager = make_client(
        tmp_path,
        runner_factory=lambda _p: ScriptedRunner([]),
        evaluator=FakeEvaluator(error=EngineUnavailableError("нет движка")),
    )
    try:
        response = missing_client.get("/api/eval", params={"fen": chess.STARTING_FEN})
        assert response.status_code == 503
        assert "нет движка" in response.json()["detail"]
    finally:
        missing_manager.close()


def test_engine_move_endpoint(tmp_path):
    evaluator = FakeEvaluator()
    client, manager = make_client(
        tmp_path, runner_factory=lambda _p: ScriptedRunner([]), evaluator=evaluator
    )
    try:
        response = client.get("/api/engine/move", params={"fen": chess.STARTING_FEN, "movetime_ms": 350})
        assert response.status_code == 200
        assert response.json() == {
            "bestUci": "e2e4",
            "bestSan": "e4",
            "fenAfter": "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1",
        }
        assert evaluator.move_calls == [(chess.STARTING_FEN, 350)]
        assert client.get("/api/engine/move").status_code == 422
        assert client.get("/api/engine/move", params={"fen": chess.STARTING_FEN, "movetime_ms": 50}).status_code == 422
    finally:
        manager.close()

    bad_client, bad_manager = make_client(
        tmp_path,
        runner_factory=lambda _p: ScriptedRunner([]),
        evaluator=FakeEvaluator(move_error=InvalidFenError("Партия уже завершена")),
    )
    try:
        response = bad_client.get("/api/engine/move", params={"fen": chess.STARTING_FEN})
        assert response.status_code == 422
        assert "завершена" in response.json()["detail"]
    finally:
        bad_manager.close()

    down_client, down_manager = make_client(
        tmp_path,
        runner_factory=lambda _p: ScriptedRunner([]),
        evaluator=FakeEvaluator(move_error=EngineUnavailableError("нет движка")),
    )
    try:
        response = down_client.get("/api/engine/move", params={"fen": chess.STARTING_FEN})
        assert response.status_code == 503
        assert "нет движка" in response.json()["detail"]
    finally:
        down_manager.close()
