import type { Stats } from './status';

export const EMPTY_STATS: Stats = { solved: 0, mistakes: 0, streak: 0 };

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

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

/** Разбирает сохранённую статистику; битые/отрицательные значения превращаются в 0. */
export function parseStats(raw: string | null): Stats {
  if (!raw) return { ...EMPTY_STATS };
  try {
    const data: unknown = JSON.parse(raw);
    if (data !== null && typeof data === 'object') {
      const obj = data as Record<string, unknown>;
      return {
        solved: toCount(obj.solved),
        mistakes: toCount(obj.mistakes),
        streak: toCount(obj.streak),
      };
    }
  } catch {
    // повреждённая запись — считаем статистику пустой
  }
  return { ...EMPTY_STATS };
}

export function loadStats(key: string, storage: StorageLike | null = browserStorage()): Stats {
  if (!storage) return { ...EMPTY_STATS };
  try {
    return parseStats(storage.getItem(key));
  } catch {
    return { ...EMPTY_STATS };
  }
}

export function saveStats(key: string, stats: Stats, storage: StorageLike | null = browserStorage()): void {
  if (!storage) return;
  try {
    storage.setItem(key, JSON.stringify(stats));
  } catch {
    // localStorage может быть недоступен или переполнен — не критично
  }
}

export function clearStats(key: string, storage: StorageLike | null = browserStorage()): void {
  if (!storage) return;
  try {
    storage.removeItem(key);
  } catch {
    // ignore
  }
}
