import type { EvalScore } from '../api';

const MINUS = '−';

export function clampWin(win: number): number {
  if (!Number.isFinite(win)) return 50;
  return Math.max(0, Math.min(100, win));
}

/** Короткая запись оценки в белой перспективе: +0.4, −1.2, #3, −#2, 1-0, 0-1, 0.0. */
export function formatEvalScore(value: Pick<EvalScore, 'cp' | 'mate' | 'win'>): string {
  if (value.mate !== null && value.mate !== undefined) {
    if (value.mate === 0) return clampWin(value.win) >= 50 ? '1-0' : '0-1';
    return value.mate > 0 ? `#${value.mate}` : `${MINUS}#${Math.abs(value.mate)}`;
  }
  const cp = value.cp ?? 0;
  if (cp === 0) return '0.0';
  const abs = Math.abs(cp);
  const pawns = abs / 100;
  const text = abs >= 10 ? pawns.toFixed(1) : pawns.toFixed(2);
  return `${cp > 0 ? '+' : MINUS}${text}`;
}

/**
 * Короткая подпись над столбиком оценки, как на chess.com: положительная оценка без «+»
 * (0.9), отрицательная с минусом (−1.2), мат #3 / −#2, 1-0 / 0-1, 0.0.
 */
export function formatEvalBarScore(value: Pick<EvalScore, 'cp' | 'mate' | 'win'>): string {
  if (value.mate !== null && value.mate !== undefined) {
    if (value.mate === 0) return clampWin(value.win) >= 50 ? '1-0' : '0-1';
    return value.mate > 0 ? `#${value.mate}` : `${MINUS}#${Math.abs(value.mate)}`;
  }
  const cp = value.cp ?? 0;
  if (cp === 0) return '0.0';
  const abs = Math.abs(cp);
  const pawns = abs / 100;
  const text = abs >= 10 ? pawns.toFixed(1) : pawns.toFixed(2);
  return `${cp < 0 ? MINUS : ''}${text}`;
}

/** Описание для aria-label/title столбика оценки. */
export function formatEvalDescription(value: Pick<EvalScore, 'cp' | 'mate' | 'win'>): string {
  if (value.mate !== null && value.mate !== undefined) {
    if (value.mate === 0) {
      return clampWin(value.win) >= 50 ? 'Мат: 1-0 (победа белых)' : 'Мат: 0-1 (победа чёрных)';
    }
    return value.mate > 0
      ? `Мат за белых через ${value.mate}`
      : `Мат за чёрных через ${Math.abs(value.mate)}`;
  }
  const rounded = Math.round(clampWin(value.win));
  return `Оценка: ${formatEvalScore(value)}, белые ${rounded}%`;
}
