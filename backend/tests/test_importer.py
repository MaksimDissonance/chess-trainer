import csv
import io
import sqlite3

import pytest
import zstandard

from app.importer import HEADER, import_puzzles


def _row(
    pid,
    themes,
    rating,
    popularity,
    plays,
    columns=11,
    fen="8/8/8/8/8/8/8/K6k w - - 0 1",
    moves="a1a2",
    openings="",
):
    row = [
        pid,
        fen,
        moves,
        str(rating),
        "80",
        str(popularity),
        str(plays),
        themes,
        "https://lichess.org/x",
        openings,
        "",
    ]
    return row[:columns]


def write_zst(path, rows, header=HEADER):
    buf = io.StringIO()
    writer = csv.writer(buf, lineterminator="\n")
    writer.writerow(header)
    writer.writerows(rows)
    path.write_bytes(zstandard.ZstdCompressor().compress(buf.getvalue().encode("utf-8")))


@pytest.fixture
def sample_zst(tmp_path):
    bad_rating = _row("J", "advantage fork", 1000, 90, 100)
    bad_rating[3] = "abc"  # нечисловой рейтинг
    bad_plays = _row("K", "advantage fork", 1000, 90, 100)
    bad_plays[6] = "xyz"  # нечисловое число попыток
    rows = [
        _row("A", "advantage fork", 1000, 90, 100),   # easy: fork, any
        _row("B", "crushing pin", 1500, 85, 50),      # medium: pin, any
        _row("C", "mate mateIn2 fork pin", 2000, 80, 20),  # hard: fork, pin, any
        _row("D", "advantage fork", 1000, 79, 100),   # низкая популярность
        _row("E", "advantage fork", 1000, 90, 19),    # мало попыток
        _row("F", "endgame short", 1000, 90, 100),    # нет выигрышной темы и приёма
        _row("G", "advantage fork", 450, 90, 100),    # вне диапазонов рейтинга
        _row("H", "mate mateIn1", 1000, 90, 100),     # нет приёма из 10 и не дебют
        _row("I", "advantage fork", 1000, 90, 100, columns=5),  # битая строка: мало колонок
        bad_rating,
        bad_plays,
        # Дебютные задачи:
        # L: французская (Вейнваль) + приём fork + kingsideAttack → medium;
        #    тренировка: fork, any; дебюты: french_all, french_winawer, french_attack
        _row(
            "L",
            "advantage fork kingsideAttack",
            1500,
            90,
            100,
            openings="French_Defense French_Defense_Winawer_Variation",
        ),
        # M: лондонская (классическая), без приёмов из 10 → только дебютный индекс:
        #    london_all, london_classic
        _row(
            "M",
            "crushing mate",
            800,
            85,
            40,
            openings="Queens_Pawn_Game Queens_Pawn_Game_London_System",
        ),
        # N: London_System, без приёмов из 10 → london_all, london_classic, london_mates, london_sacrifice
        _row("N", "mate mateIn1 sacrifice", 2000, 90, 50, openings="London_System"),
        # O: популярность ниже порога → не попадает никуда
        _row(
            "O",
            "advantage fork kingsideAttack",
            1500,
            50,
            100,
            openings="French_Defense French_Defense_Winawer_Variation",
        ),
    ]
    path = tmp_path / "puzzles.csv.zst"
    write_zst(path, rows)
    return path


EXPECTED_OPENING_COUNTS = {
    ("french_all", "medium"): 1,
    ("french_winawer", "medium"): 1,
    ("french_attack", "medium"): 1,
    ("london_all", "easy"): 1,
    ("london_classic", "easy"): 1,
    ("london_all", "hard"): 1,
    ("london_classic", "hard"): 1,
    ("london_mates", "hard"): 1,
    ("london_sacrifice", "hard"): 1,
}


def test_import_counts_and_tables(sample_zst, tmp_path):
    db = tmp_path / "puzzles.sqlite"
    stats = import_puzzles(sample_zst, db)

    assert stats.total_rows == 12
    assert stats.bad_rows == 3  # мало колонок + нечисловой рейтинг + нечисловые попытки
    assert stats.eligible == 4  # A, B, C, L
    assert stats.motif_rows == 9  # A: fork+any, B: pin+any, C: fork+pin+any, L: fork+any
    assert stats.opening_rows == 9

    con = sqlite3.connect(db)
    try:
        assert [r[0] for r in con.execute("SELECT id FROM puzzles ORDER BY id")] == ["A", "B", "C", "L", "M", "N"]
        counts = {(m, d): n for m, d, n in con.execute("SELECT motif, difficulty, n FROM training_counts")}
        assert counts == {
            ("fork", "easy"): 1,
            ("any", "easy"): 1,
            ("pin", "medium"): 1,
            ("any", "medium"): 2,
            ("fork", "medium"): 1,
            ("fork", "hard"): 1,
            ("pin", "hard"): 1,
            ("any", "hard"): 1,
        }
        rows = {(m, d, s): pid for m, d, s, pid in con.execute("SELECT motif, difficulty, seq, puzzle_id FROM training")}
        assert rows == {
            ("fork", "easy", 0): "A",
            ("any", "easy", 0): "A",
            ("pin", "medium", 0): "B",
            ("any", "medium", 0): "B",
            ("fork", "medium", 0): "L",
            ("any", "medium", 1): "L",
            ("fork", "hard", 0): "C",
            ("pin", "hard", 0): "C",
            ("any", "hard", 0): "C",
        }

        opening_counts = {
            (s, d): n for s, d, n in con.execute("SELECT situation, difficulty, n FROM opening_counts")
        }
        assert opening_counts == EXPECTED_OPENING_COUNTS
        opening_rows = {
            (s, d, seq): pid
            for s, d, seq, pid in con.execute("SELECT situation, difficulty, seq, puzzle_id FROM opening_training")
        }
        assert opening_rows == {
            ("french_all", "medium", 0): "L",
            ("french_winawer", "medium", 0): "L",
            ("french_attack", "medium", 0): "L",
            ("london_all", "easy", 0): "M",
            ("london_classic", "easy", 0): "M",
            ("london_all", "hard", 0): "N",
            ("london_classic", "hard", 0): "N",
            ("london_mates", "hard", 0): "N",
            ("london_sacrifice", "hard", 0): "N",
        }

        # Индекс по рейтингу (для произвольного диапазона)
        rating_counts = {
            (m, r): n for m, r, n in con.execute("SELECT motif, rating, n FROM rating_counts")
        }
        assert rating_counts == {
            ("fork", 1000): 1,
            ("fork", 1500): 1,
            ("fork", 2000): 1,
            ("pin", 1500): 1,
            ("pin", 2000): 1,
            ("any", 1000): 1,
            ("any", 1500): 2,
            ("any", 2000): 1,
        }
        rating_rows = {
            (m, r, seq): pid
            for m, r, seq, pid in con.execute("SELECT motif, rating, seq, puzzle_id FROM rating_index")
        }
        assert rating_rows == {
            ("fork", 1000, 0): "A",
            ("fork", 1500, 0): "L",
            ("fork", 2000, 0): "C",
            ("pin", 1500, 0): "B",
            ("pin", 2000, 0): "C",
            ("any", 1000, 0): "A",
            ("any", 1500, 0): "B",
            ("any", 1500, 1): "L",
            ("any", 2000, 0): "C",
        }
        opening_rating_counts = {
            (s, r): n
            for s, r, n in con.execute("SELECT situation, rating, n FROM opening_rating_counts")
        }
        assert opening_rating_counts == {
            ("french_all", 1500): 1,
            ("french_winawer", 1500): 1,
            ("french_attack", 1500): 1,
            ("london_all", 800): 1,
            ("london_classic", 800): 1,
            ("london_all", 2000): 1,
            ("london_classic", 2000): 1,
            ("london_mates", 2000): 1,
            ("london_sacrifice", 2000): 1,
        }
        opening_rating_rows = {
            (s, r, seq): pid
            for s, r, seq, pid in con.execute(
                "SELECT situation, rating, seq, puzzle_id FROM opening_rating_index"
            )
        }
        assert opening_rating_rows == {
            ("french_all", 1500, 0): "L",
            ("french_winawer", 1500, 0): "L",
            ("french_attack", 1500, 0): "L",
            ("london_all", 800, 0): "M",
            ("london_classic", 800, 0): "M",
            ("london_all", 2000, 0): "N",
            ("london_classic", 2000, 0): "N",
            ("london_mates", 2000, 0): "N",
            ("london_sacrifice", 2000, 0): "N",
        }

        puzzle = con.execute("SELECT rating, rd, popularity, nb_plays, themes, game_url FROM puzzles WHERE id='C'").fetchone()
        assert puzzle == (2000, 80, 80, 20, "mate mateIn2 fork pin", "https://lichess.org/x")
        assert con.execute("SELECT opening_tags FROM puzzles WHERE id='L'").fetchone()[0] == (
            "French_Defense French_Defense_Winawer_Variation"
        )
    finally:
        con.close()


def test_import_is_idempotent(sample_zst, tmp_path):
    db = tmp_path / "puzzles.sqlite"
    first = import_puzzles(sample_zst, db)
    second = import_puzzles(sample_zst, db)

    assert first == second
    con = sqlite3.connect(db)
    try:
        assert con.execute("SELECT COUNT(*) FROM puzzles").fetchone()[0] == 6
        assert con.execute("SELECT COUNT(*) FROM training").fetchone()[0] == 9
        assert con.execute("SELECT COUNT(*) FROM opening_training").fetchone()[0] == 9
        assert con.execute("SELECT COUNT(*) FROM rating_index").fetchone()[0] == 9
        assert con.execute("SELECT COUNT(*) FROM opening_rating_index").fetchone()[0] == 9
    finally:
        con.close()


def test_import_rejects_unexpected_header(tmp_path):
    path = tmp_path / "bad.csv.zst"
    write_zst(path, [_row("A", "advantage fork", 1000, 90, 100)], header=["A", "B"])
    with pytest.raises(ValueError):
        import_puzzles(path, tmp_path / "x.sqlite")
