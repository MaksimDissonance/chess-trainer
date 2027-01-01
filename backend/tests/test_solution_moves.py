from fastapi.testclient import TestClient

from app.main import create_app
from helpers import SAMPLE, build_db


def pm(payload):
    """Число ходов игрока в решении (moves в ответе — без первого хода соперника)."""
    return (len(payload["moves"]) + 1) // 2


ONE_MOVE = {
    "id": "test-pm1",
    "fen": "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1",
    "moves": "e2e4 e7e5",
    "rating": 1000,
    "rd": 80,
    "popularity": 100,
    "nb_plays": 100,
    "themes": "advantage fork short",
    "game_url": "",
    "opening_tags": "",
}
FIVE_MOVES = {
    "id": "test-pm5",
    "fen": "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1",
    "moves": "e2e4 e7e5 g1f3 b8c6 f1b5 a7a6 b5a4 g8f6 e1g1 f8e7",
    "rating": 1000,
    "rd": 80,
    "popularity": 100,
    "nb_plays": 100,
    "themes": "advantage fork short",
    "game_url": "",
    "opening_tags": "",
}


def _client(tmp_path, db):
    return TestClient(
        create_app(db, profile_db_path=tmp_path / "profile.sqlite")
    )


def test_solution_moves_filter_manual_rating_and_adaptive(tmp_path):
    db = build_db(tmp_path / "moves_db", [ONE_MOVE, FIVE_MOVES])
    client = _client(tmp_path, db)

    for _ in range(5):
        response = client.get(
            "/api/puzzles/next",
            params={"motif": "fork", "difficulty": "easy", "solution_moves": 1},
        )
        assert response.status_code == 200, response.text
        payload = response.json()
        assert payload["id"] == "test-pm1"
        assert pm(payload) == 1

        response = client.get(
            "/api/puzzles/next",
            params={"motif": "fork", "difficulty": "easy", "solution_moves": 5},
        )
        assert response.status_code == 200, response.text
        payload = response.json()
        assert payload["id"] == "test-pm5"
        assert pm(payload) == 5

    response = client.get(
        "/api/puzzles/next",
        params={
            "motif": "any",
            "min_rating": 900,
            "max_rating": 1100,
            "solution_moves": 5,
        },
    )
    assert response.status_code == 200, response.text
    assert pm(response.json()) == 5

    response = client.get(
        "/api/puzzles/next",
        params={"motif": "fork", "adaptive": "true", "solution_moves": 1},
    )
    assert response.status_code == 200, response.text
    assert pm(response.json()) == 1


def test_solution_moves_empty_and_validation(tmp_path, sample_db):
    db = build_db(tmp_path / "moves_db", [ONE_MOVE, FIVE_MOVES])
    client = _client(tmp_path, db)
    for bad in (0, 6, -1):
        response = client.get(
            "/api/puzzles/next",
            params={"motif": "fork", "solution_moves": bad},
        )
        assert response.status_code == 422, response.text

    # В sample_db нет задач с 1 ходом решения — должна быть 404, а не задача с другим числом ходов.
    sample_client = _client(tmp_path / "sample", sample_db)
    response = sample_client.get(
        "/api/puzzles/next",
        params={
            "motif": "fork",
            "min_rating": 400,
            "max_rating": 3300,
            "solution_moves": 1,
        },
    )
    assert response.status_code == 404, response.text


def test_solution_moves_filter_on_sample_db(tmp_path, sample_db):
    client = _client(tmp_path, sample_db)
    for target in (2, 3, 4):
        for _ in range(4):
            response = client.get(
                "/api/puzzles/next",
                params={
                    "motif": "fork",
                    "min_rating": 400,
                    "max_rating": 3300,
                    "solution_moves": target,
                },
            )
            assert response.status_code == 200, response.text
            assert pm(response.json()) == target


def test_solution_moves_filter_openings(tmp_path, opening_db):
    client = _client(tmp_path, opening_db)
    for _ in range(4):
        response = client.get(
            "/api/openings/next",
            params={
                "opening": "french",
                "situation": "all",
                "min_rating": 400,
                "max_rating": 3300,
                "solution_moves": 2,
            },
        )
        assert response.status_code == 200, response.text
        payload = response.json()
        assert payload["openingId"] == "french"
        assert pm(payload) == 2
    bad = client.get(
        "/api/openings/next",
        params={"opening": "french", "situation": "all", "solution_moves": 6},
    )
    assert bad.status_code == 422


def test_puzzle_by_id_for_review_queue(tmp_path, sample_db):
    client = _client(tmp_path / "by_id", sample_db)
    source = SAMPLE[0]
    response = client.get(f"/api/puzzles/{source['id']}")
    assert response.status_code == 200, response.text
    payload = response.json()
    assert payload["id"] == source["id"]
    assert payload["rating"] == source["rating"]
    assert (len(payload["moves"]) + 1) // 2 == 3
    assert payload["motif"] in payload["themes"]
    assert client.get("/api/puzzles/no-such-puzzle").status_code == 404
