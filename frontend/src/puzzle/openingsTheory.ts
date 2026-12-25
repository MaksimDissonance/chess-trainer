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
  /** Позиция до первого хода варианта (после подразумеваемого начала дебюта). */
  baseFen: string;
  baseLastMove: [string, string] | null;
  /** Примечание после тире: «вариант Вейнваля (C15)», ««отравленная пешка» (C18)». */
  note: string;
}

export interface TheoryVariantStep {
  fen: string;
  lastMove: [string, string] | null;
  /** Ключ активного хода «строка-ход» (null для исходной позиции варианта). */
  activeKey: string | null;
  san: string | null;
}

/** Выбранный вариант теории и текущий шаг в нём. */
export interface TheoryPreview {
  openingId: string;
  lineIndex: number;
  /** 0 — позиция до первого хода варианта, 1…moves.length — после хода с этим номером. */
  step: number;
  /** Подпись варианта: примечание после тире или «вариант N». */
  title: string;
  steps: TheoryVariantStep[];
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
  let baseLastMove: [string, string] | null = null;
  for (const san of IMPLIED_PREFIX[openingId] ?? []) {
    const applied = board.move(san);
    baseLastMove = [applied.from, applied.to];
  }
  const baseFen = board.fen();
  const tokens: TheoryToken[] = [];
  const moves: TheoryMoveToken[] = [];
  // Примечание после тире («— вариант …») оставляем отдельной подписью варианта.
  const dashMatch = /\s+—\s+/.exec(line);
  const movesPart = dashMatch ? line.slice(0, dashMatch.index) : line;
  const note = dashMatch ? line.slice(dashMatch.index + dashMatch[0].length).trim() : '';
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
  return { tokens, moves, baseFen, baseLastMove, note };
}

/** Собирает состояние просмотра варианта для шага step (0 — до первого хода). */
export function theoryPreviewAt(
  openingId: string,
  lineIndex: number,
  parsed: ParsedTheoryLine,
  step: number,
): TheoryPreview {
  const steps: TheoryVariantStep[] = [
    {
      fen: parsed.baseFen,
      lastMove: parsed.baseLastMove,
      activeKey: null,
      san: null,
    },
    ...parsed.moves.map((move, moveIndex) => ({
      fen: move.fenAfter,
      lastMove: move.lastMove,
      activeKey: `${lineIndex}-${moveIndex}`,
      san: move.san,
    })),
  ];
  const clamped = Math.max(0, Math.min(steps.length - 1, step));
  return {
    openingId,
    lineIndex,
    step: clamped,
    title: parsed.note || `вариант ${lineIndex + 1}`,
    steps,
  };
}

/** Текущий шаг выбранного варианта теории. */
export function theoryPreviewStep(preview: TheoryPreview): TheoryVariantStep {
  return preview.steps[preview.step] ?? preview.steps[0];
}
