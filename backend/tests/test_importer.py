import csv
import io
import sqlite3

import pytest
import zstandard

from app.importer import HEADER, import_puzzles


def _row(pid, themes, rating, popularity, plays, columns=11, fen="8/8/8/8/8/8/8/K6k w - - 0 1", moves="a1a2"):
    row = [pid, fen, moves, str(rating), "80", str(popularity), str(plays), themes, "https://lichess.org/x", "", ""]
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
        _row("H", "mate mateIn1", 1000, 90, 100),     # нет приёма из 10
        _row("I", "advantage fork", 1000, 90, 100, columns=5),  # битая строка: мало колонок
        bad_rating,
        bad_plays,
    ]
    path = tmp_path / "puzzles.csv.zst"
    write_zst(path, rows)
    return path


def test_import_counts_and_tables(sample_zst, tmp_path):
    db = tmp_path / "puzzles.sqlite"
    stats = import_puzzles(sample_zst, db)

    assert stats.total_rows == 8
    assert stats.bad_rows == 3  # мало колонок + нечисловой рейтинг + нечисловые попытки
    assert stats.eligible == 3
    assert stats.motif_rows == 7  # A: fork+any, B: pin+any, C: fork+pin+any

    con = sqlite3.connect(db)
    try:
        assert [r[0] for r in con.execute("SELECT id FROM puzzles ORDER BY id")] == ["A", "B", "C"]
        counts = {(m, d): n for m, d, n in con.execute("SELECT motif, difficulty, n FROM training_counts")}
        assert counts == {
            ("fork", "easy"): 1,
            ("any", "easy"): 1,
            ("pin", "medium"): 1,
            ("any", "medium"): 1,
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
            ("fork", "hard", 0): "C",
            ("pin", "hard", 0): "C",
            ("any", "hard", 0): "C",
        }
        puzzle = con.execute("SELECT rating, rd, popularity, nb_plays, themes, game_url FROM puzzles WHERE id='C'").fetchone()
        assert puzzle == (2000, 80, 80, 20, "mate mateIn2 fork pin", "https://lichess.org/x")
    finally:
        con.close()


def test_import_is_idempotent(sample_zst, tmp_path):
    db = tmp_path / "puzzles.sqlite"
    first = import_puzzles(sample_zst, db)
    second = import_puzzles(sample_zst, db)

    assert first == second
    con = sqlite3.connect(db)
    try:
        assert con.execute("SELECT COUNT(*) FROM puzzles").fetchone()[0] == 3
        assert con.execute("SELECT COUNT(*) FROM training").fetchone()[0] == 7
    finally:
        con.close()


def test_import_rejects_unexpected_header(tmp_path):
    path = tmp_path / "bad.csv.zst"
    write_zst(path, [_row("A", "advantage fork", 1000, 90, 100)], header=["A", "B"])
    with pytest.raises(ValueError):
        import_puzzles(path, tmp_path / "x.sqlite")
