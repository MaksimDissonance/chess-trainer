import { describe, expect, it } from 'vitest';
import {
  EMPTY_THEORY_STATS,
  clearTheoryStats,
  loadTheoryStats,
  parseTheoryStats,
  saveTheoryStats,
} from './theoryStats';
import type { StorageLike } from './statsStorage';

function memoryStorage(initial: Record<string, string> = {}): StorageLike {
  const data = new Map(Object.entries(initial));
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value);
    },
    removeItem: (key) => {
      data.delete(key);
    },
  };
}

describe('parseTheoryStats', () => {
  it('разбирает корректную статистику и чистит битые значения', () => {
    expect(parseTheoryStats('{"linesDone":4,"correctMoves":37,"mistakes":5}')).toEqual({
      linesDone: 4,
      correctMoves: 37,
      mistakes: 5,
    });
    expect(parseTheoryStats(null)).toEqual(EMPTY_THEORY_STATS);
    expect(parseTheoryStats('oops')).toEqual(EMPTY_THEORY_STATS);
    expect(parseTheoryStats('{"linesDone":-1,"correctMoves":"9","mistakes":2.7}')).toEqual({
      linesDone: 0,
      correctMoves: 0,
      mistakes: 2,
    });
  });
});

describe('loadTheoryStats / saveTheoryStats / clearTheoryStats', () => {
  it('сохраняют, читают и очищают статистику', () => {
    const storage = memoryStorage();
    expect(loadTheoryStats(storage)).toEqual(EMPTY_THEORY_STATS);
    saveTheoryStats({ linesDone: 2, correctMoves: 10, mistakes: 1 }, storage);
    expect(loadTheoryStats(storage)).toEqual({ linesDone: 2, correctMoves: 10, mistakes: 1 });
    clearTheoryStats(storage);
    expect(loadTheoryStats(storage)).toEqual(EMPTY_THEORY_STATS);
    expect(() => loadTheoryStats(null)).not.toThrow();
  });
});
