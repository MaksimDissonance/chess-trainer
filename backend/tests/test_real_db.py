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
)
from app.db import default_db_path
from app.main import create_app
from app.openings import OPENINGS, get_situation, situation_key
from app.puzzle_service import MOTIF_TITLES

pytestmark = pytest.mark.skipif(
    not default_db_path().exists(),
    reason="нет data/puzzles.sqlite — запустите: python scripts/import_puzzles.py",
)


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
