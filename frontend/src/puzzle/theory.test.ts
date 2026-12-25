import { describe, expect, it } from 'vitest';
import type { TheoryMove, TheoryOpening } from '../api';
import {
  formatShare,
  nextLineOf,
  nonBestMove,
  nonBestNotice,
  ourColorFor,
  parseUci,
  pickOpponentMove,
  resolveLine,
  sanLineSteps,
  sanSequence,
} from './theory';

function move(partial: Partial<TheoryMove> & { uci: string; san: string }): TheoryMove {
  return {
    games: 100,
    frequency: 0.5,
    weight: 0.5,
    score: 0.5,
    isBest: false,
    ...partial,
  };
}

describe('parseUci', () => {
  it('разбирает обычные ходы и превращения', () => {
    expect(parseUci('e2e4')).toEqual({ from: 'e2', to: 'e4' });
    expect(parseUci('e7e8q')).toEqual({ from: 'e7', to: 'e8', promotion: 'q' });
  });

  it('нормализует рокировку из формата Explorer «король на ладью»', () => {
    expect(parseUci('e1h1')).toEqual({ from: 'e1', to: 'g1' });
    expect(parseUci('e1a1')).toEqual({ from: 'e1', to: 'c1' });
    expect(parseUci('e8h8')).toEqual({ from: 'e8', to: 'g8' });
    expect(parseUci('e8a8')).toEqual({ from: 'e8', to: 'c8' });
    expect(parseUci('e1g1')).toEqual({ from: 'e1', to: 'g1' });
  });
});

describe('formatShare', () => {
  it('переводит долю в проценты и обрабатывает края', () => {
    expect(formatShare(0.42)).toBe('42%');
    expect(formatShare(0.1157)).toBe('12%');
    expect(formatShare(0.999)).toBe('100%');
    expect(formatShare(0.001)).toBe('<1%');
    expect(formatShare(0)).toBe('0%');
    expect(formatShare(Number.NaN)).toBe('0%');
  });
});

describe('pickOpponentMove', () => {
  const moves = [
    move({ uci: 'e7e6', san: 'e6', weight: 0.7 }),
    move({ uci: 'c7c5', san: 'c5', weight: 0.2 }),
    move({ uci: 'c7c6', san: 'c6', weight: 0.1 }),
  ];

  it('выбирает ход пропорционально весу', () => {
    expect(pickOpponentMove(moves, () => 0)?.uci).toBe('e7e6');
    expect(pickOpponentMove(moves, () => 0.69)?.uci).toBe('e7e6');
    expect(pickOpponentMove(moves, () => 0.71)?.uci).toBe('c7c5');
    expect(pickOpponentMove(moves, () => 0.91)?.uci).toBe('c7c6');
    expect(pickOpponentMove(moves, () => 0.9999)?.uci).toBe('c7c6');
  });

  it('без положительных весов выбирает равновероятно, пустой список → null', () => {
    const zero = moves.map((m) => ({ ...m, weight: 0 }));
    expect(pickOpponentMove(zero, () => 0)?.uci).toBe('e7e6');
    expect(pickOpponentMove(zero, () => 0.99)?.uci).toBe('c7c6');
    expect(pickOpponentMove([], () => 0.5)).toBeNull();
  });
});

describe('nonBestNotice', () => {
  const moves = [
    move({ uci: 'g1f3', san: 'Nf3', weight: 0.8, frequency: 0.42, isBest: true }),
    move({ uci: 'c1f4', san: 'Bf4', weight: 0.2, frequency: 0.1 }),
  ];

  it('для главного хода молчит, для остальных называет главный', () => {
    expect(nonBestNotice(moves[0], moves)).toBeNull();
    expect(nonBestNotice(moves[1], moves)).toBe('Ход по теории, но главный — Nf3 (42% партий).');
  });

  it('без явного isBest считает главным первый ход', () => {
    const fallback = moves.map((m) => ({ ...m, isBest: false }));
    expect(nonBestNotice(fallback[1], fallback)).toContain('Nf3');
  });
});

describe('nonBestMove', () => {
  const moves = [
    move({ uci: 'd2d4', san: 'd4', frequency: 0.6, isBest: true }),
    move({ uci: 'g1f3', san: 'Nf3', frequency: 0.3 }),
  ];

  it('возвращает главный ход для неглавного и null для главного', () => {
    expect(nonBestMove(moves[1], moves)?.san).toBe('d4');
    expect(nonBestMove(moves[0], moves)).toBeNull();
    expect(nonBestMove({ ...moves[1], isBest: true }, moves)).toBeNull();
  });
});

describe('sanLineSteps', () => {
  const start = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

  it('строит позиции от корня: шаг 0 — корень, дальше — после каждого хода', () => {
    const steps = sanLineSteps(start, ['d4', 'Nf6', 'Nf3']);
    expect(steps).toHaveLength(4);
    expect(steps[0]).toMatchObject({ fen: start, lastMove: null, san: null });
    expect(steps[1]).toMatchObject({ lastMove: ['d2', 'd4'], san: 'd4' });
    expect(steps[2]).toMatchObject({ lastMove: ['g8', 'f6'], san: 'Nf6' });
    expect(steps[3]).toMatchObject({ lastMove: ['g1', 'f3'], san: 'Nf3' });
    expect(steps[3].fen).not.toBe(start);
  });

  it('останавливается на неразбираемом ходе, не теряя уже построенные шаги', () => {
    const steps = sanLineSteps(start, ['e4', 'не-ход', 'e5']);
    expect(steps.map((s) => s.san)).toEqual([null, 'e4']);
  });
});

describe('resolveLine / nextLineOf', () => {
  const opening = {
    id: 'london',
    lines: [
      { id: 'main', title: 'Главная', moves: ['d2d4'], san: ['d4'] },
      { id: 'line1', title: 'Линия 1', moves: ['d2d4', 'g8f6'], san: ['d4', 'Nf6'] },
    ],
  } as TheoryOpening;

  it('находит линию по id, иначе первую', () => {
    expect(resolveLine(opening, 'line1')?.id).toBe('line1');
    expect(resolveLine(opening, 'нет такой')?.id).toBe('main');
    expect(resolveLine({ ...opening, lines: [] }, 'main')).toBeNull();
  });

  it('перебирает линии по кругу', () => {
    expect(nextLineOf(opening, 'main')?.id).toBe('line1');
    expect(nextLineOf(opening, 'line1')?.id).toBe('main');
    expect(nextLineOf(opening, 'неизвестно')?.id).toBe('main');
    expect(nextLineOf({ ...opening, lines: [] }, 'main')).toBeNull();
  });
});

describe('ourColorFor / sanSequence', () => {
  const info = {
    sources: ['masters'],
    builtAt: null,
    openings: [{ id: 'french', ourColor: 'black' }, { id: 'london', ourColor: 'white' }],
  } as unknown as Parameters<typeof ourColorFor>[1];

  it('берёт цвет из книги, а до загрузки — по id дебюта', () => {
    expect(ourColorFor('french', info)).toBe('black');
    expect(ourColorFor('london', info)).toBe('white');
    expect(ourColorFor('french', null)).toBe('black');
    expect(ourColorFor('london', null)).toBe('white');
  });

  it('переводит UCI-путь в SAN от корневой позиции', () => {
    const start = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
    expect(sanSequence(start, ['d2d4', 'g8f6', 'g1f3'])).toEqual(['d4', 'Nf6', 'Nf3']);
    expect(sanSequence(start, ['e2e4', 'e7e5', 'e4e5'])).toEqual(['e4', 'e5']);
  });
});
