from __future__ import annotations

import json
import sqlite3
from datetime import datetime, timezone

from .pgn_service import SkippedGame, parse_pgn


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


def _mistake_counts(con: sqlite3.Connection, game_id: int) -> dict[str, int]:
    counts = {"inaccuracy": 0, "mistake": 0, "blunder": 0}
    for row in con.execute(
        "SELECT classification, COUNT(*) AS n FROM game_mistakes WHERE game_id = ? GROUP BY classification",
        (game_id,),
    ):
        if row["classification"] in counts:
            counts[row["classification"]] = int(row["n"])
    return counts


def game_summary(con: sqlite3.Connection, row: sqlite3.Row) -> dict:
    try:
        moves_count = len(json.loads(row["moves_json"]))
    except (TypeError, ValueError):
        moves_count = 0
    summary = {
        "id": row["id"],
        "white": row["white"],
        "black": row["black"],
        "white_elo": row["white_elo"],
        "black_elo": row["black_elo"],
        "result": row["result"],
        "event": row["event"],
        "site": row["site"],
        "date": row["date"],
        "eco": row["eco"],
        "opening": row["opening"],
        "moves_count": moves_count,
        "imported_at": row["imported_at"],
        "analysis": None,
    }
    analysis = con.execute(
        "SELECT * FROM game_analyses WHERE game_id = ?", (row["id"],)
    ).fetchone()
    if analysis is not None:
        summary["analysis"] = {
            "status": analysis["status"],
            "progress": analysis["progress"],
            "total": analysis["total"],
            "side": analysis["side"],
            "inaccuracy": analysis["inaccuracy"],
            "mistake": analysis["mistake"],
            "blunder": analysis["blunder"],
            "movetime_ms": analysis["movetime_ms"],
            "analyzed_at": analysis["analyzed_at"],
            "error": analysis["error"],
            "counts": _mistake_counts(con, row["id"]),
        }
    return summary


def get_game(con: sqlite3.Connection, game_id: int) -> dict | None:
    row = con.execute("SELECT * FROM games WHERE id = ?", (game_id,)).fetchone()
    return game_summary(con, row) if row is not None else None


def list_games(con: sqlite3.Connection) -> list[dict]:
    rows = con.execute("SELECT * FROM games ORDER BY id DESC").fetchall()
    return [game_summary(con, row) for row in rows]


def import_pgn(
    con: sqlite3.Connection, text: str
) -> tuple[list[int], list[SkippedGame], int]:
    """Импортирует PGN в базу; возвращает (id новых партий, пропущенные, число дублей)."""
    parsed, skipped = parse_pgn(text)
    imported_ids: list[int] = []
    duplicates = 0
    imported_at = _now()
    for game in parsed:
        cursor = con.execute(
            """
            INSERT OR IGNORE INTO games (
                fingerprint, white, black, white_elo, black_elo, result, event, site,
                date, eco, opening, start_fen, moves_json, imported_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                game.fingerprint,
                game.white,
                game.black,
                game.white_elo,
                game.black_elo,
                game.result,
                game.event,
                game.site,
                game.date,
                game.eco,
                game.opening,
                game.start_fen,
                json.dumps(game.moves, ensure_ascii=False),
                imported_at,
            ),
        )
        if cursor.rowcount == 1 and cursor.lastrowid is not None:
            imported_ids.append(int(cursor.lastrowid))
        else:
            duplicates += 1
    con.commit()
    return imported_ids, skipped, duplicates


def delete_game(con: sqlite3.Connection, game_id: int) -> bool:
    con.execute("DELETE FROM coach_explanations WHERE game_id = ?", (game_id,))
    cursor = con.execute("DELETE FROM games WHERE id = ?", (game_id,))
    con.commit()
    return cursor.rowcount > 0


def _mistake_from_row(row: sqlite3.Row) -> dict:
    try:
        accepted = json.loads(row["accepted_json"])
        if not isinstance(accepted, list):
            accepted = []
    except (TypeError, ValueError):
        accepted = []
    try:
        pv = json.loads(row["pv_json"])
        if not isinstance(pv, list):
            pv = []
    except (TypeError, ValueError):
        pv = []
    return {
        "id": row["id"],
        "game_id": row["game_id"],
        "ply": row["ply"],
        "move_number": row["move_number"],
        "color": row["color"],
        "played_uci": row["played_uci"],
        "played_san": row["played_san"],
        "best_uci": row["best_uci"],
        "best_san": row["best_san"],
        "accepted_ucis": [str(item) for item in accepted],
        "fen": row["fen"],
        "eval_before_cp": row["eval_before_cp"],
        "eval_before_mate": row["eval_before_mate"],
        "eval_after_cp": row["eval_after_cp"],
        "eval_after_mate": row["eval_after_mate"],
        "win_before": row["win_before"],
        "win_after": row["win_after"],
        "loss": row["loss"],
        "classification": row["classification"],
        "pv_san": [str(item) for item in pv],
        "hint_text": row["hint_text"],
    }


def get_mistakes(con: sqlite3.Connection, game_id: int) -> list[dict]:
    rows = con.execute(
        "SELECT * FROM game_mistakes WHERE game_id = ? ORDER BY ply ASC", (game_id,)
    ).fetchall()
    return [_mistake_from_row(row) for row in rows]


def is_analysis_active(con: sqlite3.Connection, game_id: int) -> bool:
    row = con.execute(
        "SELECT status FROM game_analyses WHERE game_id = ?", (game_id,)
    ).fetchone()
    return row is not None and row["status"] in ("queued", "analyzing")


def mark_analysis_queued(
    con: sqlite3.Connection, game_id: int, settings, total: int
) -> None:
    """Ставит анализ в очередь, сбрасывает старые ошибки и кэш учителя; коммитит транзакцию."""
    con.execute("DELETE FROM game_mistakes WHERE game_id = ?", (game_id,))
    con.execute("DELETE FROM coach_explanations WHERE game_id = ?", (game_id,))
    con.execute(
        """
        INSERT INTO game_analyses (
            game_id, status, progress, total, side, inaccuracy, mistake, blunder,
            movetime_ms, analyzed_at, error
        ) VALUES (?, 'queued', 0, ?, ?, ?, ?, ?, ?, NULL, NULL)
        ON CONFLICT(game_id) DO UPDATE SET
            status = 'queued', progress = 0, total = excluded.total,
            side = excluded.side, inaccuracy = excluded.inaccuracy,
            mistake = excluded.mistake, blunder = excluded.blunder,
            movetime_ms = excluded.movetime_ms, analyzed_at = NULL, error = NULL
        """,
        (
            game_id,
            total,
            settings.side,
            settings.inaccuracy,
            settings.mistake,
            settings.blunder,
            settings.movetime_ms,
        ),
    )
    con.commit()


def mark_analysis_progress(
    con: sqlite3.Connection, game_id: int, progress: int, total: int | None = None
) -> None:
    if total is None:
        con.execute(
            "UPDATE game_analyses SET status = 'analyzing', progress = ? WHERE game_id = ?",
            (progress, game_id),
        )
    else:
        con.execute(
            "UPDATE game_analyses SET status = 'analyzing', progress = ?, total = ? WHERE game_id = ?",
            (progress, total, game_id),
        )
    con.commit()


def complete_analysis(
    con: sqlite3.Connection, game_id: int, mistakes: list[dict], total: int
) -> None:
    insert_mistakes(con, game_id, mistakes)
    con.execute(
        """
        UPDATE game_analyses
        SET status = 'done', progress = ?, total = ?, analyzed_at = ?, error = NULL
        WHERE game_id = ?
        """,
        (total, total, _now(), game_id),
    )
    con.commit()


def fail_analysis(con: sqlite3.Connection, game_id: int, error: str) -> None:
    con.execute(
        "UPDATE game_analyses SET status = 'error', error = ? WHERE game_id = ?",
        (error, game_id),
    )
    con.commit()


def recover_interrupted_analyses(con: sqlite3.Connection) -> int:
    cursor = con.execute(
        "UPDATE game_analyses SET status = 'error', error = ? "
        "WHERE status IN ('queued', 'analyzing')",
        ("Анализ прерван перезапуском сервера — запустите его заново.",),
    )
    con.commit()
    return int(cursor.rowcount)


def get_cached_coach_answer(con: sqlite3.Connection, cache_key: str) -> str | None:
    row = con.execute(
        "SELECT payload_json FROM coach_explanations WHERE cache_key = ?", (cache_key,)
    ).fetchone()
    return str(row["payload_json"]) if row is not None else None


def save_cached_coach_answer(
    con: sqlite3.Connection,
    cache_key: str,
    game_id: int | None,
    ply: int | None,
    kind: str,
    payload_json: str,
) -> None:
    con.execute(
        """
        INSERT INTO coach_explanations(cache_key, game_id, ply, kind, payload_json, created_at)
        VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(cache_key) DO UPDATE SET payload_json = excluded.payload_json,
            game_id = excluded.game_id, ply = excluded.ply, kind = excluded.kind,
            created_at = excluded.created_at
        """,
        (cache_key, game_id, ply, kind, payload_json, _now()),
    )
    con.commit()


def insert_mistakes(
    con: sqlite3.Connection, game_id: int, mistakes: list[dict]
) -> None:
    """Заменяет ошибки партии (без коммита — транзакцией управляет вызывающий)."""
    con.execute("DELETE FROM game_mistakes WHERE game_id = ?", (game_id,))
    for item in mistakes:
        con.execute(
            """
            INSERT INTO game_mistakes (
                game_id, ply, move_number, color, played_uci, played_san, best_uci,
                best_san, accepted_json, fen, eval_before_cp, eval_before_mate,
                eval_after_cp, eval_after_mate, win_before, win_after, loss,
                classification, pv_json, hint_text
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                game_id,
                item["ply"],
                item["move_number"],
                item["color"],
                item["played_uci"],
                item["played_san"],
                item["best_uci"],
                item["best_san"],
                item["accepted_json"],
                item["fen"],
                item["eval_before_cp"],
                item["eval_before_mate"],
                item["eval_after_cp"],
                item["eval_after_mate"],
                item["win_before"],
                item["win_after"],
                item["loss"],
                item["classification"],
                item["pv_json"],
                item["hint_text"],
            ),
        )
