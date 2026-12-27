"""Факты для учителя: только Stockfish и python-chess, без LLM.

`baseline_from_mistake` переиспользует сохранённые факты ошибки (loss/classification
берутся из game_mistakes, чтобы не расходиться с тренировкой), `build_baseline`
считает MultiPV для произвольной позиции, `evaluate_candidate_after` проверяет ход-
кандидат поиском из получившейся позиции и возвращает линию опровержения.
"""

from __future__ import annotations

import chess

from .evaluation import AnalysisSettings, classify_loss, terminal_eval
from .game_analysis import (
    AnalysisRunner,
    _played_san,
    accepted_moves_from_lines,
    pv_to_san,
    win_for_color,
)
from .stockfish_engine import EngineUnavailableError

COACH_MULTIPV = 3
COACH_MIN_MOVETIME_MS = 300
COACH_MAX_MOVETIME_MS = 1000
COACH_DEFAULT_MOVETIME_MS = 500


def clamp_movetime(movetime_ms: int | float | None) -> int:
    if movetime_ms is None:
        return COACH_DEFAULT_MOVETIME_MS
    value = int(movetime_ms)
    return min(COACH_MAX_MOVETIME_MS, max(COACH_MIN_MOVETIME_MS, value))


def parse_candidate(board: chess.Board, raw: str) -> tuple[chess.Move, str, str]:
    """Разбирает SAN или UCI-ход-кандидат; ValueError с русским текстом при ошибке."""
    text = (raw or "").strip()
    if not text:
        raise ValueError("Пустой ход-кандидат")
    move: chess.Move | None = None
    try:
        candidate = chess.Move.from_uci(text.lower())
        if candidate in board.legal_moves:
            move = candidate
    except ValueError:
        move = None
    if move is None:
        san_text = text.replace("0", "O")
        try:
            candidate = board.parse_san(san_text)
            if candidate in board.legal_moves:
                move = candidate
        except ValueError:
            move = None
    if move is None:
        raise ValueError(f"Нелегальный или неизвестный ход: {raw}")
    return move, board.san(move), move.uci()


def _side_pv_san(board: chess.Board, pv_uci: list[str], limit: int) -> list[str]:
    return pv_to_san(board, pv_uci, limit=limit)


def baseline_from_mistake(board: chess.Board, mistake: dict) -> dict:
    """Baseline из сохранённой ошибки: без вызовов движка."""
    best_uci = str(mistake["best_uci"])
    best_san = str(mistake["best_san"])
    win_before = float(mistake["win_before"])
    accepted_ucis: list[str] = [str(item) for item in (mistake.get("accepted_ucis") or [])]
    if best_uci not in accepted_ucis:
        accepted_ucis.insert(0, best_uci)
    alternatives: list[dict] = []
    seen: set[str] = set()
    for uci in accepted_ucis:
        if uci in seen:
            continue
        seen.add(uci)
        if uci == best_uci:
            san = best_san
        else:
            try:
                san = board.san(chess.Move.from_uci(uci))
            except ValueError:
                san = uci
        alternatives.append(
            {
                "uci": uci,
                "san": san,
                "win_for_mover": None,
                "loss": None,
                "accepted": True,
                "pv_san": [],
            }
        )
    return {
        "best": {
            "uci": best_uci,
            "san": best_san,
            "rank": 1,
            "win_for_mover": round(win_before, 1),
            "pv_san": [str(item) for item in (mistake.get("pv_san") or [])],
        },
        "alternatives": alternatives,
        "win_before": win_before,
        "accepted_ucis": accepted_ucis,
        "depth": None,
    }


def build_baseline(
    board: chess.Board,
    runner: AnalysisRunner,
    settings: AnalysisSettings,
    movetime_ms: int,
) -> dict:
    """Считает MultiPV из позиции: лучший ход, допустимые альтернативы и win%."""
    lines = runner.analyse(board.fen(), movetime_ms, multipv=COACH_MULTIPV)
    if not lines or not lines[0].pv_uci:
        raise EngineUnavailableError("Stockfish не вернул лучший ход для позиции")
    best_uci = lines[0].pv_uci[0]
    try:
        best_move = chess.Move.from_uci(best_uci)
    except ValueError as exc:
        raise EngineUnavailableError("Stockfish вернул некорректный ход") from exc
    if best_move not in board.legal_moves:
        raise EngineUnavailableError("Stockfish вернул нелегальный ход")
    mover = board.turn
    best_san = board.san(best_move)
    best_win = win_for_color(lines[0].score.win, mover)
    accepted = accepted_moves_from_lines(lines, mover, settings.inaccuracy)
    if best_uci not in accepted:
        accepted.insert(0, best_uci)

    alternatives: list[dict] = []
    seen: set[str] = set()
    for line in lines:
        if not line.pv_uci:
            continue
        uci = line.pv_uci[0]
        if uci in seen:
            continue
        seen.add(uci)
        try:
            move = chess.Move.from_uci(uci)
        except ValueError:
            continue
        if move not in board.legal_moves:
            continue
        line_win = win_for_color(line.score.win, mover)
        loss = max(0.0, best_win - line_win)
        alternatives.append(
            {
                "uci": uci,
                "san": board.san(move),
                "win_for_mover": round(line_win, 1),
                "loss": round(loss, 1),
                "accepted": loss < settings.inaccuracy,
                "pv_san": _side_pv_san(board, line.pv_uci, 10),
            }
        )
    return {
        "best": {
            "uci": best_uci,
            "san": best_san,
            "rank": 1,
            "win_for_mover": round(best_win, 1),
            "pv_san": _side_pv_san(board, lines[0].pv_uci, 10),
        },
        "alternatives": alternatives,
        "win_before": best_win,
        "accepted_ucis": accepted,
        "depth": getattr(lines[0], "depth", None),
    }


def evaluate_candidate_after(
    board_before: chess.Board,
    move: chess.Move,
    runner: AnalysisRunner,
    movetime_ms: int,
    win_before: float,
    mover: chess.Color,
) -> dict:
    """Оценивает позицию после хода-кандидата и линию опровержения соперника."""
    board_after = board_before.copy(stack=False)
    board_after.push(move)
    fen_after = board_after.fen()
    terminal = terminal_eval(board_after)
    if terminal is not None:
        win_after = win_for_color(terminal.win, mover)
        if board_after.is_checkmate():
            terminal_note = "Ход сразу ставит мат."
        else:
            terminal_note = "Ход приводит к ничьей."
        return {
            "fen_after": fen_after,
            "win_after": win_after,
            "score_cp": terminal.cp,
            "score_mate": terminal.mate,
            "terminal": True,
            "terminal_note": terminal_note,
            "refutation": None,
        }

    lines = runner.analyse(fen_after, movetime_ms, multipv=1)
    if not lines or not lines[0].pv_uci:
        raise EngineUnavailableError("Stockfish не вернул ответ после хода-кандидата")
    score_after = lines[0].score
    win_after = win_for_color(score_after.win, mover)
    pv_san = pv_to_san(board_after, lines[0].pv_uci, limit=8)
    refutation = None
    if pv_san:
        refutation = {
            "uci": lines[0].pv_uci[0],
            "san": pv_san[0],
            "win_for_mover_after": round(win_after, 1),
            "score_cp": score_after.cp,
            "score_mate": score_after.mate,
            "pv_san": pv_san,
        }
    return {
        "fen_after": fen_after,
        "win_after": win_after,
        "score_cp": score_after.cp,
        "score_mate": score_after.mate,
        "terminal": False,
        "terminal_note": None,
        "refutation": refutation,
    }


def verdict_for(
    *, is_best: bool, loss: float, settings: AnalysisSettings
) -> tuple[str, str | None]:
    """Вердикт хода и классификация (None для best/acceptable)."""
    if is_best:
        return "best", None
    classification = classify_loss(
        loss, settings.inaccuracy, settings.mistake, settings.blunder
    )
    if classification is None:
        return "acceptable", None
    return classification, classification


def played_move_from_mistake(board: chess.Board, mistake: dict) -> tuple[chess.Move, str, str]:
    """Восстанавливает сыгранный ход из сохранённой ошибки."""
    uci = str(mistake["played_uci"])
    try:
        move = chess.Move.from_uci(uci)
    except ValueError as exc:
        raise ValueError(f"В ошибке сохранён некорректный ход: {uci}") from exc
    if move not in board.legal_moves:
        raise ValueError(f"Сохранённый ход {uci} нелегален для позиции")
    san = str(mistake.get("played_san") or board.san(move))
    return move, san, uci


def played_san_from_move(board: chess.Board, move_info: dict, ply: int) -> str:
    return _played_san(board, move_info, ply)
