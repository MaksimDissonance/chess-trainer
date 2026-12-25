import { Chess } from 'chess.js';
import { parseUci } from './theory';

export interface TheoryHistoryInput {
  phase: string;
  path: string[];
  fen: string;
  lastMove: [string, string] | null;
  wrongSquares: [string, string] | null;
}

export interface TheoryHistoryView {
  fen: string;
  lastMove: [string, string] | null;
  wrongSquares: [string, string] | null;
}

/** Длина истории ходов попытки в тренажёре теории (ошибочный ход в фазе wrong — тоже ход). */
export function theoryHistoryLength(run: Pick<TheoryHistoryInput, 'phase' | 'path'>): number {
  return run.phase === 'wrong' ? run.path.length + 1 : run.path.length;
}

/**
 * Позиция истории попытки теории: index от 0 (корень дебюта) до theoryHistoryLength
 * (текущая позиция; в фазе wrong последний элемент — позиция после ошибочного хода).
 */
export function theoryHistoryPosition(
  rootFen: string,
  run: TheoryHistoryInput,
  index: number,
): TheoryHistoryView {
  const total = theoryHistoryLength(run);
  const k = Math.max(0, Math.min(total, index));
  if (k >= total) {
    return {
      fen: run.fen,
      lastMove: run.lastMove,
      wrongSquares: run.phase === 'wrong' ? run.wrongSquares : null,
    };
  }
  const chess = new Chess(rootFen);
  let lastMove: [string, string] | null = null;
  for (const uci of run.path.slice(0, k)) {
    const played = chess.move(parseUci(uci));
    lastMove = [played.from, played.to];
  }
  return { fen: chess.fen(), lastMove, wrongSquares: null };
}
