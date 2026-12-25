from __future__ import annotations

import json
from typing import Callable, Protocol

import chess

from .evaluation import (
    AnalysisSettings,
    EvalScore,
    classify_loss,
    terminal_eval,
)
from .stockfish_engine import EngineLine

PIECE_GENITIVE = {
    chess.PAWN: "пешки",
    chess.KNIGHT: "коня",
    chess.BISHOP: "слона",
    chess.ROOK: "ладьи",
    chess.QUEEN: "ферзя",
    chess.KING: "короля",
}


class AnalysisRunner(Protocol):
    def analyse(self, fen: str, movetime_ms: int, multipv: int = 1) -> list[EngineLine]: ...

    def close(self) -> None: ...


def win_for_color(white_win: float, color: chess.Color) -> float:
    """Переводит вероятность победы белых (0..100) в вероятность для указанной стороны."""
    return white_win if color == chess.WHITE else 100.0 - white_win


def move_loss(score_before: EvalScore, score_after: EvalScore, mover: chess.Color) -> float:
    """Потеря win% (0..100) для стороны, делавшей ход, между позициями до и после хода."""
    before = win_for_color(score_before.win, mover)
    after = win_for_color(score_after.win, mover)
    return max(0.0, before - after)


def accepted_moves_from_lines(
    lines: list[EngineLine],
    mover: chess.Color,
    inaccuracy: float,
) -> list[str]:
    """UCI-ходы из MultiPV-линий, не ухудшающие win% сильнее порога неточности."""
    if not lines or not lines[0].pv_uci:
        return []
    best_win = win_for_color(lines[0].score.win, mover)
    accepted: list[str] = []
    for line in lines:
        if not line.pv_uci:
            continue
        uci = line.pv_uci[0]
        if uci in accepted:
            continue
        line_win = win_for_color(line.score.win, mover)
        if best_win - line_win < inaccuracy:
            accepted.append(uci)
    return accepted


def pv_to_san(board: chess.Board, pv_uci: list[str], limit: int = 10) -> list[str]:
    """Превращает PV из UCI в SAN-ходы от позиции board (до limit полуходов)."""
    copy = board.copy(stack=False)
    result: list[str] = []
    for uci in pv_uci[:limit]:
        try:
            move = chess.Move.from_uci(uci)
            if move not in copy.legal_moves:
                break
            san = copy.san(move)
            copy.push(move)
        except ValueError:
            break
        result.append(san)
    return result


def build_hint(board: chess.Board, best_move: chess.Move) -> str:
    """Подсказка-идея без готового хода и поля назначения."""
    if board.is_castling(best_move):
        return "Подумайте о рокировке."
    piece = board.piece_at(best_move.from_square)
    name = PIECE_GENITIVE.get(piece.piece_type if piece is not None else chess.PAWN, "фигуры")
    text = f"Присмотритесь к ходу {name}."
    details: list[str] = []
    if board.is_capture(best_move):
        details.append("есть взятие")
    probe = board.copy(stack=False)
    probe.push(best_move)
    if probe.is_check():
        details.append("возможен шах")
    if best_move.promotion is not None:
        details.append("пешка может превратиться")
    if details:
        text += " Подсказка: " + ", ".join(details) + "."
    return text


def _build_positions(start_fen: str, moves: list[dict]) -> list[chess.Board]:
    board = chess.Board(start_fen)
    positions = [board.copy(stack=False)]
    for index, move_info in enumerate(moves):
        try:
            move = chess.Move.from_uci(str(move_info.get("uci", "")))
            board.push(move)
        except ValueError as exc:
            raise ValueError(f"Некорректный ход в партии (полуход {index}): {exc}") from exc
        positions.append(board.copy(stack=False))
    return positions


def _played_san(position: chess.Board, move_info: dict, index: int) -> str:
    san = move_info.get("san")
    if isinstance(san, str) and san:
        return san
    try:
        return position.san(chess.Move.from_uci(str(move_info.get("uci", ""))))
    except ValueError:
        return str(move_info.get("uci", "?"))


def analyze_game(
    start_fen: str,
    moves: list[dict],
    runner: AnalysisRunner,
    settings: AnalysisSettings,
    progress: Callable[[int, int], None] | None = None,
) -> list[dict]:
    """Анализирует партию и возвращает записи для таблицы game_mistakes."""
    if not moves:
        return []
    positions = _build_positions(start_fen, moves)
    total = len(positions)
    scores: list[EvalScore | None] = [None] * total
    lines_by_position: list[list[EngineLine]] = [[] for _ in range(total)]

    for index, position in enumerate(positions):
        terminal = terminal_eval(position)
        if terminal is not None:
            scores[index] = terminal
        else:
            lines = runner.analyse(position.fen(), settings.movetime_ms, multipv=3)
            if not lines or not lines[0].pv_uci:
                raise RuntimeError(
                    f"Stockfish не вернул ход для позиции на полуходе {index}"
                )
            lines_by_position[index] = lines
            scores[index] = lines[0].score
        if progress is not None:
            progress(index + 1, total)

    mistakes: list[dict] = []
    for index, move_info in enumerate(moves):
        position = positions[index]
        if terminal_eval(position) is not None:
            continue
        lines = lines_by_position[index]
        score_before = scores[index]
        score_after = scores[index + 1]
        if not lines or score_before is None or score_after is None:
            continue
        best_line = lines[0]
        if not best_line.pv_uci:
            continue
        best_uci = best_line.pv_uci[0]
        played_uci = str(move_info.get("uci", ""))
        if played_uci == best_uci:
            continue
        mover = position.turn
        color = "white" if mover == chess.WHITE else "black"
        if settings.side != "both" and settings.side != color:
            continue
        loss = move_loss(score_before, score_after, mover)
        classification = classify_loss(
            loss, settings.inaccuracy, settings.mistake, settings.blunder
        )
        if classification is None:
            continue
        try:
            best_move = chess.Move.from_uci(best_uci)
            best_san = position.san(best_move)
        except ValueError:
            continue

        accepted = accepted_moves_from_lines(lines, mover, settings.inaccuracy)
        if best_uci not in accepted:
            accepted.insert(0, best_uci)
        pv_san = pv_to_san(position, best_line.pv_uci, limit=10)
        mistakes.append(
            {
                "ply": index,
                "move_number": position.fullmove_number,
                "color": color,
                "played_uci": played_uci,
                "played_san": _played_san(position, move_info, index),
                "best_uci": best_uci,
                "best_san": best_san,
                "accepted_json": json.dumps(accepted, ensure_ascii=False),
                "fen": position.fen(),
                "eval_before_cp": score_before.cp,
                "eval_before_mate": score_before.mate,
                "eval_after_cp": score_after.cp,
                "eval_after_mate": score_after.mate,
                "win_before": round(win_for_color(score_before.win, mover), 2),
                "win_after": round(win_for_color(score_after.win, mover), 2),
                "loss": round(loss, 2),
                "classification": classification,
                "pv_json": json.dumps(pv_san, ensure_ascii=False),
                "hint_text": build_hint(position, best_move),
            }
        )
    return mistakes
