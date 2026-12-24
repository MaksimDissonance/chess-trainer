import sqlite3

import chess
import pytest
from fastapi.testclient import TestClient

from app.config import DIFFICULTIES, DIFFICULTY_BY_ID, WINNING_THEMES
from app.main import create_app
from app.openings import OPENINGS, get_situation
from helpers import OPENING_SAMPLE, build_db

OPENING_BY_ID = {o.id: o for o in OPENINGS}
COMBOS = [
    (opening.id, situation.id, difficulty.id)
    for opening in OPENINGS
    for situation in opening.situations
    for difficulty in DIFFICULTIES
]


def _next(client, opening, situation, difficulty, exclude=""):
    return client.get(
        "/api/openings/next",
        params={
            "opening": opening,
            "situation": situation,
            "difficulty": difficulty,
            "exclude": exclude,
        },
    )


def _db_row(db_path, puzzle_id):
    con = sqlite3.connect(db_path)
    con.row_factory = sqlite3.Row
    try:
        return con.execute(
            "SELECT opening_tags, themes, rating, popularity, nb_plays FROM puzzles WHERE id = ?",
            (puzzle_id,),
        ).fetchone()
    finally:
        con.close()


def _assert_valid(payload, db_path, opening_id, situation_id, difficulty):
    opening = OPENING_BY_ID[opening_id]
    situation = get_situation(opening_id, situation_id)
    diff = DIFFICULTY_BY_ID[difficulty]

    assert payload["openingId"] == opening.id
    assert payload["openingTitle"] == opening.title
    assert payload["situationId"] == situation.id
    assert payload["situationTitle"] == situation.title
    assert payload["difficulty"] == difficulty
    assert diff.min_rating <= payload["rating"] <= diff.max_rating

    row = _db_row(db_path, payload["id"])
    assert row is not None
    themes = set(payload["themes"])
    assert themes & WINNING_THEMES
    assert row["popularity"] >= 80
    assert row["nb_plays"] >= 20
    assert situation.matches(set(row["opening_tags"].split()), themes)

    board = chess.Board(payload["fen"])
    assert board.is_valid()
    assert (payload["sideToMove"] == "white") == (board.turn == chess.WHITE)
    moves = payload["moves"]
    assert len(moves) >= 1
    assert len(moves) % 2 == 1
    for i, uci in enumerate(moves):
        move = chess.Move.from_uci(uci)
        assert move in board.legal_moves, f"нелегальный ход {uci} на плайе {i}"
        board.push(move)
        if i == 0:
            if "mateIn1" in themes:
                assert board.is_checkmate()
            else:
                assert not board.is_checkmate()


def test_openings_meta_lists_theory_and_situations(opening_client):
    response = opening_client.get("/api/openings")
    assert response.status_code == 200
    payload = response.json()
    assert [o["id"] for o in payload["openings"]] == [o.id for o in OPENINGS]
    assert payload["difficulties"] == [
        {"id": "easy", "title": "Лёгкая", "min": 600, "max": 1299},
        {"id": "medium", "title": "Средняя", "min": 1300, "max": 1899},
        {"id": "hard", "title": "Сложная", "min": 1900, "max": 3299},
    ]
    openings = payload["openings"]

    for opening_payload, opening in zip(openings, OPENINGS, strict=True):
        assert opening_payload["title"] == opening.title
        assert opening_payload["eco"] == opening.eco
        assert opening_payload["moves"] == opening.moves
        assert len(opening_payload["summary"]) > 80
        assert len(opening_payload["ideas"]) >= 4
        assert len(opening_payload["lines"]) >= 5
        assert [s["id"] for s in opening_payload["situations"]] == [s.id for s in opening.situations]
        for situation_payload, situation in zip(opening_payload["situations"], opening.situations, strict=True):
            assert situation_payload["title"] == situation.title
            assert len(situation_payload["description"]) > 40
            counts = situation_payload["counts"]
            assert set(counts) == {d.id for d in DIFFICULTIES}
            assert all(count >= 2 for count in counts.values())
            assert situation_payload["count"] == sum(counts.values())


@pytest.mark.parametrize("opening_id,situation_id,difficulty", COMBOS)
def test_next_opening_puzzle_is_valid_for_every_combo(
    opening_client, opening_db, opening_id, situation_id, difficulty
):
    response = _next(opening_client, opening_id, situation_id, difficulty)
    assert response.status_code == 200, response.text
    _assert_valid(response.json(), opening_db, opening_id, situation_id, difficulty)


@pytest.mark.parametrize("opening_id,situation_id,difficulty", COMBOS)
def test_opening_pool_is_diverse_and_exclude_is_respected(
    opening_client, opening_db, opening_id, situation_id, difficulty
):
    ids = set()
    for _ in range(24):
        response = _next(opening_client, opening_id, situation_id, difficulty)
        assert response.status_code == 200
        ids.add(response.json()["id"])
    assert len(ids) >= 2

    excluded_id = sorted(ids)[0]
    for _ in range(8):
        response = _next(opening_client, opening_id, situation_id, difficulty, exclude=excluded_id)
        assert response.status_code == 200
        payload = response.json()
        assert payload["id"] != excluded_id
        _assert_valid(payload, opening_db, opening_id, situation_id, difficulty)

    # Много исключённых id (20): сервер отвечает 200 валидной задачей и не зависает
    exclude_many = sorted(ids)[:20]
    response = _next(opening_client, opening_id, situation_id, difficulty, exclude=",".join(exclude_many))
    assert response.status_code == 200
    _assert_valid(response.json(), opening_db, opening_id, situation_id, difficulty)


def test_default_opening_puzzle_parameters(opening_client):
    response = opening_client.get("/api/openings/next")
    assert response.status_code == 200
    payload = response.json()
    assert payload["openingId"] == "french"
    assert payload["situationId"] == "all"
    assert payload["difficulty"] == "medium"


def test_rejects_unknown_opening(opening_client):
    response = _next(opening_client, "sicilian", "all", "easy")
    assert response.status_code == 422
    assert "Неизвестный дебют" in response.json()["detail"]


def test_rejects_situation_from_another_opening(opening_client):
    response = _next(opening_client, "french", "accelerated", "easy")
    assert response.status_code == 422
    assert "Неизвестная ситуация" in response.json()["detail"]


def test_rejects_unknown_difficulty(opening_client):
    response = _next(opening_client, "french", "all", "insane")
    assert response.status_code == 422


def test_rejects_more_than_20_excluded_ids(opening_client):
    exclude = ",".join(f"id{i}" for i in range(21))
    response = _next(opening_client, "french", "all", "easy", exclude=exclude)
    assert response.status_code == 422


def test_404_when_opening_has_no_puzzles_in_difficulty(tmp_path):
    french_easy = next(
        p
        for p in OPENING_SAMPLE
        if "French_Defense" in p["opening_tags"] and 600 <= p["rating"] <= 1299
    )
    db = build_db(tmp_path / "only_french_easy", [french_easy])
    client = TestClient(create_app(db))

    ok = _next(client, "french", "all", "easy")
    assert ok.status_code == 200
    assert ok.json()["id"] == french_easy["id"]

    assert _next(client, "london", "all", "easy").status_code == 404
    assert _next(client, "french", "all", "hard").status_code == 404
    assert _next(client, "french", "winawer", "easy").status_code == 404


def test_503_when_db_missing(tmp_path):
    client = TestClient(create_app(tmp_path / "missing.sqlite"))
    for response in (
        client.get("/api/openings"),
        _next(client, "french", "all", "easy"),
    ):
        assert response.status_code == 503
        assert "import_puzzles.py" in response.json()["detail"]
