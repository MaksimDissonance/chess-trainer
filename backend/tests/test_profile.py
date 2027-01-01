import pytest
from fastapi.testclient import TestClient

from app.main import create_app
from app.profile_db import connect_profile
from app.profile_service import recent_avg_duration_ms


def _client(tmp_path, sample_db):
    return TestClient(create_app(sample_db, profile_db_path=tmp_path / "profile.sqlite"))


def _cat(profile, key):
    for item in profile["categories"]:
        if item["key"] == key:
            return item
    raise AssertionError(f"нет категории {key}")


def _attempt(client, **overrides):
    payload = {
        "kind": "tactics",
        "result": "clean",
        "durationMs": 5000,
        "puzzleId": "p1",
        "puzzleRating": 1200,
        "motif": "fork",
    }
    payload.update(overrides)
    return client.post("/api/profile/attempt", json=payload)


def test_default_profile(tmp_path, sample_db):
    client = _client(tmp_path, sample_db)
    response = client.get("/api/profile")
    assert response.status_code == 200, response.text
    profile = response.json()
    assert profile["chessComRating"] == 1200
    assert profile["totalAttempts"] == 0
    keys = [c["key"] for c in profile["categories"]]
    assert keys[:3] == ["tactics", "openings", "tactics:fork"]
    assert "tactics:trappedPiece" in keys
    assert keys[-2:] == ["theory", "game_mistakes"]
    assert len(keys) == 14
    tactics = _cat(profile, "tactics")
    assert tactics["rated"] is True
    assert tactics["rating"] == 1200
    assert tactics["rd"] == 350
    assert tactics["attempts"] == 0
    assert tactics["avgTimeMs"] is None
    theory = _cat(profile, "theory")
    assert theory["rated"] is False
    assert theory["rating"] == 0


def test_set_chess_com_rating_updates_only_untouched_categories(tmp_path, sample_db):
    client = _client(tmp_path, sample_db)
    response = client.put("/api/profile", json={"chessComRating": 1600})
    assert response.status_code == 200, response.text
    profile = response.json()
    assert profile["chessComRating"] == 1600
    assert _cat(profile, "tactics")["rating"] == 1600
    assert _cat(profile, "tactics:fork")["rating"] == 1600
    assert _cat(profile, "tactics:pin")["rating"] == 1600
    assert _cat(profile, "tactics:pin")["rd"] == 350

    response = _attempt(client)
    assert response.status_code == 200, response.text
    profile = response.json()["profile"]
    assert _cat(profile, "tactics")["rating"] > 1600
    assert _cat(profile, "tactics:fork")["rating"] > 1600

    changed = _cat(profile, "tactics")["rating"]
    response = client.put("/api/profile", json={"chessComRating": 900})
    assert response.status_code == 200, response.text
    profile = response.json()
    assert profile["chessComRating"] == 900
    assert _cat(profile, "tactics")["rating"] == changed
    assert _cat(profile, "tactics:fork")["rating"] > 1600
    assert _cat(profile, "tactics:pin")["rating"] == 900
    assert _cat(profile, "openings")["rating"] == 900


@pytest.mark.parametrize("bad", [99, 3501, 0, -5])
def test_set_chess_com_rating_validation(tmp_path, sample_db, bad):
    client = _client(tmp_path, sample_db)
    response = client.put("/api/profile", json={"chessComRating": bad})
    assert response.status_code == 422


def test_attempt_clean_updates_rating_and_time_stats(tmp_path, sample_db):
    client = _client(tmp_path, sample_db)
    response = _attempt(client, puzzleRating=1500, durationMs=5000, motif="fork")
    assert response.status_code == 200, response.text
    result = response.json()
    assert result["score"] == 1.0
    assert result["profile"]["totalAttempts"] == 1

    response = _attempt(
        client,
        result="mistakes",
        puzzleRating=1000,
        durationMs=80_000,
        motif="pin",
        puzzleId="p2",
    )
    assert response.status_code == 200, response.text
    result = response.json()
    assert result["score"] == pytest.approx(0.45)
    profile = result["profile"]
    tactics = _cat(profile, "tactics")
    assert tactics["attempts"] == 2
    assert tactics["solved"] == 2
    assert tactics["avgTimeMs"] == 42_500
    assert tactics["lastDurationMs"] == 80_000
    fork = _cat(profile, "tactics:fork")
    assert fork["attempts"] == 1
    assert fork["avgTimeMs"] == 5000
    assert fork["rating"] > 1200
    pin = _cat(profile, "tactics:pin")
    assert pin["attempts"] == 1
    assert pin["avgTimeMs"] == 80_000
    # открытая задача не трогает приём, а в pin рейтинг упал (0.45 против 1000 при своём 1200)
    assert pin["rating"] < 1200
    assert _cat(profile, "tactics:skewer")["attempts"] == 0
    assert _cat(profile, "tactics:skewer")["rating"] == 1200


def test_attempt_revealed_lowers_rating_and_excluded_from_avg(tmp_path, sample_db):
    client = _client(tmp_path, sample_db)
    first = _attempt(client, puzzleRating=1200, durationMs=10_000, motif=None)
    assert first.status_code == 200, first.text
    r1 = _cat(first.json()["profile"], "tactics")["rating"]
    second = _attempt(
        client,
        result="revealed",
        puzzleRating=1200,
        durationMs=3000,
        motif=None,
        puzzleId="p2",
    )
    assert second.status_code == 200, second.text
    payload = second.json()
    assert payload["score"] == 0.0
    tactics = _cat(payload["profile"], "tactics")
    assert tactics["rating"] < r1
    assert tactics["attempts"] == 2
    assert tactics["solved"] == 1
    assert tactics["avgTimeMs"] == 10_000
    assert tactics["lastDurationMs"] == 3000
    # без приёма обновляется только общий рейтинг тактики
    assert _cat(payload["profile"], "tactics:fork")["attempts"] == 0


def test_opening_attempt_updates_only_openings(tmp_path, sample_db):
    client = _client(tmp_path, sample_db)
    response = _attempt(
        client,
        kind="opening",
        puzzleId="o1",
        puzzleRating=1400,
        motif=None,
        openingId="french",
        durationMs=20_000,
    )
    assert response.status_code == 200, response.text
    profile = response.json()["profile"]
    openings = _cat(profile, "openings")
    assert openings["attempts"] == 1
    assert openings["rating"] > 1200
    assert openings["avgTimeMs"] == 20_000
    assert _cat(profile, "tactics")["attempts"] == 0
    assert _cat(profile, "tactics")["rating"] == 1200
    assert _cat(profile, "tactics:fork")["rating"] == 1200


def test_theory_and_game_mistakes_are_time_only(tmp_path, sample_db):
    client = _client(tmp_path, sample_db)
    assert _attempt(client, kind="theory", result="clean", durationMs=20_000, motif=None).status_code == 200
    assert (
        _attempt(
            client,
            kind="game_mistakes",
            result="revealed",
            durationMs=4000,
            motif=None,
            puzzleRating=1500,
            puzzleId="g1",
        ).status_code
        == 200
    )
    profile = client.get("/api/profile").json()
    theory = _cat(profile, "theory")
    assert theory["rated"] is False
    assert theory["rating"] == 0
    assert theory["attempts"] == 1
    assert theory["solved"] == 1
    assert theory["avgTimeMs"] == 20_000
    mistakes = _cat(profile, "game_mistakes")
    assert mistakes["attempts"] == 1
    assert mistakes["solved"] == 0
    assert mistakes["avgTimeMs"] is None
    assert mistakes["lastDurationMs"] == 4000
    assert _cat(profile, "tactics")["attempts"] == 0


@pytest.mark.parametrize(
    "overrides",
    [
        {"kind": "unknown"},
        {"result": "almost"},
        {"durationMs": -1},
        {"durationMs": 3_600_001},
        {"puzzleRating": None},
        {"puzzleRating": 50},
        {"puzzleRating": 4500},
        {"motif": "unknownMotif"},
        {"kind": "opening", "openingId": "unknown-opening"},
    ],
)
def test_attempt_validation(tmp_path, sample_db, overrides):
    client = _client(tmp_path, sample_db)
    response = _attempt(client, **overrides)
    assert response.status_code == 422, response.text
    assert client.get("/api/profile").json()["totalAttempts"] == 0


def test_reset_profile_keeps_chess_com_rating(tmp_path, sample_db):
    client = _client(tmp_path, sample_db)
    client.put("/api/profile", json={"chessComRating": 1500})
    _attempt(client, puzzleRating=1500)
    assert client.get("/api/profile").json()["totalAttempts"] == 1
    response = client.post("/api/profile/reset")
    assert response.status_code == 200, response.text
    profile = response.json()
    assert profile["chessComRating"] == 1500
    assert profile["totalAttempts"] == 0
    tactics = _cat(profile, "tactics")
    assert tactics["rating"] == 1500
    assert tactics["rd"] == 350
    assert tactics["attempts"] == 0
    assert tactics["avgTimeMs"] is None


def test_recent_avg_duration_uses_last_five_solved(tmp_path, sample_db):
    client = _client(tmp_path, sample_db)
    for index, duration in enumerate([10_000, 20_000, 30_000, 40_000, 50_000, 60_000]):
        _attempt(client, durationMs=duration, puzzleId=f"p{index}")
    _attempt(client, result="revealed", durationMs=999_000, puzzleId="revealed")
    con = connect_profile(tmp_path / "profile.sqlite")
    try:
        assert recent_avg_duration_ms(con, "tactics", "fork") == 40_000
        assert recent_avg_duration_ms(con, "tactics", "pin") is None
    finally:
        con.close()


def test_training_stats_splits_fresh_and_repeat_and_median_by_depth(tmp_path, sample_db):
    client = _client(tmp_path, sample_db)
    # Свежие задачи: p1 решена чисто (1 ход, 4 с), p2 ошибка (2 хода, 10 с), p3 сдана (revealed).
    assert _attempt(client, puzzleId="p1", result="clean", durationMs=4_000, solutionMoves=1).status_code == 200
    assert _attempt(client, puzzleId="p2", result="mistakes", durationMs=10_000, solutionMoves=2).status_code == 200
    assert _attempt(client, puzzleId="p3", result="revealed", durationMs=30_000, solutionMoves=1).status_code == 200
    # Повторы: p1 повторно (1 ход, 8 с, чисто), p2 повторно (2 хода, 20 с, ошибка).
    assert _attempt(client, puzzleId="p1", result="clean", durationMs=8_000, solutionMoves=1).status_code == 200
    assert _attempt(client, puzzleId="p2", result="mistakes", durationMs=20_000, solutionMoves=2).status_code == 200
    # Другие типы задач и попытки без глубины в статистику тактики не попадают.
    assert _attempt(
        client,
        kind="opening",
        openingId="french",
        puzzleId="o1",
        motif=None,
        puzzleRating=1200,
        durationMs=1_000,
    ).status_code == 200
    assert _attempt(client, puzzleId="p1", result="clean", durationMs=99_000).status_code == 200

    profile = client.get("/api/profile").json()
    stats = profile["trainingStats"]
    assert stats["freshAttempts"] == 3
    assert stats["freshSolved"] == 2
    assert stats["repeatAttempts"] == 3
    assert stats["repeatSolved"] == 3
    assert stats["depthMedians"] == [
        {"moves": 1, "attempts": 2, "medianMs": 6_000},
        {"moves": 2, "attempts": 2, "medianMs": 15_000},
    ]


def test_total_solved_counts_tasks_without_revealed_and_theory(tmp_path, sample_db):
    client = _client(tmp_path, sample_db)
    assert client.get("/api/profile").json()["totalSolved"] == 0
    assert _attempt(client, puzzleId="p1", result="clean").status_code == 200
    assert _attempt(client, puzzleId="p2", result="mistakes").status_code == 200
    assert _attempt(client, puzzleId="p3", result="revealed").status_code == 200
    assert _attempt(client, kind="theory", motif=None, puzzleRating=None, result="clean").status_code == 200
    assert _attempt(
        client, kind="opening", openingId="french", puzzleId="o1", motif=None, result="clean"
    ).status_code == 200
    assert _attempt(client, kind="game_mistakes", motif=None, puzzleRating=None, result="mistakes").status_code == 200
    profile = client.get("/api/profile").json()
    assert profile["totalAttempts"] == 6
    assert profile["totalSolved"] == 4
    assert client.post("/api/profile/reset").json()["totalSolved"] == 0


def test_training_stats_empty_and_reset(tmp_path, sample_db):
    client = _client(tmp_path, sample_db)
    stats = client.get("/api/profile").json()["trainingStats"]
    assert stats == {
        "freshAttempts": 0,
        "freshSolved": 0,
        "repeatAttempts": 0,
        "repeatSolved": 0,
        "depthMedians": [],
    }
    _attempt(client, puzzleId="p1", durationMs=5_000, solutionMoves=2)
    assert client.post("/api/profile/reset").json()["trainingStats"]["freshAttempts"] == 0


@pytest.mark.parametrize("bad", [0, -1, 11, True, "2"])
def test_attempt_solution_moves_validation(tmp_path, sample_db, bad):
    client = _client(tmp_path, sample_db)
    response = _attempt(client, solutionMoves=bad)
    assert response.status_code == 422, response.text


def test_profile_db_migrates_missing_solution_moves_column(tmp_path):
    path = tmp_path / "old.sqlite"
    con = connect_profile(path)
    con.execute("DROP TABLE attempts")
    con.execute(
        """
        CREATE TABLE attempts (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            created_at TEXT NOT NULL,
            kind TEXT NOT NULL,
            category TEXT NOT NULL,
            motif TEXT,
            opening_id TEXT,
            puzzle_id TEXT,
            puzzle_rating INTEGER,
            result TEXT NOT NULL,
            duration_ms INTEGER NOT NULL,
            score REAL,
            rating_before REAL,
            rating_after REAL,
            rd_before REAL,
            rd_after REAL
        )
        """
    )
    con.commit()
    con.close()
    con = connect_profile(path)
    columns = {row["name"] for row in con.execute("PRAGMA table_info(attempts)").fetchall()}
    con.close()
    assert "solution_moves" in columns
