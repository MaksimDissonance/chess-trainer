import { Chess } from 'chess.js';

export interface TheoryMoveToken {
  kind: 'move';
  /** Номер хода, если в тексте был префикс вида «3.Nc3». */
  moveNumber: number | null;
  san: string;
  /** Позиция после этого хода (FEN) для показа на доске. */
  fenAfter: string;
  lastMove: [string, string];
}

export interface TheoryTextToken {
  kind: 'text';
  text: string;
}

export type TheoryToken = TheoryMoveToken | TheoryTextToken;

export interface ParsedTheoryLine {
  tokens: TheoryToken[];
  /** Ходы строки по порядку (индекс используется для ключа активного хода). */
  moves: TheoryMoveToken[];
}

/** Позиция на доске после клика по ходу теории (показывается вместо задачи). */
export interface TheoryPreview {
  fen: string;
  lastMove: [string, string];
  san: string;
  /** Ключ «номер строки-номер хода в строке» для подсветки активного хода. */
  activeKey: string;
}

// Строки французской защиты в теории начинаются с 3-го хода:
// 1.e4 e6 2.d4 d5 подразумеваются. Лондонские строки начинаются с 1.d4.
const IMPLIED_PREFIX: Record<string, string[]> = {
  french: ['e4', 'e6', 'd4', 'd5'],
  london: [],
};

/**
 * Разбирает строку теории вида «3.Nc3 Bb4 — вариант Вейнваля (C15)» на токены:
 * ходы (SAN + FEN после хода) становятся кликабельными кнопками, остальное — текстом.
 * Нераспознанные токены остаются обычным текстом.
 */
export function parseOpeningTheoryLine(openingId: string, line: string): ParsedTheoryLine {
  const board = new Chess();
  for (const san of IMPLIED_PREFIX[openingId] ?? []) {
    board.move(san);
  }
  const tokens: TheoryToken[] = [];
  const moves: TheoryMoveToken[] = [];
  // Примечание после тире («— вариант …») оставляем текстом.
  const dashMatch = line.match(/^(.*?)(\s+—\s+.*)$/);
  const movesPart = dashMatch ? dashMatch[1] : line;
  const notePart = dashMatch ? dashMatch[2] : '';
  for (const raw of movesPart.split(/\s+/)) {
    if (!raw) continue;
    const numbered = raw.match(/^(\d+)\.(.+)$/);
    const moveNumber = numbered ? Number(numbered[1]) : null;
    const san = numbered ? numbered[2] : raw;
    let applied: ReturnType<Chess['move']> | null = null;
    try {
      applied = board.move(san);
    } catch {
      applied = null;
    }
    if (applied) {
      const token: TheoryMoveToken = {
        kind: 'move',
        moveNumber,
        san,
        fenAfter: board.fen(),
        lastMove: [applied.from, applied.to],
      };
      tokens.push(token);
      moves.push(token);
    } else {
      tokens.push({ kind: 'text', text: raw });
    }
  }
  if (notePart) tokens.push({ kind: 'text', text: notePart });
  return { tokens, moves };
}
