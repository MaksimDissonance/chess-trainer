import random

import chess
import pytest
from fastapi.testclient import TestClient

from app.adaptive import motif_weights
from app.glicko import GlickoRating
from app.main import create_app
from app.profile_service import tactic_category
from helpers import OPENING_SAMPLE, SAMPLE, build_db


def _client(tmp_path, sample_db, chess_rating=None):
    client = TestClient(create_app(sample_db, profile_db_path=tmp_path / "profile.sqlite"))
    if chess_rating is not None:
        response = client.put("/api/profile", json={"chessComRating": chess_rating})
        assert response.status_code == 200, response.text
    return client


def _adaptive(client, exclude="", motif="any"):
    return client.get(
        "/api/puzzles/next",
        params={"motif": motif, "adaptive": "true", "exclude": exclude},
    )


def _assert_valid(payload):
    board = chess.Board(payload["fen"])
    assert board.is_valid()
    moves = payload["moves"]
    assert len(moves) >= 1 and len(moves) % 2 == 1
    for uci in moves:
        move = chess.Move.from_uci(uci)
        assert move in board.legal_moves
        board.push(move)


def test_adaptive_returns_valid_puzzle(tmp_path, sample_db):
    client = _client(tmp_path, sample_db)
    response = _adaptive(client)
    assert response.status_code == 200, response.text
    payload = response.json()
    _assert_valid(payload)
    assert payload["motif"] in {
        "fork", "pin", "discoveredAttack", "deflection", "attraction",
        "hangingPiece", "backRankMate", "skewer", "discoveredCheck", "trappedPiece",
    }


def test_adaptive_respects_motif_filter_and_exclude(tmp_path, sample_db):
    client = _client(tmp_path, sample_db)
    seen = []
    exclude = ""
    for _ in range(5):
        response = _adaptive(client, exclude=exclude, motif="fork")
        assert response.status_code == 200, response.text
        payload = response.json()
        _assert_valid(payload)
        assert payload["motif"] == "fork"
        assert "fork" in payload["themes"]
        assert payload["id"] not in seen
        seen.append(payload["id"])
        exclude = ",".join(seen)


def test_adaptive_follows_chess_com_rating(tmp_path, sample_db):
    low = _client(tmp_path / "low", sample_db, chess_rating=500)
    high = _client(tmp_path / "high", sample_db, chess_rating=2400)
    low_ratings = []
    high_ratings = []
    for _ in range(15):
        response = _adaptive(low)
        assert response.status_code == 200, response.text
        low_ratings.append(response.json()["rating"])
        response = _adaptive(high)
        assert response.status_code == 200, response.text
        high_ratings.append(response.json()["rating"])
    low_avg = sum(low_ratings) / len(low_ratings)
    high_avg = sum(high_ratings) / len(high_ratings)
    assert max(low_ratings) <= 1300, low_ratings
    assert min(high_ratings) >= 1900, high_ratings
    assert high_avg - low_avg > 700, (low_avg, high_avg)


def test_adaptive_skips_attempted_puzzle_while_alternatives_exist(tmp_path, sample_db):
    client = _client(tmp_path, sample_db)
    first = _adaptive(client, motif="fork").json()
    response = client.post(
        "/api/profile/attempt",
        json={
            "kind": "tactics",
            "result": "clean",
            "durationMs": 3000,
            "puzzleId": first["id"],
            "puzzleRating": first["rating"],
            "motif": "fork",
        },
    )
    assert response.status_code == 200, response.text
    for _ in range(10):
        payload = _adaptive(client, motif="fork").json()
        assert payload["id"] != first["id"]


def test_adaptive_prefers_weaker_motifs(tmp_path, sample_db):
    client = _client(tmp_path, sample_db)
    # «Вилка» проседает (много revealed), «Связка» растёт (много clean) — вилка должна
    # выпадать заметно чаще равномерной доли 1/10.
    for index in range(30):
        response = client.post(
            "/api/profile/attempt",
            json={
                "kind": "tactics",
                "result": "revealed",
                "durationMs": 5000,
                "puzzleId": f"bad{index}",
                "puzzleRating": 900,
                "motif": "fork",
            },
        )
        assert response.status_code == 200, response.text
    for index in range(15):
        response = client.post(
            "/api/profile/attempt",
            json={
                "kind": "tactics",
                "result": "clean",
                "durationMs": 5000,
                "puzzleId": f"ok{index}",
                "puzzleRating": 1500,
                "motif": "pin",
            },
        )
        assert response.status_code == 200, response.text
    profile = client.get("/api/profile").json()
    cats = {c["key"]: c for c in profile["categories"]}
    assert cats["tactics:fork"]["rating"] < cats["tactics"]["rating"] - 100
    fork_hits = 0
    pin_hits = 0
    total = 200
    for _ in range(total):
        payload = _adaptive(client).json()
        if payload["motif"] == "fork":
            fork_hits += 1
        elif payload["motif"] == "pin":
            pin_hits += 1
    # Слабая «вилка» выпадает заметно чаще сильной «связки».
    assert fork_hits >= 12, fork_hits
    assert fork_hits >= pin_hits * 3, (fork_hits, pin_hits)


def test_motif_weights_formula():
    states = {
        "tactics": GlickoRating(1500, 200, 0.06),
        **{tactic_category(m): GlickoRating(1500, 200, 0.06) for m in (
            "fork", "pin", "discoveredAttack", "deflection", "attraction",
            "hangingPiece", "backRankMate", "skewer", "discoveredCheck", "trappedPiece",
        )},
    }
    states["tactics:fork"] = GlickoRating(1300, 200, 0.06)
    states["tactics:pin"] = GlickoRating(1700, 200, 0.06)
    attempts = {key: 1 for key in states if key != "tactics"}
    weights = motif_weights(states, attempts)
    assert weights["fork"] > weights["pin"]
    assert weights["fork"] > weights["discoveredAttack"]
    # новый приём без попыток получает бонус ×1.5
    states_new = dict(states)
    states_new["tactics:skewer"] = GlickoRating(1500, 200, 0.06)
    attempts_new = dict(attempts)
    attempts_new.pop("tactics:skewer", None)
    weights_new = motif_weights(states_new, attempts_new)
    assert weights_new["skewer"] == pytest.approx(weights_new["discoveredAttack"] * 1.5)


def test_adaptive_falls_back_when_window_has_no_puzzles(tmp_path):
    solo = next(p for p in SAMPLE if "fork" in p["themes"].split())
    db = build_db(tmp_path / "solo", [solo])
    client = _client(tmp_path, db, chess_rating=3300)
    response = _adaptive(client)
    assert response.status_code == 200, response.text
    assert response.json()["id"] == solo["id"]


def test_adaptive_exclude_all_puzzles_returns_one_of_them(tmp_path, sample_db):
    # exclude ограничен 20 id, поэтому проверяем на маленькой базе.
    solo = next(p for p in SAMPLE if "fork" in p["themes"].split())
    db = build_db(tmp_path / "solo_ex", [solo])
    client = _client(tmp_path / "ex", db, chess_rating=1200)
    response = _adaptive(client, exclude=solo["id"])
    assert response.status_code == 200, response.text
    assert response.json()["id"] == solo["id"]


@pytest.mark.parametrize("adaptive", ["true", "false"])
def test_adaptive_false_keeps_manual_range_behavior(tmp_path, sample_db, adaptive):
    client = _client(tmp_path, sample_db)
    response = client.get(
        "/api/puzzles/next",
        params={
            "motif": "fork",
            "min_rating": 1000,
            "max_rating": 1500,
            "adaptive": adaptive,
        },
    )
    assert response.status_code == 200, response.text
    payload = response.json()
    if adaptive == "false":
        assert 1000 <= payload["rating"] <= 1500
    assert payload["motif"] == "fork"


def test_adaptive_opening_puzzle(tmp_path, opening_db):
    client = _client(tmp_path, opening_db, chess_rating=2400)
    response = client.get(
        "/api/openings/next",
        params={
            "opening": "french",
            "situation": "all",
            "adaptive": "true",
        },
    )
    assert response.status_code == 200, response.text
    payload = response.json()
    _assert_valid(payload)
    assert payload["openingId"] == "french"
    assert payload["rating"] >= 1800

    low = _client(tmp_path / "low", opening_db, chess_rating=600)
    response = low.get(
        "/api/openings/next",
        params={"opening": "french", "situation": "all", "adaptive": "true"},
    )
    assert response.status_code == 200, response.text
    assert response.json()["rating"] <= 1000


def test_adaptive_opening_skips_attempted(tmp_path, opening_db):
    client = _client(tmp_path, opening_db)
    first = client.get(
        "/api/openings/next",
        params={"opening": "french", "situation": "all", "adaptive": "true"},
    ).json()
    response = client.post(
        "/api/profile/attempt",
        json={
            "kind": "opening",
            "result": "clean",
            "durationMs": 8000,
            "puzzleId": first["id"],
            "puzzleRating": first["rating"],
            "openingId": "french",
        },
    )
    assert response.status_code == 200, response.text
    for _ in range(8):
        payload = client.get(
            "/api/openings/next",
            params={"opening": "french", "situation": "all", "adaptive": "true"},
        ).json()
        assert payload["id"] != first["id"]


def test_adaptive_opening_manual_range_without_adaptive(tmp_path, opening_db):
    client = _client(tmp_path, opening_db)
    response = client.get(
        "/api/openings/next",
        params={
            "opening": "french",
            "situation": "all",
            "min_rating": 900,
            "max_rating": 1400,
        },
    )
    assert response.status_code == 200, response.text
    assert 900 <= response.json()["rating"] <= 1400


def test_adaptive_profile_isolation_between_dbs(tmp_path, sample_db):
    first = _client(tmp_path / "a", sample_db, chess_rating=700)
    second = _client(tmp_path / "b", sample_db, chess_rating=2500)
    assert first.get("/api/profile").json()["chessComRating"] == 700
    assert second.get("/api/profile").json()["chessComRating"] == 2500
    rng = random.Random(1)
    assert 0 <= rng.random() < 1
