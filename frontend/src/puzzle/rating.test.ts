import { describe, expect, it } from 'vitest';
import {
  DEFAULT_RATING_RANGE,
  MAX_RATING,
  MIN_RATING,
  RATING_OPTIONS,
  clampRatingValue,
  normalizeRatingRange,
  presetIdForRange,
} from './rating';

const DIFFICULTIES = [
  { id: 'easy', min: 600, max: 1299 },
  { id: 'medium', min: 1300, max: 1899 },
  { id: 'hard', min: 1900, max: 3299 },
];

describe('RATING_OPTIONS', () => {
  it('содержит границы, шаг 50 и точные границы пресетов, отсортирован без повторов', () => {
    expect(RATING_OPTIONS[0]).toBe(MIN_RATING);
    expect(RATING_OPTIONS.at(-1)).toBe(MAX_RATING);
    expect(RATING_OPTIONS).toContain(600);
    expect(RATING_OPTIONS).toContain(650);
    expect(RATING_OPTIONS).toContain(1299);
    expect(RATING_OPTIONS).toContain(1899);
    expect(RATING_OPTIONS).toContain(3299);
    expect(new Set(RATING_OPTIONS).size).toBe(RATING_OPTIONS.length);
    const sorted = [...RATING_OPTIONS].sort((a, b) => a - b);
    expect(RATING_OPTIONS).toEqual(sorted);
  });
});

describe('clampRatingValue', () => {
  it('ограничивает значение диапазоном 400–3300 и округляет', () => {
    expect(clampRatingValue(100)).toBe(MIN_RATING);
    expect(clampRatingValue(5000)).toBe(MAX_RATING);
    expect(clampRatingValue(1450.4)).toBe(1450);
    expect(clampRatingValue(Number.NaN)).toBe(DEFAULT_RATING_RANGE.min);
  });
});

describe('normalizeRatingRange', () => {
  it('ограничивает края и меняет местами перевёрнутый диапазон', () => {
    expect(normalizeRatingRange(300, 5000)).toEqual({ min: MIN_RATING, max: MAX_RATING });
    expect(normalizeRatingRange(1600, 1400)).toEqual({ min: 1400, max: 1600 });
    expect(normalizeRatingRange(1500, 1500)).toEqual({ min: 1500, max: 1500 });
  });
});

describe('presetIdForRange', () => {
  it('узнаёт пресеты сложности по точным границам', () => {
    expect(presetIdForRange({ min: 600, max: 1299 }, DIFFICULTIES)).toBe('easy');
    expect(presetIdForRange({ min: 1300, max: 1899 }, DIFFICULTIES)).toBe('medium');
    expect(presetIdForRange({ min: 1900, max: 3299 }, DIFFICULTIES)).toBe('hard');
  });

  it('для произвольного диапазона возвращает null', () => {
    expect(presetIdForRange({ min: 1300, max: 1900 }, DIFFICULTIES)).toBeNull();
    expect(presetIdForRange({ min: 1500, max: 1500 }, DIFFICULTIES)).toBeNull();
  });
});
