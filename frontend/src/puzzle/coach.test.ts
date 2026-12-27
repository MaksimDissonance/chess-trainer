import { describe, expect, it } from 'vitest';
import type { CoachAnswer } from '../api';
import {
  buildCandidateChips,
  buildSanPreview,
  formatCoachLoss,
  verdictLabel,
} from './coach';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

function answer(partial: Partial<CoachAnswer> = {}): CoachAnswer {
  return {
    meta: {
      source: 'deterministic',
      model: null,
      cached: false,
      engine: 'Stockfish',
      movetimeMs: 500,
      multipv: 3,
      depth: 12,
    },
    position: {
      fenBefore: START,
      fenAfter: START,
      ply: 0,
      moveNumber: 1,
      mover: 'white',
      playedUci: 'f2f3',
      playedSan: 'f3',
    },
    target: {
      uci: 'g1f3',
      san: 'Nf3',
      verdict: 'inaccuracy',
      loss: 10.9,
      winForMoverBefore: 51.8,
      winForMoverAfter: 40.9,
      classification: 'inaccuracy',
    },
    best: {
      uci: 'e2e4',
      san: 'e4',
      rank: 1,
      winForMover: 51.8,
      pvSan: ['e4', 'e5', 'Nf3'],
    },
    refutation: null,
    alternatives: [
      { uci: 'e2e4', san: 'e4', winForMover: 51.8, loss: 0, accepted: true, pvSan: [] },
      { uci: 'd2d4', san: 'd4', winForMover: 48.2, loss: 3.6, accepted: true, pvSan: [] },
      { uci: 'g1f3', san: 'Nf3', winForMover: 40.9, loss: 10.9, accepted: false, pvSan: [] },
    ],
    answer: { title: 'Ход Nf3 — неточность', paragraphs: [], facts: [] },
    llmComment: null,
    suggestedQuestions: [],
    ...partial,
  };
}

describe('coach helpers', () => {
  it('переводит вердикт хода в русскую подпись', () => {
    expect(verdictLabel('best')).toBe('Лучший ход');
    expect(verdictLabel('acceptable')).toBe('Допустимый ход');
    expect(verdictLabel('inaccuracy')).toBe('Неточность');
    expect(verdictLabel('mistake')).toBe('Ошибка');
    expect(verdictLabel('blunder')).toBe('Зевок');
    expect(verdictLabel('unknown')).toBe('unknown');
  });

  it('форматирует потерю шансов в п.п.', () => {
    expect(formatCoachLoss(12.34)).toBe('12.3 п.п.');
    expect(formatCoachLoss(0)).toBe('0.0 п.п.');
    expect(formatCoachLoss(Number.NaN)).toBe('—');
  });

  it('собирает чипы кандидатов без дублей: лучший, сыгранный, допустимые, цель', () => {
    const chips = buildCandidateChips(answer());
    expect(chips.map((item) => item.value)).toEqual(['e2e4', 'f2f3', 'd2d4', 'g1f3']);
    expect(chips[0]).toMatchObject({ label: 'e4', hint: 'лучший ход' });
    expect(chips[1]).toMatchObject({ label: 'f3', hint: 'сыгранный ход' });
    expect(chips[2]).toMatchObject({ label: 'd4', hint: 'допустимый ход' });
    expect(chips[3]).toMatchObject({ label: 'Nf3', hint: 'неточность' });
  });

  it('не дублирует цель, если она уже есть среди кандидатов', () => {
    const chips = buildCandidateChips(
      answer({
        target: {
          uci: 'e2e4',
          san: 'e4',
          verdict: 'best',
          loss: 0,
          winForMoverBefore: 51.8,
          winForMoverAfter: 51.8,
          classification: null,
        },
      }),
    );
    expect(chips.map((item) => item.value)).toEqual(['e2e4', 'f2f3', 'd2d4']);
  });

  it('строит превью варианта по SAN-линии с выбранным шагом', () => {
    const preview = buildSanPreview(START, ['e4', 'e5', 'Nf3'], 1);
    expect(preview).not.toBeNull();
    expect(preview?.steps.length).toBe(4);
    expect(preview?.step).toBe(2);
    expect(preview?.title).toBe('Вариант Stockfish');
    expect(preview?.keys).toEqual([null, 'pv-0', 'pv-1', 'pv-2']);
    expect(preview?.steps[2].san).toBe('e5');
    // некорректная линия не даёт превью
    expect(buildSanPreview(START, ['e4', 'неход'], 0)).not.toBeNull();
    expect(buildSanPreview(START, ['неход'], 0)).toBeNull();
  });

  it('обрезает шаг превью по границам линии', () => {
    const preview = buildSanPreview(START, ['e4', 'e5'], 99);
    expect(preview?.step).toBe(2);
    expect(buildSanPreview(START, ['e4', 'e5'], 0)?.step).toBe(1);
  });
});
