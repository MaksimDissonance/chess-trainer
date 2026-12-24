import importlib.util
import sqlite3
import sys
from pathlib import Path

import chess
import pytest
from fastapi.testclient import TestClient

from app.main import create_app


def _load_builder():
    path = Path(__file__).resolve().parents[2] / "scripts" / "build_opening_book.py"
    spec = importlib.util.spec_from_file_location("build_opening_book_under_test", path)
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


bob = _load_builder()


def M(uci, w, d=0, b=0):
    return (uci, w, d, b)


# Сценарии: {путь от корня (uci через пробел или ()): [(uci, победы белых, ничьи, победы чёрных)]}
FRENCH_SPEC = {
    (): [M("c7c5", 250, 50, 200), M("e7e5", 50, 20, 30), M("e7e6", 150, 50, 100), M("c7c6", 20, 5, 15)],
    ("e7e6",): [M("d2d4", 125, 25, 100), M("g1f3", 15, 5, 10), M("d1h5", 5, 5, 0)],
    ("e7e6", "d2d4"): [M("d7d5", 120, 20, 100), M("c7c5", 15, 5, 10)],
    ("e7e6", "d2d4", "d7d5"): [M("b1c3", 60, 10, 50), M("e4e5", 30, 5, 25), M("e4d5", 20, 0, 20)],
    ("e7e6", "d2d4", "d7d5", "b1c3"): [M("g8f6", 45, 5, 40), M("f8b4", 25, 5, 20)],
    ("e7e6", "d2d4", "d7d5", "b1c3", "g8f6"): [M("e4e5", 35, 10, 25), M("c1g5", 10, 5, 5)],
    ("e7e6", "d2d4", "d7d5", "b1c3", "g8f6", "e4e5"): [M("f6d7", 30, 5, 25), M("c8d7", 3, 1, 1)],
    ("e7e6", "d2d4", "d7d5", "b1c3", "g8f6", "e4e5", "f6d7"): [M("f2f4", 12, 3, 10), M("c2c3", 8, 2, 5)],
    ("e7e6", "d2d4", "d7d5", "b1c3", "f8b4"): [M("e4e5", 15, 0, 15), M("c1g5", 8, 0, 7)],
    ("e7e6", "d2d4", "d7d5", "b1c3", "f8b4", "e4e5"): [M("c7c5", 10, 0, 10), M("g8e7", 3, 2, 0)],
    ("e7e6", "d2d4", "d7d5", "e4e5"): [M("c7c5", 25, 0, 20), M("f7f6", 3, 1, 1)],
    ("e7e6", "d2d4", "d7d5", "e4d5"): [M("e6d5", 16, 4, 10)],
    ("e7e6", "g1f3"): [M("d7d5", 13, 2, 10)],
    ("e7e6", "g1f3", "d7d5"): [M("d2d4", 12, 2, 8), M("c2c4", 8, 2, 5)],
}

LONDON_SPEC = {
    (): [M("c2c4", 250, 0, 250), M("d2d4", 200, 0, 200), M("g1f3", 50, 0, 50), M("e2e3", 10, 0, 10), M("f2f4", 10, 0, 10)],
    ("d2d4",): [M("g8f6", 150, 0, 150), M("d7d5", 100, 0, 100), M("e7e6", 6, 0, 6)],
    ("d2d4", "g8f6"): [M("g1f3", 100, 0, 100), M("c2c4", 45, 0, 45), M("c1f4", 30, 0, 30), M("b1c3", 15, 0, 15)],
    ("d2d4", "g8f6", "g1f3"): [M("d7d5", 50, 0, 50), M("e7e6", 40, 0, 40), M("g7g6", 6, 0, 6)],
    ("d2d4", "g8f6", "g1f3", "d7d5"): [M("c1f4", 40, 0, 40), M("c2c4", 20, 0, 20), M("e2e3", 8, 0, 7)],
    ("d2d4", "g8f6", "g1f3", "d7d5", "c1f4"): [M("e7e6", 20, 0, 20), M("b8c6", 13, 0, 12)],
    ("d2d4", "g8f6", "g1f3", "d7d5", "e2e3"): [M("f8e7", 4, 0, 4)],
    ("d2d4", "g8f6", "g1f3", "e7e6"): [M("c1f4", 25, 0, 25), M("c2c4", 10, 0, 10)],
    ("d2d4", "g8f6", "g1f3", "e7e6", "c1f4"): [],
    ("d2d4", "g8f6", "c1f4"): [M("e7e6", 15, 0, 15), M("d7d5", 5, 0, 5)],
    ("d2d4", "g8f6", "c1f4", "e7e6"): [M("g1f3", 10, 0, 10), M("c2c4", 8, 0, 7)],
    ("d2d4", "g8f6", "c1f4", "e7e6", "g1f3"): [M("d7d5", 8, 0, 7)],
    ("d2d4", "d7d5"): [M("c1f4", 40, 0, 40), M("g1f3", 35, 0, 35), M("c2c4", 15, 0, 15), M("e2e3", 5, 0, 5)],
    ("d2d4", "d7d5", "c1f4"): [M("g8f6", 30, 0, 30)],
    ("d2d4", "d7d5", "c1f4", "g8f6"): [M("g1f3", 25, 0, 25), M("e2e3", 10, 0, 10)],
    ("d2d4", "d7d5", "c1f4", "g8f6", "g1f3"): [],
    ("d2d4", "e7e6"): [M("c2c4", 10, 0, 10)],
    # Ветка с рокировками: Explorer отдаёт их как e8h8/e1h1, в книге и API — e8g8/e1g1.
    ("d2d4", "g8f6", "g1f3", "g7g6"): [M("c1f4", 90, 0, 80), M("e2e3", 45, 0, 40)],
    ("d2d4", "g8f6", "g1f3", "g7g6", "e2e3"): [M("f8g7", 40, 0, 36), M("d7d6", 4, 0, 4)],
    ("d2d4", "g8f6", "g1f3", "g7g6", "e2e3", "f8g7"): [M("f1d3", 30, 0, 27), M("f1e2", 8, 0, 7)],
    ("d2d4", "g8f6", "g1f3", "g7g6", "e2e3", "f8g7", "f1d3"): [
        M("e8h8", 25, 2, 20),
        M("d7d6", 10, 0, 8),
    ],
    ("d2d4", "g8f6", "g1f3", "g7g6", "e2e3", "f8g7", "f1d3", "e8g8"): [
        M("e1h1", 22, 2, 18),
        M("b1c3", 12, 0, 10),
    ],
}

SPECS = {"french": FRENCH_SPEC, "london": LONDON_SPEC}


class FakeExplorer:
    def __init__(self, roots):
        self.data = {}
        for opening_id, root in roots.items():
            base = chess.Board(root.root_fen)
            for path, moves in SPECS[opening_id].items():
                board = base.copy()
                for uci in path:
                    board.push_uci(uci)
                entries = []
                white = draws = black = 0
                for uci, w, d, b in moves:
                    san = board.san(chess.Move.from_uci(uci))
                    entries.append({"uci": uci, "san": san, "white": w, "draws": d, "black": b})
                    white += w
                    draws += d
                    black += b
                self.data[board.fen()] = {
                    "white": white,
                    "draws": draws,
                    "black": black,
                    "moves": entries,
                }

    def position(self, fen, sources):
        data = self.data.get(fen, {"white": 0, "draws": 0, "black": 0, "moves": []})
        return bob.Explorer._parse(data)


def _build_fake_book(tmp_path: Path) -> Path:
    roots = bob.opening_roots()
    config = bob.BuildConfig(
        sources=("masters",),
        max_ply=12,
        min_pos_games=10,
        min_move_games=10,
        our_book_max=3,
        opp_branch_max=3,
        max_nodes=500,
        min_weight=0.0,
        line_max_count=5,
    )
    builder = bob.BookBuilder(FakeExplorer(roots), roots, config)
    db_path = tmp_path / "opening_book.sqlite"
    bob.write_book(db_path, builder, {"sources": "masters", "built_at": "2026-12-24T00:00:00"})
    return db_path


@pytest.fixture(scope="module")
def book_db(tmp_path_factory) -> Path:
    return _build_fake_book(tmp_path_factory.mktemp("book"))


@pytest.fixture(scope="module")
def book_client(book_db) -> TestClient:
    return TestClient(create_app(book_path=book_db))


def node(client, opening, path=""):
    return client.get("/api/theory/node", params={"opening": opening, "path": path})


# ---------- Проверка правил отбора «наших» ходов ----------


def test_london_move_filter():
    board = chess.Board()
    # до хода пешки d: только 1.d4 и 1.Nf3
    assert bob.is_london_our_move(board, "d2d4")
    assert bob.is_london_our_move(board, "g1f3")
    for bad in ("e2e3", "f2f4", "a2a3", "c2c4"):
        assert not bob.is_london_our_move(board, bad)

    board.push_uci("d2d4")
    board.push_uci("g8f6")
    assert bob.is_london_our_move(board, "g1f3")
    assert bob.is_london_our_move(board, "c1f4")
    assert bob.is_london_our_move(board, "e2e3")
    assert bob.is_london_our_move(board, "c2c3")
    for bad in ("c2c4", "c1g5", "b1c3"):
        assert not bob.is_london_our_move(board, bad)


    # нестандартная запись рокировки от Explorer («король на ладью») нормализуется
    data = {
        "white": 30,
        "draws": 5,
        "black": 25,
        "moves": [
            {"uci": "e8h8", "san": "O-O", "white": 20, "draws": 3, "black": 17},
            {"uci": "e8a8", "san": "O-O-O", "white": 10, "draws": 2, "black": 8},
        ],
    }
    pos = bob.Explorer._parse(data)
    assert [m.uci for m in pos.moves] == ["e8g8", "e8c8"]
    assert [m.san for m in pos.moves] == ["O-O", "O-O-O"]


def test_french_move_filter():
    board = chess.Board()
    board.push_uci("e2e4")
    assert bob.is_french_our_move(board, "e7e6")
    assert not bob.is_french_our_move(board, "c7c5")
    assert not bob.is_french_our_move(board, "e7e5")
    board.push_uci("e7e6")
    board.push_uci("d2d4")
    assert bob.is_french_our_move(board, "d7d5")
    assert not bob.is_french_our_move(board, "c7c5")
    board.push_uci("d7d5")
    board.push_uci("b1c3")
    assert bob.is_french_our_move(board, "g8f6")
    assert bob.is_french_our_move(board, "f8b4")


# ---------- /api/theory ----------


def test_theory_info(book_client):
    response = book_client.get("/api/theory")
    assert response.status_code == 200
    payload = response.json()
    assert payload["sources"] == ["masters"]
    assert payload["builtAt"] == "2026-12-24T00:00:00"
    assert [o["id"] for o in payload["openings"]] == ["french", "london"]
    french, london = payload["openings"]

    assert french["title"] == "Французская защита"
    assert french["ourColor"] == "black"
    assert french["rootLastMove"] == ["e2", "e4"]
    assert chess.Board(french["rootFen"]).turn == chess.BLACK
    assert french["mainLineSan"].startswith("e6 d4 d5")
    assert len(french["lines"]) >= 2
    assert french["lines"][0]["id"] == "main"
    assert french["lines"][0]["moves"][0] == "e7e6"
    assert french["lines"][0]["san"][0] == "e6"
    assert french["lines"][0]["title"].startswith("1...e6")
    for line in french["lines"]:
        assert len(line["moves"]) == len(line["san"]) >= 2

    assert london["title"] == "Лондонская система"
    assert london["ourColor"] == "white"
    assert london["rootLastMove"] is None
    assert chess.Board(london["rootFen"]).fen() == chess.Board().fen()
    main = london["lines"][0]
    assert main["id"] == "main"
    assert main["moves"][:3] == ["d2d4", "g8f6", "g1f3"]
    assert main["title"].startswith("1.d4 Nf6 2.Nf3")
    # линия строится только по нашим главным ходам: 2-й наш ход — Nf3, а не Bf4
    assert "c1f4" not in main["moves"] or main["moves"].index("c1f4") > 2


# ---------- /api/theory/node ----------


def test_french_root_and_our_moves(book_client):
    response = node(book_client, "french", "")
    assert response.status_code == 200
    root = response.json()
    assert root["opening"] == "french"
    assert root["openingTitle"] == "Французская защита"
    assert root["ourColor"] == "black"
    assert root["ourTurn"] is True
    assert root["terminal"] is False
    assert root["ply"] == 0
    assert root["lastMove"] == ["e2", "e4"]
    assert root["lastMoveSan"] == "e4"
    assert root["fen"] == bob.opening_roots()["french"].root_fen
    assert root["totalGames"] == 940
    # во французской защите на 1.e4 мы отвечаем только 1...e6, хотя ...c5 популярнее
    assert [m["uci"] for m in root["moves"]] == ["e7e6"]
    move = root["moves"][0]
    assert move["san"] == "e6"
    assert move["isBest"] is True
    assert move["weight"] == pytest.approx(1.0)
    assert move["frequency"] == pytest.approx(300 / 940, abs=1e-3)
    assert move["games"] == 300
    # результат для нашей стороны (чёрных): поражения белых + половина ничьих
    assert move["score"] == pytest.approx((100 + 25) / 300, abs=1e-6)

    after = node(book_client, "french", "e7e6").json()
    assert after["ourTurn"] is False
    assert after["ply"] == 1
    assert after["lastMove"] == ["e7", "e6"]
    assert after["lastMoveSan"] == "e6"
    assert [m["uci"] for m in after["moves"]] == ["d2d4", "g1f3", "d1h5"]
    # у ходов соперника isBest не выставляется (главный ход — только наш)
    assert all(m["isBest"] is False for m in after["moves"])
    assert sum(m["weight"] for m in after["moves"]) == pytest.approx(1.0)
    assert after["moves"][0]["frequency"] == pytest.approx(250 / 290, abs=1e-3)


def test_french_opponent_moves_after_our_opening_setup(book_client):
    # 1.e4 e6 2.Nf3 d5 — ход белых (соперник), доступны все популярные ответы, а не только из нашей книги
    after = node(book_client, "french", "e7e6 g1f3 d7d5").json()
    assert after["ourTurn"] is False
    assert [m["uci"] for m in after["moves"]] == ["d2d4", "c2c4"]
    assert all(m["isBest"] is False for m in after["moves"])


def test_london_our_moves_best_and_acceptable(book_client):
    root = node(book_client, "london", "").json()
    # 1.c4/1.e3/1.f4 отсеяны, остались 1.d4 (главный) и 1.Nf3
    assert [m["uci"] for m in root["moves"]] == ["d2d4", "g1f3"]
    assert [m["isBest"] for m in root["moves"]] == [True, False]
    assert [m["weight"] for m in root["moves"]] == [pytest.approx(0.8), pytest.approx(0.2)]

    after = node(book_client, "london", "d2d4 g8f6").json()
    assert after["ourTurn"] is True
    # 2.c4 и 2.Nc3 — не лондонская система; Bf4 допустим, но главный — Nf3
    assert [m["uci"] for m in after["moves"]] == ["g1f3", "c1f4"]
    assert [m["isBest"] for m in after["moves"]] == [True, False]
    assert after["moves"][0]["frequency"] == pytest.approx(200 / 380, abs=1e-3)
    assert after["moves"][1]["weight"] == pytest.approx(60 / 260, abs=1e-3)
    assert after["moves"][1]["isBest"] is False


def test_london_castling_normalized_and_playable(book_client):
    base = "d2d4 g8f6 g1f3 g7g6 e2e3 f8g7 f1d3"
    before = node(book_client, "london", base).json()
    assert before["ourTurn"] is False  # ход чёрных (соперник)
    castling = [m for m in before["moves"] if m["san"] == "O-O"]
    assert len(castling) == 1, "у соперника нет рокировки O-O в книге"
    # рокировка из Explorer (e8h8) сохранена в стандартной записи и не помечена главной
    assert castling[0]["uci"] == "e8g8"
    assert castling[0]["isBest"] is False

    after = node(book_client, "london", f"{base} e8g8").json()
    assert after["lastMove"] == ["e8", "g8"]
    assert after["lastMoveSan"] == "O-O"
    assert after["ourTurn"] is True
    # наша рокировка (e1h1 → e1g1) проходит фильтр лондонской системы и становится главной
    assert [m["uci"] for m in after["moves"]] == ["e1g1"]
    assert after["moves"][0]["san"] == "O-O"
    assert after["moves"][0]["isBest"] is True

    leaf = node(book_client, "london", f"{base} e8g8 e1g1").json()
    assert leaf["terminal"] is True
    assert leaf["lastMove"] == ["e1", "g1"]
    assert leaf["lastMoveSan"] == "O-O"

    # все UCI пути — стандартные и легальные для обычных шахмат (как в chess.js)
    board = chess.Board()
    for uci in f"{base} e8g8 e1g1".split():
        move = chess.Move.from_uci(uci)
        assert move in board.legal_moves
        assert board.uci(move) == uci
        board.push(move)


def test_node_terminal_and_empty_moves(book_client):
    # позиция ниже порога (8 партий < 10) — терминальная
    low = node(book_client, "london", "d2d4 g8f6 g1f3 d7d5 e2e3").json()
    assert low["terminal"] is True
    assert low["moves"] == []

    # наш ход, но книжных ходов нет (только 2.c4, не лондонская система) — терминальная
    stuck = node(book_client, "london", "d2d4 e7e6").json()
    assert stuck["terminal"] is True
    assert stuck["ourTurn"] is True
    assert stuck["moves"] == []

    # позиция вне дерева (валидный путь, но такого узла нет)
    assert node(book_client, "london", "e2e4 e7e5").status_code == 404


def test_theory_validation_and_missing_book(book_client, tmp_path):
    assert node(book_client, "sicilian", "").status_code == 422
    assert node(book_client, "french", "not-a-move").status_code == 422
    long_path = " ".join(["e2e4"] * 41)
    assert node(book_client, "french", long_path).status_code == 422
    # лишние пробелы нормализуются
    spaced = node(book_client, "french", "  e7e6   d2d4 ")
    assert spaced.status_code == 200
    assert spaced.json()["ply"] == 2

    missing_client = TestClient(create_app(book_path=tmp_path / "no_book.sqlite"))
    for response in (
        missing_client.get("/api/theory"),
        missing_client.get("/api/theory/node", params={"opening": "french"}),
    ):
        assert response.status_code == 503
        assert "build_opening_book.py" in response.json()["detail"]


def test_theory_corrupt_book_returns_503(tmp_path):
    # файл есть, но это не SQLite
    garbage = tmp_path / "garbage.sqlite"
    garbage.write_bytes(b"this is not a sqlite database at all")
    # файл — SQLite, но без таблиц книги
    empty_db = tmp_path / "empty.sqlite"
    sqlite3.connect(empty_db).close()

    for bad_book in (garbage, empty_db):
        client = TestClient(create_app(book_path=bad_book))
        for response in (
            client.get("/api/theory"),
            client.get("/api/theory/node", params={"opening": "french"}),
        ):
            assert response.status_code == 503, (bad_book.name, response.status_code, response.text)
            assert "build_opening_book.py" in response.json()["detail"]


def test_builder_defaults_match_readme_and_meta(book_db):
    """Значения по умолчанию соответствуют книге из README; параметры сборки пишутся в book_meta."""
    defaults = bob.BuildConfig(sources=("masters",))
    assert (defaults.max_ply, defaults.min_pos_games, defaults.min_move_games) == (20, 40, 15)
    assert (defaults.our_book_max, defaults.opp_branch_max, defaults.max_nodes) == (3, 5, 3500)
    assert defaults.min_weight == 0.002
    assert defaults.line_max_count == 8

    con = sqlite3.connect(book_db)
    try:
        meta = dict(con.execute("SELECT key, value FROM book_meta"))
        # тестовая книга собрана с собственными (низкими) порогами
        assert meta["max_ply"] == "12"
        assert meta["min_pos_games"] == "10"
        assert meta["min_move_games"] == "10"
        assert float(meta["min_weight"]) == 0.0
        assert meta["line_max_count"] == "5"
        assert meta["truncated"] == ""
    finally:
        con.close()
