import { describe, expect, it } from 'vitest';
import {
  TIME_LIMIT_CHOICES,
  formatTimeLimitLabel,
  parseSolutionMoves,
  parseTimeLimitSec,
} from './solveOptions';

describe('solve options', () => {
  it('число ходов в решении: только 1..5 или «любое»', () => {
    expect(parseSolutionMoves(null)).toBeNull();
    expect(parseSolutionMoves('')).toBeNull();
    expect(parseSolutionMoves('1')).toBe(1);
    expect(parseSolutionMoves('5')).toBe(5);
    expect(parseSolutionMoves('0')).toBeNull();
    expect(parseSolutionMoves('6')).toBeNull();
    expect(parseSolutionMoves('abc')).toBeNull();
  });

  it('лимит времени: только из списка допустимых значений или без лимита', () => {
    expect(parseTimeLimitSec(null)).toBeNull();
    expect(parseTimeLimitSec('')).toBeNull();
    expect(parseTimeLimitSec('15')).toBe(15);
    expect(parseTimeLimitSec('60')).toBe(60);
    expect(parseTimeLimitSec('180')).toBe(180);
    expect(parseTimeLimitSec('7')).toBeNull();
    expect(parseTimeLimitSec('999')).toBeNull();
  });

  it('подписи лимитов времени заданы и уникальны', () => {
    expect(TIME_LIMIT_CHOICES[0]).toEqual({ value: null, label: 'Без лимита' });
    expect(TIME_LIMIT_CHOICES.map((item) => item.value)).toEqual([null, 15, 30, 60, 120, 180]);
    expect(formatTimeLimitLabel(null)).toBe('без лимита');
    expect(formatTimeLimitLabel(15)).toBe('15 с');
    expect(formatTimeLimitLabel(60)).toBe('1 мин');
  });
});
