export interface RatingRange {
  min: number;
  max: number;
}

export const MIN_RATING = 400;
export const MAX_RATING = 3300;
export const RATING_STEP = 50;
export const DEFAULT_RATING_RANGE: RatingRange = { min: 1300, max: 1899 };

function buildRatingOptions(): number[] {
  const values = new Set<number>();
  // Реальные рейтинги задач в базе начинаются с 600; ниже — гарантированно пустые выборки.
  for (let rating = 600; rating <= MAX_RATING; rating += RATING_STEP) {
    values.add(rating);
  }
  // Точные границы пресетов сложности (из config.py: 600–1299, 1300–1899, 1900–3299)
  for (const rating of [1299, 1899, 3299]) values.add(rating);
  return [...values].sort((a, b) => a - b);
}

export const RATING_OPTIONS: number[] = buildRatingOptions();

export function clampRatingValue(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_RATING_RANGE.min;
  return Math.min(MAX_RATING, Math.max(MIN_RATING, Math.round(value)));
}

/** Приводит диапазон к допустимым границам; если min > max — меняет местами. */
export function normalizeRatingRange(min: number, max: number): RatingRange {
  const a = clampRatingValue(min);
  const b = clampRatingValue(max);
  return a <= b ? { min: a, max: b } : { min: b, max: a };
}

export interface PresetBounds {
  id: string;
  min: number;
  max: number;
}

/** id пресета сложности, если диапазон в точности совпадает с его границами, иначе null. */
export function presetIdForRange(range: RatingRange, difficulties: PresetBounds[]): string | null {
  const found = difficulties.find((item) => item.min === range.min && item.max === range.max);
  return found ? found.id : null;
}
