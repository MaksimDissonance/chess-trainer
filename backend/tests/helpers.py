import csv
import io
import json
from pathlib import Path

import zstandard

from app.importer import HEADER, import_puzzles

FIXTURES_DIR = Path(__file__).parent / "fixtures"
SAMPLE = json.loads((FIXTURES_DIR / "sample_puzzles.json").read_text(encoding="utf-8"))
OPENING_SAMPLE = json.loads((FIXTURES_DIR / "opening_puzzles.json").read_text(encoding="utf-8"))


def write_puzzles_zst(path: Path, puzzles: list[dict]) -> None:
    buf = io.StringIO()
    writer = csv.writer(buf, lineterminator="\n")
    writer.writerow(HEADER)
    for p in puzzles:
        writer.writerow(
            [
                p["id"],
                p["fen"],
                p["moves"],
                p["rating"],
                p["rd"],
                p["popularity"],
                p["nb_plays"],
                p["themes"],
                p["game_url"],
                p.get("opening_tags", ""),
                "",
            ]
        )
    path.write_bytes(zstandard.ZstdCompressor().compress(buf.getvalue().encode("utf-8")))


def build_db(dir_path: Path, puzzles: list[dict]) -> Path:
    dir_path.mkdir(parents=True, exist_ok=True)
    zst = dir_path / "puzzles.csv.zst"
    write_puzzles_zst(zst, puzzles)
    db = dir_path / "puzzles.sqlite"
    import_puzzles(zst, db)
    return db
