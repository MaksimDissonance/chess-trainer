import type { CoachAnswer } from '../api';
import type { GamePvPreview } from './games';
import { sanLineSteps } from './theory';

const VERDICT_LABELS: Record<string, string> = {
  best: 'Лучший ход',
  acceptable: 'Допустимый ход',
  inaccuracy: 'Неточность',
  mistake: 'Ошибка',
  blunder: 'Зевок',
};

export function verdictLabel(verdict: string): string {
  return VERDICT_LABELS[verdict] ?? verdict;
}

/** Потеря шансов в процентных пунктах: «12.3 п.п.». */
export function formatCoachLoss(loss: number): string {
  if (!Number.isFinite(loss)) return '—';
  return `${loss.toFixed(1)} п.п.`;
}

export interface CoachCandidateChip {
  /** UCI-ход, который отправляется учителю. */
  value: string;
  /** SAN для показа на чипе. */
  label: string;
  /** Короткая подпись-роль хода. */
  hint: string;
}

/** Чипы ходов для быстрых вопросов «а если …?»: лучший, сыгранный, допустимые, цель. */
export function buildCandidateChips(answer: CoachAnswer): CoachCandidateChip[] {
  const chips: CoachCandidateChip[] = [];
  const seen = new Set<string>();
  const add = (uci: string | null | undefined, label: string | null | undefined, hint: string) => {
    if (!uci || seen.has(uci)) return;
    seen.add(uci);
    chips.push({ value: uci, label: label || uci, hint });
  };
  add(answer.best.uci, answer.best.san, 'лучший ход');
  if (answer.position.playedUci) {
    add(answer.position.playedUci, answer.position.playedSan, 'сыгранный ход');
  }
  for (const alt of answer.alternatives) {
    if (alt.accepted) add(alt.uci, alt.san, 'допустимый ход');
  }
  if (answer.target) {
    add(answer.target.uci, answer.target.san, verdictLabel(answer.target.verdict).toLowerCase());
  }
  return chips;
}

/** Шаги варианта от FEN для кликабельной линии учителя (шаг 0 — исходная позиция). */
export function buildSanPreview(
  fen: string,
  sanLine: string[],
  moveIndex: number,
  title = 'Вариант Stockfish',
): GamePvPreview | null {
  const steps = sanLineSteps(fen, sanLine);
  if (steps.length < 2) return null;
  const max = steps.length - 1;
  const step = Math.max(1, Math.min(max, moveIndex + 1));
  const keys: (string | null)[] = [
    null,
    ...sanLine.slice(0, steps.length - 1).map((_, index) => `pv-${index}`),
  ];
  return { title, steps, keys, step };
}
