import { describe, expect, it } from 'vitest';
import { clampWin, formatEvalBarScore, formatEvalDescription, formatEvalScore } from './eval';

describe('formatEvalScore', () => {
  it('форматирует сантипешки в пешки со знаком и нулём', () => {
    expect(formatEvalScore({ cp: 40, mate: null, win: 55 })).toBe('+0.4');
    expect(formatEvalScore({ cp: -120, mate: null, win: 30 })).toBe('−1.2');
    expect(formatEvalScore({ cp: 0, mate: null, win: 50 })).toBe('0.0');
    expect(formatEvalScore({ cp: 5, mate: null, win: 51 })).toBe('+0.05');
    expect(formatEvalScore({ cp: 1234, mate: null, win: 92 })).toBe('+12.3');
  });

  it('форматирует мат и уже завершённую партию', () => {
    expect(formatEvalScore({ cp: null, mate: 3, win: 100 })).toBe('#3');
    expect(formatEvalScore({ cp: null, mate: -2, win: 0 })).toBe('−#2');
    expect(formatEvalScore({ cp: null, mate: 0, win: 100 })).toBe('1-0');
    expect(formatEvalScore({ cp: null, mate: 0, win: 0 })).toBe('0-1');
  });
});

describe('formatEvalBarScore', () => {
  it('показывает положительную оценку без плюса, как в chess.com', () => {
    expect(formatEvalBarScore({ cp: 90, mate: null, win: 63 })).toBe('0.9');
    expect(formatEvalBarScore({ cp: 40, mate: null, win: 55 })).toBe('0.4');
    expect(formatEvalBarScore({ cp: -120, mate: null, win: 30 })).toBe('−1.2');
    expect(formatEvalBarScore({ cp: 0, mate: null, win: 50 })).toBe('0.0');
    expect(formatEvalBarScore({ cp: 5, mate: null, win: 51 })).toBe('0.05');
    expect(formatEvalBarScore({ cp: null, mate: 3, win: 100 })).toBe('#3');
    expect(formatEvalBarScore({ cp: null, mate: -2, win: 0 })).toBe('−#2');
    expect(formatEvalBarScore({ cp: null, mate: 0, win: 100 })).toBe('1-0');
    expect(formatEvalBarScore({ cp: null, mate: 0, win: 0 })).toBe('0-1');
  });
});

describe('formatEvalDescription', () => {
  it('описывает оценку, мат и ничью для aria-label', () => {
    expect(formatEvalDescription({ cp: 40, mate: null, win: 55.4 })).toBe('Оценка: +0.4, белые 55%');
    expect(formatEvalDescription({ cp: null, mate: 3, win: 100 })).toBe('Мат за белых через 3');
    expect(formatEvalDescription({ cp: null, mate: -2, win: 0 })).toBe('Мат за чёрных через 2');
    expect(formatEvalDescription({ cp: null, mate: 0, win: 100 })).toBe('Мат: 1-0 (победа белых)');
    expect(formatEvalDescription({ cp: 0, mate: null, win: 50 })).toBe('Оценка: 0.0, белые 50%');
  });

  it('clampWin ограничивает 0..100 и NaN', () => {
    expect(clampWin(-10)).toBe(0);
    expect(clampWin(130)).toBe(100);
    expect(clampWin(Number.NaN)).toBe(50);
  });
});
