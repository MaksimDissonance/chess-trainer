/** Процессные метрики тренировки по исследованию: свежие vs повторные, медиана по глубине, калибровка 75–85%. */

export interface DepthMedian {
  moves: number;
  attempts: number;
  medianMs: number;
}

export interface TrainingStats {
  freshAttempts: number;
  freshSolved: number;
  repeatAttempts: number;
  repeatSolved: number;
  depthMedians: DepthMedian[];
}

/** Целевой коридор успешности свежих задач (исследование): 75–85%. */
export const CALIBRATION_TARGET = { min: 75, max: 85 } as const;

export type CalibrationTone = 'unknown' | 'low' | 'ok' | 'high';

export interface CalibrationView {
  tone: CalibrationTone;
  hint: string;
}

export function percent(solved: number, attempts: number): number | null {
  if (attempts <= 0) return null;
  return Math.round((solved / attempts) * 100);
}

export function formatSeconds(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms)) return '—';
  return `${Math.round(ms / 1000)} с`;
}

/** «1 ход — 6 с · 2 хода — 15 с»; пустые данные дают пустую строку. */
export function buildDepthLine(medians: DepthMedian[]): string {
  return [...medians]
    .filter((item) => item.attempts > 0)
    .sort((a, b) => a.moves - b.moves)
    .map(
      (item) =>
        `${item.moves} ${item.moves === 1 ? 'ход' : item.moves < 5 ? 'хода' : 'ходов'} — ${formatSeconds(item.medianMs)}`,
    )
    .join(' · ');
}

export function assessCalibration(freshAccuracy: number | null): CalibrationView {
  if (freshAccuracy === null) return { tone: 'unknown', hint: '' };
  if (freshAccuracy < CALIBRATION_TARGET.min) {
    return {
      tone: 'low',
      hint: `Свежие задачи: ${freshAccuracy}% (цель 75–85%) — пока трудновато, сложность можно понизить.`,
    };
  }
  if (freshAccuracy > CALIBRATION_TARGET.max) {
    return {
      tone: 'high',
      hint: `Свежие задачи: ${freshAccuracy}% (цель 75–85%) — слишком легко. Сложность можно повысить.`,
    };
  }
  return {
    tone: 'ok',
    hint: `Свежие задачи: ${freshAccuracy}% — в целевом коридоре 75–85%.`,
  };
}
