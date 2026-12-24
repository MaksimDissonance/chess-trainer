import { Chess } from 'chess.js';

type Direction = readonly [number, number];

const SLIDER_DIRECTIONS: Record<string, readonly Direction[]> = {
  b: [
    [1, 1],
    [1, -1],
    [-1, 1],
    [-1, -1],
  ],
  r: [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ],
  q: [
    [1, 1],
    [1, -1],
    [-1, 1],
    [-1, -1],
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ],
};

/**
 * Клетки со своими фигурами, в которые упирается выбранная дальнобойная фигура
 * (слон, ладья, ферзь). На них, как на chess.com, рисуется серое кольцо.
 * Чужие фигуры на линии сюда не входят — их подсвечивает сам chessground (взятие).
 */
export function computeBlockerSquares(fen: string, from: string): string[] {
  const chess = new Chess(fen);
  const rows = chess.board();
  const file = from.charCodeAt(0) - 97;
  const rankIndex = 8 - Number(from[1]);
  const piece = rows[rankIndex]?.[file];
  if (!piece) return [];

  const directions = SLIDER_DIRECTIONS[piece.type];
  if (!directions) return [];

  const blockers: string[] = [];
  for (const [df, dr] of directions) {
    let f = file + df;
    let r = rankIndex + dr;
    while (f >= 0 && f < 8 && r >= 0 && r < 8) {
      const target = rows[r][f];
      if (target) {
        if (target.color === piece.color) blockers.push(target.square);
        break;
      }
      f += df;
      r += dr;
    }
  }
  return blockers;
}
