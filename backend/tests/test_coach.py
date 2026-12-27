import sqlite3
import time

import pytest
from fastapi.testclient import TestClient

from app.coach_service import CoachService
from app.evaluation import AnalysisSettings, EvalScore, win_percent_from_cp
from app.game_analysis import GameAnalysisManager
from app.game_db import connect_games
from app.game_service import mark_analysis_queued
from app.main import create_app
from app.stockfish_engine import EngineLine, EngineUnavailableError

GAME_PGN = """[Event "Coach test"]
[White "Alice"]
[Black "Bob"]
[Result "*"]

1. f3 e5 *
"""


def line(cp: int | None = None, pv: list[str] | None = None, mate: int | None = None) -> EngineLine:
    if mate is not None:
        score = EvalScore(cp=None, mate=mate, win=100.0 if mate > 0 else 0.0)
    else:
        cp = 0 if cp is None else cp
        score = EvalScore(cp=cp, mate=None, win=win_percent_from_cp(cp))
    return EngineLine(score=score, pv_uci=list(pv or []))


class ScriptedRunner:
    def __init__(self, responses):
        self.responses = list(responses)
        self.calls: list[tuple[str, int, int]] = []
        self.closed = False

    def analyse(self, fen, movetime_ms, multipv=1):
        self.calls.append((fen, movetime_ms, multipv))
        if not self.responses:
            raise AssertionError(f"неожиданный вызов движка: {fen} multipv={multipv}")
        item = self.responses.pop(0)
        if isinstance(item, Exception):
            raise item
        return item

    def close(self):
        self.closed = True


class FakeEvaluator:
    def evaluate(self, fen):
        return EvalScore(cp=0, mate=None, win=50.0)

    def best_move(self, fen, movetime_ms=300):
        raise AssertionError("not used")


def analysis_responses():
    return [
        [line(20, ["e2e4", "e7e5"]), line(15, ["d2d4"]), line(-100, ["g1f3"])],
        [line(-300, ["c7c5"]), line(-280, ["e7e5"])],
        [line(500, ["d2d4"])],
    ]


def make_client(tmp_path, coach_responses, analysis=None):
    db = tmp_path / "games.sqlite"
    manager = GameAnalysisManager(
        db, runner_factory=lambda _path: ScriptedRunner(analysis or analysis_responses())
    )
    coach_runner = ScriptedRunner(coach_responses)
    coach = CoachService(db, runner_factory=lambda _path: coach_runner)
    client = TestClient(
        create_app(
            games_db_path=db,
            game_manager=manager,
            live_evaluator=FakeEvaluator(),
            coach_service=coach,
        )
    )
    return client, manager, coach, coach_runner


def wait_done(client, game_id, timeout=5.0):
    deadline = time.time() + timeout
    while time.time() < deadline:
        games = client.get("/api/games").json()["games"]
        game = next((g for g in games if g["id"] == game_id), None)
        if game and game["analysis"] and game["analysis"]["status"] == "done":
            return game
        time.sleep(0.02)
    raise AssertionError("анализ не завершился")


def analyzed_game(tmp_path, coach_responses, analysis=None):
    client, manager, coach, coach_runner = make_client(tmp_path, coach_responses, analysis)
    response = client.post("/api/games/import", json={"pgn": GAME_PGN})
    assert response.status_code == 200, response.text
    game_id = response.json()["imported"][0]["id"]
    response = client.post(
        f"/api/games/{game_id}/analyze",
        json={"side": "both", "inaccuracy": 10, "mistake": 20, "blunder": 30, "movetimeMs": 500},
    )
    assert response.status_code == 200, response.text
    wait_done(client, game_id)
    return client, manager, coach, coach_runner, game_id


def ask(client, **payload):
    return client.post("/api/coach/ask", json=payload)


def test_coach_status_is_deterministic(tmp_path):
    client, manager, _, _ = make_client(tmp_path, [])
    try:
        response = client.get("/api/coach/status")
        assert response.status_code == 200, response.text
        payload = response.json()
        assert payload["llmEnabled"] is False
        assert payload["llmAvailable"] is False
        assert payload["mode"] == "deterministic"
    finally:
        manager.close()


def test_coach_why_played_for_stored_mistake(tmp_path):
    client, manager, _, runner, game_id = analyzed_game(
        tmp_path,
        [[line(-300, ["d7d5", "d2d4"])]],
    )
    try:
        response = ask(client, gameId=game_id, ply=0, question="auto")
        assert response.status_code == 200, response.text
        payload = response.json()
        assert runner.calls[0][0] == "rnbqkbnr/pppppppp/8/8/8/5P2/PPPPP1PP/RNBQKBNR b KQkq - 0 1"
        assert runner.calls[0][1] == 500 and runner.calls[0][2] == 1
        assert payload["meta"]["source"] == "deterministic"
        assert payload["meta"]["cached"] is False
        assert payload["position"]["playedSan"] == "f3"
        assert payload["position"]["playedUci"] == "f2f3"
        assert payload["position"]["mover"] == "white"
        assert payload["best"]["san"] == "e4"
        assert payload["best"]["pvSan"] == ["e4", "e5"]
        assert payload["target"]["san"] == "f3"
        assert payload["target"]["verdict"] == "mistake"
        assert payload["target"]["loss"] == pytest.approx(26.95, abs=0.1)
        assert payload["refutation"]["san"] == "d5"
        assert payload["refutation"]["pvSan"] == ["f3", "d5", "d4"]
        assert payload["refutation"]["winForMoverAfter"] == pytest.approx(
            win_percent_from_cp(-300), abs=0.1
        )
        # В списке альтернатив есть допустимый d4 и лучший e4.
        alt = {item["san"]: item for item in payload["alternatives"]}
        assert alt["d4"]["accepted"] is True
        assert alt["e4"]["accepted"] is True
        assert "e4" in payload["answer"]["title"] or "ошибк" in payload["answer"]["title"].lower()
        text = " ".join(payload["answer"]["paragraphs"])
        assert "f3" in text and "e4" in text and "d5" in text
        facts = {item["label"]: item["value"] for item in payload["answer"]["facts"]}
        assert facts["Лучший ход"] == "e4"
        questions = {(q["intent"], q.get("candidate")) for q in payload["suggestedQuestions"]}
        assert ("why_best", None) in questions
        assert ("threat", None) in questions
    finally:
        manager.close()


def test_coach_caches_answers_and_why_best_needs_no_engine(tmp_path):
    client, manager, _, runner, game_id = analyzed_game(
        tmp_path,
        [[line(-300, ["d7d5", "d2d4"])]],
    )
    try:
        first = ask(client, gameId=game_id, ply=0, question="auto")
        assert first.status_code == 200, first.text
        assert len(runner.calls) == 1
        second = ask(client, gameId=game_id, ply=0, question="auto")
        assert second.status_code == 200, second.text
        payload = second.json()
        assert payload["meta"]["cached"] is True
        assert payload["target"]["verdict"] == "mistake"
        assert len(runner.calls) == 1

        # «Почему лучший ход?» для сохранённой ошибки отвечает без вызовов движка.
        response = ask(client, gameId=game_id, ply=0, question="why_best")
        assert response.status_code == 200, response.text
        payload = response.json()
        assert payload["target"]["san"] == "e4"
        assert payload["target"]["verdict"] == "best"
        assert payload["refutation"] is None
        assert payload["meta"]["cached"] is False
        assert len(runner.calls) == 1
        assert "Лучший ход" in payload["answer"]["title"]
        assert "e4" in " ".join(payload["answer"]["paragraphs"])
    finally:
        manager.close()


def test_coach_what_if_for_candidate(tmp_path):
    client, manager, _, runner, game_id = analyzed_game(
        tmp_path,
        [[line(-100, ["e7e5", "d2d4"])]],
    )
    try:
        response = ask(client, gameId=game_id, ply=0, question="what_if", candidate="Nf3")
        assert response.status_code == 200, response.text
        payload = response.json()
        assert len(runner.calls) == 1
        assert runner.calls[0][2] == 1
        target = payload["target"]
        assert target["san"] == "Nf3" and target["uci"] == "g1f3"
        expected_loss = win_percent_from_cp(20) - win_percent_from_cp(-100)
        assert target["loss"] == pytest.approx(expected_loss, abs=0.1)
        assert target["verdict"] == "inaccuracy"
        assert payload["refutation"]["san"] == "e5"
        assert payload["refutation"]["pvSan"] == ["Nf3", "e5", "d4"]
        assert payload["best"]["san"] == "e4"
        assert "Nf3" in payload["answer"]["title"]
        assert "неточность" in payload["answer"]["title"].lower()
        assert any(q["intent"] == "why_played" for q in payload["suggestedQuestions"])
    finally:
        manager.close()


def test_coach_what_if_accepts_alternative_without_baseline_search(tmp_path):
    client, manager, _, runner, game_id = analyzed_game(
        tmp_path,
        [[line(-20, ["d7d5"])]],
    )
    try:
        response = ask(client, gameId=game_id, ply=0, question="what_if", candidate="d4")
        assert response.status_code == 200, response.text
        payload = response.json()
        assert payload["target"]["san"] == "d4"
        assert payload["target"]["verdict"] == "acceptable"
        assert payload["target"]["loss"] == pytest.approx(
            win_percent_from_cp(20) - win_percent_from_cp(-20), abs=0.5
        )
        assert len(runner.calls) == 1
        assert payload["refutation"]["san"] == "d5"
    finally:
        manager.close()


def test_coach_terminal_candidate_mate_has_no_refutation(tmp_path):
    client, manager, _, runner = make_client(
        tmp_path,
        [[line(0, ["a1a8"])]],
    )
    fen = "7k/6pp/8/8/8/8/6PP/RR4K1 w - - 0 1"
    try:
        response = ask(
            client, fen=fen, question="what_if", candidate="Rb8#"
        )
        assert response.status_code == 200, response.text
        payload = response.json()
        # В моке движка лучший a1a8 (мат), кандидат b1b8 тоже мат → потеря 0, допустимый.
        assert payload["target"]["san"] == "Rb8#"
        assert payload["target"]["verdict"] == "acceptable"
        assert payload["target"]["loss"] == pytest.approx(0.0)
        assert payload["refutation"] is None
        assert "мат" in " ".join(payload["answer"]["paragraphs"]).lower()
        assert payload["target"]["winForMoverAfter"] == pytest.approx(100.0)
    finally:
        manager.close()


def test_coach_fen_baseline_and_cache(tmp_path):
    baseline = [
        line(20, ["e2e4", "e7e5"]),
        line(15, ["d2d4"]),
        line(-100, ["g1f3"]),
    ]
    client, manager, _, runner = make_client(tmp_path, [baseline])
    try:
        response = ask(client, fen="startpos", question="why_best")
        # startpos — не FEN; нужен корректный FEN.
        assert response.status_code == 422
        start = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1"
        response = ask(client, fen=start, question="why_best")
        assert response.status_code == 200, response.text
        payload = response.json()
        assert len(runner.calls) == 1
        assert runner.calls[0][2] == 3
        assert payload["meta"]["multipv"] == 3
        assert payload["position"]["fenBefore"] == start
        assert payload["best"]["san"] == "e4"
        assert payload["best"]["winForMover"] == pytest.approx(win_percent_from_cp(20), abs=0.1)
        assert payload["target"]["verdict"] == "best"
        alts = {item["san"]: item for item in payload["alternatives"]}
        assert alts["d4"]["accepted"] is True
        assert alts["Nf3"]["accepted"] is False
        assert alts["d4"]["loss"] == pytest.approx(
            win_percent_from_cp(20) - win_percent_from_cp(15), abs=0.1
        )

        response = ask(client, fen="startpos")
        assert response.status_code == 422
        response = ask(client, fen="not a fen")
        assert response.status_code == 422
        response = ask(client, fen=start, question="what_if")
        assert response.status_code == 422
        response = ask(client, fen=start, question="what_if", candidate="e2e5")
        assert response.status_code == 422
        response = ask(client, fen=start, question="free")
        assert response.status_code == 422
        # Кэш: повтор why_best не вызывает движок.
        response = ask(client, fen=start, question="why_best")
        assert response.status_code == 200
        assert response.json()["meta"]["cached"] is True
        assert len(runner.calls) == 1
    finally:
        manager.close()


def test_coach_validation_errors(tmp_path):
    client, manager, _, _, game_id = analyzed_game(tmp_path, [])
    try:
        assert ask(client, gameId=999, ply=0).status_code == 404
        assert ask(client, gameId=game_id, ply=99).status_code == 422
        assert ask(client, gameId=game_id, ply=0, question="free").status_code == 422
        assert ask(client, gameId=game_id, ply=0, question="what_if").status_code == 422
        response = ask(client, gameId=game_id, ply=0, question="what_if", candidate="e2e5")
        assert response.status_code == 422
        assert "Нелегальный" in response.json()["detail"]
        assert ask(client, question="why_best").status_code == 422
        # Нельзя передать одновременно игру и FEN.
        assert (
            ask(
                client,
                gameId=game_id,
                ply=0,
                fen="8/8/8/8/8/8/8/K6k w - - 0 1",
            ).status_code
            == 422
        )
    finally:
        manager.close()


def test_coach_returns_409_when_analysis_not_done(tmp_path):
    client, manager, _, _ = make_client(tmp_path, [])
    try:
        response = client.post("/api/games/import", json={"pgn": GAME_PGN})
        game_id = response.json()["imported"][0]["id"]
        response = ask(client, gameId=game_id, ply=0, question="why_best")
        assert response.status_code == 409
        assert "проанализир" in response.json()["detail"].lower()
    finally:
        manager.close()


def test_coach_returns_503_when_engine_unavailable(tmp_path):
    client, manager, _, _, game_id = analyzed_game(
        tmp_path,
        [EngineUnavailableError("Stockfish не найден")],
    )
    try:
        response = ask(client, gameId=game_id, ply=0, question="why_played")
        assert response.status_code == 503
        assert "Stockfish" in response.json()["detail"]
    finally:
        manager.close()


def test_reanalysis_clears_coach_cache(tmp_path):
    client, manager, _, _, game_id = analyzed_game(
        tmp_path,
        [[line(-300, ["d7d5"])]],
    )
    try:
        response = ask(client, gameId=game_id, ply=0, question="why_played")
        assert response.status_code == 200, response.text
        con = connect_games(tmp_path / "games.sqlite")
        try:
            count = con.execute("SELECT COUNT(*) AS n FROM coach_explanations").fetchone()["n"]
            assert count == 1
            mark_analysis_queued(
                con,
                game_id,
                AnalysisSettings(side="both", inaccuracy=10, mistake=20, blunder=30, movetime_ms=500),
                total=3,
            )
            count = con.execute("SELECT COUNT(*) AS n FROM coach_explanations").fetchone()["n"]
            assert count == 0
        finally:
            con.close()
    finally:
        manager.close()
