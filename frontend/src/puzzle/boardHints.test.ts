import { describe, expect, it } from 'vitest';
import { computeBlockerSquares } from './boardHints';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

describe('computeBlockerSquares', () => {
  it('слон f1 в начале партии упирается в свои пешки g2 и e2', () => {
    expect(computeBlockerSquares(START, 'f1')).toEqual(['g2', 'e2']);
  });

  it('ферзь d1 в начале партии: кольца на c1, e1, d2, c2, e2', () => {
    expect(new Set(computeBlockerSquares(START, 'd1'))).toEqual(new Set(['c1', 'e1', 'd2', 'c2', 'e2']));
  });

  it('чужая фигура на линии не считается кольцом — это взятие, его рисует chessground', () => {
    expect(computeBlockerSquares('4k3/8/8/8/p7/8/7K/R7 w - - 0 1', 'a1')).toEqual([]);
  });

  it('своя фигура за чужой не подсвечивается', () => {
    expect(computeBlockerSquares('4k3/8/8/P7/8/p7/7K/R7 w - - 0 1', 'a1')).toEqual([]);
  });

  it('своя фигура за пустыми полями по линии ладьи подсвечивается', () => {
    // белая ладья a1, пустые поля до a4, своя пешка a4
    expect(computeBlockerSquares('4k3/8/8/8/P7/8/7K/R7 w - - 0 1', 'a1')).toEqual(['a4']);
  });

  it('ладья светит по всем четырём направлениям и упирается в свои фигуры', () => {
    // белая ладья d4; свои пешки d6, f4, b4; чёрная пешка d2
    const fen = '7k/8/3P4/8/1P1R1P2/8/3p4/7K w - - 0 1';
    expect(new Set(computeBlockerSquares(fen, 'd4'))).toEqual(new Set(['d6', 'b4', 'f4']));
  });

  it('конь и пешка не дают колец', () => {
    expect(computeBlockerSquares(START, 'g1')).toEqual([]);
    expect(computeBlockerSquares(START, 'e2')).toEqual([]);
  });

  it('пустая клетка и отсутствующая фигура → пустой список', () => {
    expect(computeBlockerSquares(START, 'e4')).toEqual([]);
    expect(computeBlockerSquares(START, 'e5')).toEqual([]);
  });
});
