import { describe, expect, it } from 'vitest';
import {
  CALIBRATION_TARGET,
  assessCalibration,
  buildDepthLine,
  formatSeconds,
  percent,
  type TrainingStats,
} from './trainingStats';

function stats(partial: Partial<TrainingStats> = {}): TrainingStats {
  return {
    freshAttempts: 0,
    freshSolved: 0,
    repeatAttempts: 0,
    repeatSolved: 0,
    depthMedians: [],
    ...partial,
  };
}

describe('training stats (процессные метрики)', () => {
  it('цель калибровки — 75–85% успешных свежих задач', () => {
    expect(CALIBRATION_TARGET).toEqual({ min: 75, max: 85 });
  });

  it('percent считает долю и не делит на ноль', () => {
    expect(percent(3, 4)).toBe(75);
    expect(percent(0, 0)).toBeNull();
    expect(percent(2, 3)).toBe(67);
  });

  it('оценка калибровки: ниже 75% — слишком трудно, выше 85% — слишком легко', () => {
    expect(assessCalibration(null).tone).toBe('unknown');
    const low = assessCalibration(60);
    expect(low.tone).toBe('low');
    expect(low.hint).toContain('75–85');
    expect(assessCalibration(75).tone).toBe('ok');
    expect(assessCalibration(85).tone).toBe('ok');
    const high = assessCalibration(95);
    expect(high.tone).toBe('high');
    expect(high.hint).toContain('Сложность можно повысить');
  });

  it('строка медиан по глубине: секунды, только непустые глубины, по возрастанию', () => {
    expect(buildDepthLine(stats().depthMedians)).toBe('');
    const line = buildDepthLine([
      { moves: 2, attempts: 4, medianMs: 15_000 },
      { moves: 1, attempts: 3, medianMs: 6_000 },
    ]);
    expect(line).toBe('1 ход — 6 с · 2 хода — 15 с');
  });

  it('formatSeconds округляет до секунд и показывает прочерк для пустого значения', () => {
    expect(formatSeconds(6_000)).toBe('6 с');
    expect(formatSeconds(7_400)).toBe('7 с');
    expect(formatSeconds(null)).toBe('—');
  });

  it('калибровка не строится, пока нет свежих попыток', () => {
    expect(assessCalibration(null)).toEqual({ tone: 'unknown', hint: '' });
    expect(assessCalibration(80)).toEqual({
      tone: 'ok',
      hint: 'Свежие задачи: 80% — в целевом коридоре 75–85%.',
    });
  });
});
