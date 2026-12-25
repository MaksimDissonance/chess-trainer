import { Chess } from 'chess.js';
import { describe, expect, it } from 'vitest';
import { theoryHistoryLength, theoryHistoryPosition } from './theoryReview';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

describe('theoryHistoryLength', () => {
  it('считает сыгранные ходы пути, а в фазе wrong — ещё и ошибочный ход', () => {
    expect(theoryHistoryLength({ phase: 'our-turn', path: [] })).toBe(0);
    expect(theoryHistoryLength({ phase: 'our-turn', path: ['d2d4', 'g8f6'] })).toBe(2);
    expect(theoryHistoryLength({ phase: 'wrong', path: ['d2d4'] })).toBe(2);
    expect(theoryHistoryLength({ phase: 'done', path: ['d2d4', 'g8f6'] })).toBe(2);
  });
});

describe('theoryHistoryPosition', () => {
  const afterD4 = (() => {
    const chess = new Chess(START);
    chess.move('d4');
    return chess.fen();
  })();

  it('отматывает путь от корня до выбранного хода', () => {
    const chess = new Chess(START);
    chess.move('d4');
    chess.move('Nf6');
    chess.move('Nf3');
    const run = {
      phase: 'our-turn',
      path: ['d2d4', 'g8f6', 'g1f3'],
      fen: chess.fen(),
      lastMove: ['g1', 'f3'] as [string, string],
      wrongSquares: null,
    };
    expect(theoryHistoryLength(run)).toBe(3);
    const root = theoryHistoryPosition(START, run, 0);
    expect(root).toEqual({ fen: START, lastMove: null, wrongSquares: null });

    const afterOne = theoryHistoryPosition(START, run, 1);
    expect(afterOne.fen).toBe(afterD4);
    expect(afterOne.lastMove).toEqual(['d2', 'd4']);
    expect(afterOne.wrongSquares).toBeNull();

    const afterTwo = theoryHistoryPosition(START, run, 2);
    expect(new Chess(afterTwo.fen).get('f6')?.color).toBe('b');
    expect(new Chess(afterTwo.fen).get('f3')).toBeUndefined();
    expect(afterTwo.lastMove).toEqual(['g8', 'f6']);

    const live = theoryHistoryPosition(START, run, 3);
    expect(live).toEqual({ fen: run.fen, lastMove: run.lastMove, wrongSquares: null });
    // Индекс за пределами истории прижимается к краям.
    expect(theoryHistoryPosition(START, run, 99).fen).toBe(run.fen);
    expect(theoryHistoryPosition(START, run, -5).fen).toBe(START);
  });

  it('в фазе wrong последний элемент — позиция после ошибки с её подсветкой', () => {
    const chess = new Chess(afterD4);
    chess.move('e5');
    const run = {
      phase: 'wrong',
      path: ['d2d4'],
      fen: chess.fen(),
      lastMove: null,
      wrongSquares: ['e7', 'e5'] as [string, string],
    };
    expect(theoryHistoryLength(run)).toBe(2);
    const live = theoryHistoryPosition(START, run, 2);
    expect(live).toEqual({ fen: run.fen, lastMove: null, wrongSquares: ['e7', 'e5'] });

    const beforeWrong = theoryHistoryPosition(START, run, 1);
    expect(beforeWrong.fen).toBe(afterD4);
    expect(beforeWrong.lastMove).toEqual(['d2', 'd4']);
    expect(beforeWrong.wrongSquares).toBeNull();

    const root = theoryHistoryPosition(START, run, 0);
    expect(root.fen).toBe(START);
    expect(root.wrongSquares).toBeNull();
  });
});
