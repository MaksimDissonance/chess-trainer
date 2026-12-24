import type { StorageLike } from './statsStorage';

export interface TheoryStats {
  linesDone: number;
  correctMoves: number;
  mistakes: number;
}

export const EMPTY_THEORY_STATS: TheoryStats = { linesDone: 0, correctMoves: 0, mistakes: 0 };
export const THEORY_STATS_KEY = 'trainer.stats.theory';

function browserStorage(): StorageLike | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function toCount(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
}

/** Разбирает сохранённую статистику тренажёра теории; битые значения → 0. */
export function parseTheoryStats(raw: string | null): TheoryStats {
  if (!raw) return { ...EMPTY_THEORY_STATS };
  try {
    const data: unknown = JSON.parse(raw);
    if (data !== null && typeof data === 'object') {
      const obj = data as Record<string, unknown>;
      return {
        linesDone: toCount(obj.linesDone),
        correctMoves: toCount(obj.correctMoves),
        mistakes: toCount(obj.mistakes),
      };
    }
  } catch {
    // повреждённая запись — считаем статистику пустой
  }
  return { ...EMPTY_THEORY_STATS };
}

export function loadTheoryStats(
  storage: StorageLike | null = browserStorage(),
): TheoryStats {
  if (!storage) return { ...EMPTY_THEORY_STATS };
  try {
    return parseTheoryStats(storage.getItem(THEORY_STATS_KEY));
  } catch {
    return { ...EMPTY_THEORY_STATS };
  }
}

export function saveTheoryStats(
  stats: TheoryStats,
  storage: StorageLike | null = browserStorage(),
): void {
  if (!storage) return;
  try {
    storage.setItem(THEORY_STATS_KEY, JSON.stringify(stats));
  } catch {
    // ignore
  }
}

export function clearTheoryStats(storage: StorageLike | null = browserStorage()): void {
  if (!storage) return;
  try {
    storage.removeItem(THEORY_STATS_KEY);
  } catch {
    // ignore
  }
}
