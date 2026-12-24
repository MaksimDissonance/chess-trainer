import chess
import pytest
from fastapi.testclient import TestClient

from app.config import ANY_MOTIF, DIFFICULTIES, MOTIF_IDS, WINNING_THEMES
from app.main import create_app
from helpers import SAMPLE, build_db

COMBOS = [(m, d.id) for d in DIFFICULTIES for m in (*MOTIF_IDS, ANY_MOTIF)]


def _assert_valid_puzzle(payload: dict, motif: str, difficulty: str) -> None:
    diff = next(d for d in DIFFICULTIES if d.id == difficulty)
    assert diff.min_rating <= payload["rating"] <= diff.max_rating
    themes = set(payload["themes"])
    assert themes
    assert themes & WINNING_THEMES
    assert payload["motif"] in themes
    if motif != ANY_MOTIF:
        assert payload["motif"] == motif
    else:
        assert payload["motif"] in MOTIF_IDS

    board = chess.Board(payload["fen"])
    assert board.is_valid()
    expected_turn = chess.WHITE if payload["sideToMove"] == "white" else chess.BLACK
    assert board.turn == expected_turn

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
                assert not board.is_checkmate(), "мат первым ходом возможен только в mateIn1"
    assert payload["difficulty"] == difficulty
    assert payload["id"]
    assert payload["motifTitle"]


@pytest.mark.parametrize("motif,difficulty", COMBOS)
def test_next_puzzle_returns_valid_puzzle(client, motif, difficulty):
    response = client.get("/api/puzzles/next", params={"motif": motif, "difficulty": difficulty})
    assert response.status_code == 200, response.text
    _assert_valid_puzzle(response.json(), motif, difficulty)


def _collect_ids(client, motif, difficulty, n):
    ids = []
    for _ in range(n):
        response = client.get("/api/puzzles/next", params={"motif": motif, "difficulty": difficulty})
        assert response.status_code == 200, response.text
        ids.append(response.json()["id"])
    return ids


@pytest.mark.parametrize("motif,difficulty", [(m, d.id) for d in DIFFICULTIES for m in MOTIF_IDS])
def test_pool_is_diverse_and_exclude_is_respected(client, motif, difficulty):
    ids = set(_collect_ids(client, motif, difficulty, 60))
    assert len(ids) >= 2, f"в фикстуре меньше 2 задач для {motif}/{difficulty}"

    excluded_id = sorted(ids)[0]
    others = ids - {excluded_id}
    assert len(others) <= 20
    for _ in range(15):
        response = client.get(
            "/api/puzzles/next",
            params={"motif": motif, "difficulty": difficulty, "exclude": excluded_id},
        )
        assert response.status_code == 200
        assert response.json()["id"] in others

    # Исключаем все задачи выборки — сервер не зависает и возвращает одну из них
    response = client.get(
        "/api/puzzles/next",
        params={"motif": motif, "difficulty": difficulty, "exclude": ",".join(sorted(ids))},
    )
    assert response.status_code == 200
    assert response.json()["id"] in ids


def test_exclude_is_respected_when_pool_has_two_puzzles(tmp_path):
    easy = [p for p in SAMPLE if 600 <= p["rating"] <= 1299][:2]
    db = build_db(tmp_path / "two", easy)
    client = TestClient(create_app(db))
    first, second = easy[0]["id"], easy[1]["id"]
    for _ in range(25):
        response = client.get(
            "/api/puzzles/next",
            params={"motif": "any", "difficulty": "easy", "exclude": first},
        )
        assert response.status_code == 200
        assert response.json()["id"] == second
    # Исключены обе задачи выборки из двух — сервер отвечает 200 одной из них, а не 404
    for _ in range(25):
        response = client.get(
            "/api/puzzles/next",
            params={"motif": "any", "difficulty": "easy", "exclude": f"{first},{second}"},
        )
        assert response.status_code == 200
        assert response.json()["id"] in {first, second}


def test_exclude_is_respected_when_pool_is_large(client):
    sampled = _collect_ids(client, ANY_MOTIF, "easy", 25)
    assert len(set(sampled)) >= 3
    excluded_id = sampled[0]
    for _ in range(15):
        response = client.get(
            "/api/puzzles/next",
            params={"motif": ANY_MOTIF, "difficulty": "easy", "exclude": excluded_id},
        )
        assert response.status_code == 200
        assert response.json()["id"] != excluded_id


def test_rejects_unknown_motif(client):
    response = client.get("/api/puzzles/next", params={"motif": "unknown", "difficulty": "easy"})
    assert response.status_code == 422
    assert response.json()["detail"]


def test_rejects_unknown_difficulty(client):
    response = client.get("/api/puzzles/next", params={"motif": "any", "difficulty": "insane"})
    assert response.status_code == 422


def test_rejects_more_than_20_excluded_ids(client):
    exclude = ",".join(f"id{i}" for i in range(21))
    response = client.get("/api/puzzles/next", params={"motif": "any", "difficulty": "easy", "exclude": exclude})
    assert response.status_code == 422
    allow = ",".join(f"id{i}" for i in range(20))
    response = client.get("/api/puzzles/next", params={"motif": "any", "difficulty": "easy", "exclude": allow})
    assert response.status_code == 200


def test_default_parameters_work(client):
    response = client.get("/api/puzzles/next")
    assert response.status_code == 200
    payload = response.json()
    assert payload["difficulty"] == "easy"
    assert payload["motif"] in MOTIF_IDS + (ANY_MOTIF,)


def test_404_when_difficulty_has_no_puzzles(tmp_path):
    easy = next(p for p in SAMPLE if 600 <= p["rating"] <= 1299)
    db = build_db(tmp_path / "only_easy", [easy])
    client = TestClient(create_app(db))
    response = client.get("/api/puzzles/next", params={"motif": "any", "difficulty": "hard"})
    assert response.status_code == 404
    assert "Нет задач" in response.json()["detail"]


def test_503_when_db_missing(tmp_path):
    missing = tmp_path / "missing.sqlite"
    client = TestClient(create_app(missing))
    response = client.get("/api/puzzles/next")
    assert response.status_code == 503
    detail = response.json()["detail"]
    assert "missing.sqlite" in detail
    assert "import_puzzles.py" in detail
    assert client.get("/api/health").status_code == 200
