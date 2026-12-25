from __future__ import annotations

import hashlib
import io
from dataclasses import dataclass

import chess
import chess.pgn

from .evaluation import MAX_PGN_BYTES


@dataclass(frozen=True)
class ParsedGame:
    fingerprint: str
    white: str
    black: str
    white_elo: int | None
    black_elo: int | None
    result: str
    event: str | None
    site: str | None
    date: str | None
    eco: str | None
    opening: str | None
    start_fen: str
    moves: list[dict[str, str]]


@dataclass(frozen=True)
class SkippedGame:
    index: int
    reason: str


def _clean_header(value: str | None) -> str | None:
    if value is None:
        return None
    cleaned = " ".join(value.split())
    return cleaned or None


def _parse_elo(value: str | None) -> int | None:
    if value is None:
        return None
    text = value.strip()
    if not text.isdigit():
        return None
    try:
        elo = int(text)
    except ValueError:
        return None
    return elo if 100 <= elo <= 4000 else None


def parse_pgn(text: str) -> tuple[list[ParsedGame], list[SkippedGame]]:
    """Разбирает PGN (несколько партий) в ParsedGame; битые/пустые партии — в skipped."""
    raw = text.encode("utf-8")
    if len(raw) > MAX_PGN_BYTES:
        raise ValueError("PGN слишком большой: максимум 5 МБ")
    if not text.strip():
        raise ValueError("PGN пуст")

    stream = io.StringIO(text)
    games: list[ParsedGame] = []
    skipped: list[SkippedGame] = []
    index = 0
    found_any = False
    while True:
        game = chess.pgn.read_game(stream)
        if game is None:
            break
        found_any = True
        current = index
        index += 1
        if game.errors:
            skipped.append(SkippedGame(current, f"Ошибка разбора PGN: {game.errors[0]}"))
            continue

        headers = game.headers
        start_fen = headers.get("FEN") or chess.STARTING_FEN
        try:
            board = chess.Board(start_fen)
        except ValueError as exc:
            skipped.append(SkippedGame(current, f"Некорректная начальная позиция: {exc}"))
            continue

        moves: list[dict[str, str]] = []
        failed = False
        for move in game.mainline_moves():
            try:
                if move not in board.legal_moves:
                    raise ValueError("нелегальный ход")
                san = board.san(move)
                board.push(move)
            except ValueError as exc:
                skipped.append(SkippedGame(current, f"Некорректный ход в партии: {exc}"))
                failed = True
                break
            moves.append({"uci": move.uci(), "san": san})
        if failed:
            continue
        if not moves:
            skipped.append(SkippedGame(current, "В партии нет ходов"))
            continue

        white = _clean_header(headers.get("White")) or "?"
        black = _clean_header(headers.get("Black")) or "?"
        result = _clean_header(headers.get("Result")) or "*"
        event = _clean_header(headers.get("Event"))
        site = _clean_header(headers.get("Site"))
        date = _clean_header(headers.get("Date"))
        eco = _clean_header(headers.get("ECO"))
        opening = _clean_header(headers.get("Opening"))
        white_elo = _parse_elo(headers.get("WhiteElo"))
        black_elo = _parse_elo(headers.get("BlackElo"))
        ucis = " ".join(move["uci"] for move in moves)
        fingerprint_source = "|".join(
            [white, black, date or "", event or "", site or "", result, start_fen, ucis]
        )
        fingerprint = hashlib.sha256(fingerprint_source.encode("utf-8")).hexdigest()
        games.append(
            ParsedGame(
                fingerprint=fingerprint,
                white=white,
                black=black,
                white_elo=white_elo,
                black_elo=black_elo,
                result=result,
                event=event,
                site=site,
                date=date,
                eco=eco,
                opening=opening,
                start_fen=start_fen,
                moves=moves,
            )
        )

    if not found_any:
        raise ValueError("В тексте не найден PGN")
    return games, skipped
