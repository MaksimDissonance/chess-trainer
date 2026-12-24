from __future__ import annotations

import os
import sqlite3
from pathlib import Path

from .openings import OPENING_BY_ID
from .schemas import (
    TheoryInfoOut,
    TheoryLineOut,
    TheoryMoveOut,
    TheoryNodeOut,
    TheoryOpeningOut,
)


class BookDBError(RuntimeError):
    """Книга дебютов (opening_book.sqlite) недоступна."""


def default_book_path() -> Path:
    env = os.environ.get("CHESS_TRAINER_BOOK")
    if env:
        return Path(env)
    return Path(__file__).resolve().parents[2] / "data" / "opening_book.sqlite"


def connect_book(book_path: Path) -> sqlite3.Connection:
    book_path = Path(book_path)
    if not book_path.exists():
        raise BookDBError(
            f"Книга дебютов не найдена: {book_path}. Запустите: python scripts/build_opening_book.py"
        )
    uri = f"{book_path.resolve().as_uri()}?mode=ro"
    con: sqlite3.Connection | None = None
    try:
        con = sqlite3.connect(uri, uri=True)
        con.row_factory = sqlite3.Row
        # Файл может существовать, но быть повреждённым или не являться книгой дебютов.
        con.execute("SELECT key, value FROM book_meta LIMIT 1").fetchall()
    except sqlite3.Error as exc:
        if con is not None:
            con.close()
        raise BookDBError(
            f"Файл книги дебютов повреждён или не является книгой: {book_path}. "
            "Пересоберите: python scripts/build_opening_book.py"
        ) from exc
    return con


def get_info(con: sqlite3.Connection) -> TheoryInfoOut:
    meta = {row["key"]: row["value"] for row in con.execute("SELECT key, value FROM book_meta")}
    openings: list[TheoryOpeningOut] = []
    for row in con.execute("SELECT * FROM book_openings ORDER BY CASE opening WHEN 'french' THEN 0 ELSE 1 END, opening"):
        lines_rows = con.execute(
            "SELECT line_id, title, idx, uci, san FROM book_lines WHERE opening = ? "
            "ORDER BY CASE WHEN line_id = 'main' THEN 0 ELSE 1 END, "
            "CAST(SUBSTR(line_id, 5) AS INTEGER), idx",
            (row["opening"],),
        ).fetchall()
        lines: dict[str, dict] = {}
        for lr in lines_rows:
            item = lines.setdefault(
                lr["line_id"], {"title": lr["title"], "moves": [], "san": []}
            )
            item["moves"].append(lr["uci"])
            item["san"].append(lr["san"])
        lines_list = [
            TheoryLineOut(id=line_id, title=data["title"], moves=data["moves"], san=data["san"])
            for line_id, data in lines.items()
        ]
        root_last_move = row["root_last_move"].split() if row["root_last_move"] else None
        openings.append(
            TheoryOpeningOut(
                id=row["opening"],
                title=row["title"],
                our_color=row["our_color"],
                root_fen=row["root_fen"],
                root_last_move=root_last_move,
                nodes=row["nodes"],
                max_ply=row["max_ply"],
                main_line_san=row["main_line_san"],
                lines=lines_list,
            )
        )
    return TheoryInfoOut(
        sources=[s for s in meta.get("sources", "").split(",") if s],
        built_at=meta.get("built_at"),
        openings=openings,
    )


def get_node(con: sqlite3.Connection, opening: str, path: str) -> TheoryNodeOut | None:
    row = con.execute(
        "SELECT n.*, o.our_color AS our_color FROM book_nodes n "
        "JOIN book_openings o ON o.opening = n.opening "
        "WHERE n.opening = ? AND n.path = ?",
        (opening, path),
    ).fetchone()
    if row is None:
        return None
    move_rows = con.execute(
        "SELECT uci, san, games, share, total_share, score, is_best FROM book_moves "
        "WHERE node_id = ? ORDER BY idx",
        (row["id"],),
    ).fetchall()
    moves = [
        TheoryMoveOut(
            uci=m["uci"],
            san=m["san"],
            games=m["games"],
            frequency=m["total_share"],
            weight=m["share"],
            score=m["score"],
            is_best=bool(m["is_best"]),
        )
        for m in move_rows
    ]
    opening_info = OPENING_BY_ID.get(opening)
    last_move = row["last_move"].split() if row["last_move"] else None
    return TheoryNodeOut(
        opening=opening,
        opening_title=opening_info.title if opening_info else opening,
        path=row["path"],
        fen=row["fen"],
        ply=row["ply"],
        our_color=row["our_color"],
        our_turn=bool(row["our_turn"]),
        terminal=bool(row["terminal"]),
        last_move=last_move,
        last_move_san=row["last_move_san"],
        total_games=row["total_games"],
        opening_name=row["opening_name"],
        moves=moves,
    )
