import { describe, expect, it } from 'vitest';
import { formatAverageTime, formatSolveTime } from './time';

describe('formatSolveTime', () => {
  it('форматирует секунды и минуты как m:ss', () => {
    expect(formatSolveTime(0)).toBe('0:00');
    expect(formatSolveTime(7000)).toBe('0:07');
    expect(formatSolveTime(59_999)).toBe('0:59');
    expect(formatSolveTime(60_000)).toBe('1:00');
    expect(formatSolveTime(83_400)).toBe('1:23');
    expect(formatSolveTime(125_000)).toBe('2:05');
  });

  it('отрицательные и некорректные значения превращает в 0:00', () => {
    expect(formatSolveTime(-5000)).toBe('0:00');
    expect(formatSolveTime(Number.NaN)).toBe('0:00');
    expect(formatSolveTime(Number.POSITIVE_INFINITY)).toBe('0:00');
  });

  it('formatAverageTime показывает прочерк без данных', () => {
    expect(formatAverageTime(null)).toBe('—');
    expect(formatAverageTime(12_300)).toBe('0:12');
  });
});
