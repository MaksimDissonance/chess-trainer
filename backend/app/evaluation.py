from __future__ import annotations

import math
from dataclasses import dataclass

import chess

# Порог неточности по умолчанию (в процентных пунктах win%) — как в Lichess.
DEFAULT_INACCURACY = 10.0
DEFAULT_MISTAKE = 20.0
DEFAULT_BLUNDER = 30.0
DEFAULT_MOVETIME_MS = 500
MIN_MOVETIME_MS = 100
MAX_MOVETIME_MS = 5000
DEFAULT_ANALYSIS_MOVETIME_MS = 500
EVAL_MOVETIME_MS = 200
MAX_PGN_BYTES = 5 * 1024 * 1024

# Классификация ошибок
INACCURACY = "inaccuracy"
MISTAKE = "mistake"
BLUNDER = "blunder"
ANALYSIS_SIDES = ("both", "white", "black")
TASK_CLASSES = (MISTAKE, BLUNDER)

# Коэффициент из Lichess для перевода сантипешек в вероятность победы.
_WIN_CP_K = 0.00368208


@dataclass(frozen=True)
class EvalScore:
    """Оценка позиции в белой перспективе: cp/mate взаимоисключающие, win — 0..100."""

    cp: int | None
    mate: int | None
    win: float


@dataclass(frozen=True)
class AnalysisSettings:
    side: str = "both"
    inaccuracy: float = DEFAULT_INACCURACY
    mistake: float = DEFAULT_MISTAKE
    blunder: float = DEFAULT_BLUNDER
    movetime_ms: int = DEFAULT_MOVETIME_MS


def win_percent_from_cp(cp: int) -> float:
    """Вероятность победы стороны, за которую дана оценка cp (−∞…+∞), в процентах."""
    clamped = max(-10000, min(10000, int(cp)))
    return 50.0 + 50.0 * (2.0 / (1.0 + math.exp(-_WIN_CP_K * clamped)) - 1.0)


def win_percent(cp: int | None, mate: int | None) -> float:
    """Вероятность победы (0..100) для оценки cp/mate с точки зрения одной стороны."""
    if mate is not None:
        return 100.0 if mate > 0 else 0.0
    return win_percent_from_cp(cp or 0)


def terminal_eval(board: chess.Board) -> EvalScore | None:
    """Оценка терминальной позиции без движка; None — позиция не терминальная."""
    if board.is_checkmate():
        # Мат получила сторона, которой сейчас ходить.
        white_won = board.turn == chess.BLACK
        return EvalScore(cp=None, mate=0, win=100.0 if white_won else 0.0)
    if board.is_game_over() or board.is_stalemate() or board.is_insufficient_material():
        return EvalScore(cp=0, mate=None, win=50.0)
    return None


def classify_loss(loss: float, inaccuracy: float, mistake: float, blunder: float) -> str | None:
    """Класс ошибки по потере win% (порог включён: loss >= threshold)."""
    if loss >= blunder:
        return BLUNDER
    if loss >= mistake:
        return MISTAKE
    if loss >= inaccuracy:
        return INACCURACY
    return None


def validate_settings(
    side: str,
    inaccuracy: float,
    mistake: float,
    blunder: float,
    movetime_ms: int,
) -> AnalysisSettings:
    """Проверяет настройки анализа и возвращает AnalysisSettings; ValueError → 422 в API."""
    if side not in ANALYSIS_SIDES:
        raise ValueError("Неизвестная сторона анализа: ожидается both, white или black")
    try:
        inacc = float(inaccuracy)
        mist = float(mistake)
        blun = float(blunder)
    except (TypeError, ValueError) as exc:
        raise ValueError("Пороги ошибок должны быть числами") from exc
    for value in (inacc, mist, blun):
        if not math.isfinite(value):
            raise ValueError("Пороги ошибок должны быть конечными числами")
    if not (0 < inacc <= mist <= blun <= 100):
        raise ValueError(
            "Некорректные пороги ошибок: нужно 0 < неточность ≤ ошибка ≤ зевок ≤ 100"
        )
    if isinstance(movetime_ms, bool) or not isinstance(movetime_ms, int):
        # Pydantic уже приводит int, но защищаемся и от прямых вызовов.
        try:
            movetime_ms = int(movetime_ms)
        except (TypeError, ValueError) as exc:
            raise ValueError("Время на позицию должно быть целым числом миллисекунд") from exc
    if not (MIN_MOVETIME_MS <= movetime_ms <= MAX_MOVETIME_MS):
        raise ValueError(
            f"Время на позицию должно быть от {MIN_MOVETIME_MS} до {MAX_MOVETIME_MS} мс"
        )
    return AnalysisSettings(
        side=side,
        inaccuracy=inacc,
        mistake=mist,
        blunder=blun,
        movetime_ms=movetime_ms,
    )
