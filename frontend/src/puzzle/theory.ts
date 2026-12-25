import { Chess } from 'chess.js';
import type { PlayerColor, TheoryInfo, TheoryLine, TheoryMove, TheoryOpening } from '../api';
import type { PromoPiece } from './session';

export interface ParsedUci {
  from: string;
  to: string;
  promotion?: PromoPiece;
}

// Lichess Explorer может отдавать рокировку как «король берёт свою ладью»
// (e1h1/e1a1/e8h8/e8a8); chess.js понимает только стандартную запись.
const CASTLING_ALIASES: Record<string, string> = {
  e1h1: 'e1g1',
  e1a1: 'e1c1',
  e8h8: 'e8g8',
  e8a8: 'e8c8',
};

/** Разбирает UCI-ход («e7e8q») в объект для chess.js (рокировки нормализуются). */
export function parseUci(uci: string): ParsedUci {
  const normalized = CASTLING_ALIASES[uci] ?? uci;
  const move: ParsedUci = { from: normalized.slice(0, 2), to: normalized.slice(2, 4) };
  if (normalized.length > 4) move.promotion = normalized[4] as PromoPiece;
  return move;
}

export function uciOfMove(move: { from: string; to: string; promotion?: string }): string {
  return `${move.from}${move.to}${move.promotion ?? ''}`;
}

/** Доля партий в проценты для подписи: 0.42 → «42%», 0.0004 → «<1%», 0.999 → «100%». */
export function formatShare(share: number): string {
  if (!Number.isFinite(share) || share <= 0) return '0%';
  if (share >= 0.995) return '100%';
  if (share < 0.005) return '<1%';
  return `${Math.round(share * 100)}%`;
}

/** Случайный книжный ход соперника: вероятность пропорциональна весу (доле среди книги). */
export function pickOpponentMove(
  moves: TheoryMove[],
  rng: () => number = Math.random,
): TheoryMove | null {
  if (moves.length === 0) return null;
  const weights = moves.map((m) => (Number.isFinite(m.weight) && m.weight > 0 ? m.weight : 0));
  const total = weights.reduce((sum, w) => sum + w, 0);
  if (total <= 0) {
    const index = Math.min(moves.length - 1, Math.max(0, Math.floor(rng() * moves.length)));
    return moves[index] ?? moves[0];
  }
  let roll = rng() * total;
  for (let i = 0; i < moves.length; i += 1) {
    roll -= weights[i];
    if (roll < 0) return moves[i];
  }
  return moves[moves.length - 1];
}

/** Главный ход, если сыгранный — правильный, но не главный; иначе null. */
export function nonBestMove(move: TheoryMove, moves: TheoryMove[]): TheoryMove | null {
  if (move.isBest) return null;
  const best = moves.find((m) => m.isBest) ?? moves[0];
  if (!best || best.uci === move.uci) return null;
  return best;
}

/** Пояснение к правильному, но не главному ходу; null — ход главный. */
export function nonBestNotice(move: TheoryMove, moves: TheoryMove[]): string | null {
  const best = nonBestMove(move, moves);
  if (!best) return null;
  return `Ход по теории, но главный — ${best.san} (${formatShare(best.frequency)} партий).`;
}

export interface SanLineStep {
  fen: string;
  lastMove: [string, string] | null;
  san: string | null;
}

/** Позиции строки SAN-ходов от корневой позиции: шаг 0 — корень, k — после k-го хода. */
export function sanLineSteps(rootFen: string, sans: string[]): SanLineStep[] {
  const chess = new Chess(rootFen);
  const steps: SanLineStep[] = [{ fen: rootFen, lastMove: null, san: null }];
  for (const san of sans) {
    try {
      const played = chess.move(san);
      steps.push({ fen: chess.fen(), lastMove: [played.from, played.to], san: played.san });
    } catch {
      break;
    }
  }
  return steps;
}

/** Линия по id или первая доступная. */
export function resolveLine(opening: TheoryOpening, lineId: string): TheoryLine | null {
  return opening.lines.find((line) => line.id === lineId) ?? opening.lines[0] ?? null;
}

/** Следующая линия по кругу (для кнопки «Следующая линия»). */
export function nextLineOf(opening: TheoryOpening, lineId: string): TheoryLine | null {
  if (opening.lines.length === 0) return null;
  const index = opening.lines.findIndex((line) => line.id === lineId);
  if (index < 0) return opening.lines[0] ?? null;
  return opening.lines[(index + 1) % opening.lines.length] ?? opening.lines[0] ?? null;
}

/** Цвет нашей стороны в дебюте (по книге, с запасным значением до загрузки). */
export function ourColorFor(openingId: string, info: TheoryInfo | null): PlayerColor {
  const opening = info?.openings.find((o) => o.id === openingId);
  if (opening) return opening.ourColor;
  return openingId === 'french' ? 'black' : 'white';
}

/** SAN-ходы партии от корневой позиции по UCI-пути (некорректный хвост отбрасывается). */
export function sanSequence(rootFen: string, ucis: string[]): string[] {
  const chess = new Chess(rootFen);
  const out: string[] = [];
  for (const uci of ucis) {
    try {
      out.push(chess.move(parseUci(uci)).san);
    } catch {
      break;
    }
  }
  return out;
}
