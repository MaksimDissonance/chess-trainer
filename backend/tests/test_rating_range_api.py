import sqlite3

import chess
import pytest
from fastapi.testclient import TestClient

from app.config import difficulty_for_range
from app.main import create_app
from helpers import OPENING_SAMPLE, SAMPLE, build_db

FORK_EASY_RATING = next(
    p["rating"] for p in SAMPLE if "fork" in p["themes"].split() and 600 <= p["rating"] <= 1299
)


def _tactics(client, motif, lo, hi, exclude=""):
    return client.get(
        "/api/puzzles/next",
        params={"motif": motif, "min_rating": lo, "max_rating": hi, "exclude": exclude},
    )


def _opening(client, opening, situation, lo, hi, exclude=""):
    return client.get(
        "/api/openings/next",
        params={
            "opening": opening,
            "situation": situation,
            "min_rating": lo,
            "max_rating": hi,
            "exclude": exclude,
        },
    )


def _assert_valid_puzzle(payload, lo, hi):
    assert lo <= payload["rating"] <= hi
    board = chess.Board(payload["fen"])
    assert board.is_valid()
    assert (payload["sideToMove"] == "white") == (board.turn == chess.WHITE)
    moves = payload["moves"]
    assert len(moves) >= 1 and len(moves) % 2 == 1
    for i, uci in enumerate(moves):
        move = chess.Move.from_uci(uci)
        assert move in board.legal_moves
        board.push(move)
        if i == 0 and "mateIn1" in payload["themes"]:
            assert board.is_checkmate()


@pytest.mark.parametrize(
    "motif,lo,hi,expected_difficulty",
    [
        ("any", 600, 1299, "easy"),
        ("any", 1300, 1899, "medium"),
        ("any", 1900, 3299, "hard"),
        ("any", 600, 3299, "custom"),
        ("fork", 1000, 1500, "custom"),
        ("pin", 600, 3299, "custom"),
        ("fork", FORK_EASY_RATING, FORK_EASY_RATING, "custom"),
    ],
)
def test_rating_range_returns_puzzle_within_range(
    client, motif, lo, hi, expected_difficulty
):
    response = _tactics(client, motif, lo, hi)
    assert response.status_code == 200, response.text
    payload = response.json()
    _assert_valid_puzzle(payload, lo, hi)
    assert payload["difficulty"] == expected_difficulty
    assert difficulty_for_range(lo, hi) == expected_difficulty
    if motif != "any":
        assert motif in payload["themes"]


def test_rating_range_respects_exclude_and_is_diverse(client):
    ids = set()
    for _ in range(30):
        response = _tactics(client, "any", 600, 3299)
        assert response.status_code == 200
        ids.add(response.json()["id"])
    assert len(ids) >= 10

    excluded = sorted(ids)[0]
    for _ in range(10):
        response = _tactics(client, "any", 600, 3299, exclude=excluded)
        assert response.status_code == 200
        assert response.json()["id"] != excluded


SOLO_PUZZLE = next(
    p for p in SAMPLE if p["rating"] == FORK_EASY_RATING and "fork" in p["themes"].split()
)


def test_rating_range_with_only_excluded_puzzle_returns_it(tmp_path):
    # Выборка из одной задачи (ровно её рейтинг), она же в exclude → сервер не зависает и отдаёт 200
    db = build_db(tmp_path / "solo", [SOLO_PUZZLE])
    client = TestClient(create_app(db))
    for _ in range(10):
        response = _tactics(client, "fork", SOLO_PUZZLE["rating"], SOLO_PUZZLE["rating"], exclude=SOLO_PUZZLE["id"])
        assert response.status_code == 200
        assert response.json()["id"] == SOLO_PUZZLE["id"]


def test_rating_range_404_when_no_puzzles_in_range(tmp_path):
    db = build_db(tmp_path / "solo404", [SOLO_PUZZLE])
    client = TestClient(create_app(db))
    lo = min(SOLO_PUZZLE["rating"] + 50, 3200)
    hi = min(SOLO_PUZZLE["rating"] + 150, 3300)
    response = _tactics(client, "fork", lo, hi)
    assert response.status_code == 404
    assert "Нет задач" in response.json()["detail"]


@pytest.mark.parametrize(
    "params",
    [
        {"min_rating": 100},  # только min
        {"max_rating": 1500},  # только max
        {"min_rating": 1500, "max_rating": 1400},  # min > max
        {"min_rating": 399, "max_rating": 1000},  # ниже допустимого
        {"min_rating": 1000, "max_rating": 3301},  # выше допустимого
    ],
)
def test_rating_range_validation_422(client, params):
    response = client.get("/api/puzzles/next", params=params)
    assert response.status_code == 422
    response = client.get("/api/openings/next", params=params)
    assert response.status_code == 422
    response = client.get("/api/openings", params=params)
    assert response.status_code == 422


# ---------- Дебюты: диапазон рейтинга ----------


def _expected_opening_count(opening_id, situation_id, lo, hi):
    from app.openings import get_situation

    situation = get_situation(opening_id, situation_id)
    n = 0
    for p in OPENING_SAMPLE:
        if not (lo <= p["rating"] <= hi):
            continue
        if situation.matches(set(p["opening_tags"].split()), set(p["themes"].split())):
            n += 1
    return n


def test_openings_range_count(opening_client):
    response = opening_client.get("/api/openings", params={"min_rating": 1200, "max_rating": 1600})
    assert response.status_code == 200
    openings = {o["id"]: o for o in response.json()["openings"]}
    checked = 0
    for opening_id, opening in openings.items():
        assert opening["id"] == opening_id
        for situation in opening["situations"]:
            expected = _expected_opening_count(opening_id, situation["id"], 1200, 1600)
            assert situation["rangeCount"] == expected, (opening_id, situation["id"])
            # общий счётчик не зависит от диапазона
            assert situation["count"] == sum(situation["counts"].values())
            checked += 1
    assert checked == 18
    # В диапазоне 1200–1600 есть задачи у французской защиты, но не у всех ситуаций
    french = {s["id"]: s for s in openings["french"]["situations"]}
    assert french["all"]["rangeCount"] > 0

    # без диапазона rangeCount отсутствует (null)
    plain = opening_client.get("/api/openings").json()
    assert plain["openings"][0]["situations"][0]["rangeCount"] is None


def test_opening_rating_range_returns_puzzle_within_range(opening_client):
    # Уникальный рейтинг в выборке: 1097 у варианта Вейнваля
    response = _opening(opening_client, "french", "winawer", 1097, 1097)
    assert response.status_code == 200, response.text
    payload = response.json()
    assert payload["rating"] == 1097
    assert payload["openingId"] == "french"
    assert payload["situationId"] == "winawer"
    assert payload["difficulty"] == "custom"
    _assert_valid_puzzle(payload, 1097, 1097)

    response = _opening(opening_client, "london", "all", 1900, 2400)
    assert response.status_code == 200
    payload = response.json()
    assert 1900 <= payload["rating"] <= 2400
    assert payload["openingId"] == "london"
    assert payload["situationId"] == "all"
    _assert_valid_puzzle(payload, 1900, 2400)

    # совпадает с пресетом сложности — difficulty = id пресета
    response = _opening(opening_client, "french", "all", 1300, 1899)
    assert response.status_code == 200
    assert response.json()["difficulty"] == "medium"


def test_opening_rating_range_404_and_exclude(opening_client):
    assert _opening(opening_client, "french", "winawer", 600, 700).status_code == 404
    assert _opening(opening_client, "london", "all", 400, 600).status_code == 404
    assert _opening(opening_client, "french", "all", 600, 3299).status_code == 200

    first = _opening(opening_client, "french", "all", 600, 3299).json()["id"]
    for _ in range(10):
        response = _opening(opening_client, "french", "all", 600, 3299, exclude=first)
        assert response.status_code == 200
        assert response.json()["id"] != first


def test_opening_rating_index_matches_ratings_table(opening_db):
    con = sqlite3.connect(opening_db)
    try:
        index_rows = {
            (s, r, seq): pid
            for s, r, seq, pid in con.execute(
                "SELECT situation, rating, seq, puzzle_id FROM opening_rating_index"
            )
        }
        counts = {
            (s, r): n
            for s, r, n in con.execute("SELECT situation, rating, n FROM opening_rating_counts")
        }
        for (s, r), n in counts.items():
            seqs = sorted(seq for (s2, r2, seq) in index_rows if s2 == s and r2 == r)
            assert seqs == list(range(n))
        # каждая задача в индексе имеет тот же рейтинг в puzzles
        for (s, r, seq), pid in index_rows.items():
            rating = con.execute("SELECT rating FROM puzzles WHERE id = ?", (pid,)).fetchone()[0]
            assert rating == r
    finally:
        con.close()
