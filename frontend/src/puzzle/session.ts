import { Chess } from 'chess.js';
import type { PlayerColor, Puzzle } from '../api';

export type Phase = 'player' | 'opponent' | 'wrong' | 'solved' | 'revealed' | 'timeout';
export type PromoPiece = 'q' | 'r' | 'b' | 'n';

export interface UiMove {
  from: string;
  to: string;
  promotion?: PromoPiece;
}

export interface SessionState {
  puzzle: Puzzle;
  fen: string;
  phase: Phase;
  /** Индекс в puzzle.moves: чётный — ожидаемый ход игрока, нечётный — отложенный ответ соперника. */
  step: number;
  lastMove: [string, string] | null;
  mistakes: number;
  wrongSquares: [string, string] | null;
  /** SAN-ходы фактического решения (ходы игрока и ответы соперника по порядку). */
  solutionSan: string[];
  playerColor: PlayerColor;
}

export type MoveResult =
  | { kind: 'illegal'; state: SessionState }
  | { kind: 'wrong'; state: SessionState }
  | { kind: 'correct'; state: SessionState }
  | { kind: 'solved'; state: SessionState };

export interface RevealFrame {
  fen: string;
  lastMove: [string, string];
}

function uciOf(move: { from: string; to: string; promotion?: string }): string {
  return `${move.from}${move.to}${move.promotion ?? ''}`;
}

function parseUci(uci: string): UiMove {
  return {
    from: uci.slice(0, 2),
    to: uci.slice(2, 4),
    ...(uci.length > 4 ? { promotion: uci[4] as PromoPiece } : {}),
  };
}

export function startSession(puzzle: Puzzle): SessionState {
  return {
    puzzle,
    fen: puzzle.fen,
    phase: 'player',
    step: 0,
    lastMove: null,
    mistakes: 0,
    wrongSquares: null,
    solutionSan: [],
    playerColor: puzzle.sideToMove,
  };
}

export function applyPlayerMove(state: SessionState, move: UiMove): MoveResult {
  if (state.phase !== 'player') return { kind: 'illegal', state };

  const chess = new Chess(state.fen);
  let played;
  try {
    played = chess.move({
      from: move.from,
      to: move.to,
      ...(move.promotion ? { promotion: move.promotion } : {}),
    });
  } catch {
    return { kind: 'illegal', state };
  }

  const expected = state.puzzle.moves[state.step];
  const isExpected = uciOf(played) === expected;
  const isAltMate =
    !isExpected && chess.isCheckmate() && state.puzzle.themes.includes('mateIn1');

  if (!isExpected && !isAltMate) {
    // Ошибочный ход остаётся на доске (как на chess.com): фигура на поле назначения,
    // оба поля подсвечены, в углу — крестик. Вернуть задачу в начало можно кнопкой
    // «Перезапустить задачу»; ходы в фазе wrong игнорируются.
    return {
      kind: 'wrong',
      state: {
        ...state,
        phase: 'wrong',
        mistakes: state.mistakes + 1,
        fen: chess.fen(),
        lastMove: null,
        wrongSquares: [played.from, played.to],
      },
    };
  }

  const lastMove: [string, string] = [played.from, played.to];
  const solutionSan = [...state.solutionSan, played.san];
  const fen = chess.fen();

  if (isAltMate) {
    return {
      kind: 'solved',
      state: { ...state, fen, phase: 'solved', lastMove, solutionSan, wrongSquares: null },
    };
  }

  const nextStep = state.step + 1;
  if (nextStep >= state.puzzle.moves.length) {
    return {
      kind: 'solved',
      state: {
        ...state,
        fen,
        phase: 'solved',
        step: nextStep,
        lastMove,
        solutionSan,
        wrongSquares: null,
      },
    };
  }

  return {
    kind: 'correct',
    state: {
      ...state,
      fen,
      phase: 'opponent',
      step: nextStep,
      lastMove,
      solutionSan,
      wrongSquares: null,
    },
  };
}

export function applyOpponentReply(state: SessionState): SessionState {
  if (state.phase !== 'opponent') return state;

  const chess = new Chess(state.fen);
  const uci = state.puzzle.moves[state.step];
  const reply = chess.move(parseUci(uci));

  return {
    ...state,
    fen: chess.fen(),
    phase: 'player',
    step: state.step + 1,
    lastMove: [reply.from, reply.to],
    solutionSan: [...state.solutionSan, reply.san],
    wrongSquares: null,
  };
}

/** Позиция после `plies` полуходов решения (0 — исходная позиция задачи). */
export function positionAtPly(
  state: SessionState,
  plies: number,
): { fen: string; lastMove: [string, string] | null } {
  const chess = new Chess(state.puzzle.fen);
  let lastMove: [string, string] | null = null;
  const count = Math.max(0, Math.min(plies, state.puzzle.moves.length));
  for (const uci of state.puzzle.moves.slice(0, count)) {
    const played = chess.move(parseUci(uci));
    lastMove = [played.from, played.to];
  }
  return { fen: chess.fen(), lastMove };
}

/**
 * Позиция для просмотра решения: `step` — сколько полуходов решения показано
 * (0 — начало задачи, solutionSan.length — конечная позиция задачи).
 */
export function reviewPosition(
  state: SessionState,
  step: number,
): { fen: string; lastMove: [string, string] | null } {
  const total = state.solutionSan.length;
  if (step >= total) return { fen: state.fen, lastMove: state.lastMove };
  return positionAtPly(state, Math.max(0, step));
}

/** Длина истории ходов текущей попытки (ошибочный ход в фазе wrong — тоже ход). */
export function historyLength(state: SessionState): number {
  return state.phase === 'wrong' ? state.solutionSan.length + 1 : state.solutionSan.length;
}

export interface HistoryPosition {
  fen: string;
  lastMove: [string, string] | null;
  /** Подсветка ошибочного хода — только когда показана позиция после него. */
  wrongSquares: [string, string] | null;
}

/**
 * Позиция истории текущей попытки: index от 0 (начало задачи) до historyLength(state)
 * (текущая/конечная позиция). В фазе wrong последний элемент — позиция после ошибочного хода;
 * на более ранних шагах подсветка ошибки скрыта.
 */
export function historyPosition(state: SessionState, index: number): HistoryPosition {
  const total = historyLength(state);
  const k = Math.max(0, Math.min(total, index));
  if (state.phase === 'wrong') {
    if (k >= total) {
      return { fen: state.fen, lastMove: null, wrongSquares: state.wrongSquares };
    }
    return { ...positionAtPly(state, k), wrongSquares: null };
  }
  if (state.phase === 'solved' || state.phase === 'revealed') {
    if (k >= total) return { fen: state.fen, lastMove: state.lastMove, wrongSquares: null };
    return { ...positionAtPly(state, k), wrongSquares: null };
  }
  // player / opponent / loading: позиция после k сыгранных полуходов решения
  return { ...positionAtPly(state, k), wrongSquares: null };
}

export function revealSolution(state: SessionState): {
  state: SessionState;
  frames: RevealFrame[];
} {
  if (state.phase === 'solved' || state.phase === 'revealed') {
    return { state, frames: [] };
  }

  // Решение всегда проигрывается с корректной позиции после step полуходов:
  // в фазе wrong на доске может стоять ошибочный ход, который в решение не входит.
  const chess = new Chess(state.puzzle.fen);
  for (const uci of state.puzzle.moves.slice(0, state.step)) {
    chess.move(parseUci(uci));
  }
  const frames: RevealFrame[] = [];
  const solutionSan = [...state.solutionSan];
  let lastMove = state.lastMove;

  for (const uci of state.puzzle.moves.slice(state.step)) {
    const played = chess.move(parseUci(uci));
    lastMove = [played.from, played.to];
    solutionSan.push(played.san);
    frames.push({ fen: chess.fen(), lastMove });
  }

  return {
    state: {
      ...state,
      fen: chess.fen(),
      phase: 'revealed',
      step: state.puzzle.moves.length,
      lastMove,
      solutionSan,
      wrongSquares: null,
    },
    frames,
  };
}
