import sqlite3

import chess
import pytest
from fastapi.testclient import TestClient

from app.config import (
    ANY_MOTIF,
    DIFFICULTIES,
    DIFFICULTY_BY_ID,
    MIN_PLAYS,
    MIN_POPULARITY,
    MOTIF_IDS,
    WINNING_THEMES,
    difficulty_for_range,
)
from app.db import default_db_path
from app.main import create_app
from app.openings import OPENINGS, get_situation, situation_key
from app.puzzle_service import MOTIF_TITLES
from app.theory_service import default_book_path

pytestmark = pytest.mark.skipif(
    not default_db_path().exists(),
    reason="нет data/puzzles.sqlite — запустите: python scripts/import_puzzles.py",
)
BOOK_EXISTS = default_book_path().exists()


@pytest.fixture(scope="module")
def real_client():
    return TestClient(create_app())


@pytest.mark.parametrize(
    "motif,difficulty",
    [(m, d.id) for d in DIFFICULTIES for m in (*MOTIF_IDS, ANY_MOTIF)],
)
def test_real_db_returns_valid_puzzles(real_client, motif, difficulty):
    response = real_client.get("/api/puzzles/next", params={"motif": motif, "difficulty": difficulty})
    assert response.status_code == 200, response.text
    puzzle = response.json()

    diff = next(d for d in DIFFICULTIES if d.id == difficulty)
    assert diff.min_rating <= puzzle["rating"] <= diff.max_rating
    themes = set(puzzle["themes"])
    assert themes & WINNING_THEMES
    assert puzzle["motif"] in themes
    assert puzzle["motif"] in MOTIF_IDS
    if motif != ANY_MOTIF:
        assert puzzle["motif"] == motif
    assert puzzle["motifTitle"] == MOTIF_TITLES[puzzle["motif"]]
    assert puzzle["difficulty"] == difficulty
    assert puzzle["id"]

    board = chess.Board(puzzle["fen"])
    assert board.is_valid()
    assert (puzzle["sideToMove"] == "white") == (board.turn == chess.WHITE)
    moves = puzzle["moves"]
    assert len(moves) >= 1
    assert len(moves) % 2 == 1
    for i, uci in enumerate(moves):
        move = chess.Move.from_uci(uci)
        assert move in board.legal_moves, f"нелегальный ход {uci} на плайе {i}"
        board.push(move)
        if i == 0 and "mateIn1" in themes:
            assert board.is_checkmate()

    con = sqlite3.connect(f"{default_db_path().resolve().as_uri()}?mode=ro", uri=True)
    try:
        row = con.execute(
            "SELECT rating, popularity, nb_plays, themes FROM puzzles WHERE id = ?", (puzzle["id"],)
        ).fetchone()
    finally:
        con.close()
    assert row is not None
    rating, popularity, nb_plays, themes_raw = row
    assert rating == puzzle["rating"]
    assert popularity >= MIN_POPULARITY
    assert nb_plays >= MIN_PLAYS
    assert puzzle["motif"] in themes_raw.split()


def test_real_db_random_selection_is_diverse(real_client):
    ids = set()
    for _ in range(100):
        response = real_client.get("/api/puzzles/next", params={"motif": ANY_MOTIF, "difficulty": "medium"})
        assert response.status_code == 200
        ids.add(response.json()["id"])
    assert len(ids) >= 80


OPENING_COMBOS = [
    (opening.id, situation.id, difficulty.id)
    for opening in OPENINGS
    for situation in opening.situations
    for difficulty in DIFFICULTIES
]


@pytest.mark.parametrize("opening_id,situation_id,difficulty", OPENING_COMBOS)
def test_real_db_opening_puzzles(real_client, opening_id, situation_id, difficulty):
    response = real_client.get(
        "/api/openings/next",
        params={"opening": opening_id, "situation": situation_id, "difficulty": difficulty},
    )
    assert response.status_code == 200, response.text
    puzzle = response.json()

    assert puzzle["openingId"] == opening_id
    assert puzzle["situationId"] == situation_id
    assert puzzle["situationTitle"] == get_situation(opening_id, situation_id).title
    diff = DIFFICULTY_BY_ID[difficulty]
    assert diff.min_rating <= puzzle["rating"] <= diff.max_rating

    con = sqlite3.connect(f"{default_db_path().resolve().as_uri()}?mode=ro", uri=True)
    try:
        row = con.execute(
            "SELECT opening_tags, popularity, nb_plays, themes FROM puzzles WHERE id = ?",
            (puzzle["id"],),
        ).fetchone()
    finally:
        con.close()
    assert row is not None
    opening_tags, popularity, nb_plays, themes_raw = row
    assert popularity >= MIN_POPULARITY
    assert nb_plays >= MIN_PLAYS
    themes = set(puzzle["themes"])
    assert themes & WINNING_THEMES
    assert get_situation(opening_id, situation_id).matches(set(opening_tags.split()), themes)

    board = chess.Board(puzzle["fen"])
    assert board.is_valid()
    assert (puzzle["sideToMove"] == "white") == (board.turn == chess.WHITE)
    moves = puzzle["moves"]
    assert len(moves) >= 1 and len(moves) % 2 == 1
    for i, uci in enumerate(moves):
        move = chess.Move.from_uci(uci)
        assert move in board.legal_moves
        board.push(move)
        if i == 0 and "mateIn1" in themes:
            assert board.is_checkmate()


def test_real_db_rating_range_tactics(real_client):
    for motif in (ANY_MOTIF, "pin", "fork"):
        for lo, hi in ((1400, 1500), (600, 3299), (2000, 2200)):
            response = real_client.get(
                "/api/puzzles/next",
                params={"motif": motif, "min_rating": lo, "max_rating": hi},
            )
            assert response.status_code == 200, response.text
            puzzle = response.json()
            assert lo <= puzzle["rating"] <= hi
            assert puzzle["difficulty"] == difficulty_for_range(lo, hi)
            if motif != ANY_MOTIF:
                assert motif in puzzle["themes"]
            assert chess.Board(puzzle["fen"]).is_valid()

    ids = set()
    for _ in range(30):
        response = real_client.get(
            "/api/puzzles/next",
            params={"motif": ANY_MOTIF, "min_rating": 1500, "max_rating": 1550},
        )
        assert response.status_code == 200
        puzzle = response.json()
        assert 1500 <= puzzle["rating"] <= 1550
        ids.add(puzzle["id"])
    assert len(ids) >= 25


def test_real_db_opening_rating_range_all_situations(real_client):
    con = sqlite3.connect(f"{default_db_path().resolve().as_uri()}?mode=ro", uri=True)
    try:
        for opening in OPENINGS:
            for situation in opening.situations:
                key = situation_key(opening.id, situation.id)
                rating = con.execute(
                    "SELECT rating FROM opening_rating_counts WHERE situation = ? "
                    "ORDER BY n DESC, rating LIMIT 1",
                    (key,),
                ).fetchone()[0]
                response = real_client.get(
                    "/api/openings/next",
                    params={
                        "opening": opening.id,
                        "situation": situation.id,
                        "min_rating": rating,
                        "max_rating": rating,
                    },
                )
                assert response.status_code == 200, (key, rating, response.text)
                puzzle = response.json()
                assert puzzle["rating"] == rating
                assert puzzle["openingId"] == opening.id
                assert puzzle["situationId"] == situation.id

        meta = real_client.get(
            "/api/openings", params={"min_rating": 1500, "max_rating": 1600}
        ).json()
        for opening_payload in meta["openings"]:
            for situation_payload in opening_payload["situations"]:
                key = situation_key(opening_payload["id"], situation_payload["id"])
                expected = con.execute(
                    "SELECT COALESCE(SUM(n), 0) FROM opening_rating_counts "
                    "WHERE situation = ? AND rating BETWEEN 1500 AND 1600",
                    (key,),
                ).fetchone()[0]
                assert situation_payload["rangeCount"] == expected
    finally:
        con.close()


@pytest.mark.skipif(not BOOK_EXISTS, reason="нет data/opening_book.sqlite — запустите scripts/build_opening_book.py")
def test_real_theory_book(real_client):
    info_response = real_client.get("/api/theory")
    assert info_response.status_code == 200, info_response.text
    info = info_response.json()
    assert info["sources"], "в книге не указан источник"
    openings = {o["id"]: o for o in info["openings"]}
    assert set(openings) == {"french", "london"}

    for opening_id, opening in openings.items():
        assert opening["nodes"] > 100
        assert opening["lines"], "нет главных линий"
        assert opening["lines"][0]["id"] == "main"
        root = real_client.get("/api/theory/node", params={"opening": opening_id, "path": ""}).json()
        assert root["ourTurn"] is True
        assert root["ourColor"] == opening["ourColor"]
        assert root["ply"] == 0
        assert root["fen"] == opening["rootFen"]
        assert root["moves"] and root["moves"][0]["isBest"] is True
        if opening_id == "french":
            assert [m["uci"] for m in root["moves"]] == ["e7e6"]
            assert root["lastMove"] == ["e2", "e4"]

        for line in opening["lines"]:
            assert line["moves"] and len(line["moves"]) == len(line["san"])
            board = chess.Board(opening["rootFen"])
            path: list[str] = []
            node = None
            for i, uci in enumerate(line["moves"]):
                # каждый UCI линии — стандартный (как в chess.js) и легальный ход обычных шахмат:
                # рокировки записаны e1g1/e1c1/e8g8/e8c8, а не «король на ладью»
                move = chess.Move.from_uci(uci)
                assert move in board.legal_moves, f"нелегальный ход линии {opening_id}/{line['id']}: {i} {uci}"
                assert board.uci(move) == uci, (
                    f"UCI {uci} не в стандартной записи (chess.js): {opening_id}/{line['id']} #{i}"
                )
                assert board.san(move) == line["san"][i], (
                    f"SAN не совпал для {uci}: {opening_id}/{line['id']} #{i}"
                )
                board.push(move)
                node_response = real_client.get(
                    "/api/theory/node", params={"opening": opening_id, "path": " ".join(path)}
                )
                assert node_response.status_code == 200, (opening_id, path)
                node = node_response.json()
                assert node["terminal"] is False, (opening_id, line["id"], i)
                assert node["ourTurn"] is (i % 2 == 0), (opening_id, line["id"], i)
                legal = [m for m in node["moves"] if m["uci"] == uci]
                assert legal, f"хода {uci} нет в книге на пути {path}"
                assert all(
                    m["uci"] not in ("e1h1", "e1a1", "e8h8", "e8a8") for m in node["moves"]
                ), "рокировка в нестандартной записи (король на ладью)"
                if node["ourTurn"]:
                    assert legal[0]["isBest"] is True, f"в линии наш ход {uci} не главный"
                else:
                    assert all(m["isBest"] is False for m in node["moves"]), "у ходов соперника не должно быть isBest"
                assert sum(m["weight"] for m in node["moves"]) == pytest.approx(1.0, abs=1e-3)
                assert all(0.0 <= m["frequency"] <= 1.0 for m in node["moves"])
                path.append(uci)
            leaf = real_client.get(
                "/api/theory/node", params={"opening": opening_id, "path": " ".join(path)}
            ).json()
            assert leaf["terminal"] is True, f"линия {line['id']} не заканчивается терминальной позицией"
            assert leaf["moves"] == []


def test_real_db_openings_meta_counts_match_tables(real_client):
    response = real_client.get("/api/openings")
    assert response.status_code == 200
    payload = response.json()
    assert [o["id"] for o in payload["openings"]] == [o.id for o in OPENINGS]

    con = sqlite3.connect(f"{default_db_path().resolve().as_uri()}?mode=ro", uri=True)
    try:
        for opening_payload in payload["openings"]:
            for situation_payload in opening_payload["situations"]:
                key = situation_key(opening_payload["id"], situation_payload["id"])
                for difficulty in DIFFICULTIES:
                    db_count = con.execute(
                        "SELECT n FROM opening_counts WHERE situation = ? AND difficulty = ?",
                        (key, difficulty.id),
                    ).fetchone()[0]
                    assert situation_payload["counts"][difficulty.id] == db_count > 0
                assert situation_payload["count"] == sum(situation_payload["counts"].values())
    finally:
        con.close()
