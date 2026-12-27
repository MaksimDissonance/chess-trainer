import type { CoachAnswer } from '../api';
import type { GamePvPreview } from './games';
import { sanLineSteps } from './theory';

const VERDICT_LABELS: Record<string, string> = {
  best: 'Лучший ход',
  acceptable: 'Допустимый ход',
  inaccuracy: 'Неточность',
  mistake: 'Ошибка',
  blunder: 'Зевок',
};

export function verdictLabel(verdict: string): string {
  return VERDICT_LABELS[verdict] ?? verdict;
}

/** Потеря шансов в процентных пунктах: «12.3 п.п.». */
export function formatCoachLoss(loss: number): string {
  if (!Number.isFinite(loss)) return '—';
  return `${loss.toFixed(1)} п.п.`;
}

export interface CoachCandidateChip {
  /** UCI-ход, который отправляется учителю. */
  value: string;
  /** SAN для показа на чипе. */
  label: string;
  /** Короткая подпись-роль хода. */
  hint: string;
}

/** Чипы ходов для быстрых вопросов «а если …?»: лучший, сыгранный, допустимые, цель. */
export function buildCandidateChips(answer: CoachAnswer): CoachCandidateChip[] {
  const chips: CoachCandidateChip[] = [];
  const seen = new Set<string>();
  const add = (uci: string | null | undefined, label: string | null | undefined, hint: string) => {
    if (!uci || seen.has(uci)) return;
    seen.add(uci);
    chips.push({ value: uci, label: label || uci, hint });
  };
  add(answer.best.uci, answer.best.san, 'лучший ход');
  if (answer.position.playedUci) {
    add(answer.position.playedUci, answer.position.playedSan, 'сыгранный ход');
  }
  for (const alt of answer.alternatives) {
    if (alt.accepted) add(alt.uci, alt.san, 'допустимый ход');
  }
  if (answer.target) {
    add(answer.target.uci, answer.target.san, verdictLabel(answer.target.verdict).toLowerCase());
  }
  return chips;
}

/** Шаги варианта от FEN для кликабельной линии учителя (шаг 0 — исходная позиция). */
export function buildSanPreview(
  fen: string,
  sanLine: string[],
  moveIndex: number,
  title = 'Вариант Stockfish',
): GamePvPreview | null {
  const steps = sanLineSteps(fen, sanLine);
  if (steps.length < 2) return null;
  const max = steps.length - 1;
  const step = Math.max(1, Math.min(max, moveIndex + 1));
  const keys: (string | null)[] = [
    null,
    ...sanLine.slice(0, steps.length - 1).map((_, index) => `pv-${index}`),
  ];
  return { title, steps, keys, step };
}

export type CoachTextMode = 'title' | 'paragraph' | 'fact';

export interface CoachMoveTarget {
  /** FEN, от которого показывать линию. */
  fen: string;
  /** SAN-линия, в которой находится ход. */
  line: string[];
  /** Индекс хода в line (0-based). */
  moveIndex: number;
  /** К какой линии относится ход (для подсветки в SolutionLine). */
  lineKind: 'best' | 'refutation' | null;
}

export interface CoachTextSegment {
  text: string;
  /** Если задано — это кликабельное название хода. */
  move?: CoachMoveTarget;
}

// SAN-ход: рокировка, ход фигурой, взятие/ход пешки, превращение, шах/мат.
const SAN_TOKEN_RE =
  /(?<![A-Za-z0-9])(?:O-O(?:-O)?[+#]?|[KQRBN][a-h]?[1-8]?x?[a-h][1-8](?:=[QRBN])?[+#]?|[a-h]x?[a-h][1-8](?:=[QRBN])?[+#]?|[a-h][1-8](?:=[QRBN])?[+#]?)(?![A-Za-z0-9])/g;

/**
 * Разбивает текст учителя на обычные куски и кликабельные ходы. Ходы берутся
 * из фактов ответа (лучший вариант, опровержение, альтернативы, сыгранный ход),
 * поэтому случайные слова и числа кнопками не становятся. Клик по ходу
 * показывает позицию после него в соответствующей линии варианта.
 */
export function buildCoachTextSegments(
  answer: CoachAnswer,
  text: string,
  mode: CoachTextMode = 'paragraph',
): CoachTextSegment[] {
  const fenBefore = answer.position.fenBefore;
  const lines: { kind: 'best' | 'refutation'; fen: string; moves: string[] }[] = [];
  if (answer.best.pvSan.length > 0) {
    lines.push({ kind: 'best', fen: fenBefore, moves: answer.best.pvSan });
  }
  if (answer.refutation && answer.refutation.pvSan.length > 0) {
    lines.push({
      kind: 'refutation',
      fen: fenBefore,
      moves: answer.refutation.pvSan,
    });
  }

  const singleMoves = new Set<string>();
  const addSingle = (san: string | null | undefined) => {
    if (san) singleMoves.add(san);
  };
  addSingle(answer.position.playedSan);
  addSingle(answer.best.san);
  addSingle(answer.target?.san);
  for (const alt of answer.alternatives) addSingle(alt.san);

  const allowed = new Set<string>(singleMoves);
  for (const line of lines) {
    for (const san of line.moves) allowed.add(san);
  }
  addSingle(answer.refutation?.san);

  const preferSingle =
    mode === 'title' ||
    /допустим/i.test(text) ||
    (mode === 'fact' && /^\s*\S+\s*$/.test(text));
  const preferRefutation = /опроверж|соперник отвечает/i.test(text);
  const orderedLines = preferRefutation
    ? [...lines].sort((a, b) => (a.kind === 'refutation' ? -1 : b.kind === 'refutation' ? 1 : 0))
    : lines;

  const segments: CoachTextSegment[] = [];
  const pushText = (chunk: string) => {
    if (chunk) segments.push({ text: chunk });
  };
  let lastEnd = 0;
  let activeLine: (typeof lines)[number] | null = null;
  let lastMoveIndex = -1;
  SAN_TOKEN_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = SAN_TOKEN_RE.exec(text)) !== null) {
    const token = match[0];
    if (!allowed.has(token)) continue;
    let move: CoachMoveTarget | null = null;

    if (preferSingle && singleMoves.has(token)) {
      move = { fen: fenBefore, line: [token], moveIndex: 0, lineKind: null };
      activeLine = null;
      lastMoveIndex = -1;
    }
    if (!move && activeLine) {
      let index = activeLine.moves.indexOf(token, lastMoveIndex + 1);
      if (index === -1) index = activeLine.moves.indexOf(token);
      if (index !== -1) {
        move = {
          fen: activeLine.fen,
          line: activeLine.moves,
          moveIndex: index,
          lineKind: activeLine.kind,
        };
        lastMoveIndex = index;
      }
    }
    if (!move) {
      for (const line of orderedLines) {
        if (line === activeLine) continue;
        const index = line.moves.indexOf(token);
        if (index !== -1) {
          move = { fen: line.fen, line: line.moves, moveIndex: index, lineKind: line.kind };
          activeLine = line;
          lastMoveIndex = index;
          break;
        }
      }
    }
    if (!move && singleMoves.has(token)) {
      move = { fen: fenBefore, line: [token], moveIndex: 0, lineKind: null };
      activeLine = null;
      lastMoveIndex = -1;
    }
    if (!move) continue;
    pushText(text.slice(lastEnd, match.index));
    segments.push({ text: token, move });
    lastEnd = match.index + token.length;
  }
  pushText(text.slice(lastEnd));
  return segments;
}
