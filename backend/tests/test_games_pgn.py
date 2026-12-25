import pytest

from app.evaluation import MAX_PGN_BYTES
from app.game_db import connect_games, default_games_db_path, init_games_db
from app.game_service import delete_game, get_game, import_pgn, list_games
from app.pgn_service import parse_pgn

GAME_ONE = """[Event "Rated Blitz game"]
[Site "https://www.chess.com/game/live/123"]
[Date "2026.12.24"]
[White "Alice"]
[Black "Bob"]
[Result "1-0"]
[WhiteElo "1500"]
[BlackElo "1520"]
[ECO "C20"]
[Opening "King's Pawn Game"]

1. e4 {[%clk 0:03:00]} e5 {[%clk 0:03:00]} 2. Qh5 {[%clk 0:02:58]} Nc6
3. Bc4 {[%clk 0:02:55]} Nf6 {[%clk 0:02:50]} 4. Qxf7# 1-0
"""

GAME_TWO = """[Event "Rated Rapid game"]
[Site "https://www.chess.com/game/live/456"]
[Date "2026.12.25"]
[White "Carol"]
[Black "Dave"]
[Result "*"]

1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. O-O Nf6 *
"""

GAME_PROMO = """[Event "Promo"]
[SetUp "1"]
[FEN "8/P7/8/8/8/8/7k/4K3 w - - 0 1"]
[White "Eve"]
[Black "Frank"]
[Result "*"]

1. a8=Q *
"""


def test_parse_multi_game_chesscom_headers_and_moves():
    games, skipped = parse_pgn(GAME_ONE + "\n" + GAME_TWO + "\n" + GAME_PROMO)
    assert skipped == []
    assert len(games) == 3
    first, second, third = games
    assert first.white == "Alice" and first.black == "Bob"
    assert first.white_elo == 1500 and first.black_elo == 1520
    assert first.result == "1-0"
    assert first.event == "Rated Blitz game"
    assert first.site == "https://www.chess.com/game/live/123"
    assert first.eco == "C20" and first.opening == "King's Pawn Game"
    assert [m["san"] for m in first.moves] == ["e4", "e5", "Qh5", "Nc6", "Bc4", "Nf6", "Qxf7#"]
    assert first.moves[0] == {"uci": "e2e4", "san": "e4"}
    assert first.start_fen.startswith("rnbqkbnr/")
    assert second.moves[6] == {"uci": "e1g1", "san": "O-O"}
    assert third.start_fen.startswith("8/P7/")
    assert third.moves == [{"uci": "a7a8q", "san": "a8=Q"}]
    # Отпечатки уникальны и стабильны.
    assert len({g.fingerprint for g in games}) == 3
    again, _ = parse_pgn(GAME_ONE)
    assert again[0].fingerprint == first.fingerprint


def test_parse_skips_empty_game_but_keeps_good_ones():
    empty = """[Event "Empty"]
[White "A"]
[Black "B"]
[Result "*"]

"""
    games, skipped = parse_pgn(empty + "\n" + GAME_TWO)
    assert len(games) == 1
    assert games[0].white == "Carol"
    assert len(skipped) == 1
    assert skipped[0].index == 0
    assert "нет ходов" in skipped[0].reason.lower()


def test_parse_rejects_empty_and_oversized_pgn():
    with pytest.raises(ValueError, match="пуст"):
        parse_pgn("   ")
    with pytest.raises(ValueError, match="5 МБ"):
        parse_pgn("x" * (MAX_PGN_BYTES + 1))


def test_import_dedup_list_delete(tmp_path):
    init_games_db(tmp_path / "games.sqlite")
    con = connect_games(tmp_path / "games.sqlite")
    try:
        ids, skipped, duplicates = import_pgn(con, GAME_ONE + "\n" + GAME_TWO)
        assert len(ids) == 2 and skipped == [] and duplicates == 0
        games = list_games(con)
        assert [g["white"] for g in games] == ["Carol", "Alice"]  # новые сверху
        assert games[0]["moves_count"] == 8
        assert games[0]["analysis"] is None
        assert games[1]["white_elo"] == 1500 and games[1]["black_elo"] == 1520

        ids2, _, duplicates2 = import_pgn(con, GAME_ONE + "\n" + GAME_TWO)
        assert ids2 == [] and duplicates2 == 2
        assert len(list_games(con)) == 2

        assert get_game(con, ids[0])["white"] == "Alice"
        assert get_game(con, 9999) is None
        assert delete_game(con, ids[0]) is True
        assert delete_game(con, ids[0]) is False
        assert [g["id"] for g in list_games(con)] == [ids[1]]
    finally:
        con.close()


def test_default_games_db_path_env(monkeypatch, tmp_path):
    monkeypatch.setenv("CHESS_TRAINER_GAMES_DB", str(tmp_path / "custom.sqlite"))
    assert default_games_db_path() == tmp_path / "custom.sqlite"
