import { describe, expect, it } from 'vitest';
import {
  EMPTY_STATS,
  clearStats,
  loadStats,
  parseStats,
  saveStats,
  type StorageLike,
} from './statsStorage';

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

describe('parseStats', () => {
  it('разбирает корректную статистику', () => {
    expect(parseStats('{"solved":5,"mistakes":2,"streak":3}')).toEqual({
      solved: 5,
      mistakes: 2,
      streak: 3,
    });
  });

  it('битые, отрицательные и нечисловые значения превращает в 0', () => {
    expect(parseStats(null)).toEqual(EMPTY_STATS);
    expect(parseStats('not json')).toEqual(EMPTY_STATS);
    expect(parseStats('{"solved":"7","mistakes":-3,"streak":null}')).toEqual(EMPTY_STATS);
    expect(parseStats('{"solved":2.9,"mistakes":1e999,"streak":-1}')).toEqual({
      solved: 2,
      mistakes: 0,
      streak: 0,
    });
  });
});

describe('loadStats / saveStats / clearStats', () => {
  it('сохраняют, читают и очищают статистику по ключу', () => {
    const storage = memoryStorage();
    expect(loadStats('stats.a', storage)).toEqual(EMPTY_STATS);

    saveStats('stats.a', { solved: 3, mistakes: 1, streak: 2 }, storage);
    expect(loadStats('stats.a', storage)).toEqual({ solved: 3, mistakes: 1, streak: 2 });
    // статистика другого раздела не затронута
    expect(loadStats('stats.b', storage)).toEqual(EMPTY_STATS);

    clearStats('stats.a', storage);
    expect(loadStats('stats.a', storage)).toEqual(EMPTY_STATS);
  });

  it('переживают недоступное хранилище', () => {
    expect(loadStats('stats.a', null)).toEqual(EMPTY_STATS);
    expect(() => saveStats('stats.a', EMPTY_STATS, null)).not.toThrow();
    expect(() => clearStats('stats.a', null)).not.toThrow();
  });
});
