import { Chess } from 'chess.js';
import type {
  EngineMove,
  GameAnalysisSettings,
  GameClassification,
  GameMistake,
  GameSummary,
  PlayerColor,
} from '../api';
import { sanLineSteps, type SanLineStep } from './theory';
import type { PromoPiece } from './session';

export const DEFAULT_GAME_SETTINGS: GameAnalysisSettings = {
  side: 'both',
};

/**
 * Настройки анализа из localStorage: пользователь может выбрать только сторону.
 * Пороги (10/20/30 п.п.) и время на позицию (500 мс) заданы системой в backend
 * (`evaluation.py`) и не должны переопределяться из интерфейса.
 */
export function parseGameSettings(raw: unknown): GameAnalysisSettings {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_GAME_SETTINGS };
  const side = (raw as { side?: unknown }).side;
  return { side: side === 'white' || side === 'black' ? side : 'both' };
}

export function classificationLabel(classification: GameClassification): string {
  switch (classification) {
    case 'blunder':
      return 'Зевок';
    case 'mistake':
      return 'Ошибка';
    case 'inaccuracy':
      return 'Неточность';
  }
}

export function classificationTone(classification: GameClassification): 'blunder' | 'mistake' | 'inaccuracy' {
  return classification;
}

/** Совпадает ли сторона партии с ником пользователя (без учёта регистра и пробелов по краям). */
export function isMySide(
  game: Pick<GameSummary, 'white' | 'black'>,
  color: PlayerColor,
  nickname: string,
): boolean {
  const needle = nickname.trim().toLowerCase();
  if (!needle) return false;
  const name = (color === 'white' ? game.white : game.black).trim().toLowerCase();
  return name === needle;
}

export interface GamePvPreview {
  title: string;
  steps: SanLineStep[];
  keys: (string | null)[];
  step: number;
}

/** Шаги варианта Stockfish от позиции ошибки (шаг 0 — позиция ошибки). */
export function buildPvPreview(mistake: GameMistake, moveIndex: number): GamePvPreview | null {
  const steps = sanLineSteps(mistake.fen, mistake.pvSan);
  if (steps.length < 2) return null;
  const step = Math.max(1, Math.min(steps.length - 1, moveIndex + 1));
  const keys: (string | null)[] = [
    null,
    ...mistake.pvSan.slice(0, steps.length - 1).map((_, index) => `pv-${index}`),
  ];
  return { title: 'Вариант Stockfish', steps, keys, step };
}

export type GameAttemptPhase = 'player' | 'wrong' | 'solved' | 'revealed';

export interface GameAttemptState {
  phase: GameAttemptPhase;
  fen: string;
  lastMove: [string, string] | null;
  wrongSquares: [string, string] | null;
  playedUci: string | null;
  playedSan: string | null;
  accepted: boolean;
}

export interface UiGameMove {
  from: string;
  to: string;
  promotion?: PromoPiece;
}

export function moveUci(move: UiGameMove): string {
  return `${move.from}${move.to}${move.promotion ?? ''}`;
}

export function startGameAttempt(mistake: GameMistake): GameAttemptState {
  return {
    phase: 'player',
    fen: mistake.fen,
    lastMove: null,
    wrongSquares: null,
    playedUci: null,
    playedSan: null,
    accepted: false,
  };
}

export function applyGameMove(
  state: GameAttemptState,
  mistake: GameMistake,
  move: UiGameMove,
  fenAfter: string,
  san: string,
): GameAttemptState {
  if (state.phase !== 'player') return state;
  const uci = moveUci(move);
  if (mistake.acceptedUcis.includes(uci)) {
    return {
      phase: 'solved',
      fen: fenAfter,
      lastMove: [move.from, move.to],
      wrongSquares: null,
      playedUci: uci,
      playedSan: san,
      accepted: true,
    };
  }
  return {
    phase: 'wrong',
    fen: fenAfter,
    lastMove: null,
    wrongSquares: [move.from, move.to],
    playedUci: uci,
    playedSan: san,
    accepted: false,
  };
}

export function restartGameAttempt(mistake: GameMistake): GameAttemptState {
  return startGameAttempt(mistake);
}

function parseUciMove(uci: string): { from: string; to: string; promotion?: PromoPiece } {
  return {
    from: uci.slice(0, 2),
    to: uci.slice(2, 4),
    ...(uci.length > 4 ? { promotion: uci[4] as PromoPiece } : {}),
  };
}

export function revealGameAttempt(mistake: GameMistake): GameAttemptState {
  const chess = new Chess(mistake.fen);
  try {
    const move = parseUciMove(mistake.bestUci);
    const played = chess.move(move);
    return {
      phase: 'revealed',
      fen: chess.fen(),
      lastMove: [played.from, played.to],
      wrongSquares: null,
      playedUci: mistake.bestUci,
      playedSan: mistake.bestSan,
      accepted: true,
    };
  } catch {
    return { ...startGameAttempt(mistake), phase: 'revealed' };
  }
}

/** Длина истории попытки: 0 — до хода, 1 — после сыгранного/показанного хода. */
export function gameHistoryLength(state: GameAttemptState): number {
  return state.phase === 'player' ? 0 : 1;
}

export interface GameHistoryView {
  fen: string;
  lastMove: [string, string] | null;
  wrongSquares: [string, string] | null;
}

export function gameHistoryPosition(
  mistake: GameMistake,
  state: GameAttemptState,
  index: number,
): GameHistoryView {
  const total = gameHistoryLength(state);
  const k = Math.max(0, Math.min(total, index));
  if (k <= 0 || total === 0) {
    return { fen: mistake.fen, lastMove: null, wrongSquares: null };
  }
  return {
    fen: state.fen,
    lastMove: state.lastMove,
    wrongSquares: state.phase === 'wrong' ? state.wrongSquares : null,
  };
}

export function gameStatusText(state: GameAttemptState, mistake: GameMistake): string {
  const side = mistake.color === 'white' ? 'белых' : 'чёрных';
  switch (state.phase) {
    case 'player':
      return `Ход ${side} — найдите лучший ход.`;
    case 'wrong':
      return 'Неверно — перезапустите задачу, чтобы попробовать ещё.';
    case 'solved':
      return state.playedUci && state.playedUci !== mistake.bestUci
        ? `Верно! Ход входит в число лучших; главный — ${mistake.bestSan}.`
        : `Верно! Лучший ход — ${mistake.bestSan}.`;
    case 'revealed':
      return `Ответ: лучший ход — ${mistake.bestSan}.`;
  }
}

// ---------- Продолжение варианта против Stockfish ----------

export interface ContinuationResult {
  finished: boolean;
  text: string | null;
  userWon: boolean | null;
}

export interface ContinuationGrade {
  /** Индекс шага продолжения (1 — первый ход после стартовой позиции). */
  stepIndex: number;
  san: string;
  uci: string;
  /** Совпал ли ход с лучшим ходом Stockfish; null — лучший ход ещё не был известен. */
  isBest: boolean | null;
  bestSan: string | null;
  bestUci: string | null;
}

export interface ContinuationState {
  active: boolean;
  side: PlayerColor;
  /** Шаги продолжения: 0 — стартовая позиция (после лучшего хода), дальше — ходы. */
  steps: SanLineStep[];
  thinking: boolean;
  error: string | null;
  resultText: string | null;
  finished: boolean;
  userWon: boolean | null;
  /** Лучший ход Stockfish для текущей позиции пользователя (подсказка/проверка). */
  best: EngineMove | null;
  bestLoading: boolean;
  bestError: string | null;
  /** Оценка ходов пользователя: лучший ход или нет. */
  grades: ContinuationGrade[];
}

export function continuationTurn(fen: string): PlayerColor {
  return new Chess(fen).turn() === 'w' ? 'white' : 'black';
}

/** Итог партии в продолжении варианта с точки зрения пользователя. */
export function continuationResult(fen: string, userColor: PlayerColor): ContinuationResult {
  const chess = new Chess(fen);
  if (!chess.isGameOver()) return { finished: false, text: null, userWon: null };
  if (chess.isCheckmate()) {
    const sideToMove: PlayerColor = chess.turn() === 'w' ? 'white' : 'black';
    const userWon = sideToMove !== userColor;
    return {
      finished: true,
      userWon,
      text: userWon ? 'Мат! Позиция выиграна.' : 'Мат — Stockfish выиграл.',
    };
  }
  return {
    finished: true,
    userWon: false,
    text: chess.isStalemate() ? 'Ничья: пат.' : 'Ничья.',
  };
}

/** Начинает продолжение с произвольной позиции (после засчитанного/показанного хода). */
export function createContinuationState(
  fen: string,
  side: PlayerColor,
  lastMove: [string, string] | null = null,
): ContinuationState {
  const steps: SanLineStep[] = [{ fen, lastMove, san: null }];
  const result = continuationResult(fen, side);
  return {
    active: true,
    side,
    steps,
    thinking: false,
    error: null,
    resultText: result.text,
    finished: result.finished,
    userWon: result.userWon,
    best: null,
    bestLoading: false,
    bestError: null,
    grades: [],
  };
}

/** Начинает продолжение с позиции после засчитанного/показанного хода в задаче. */
export function startContinuationState(
  mistake: GameMistake,
  attempt: GameAttemptState,
): ContinuationState {
  return createContinuationState(attempt.fen, mistake.color, attempt.lastMove);
}

/** Оценивает ход пользователя в продолжении по лучшему ходу Stockfish. */
export function gradeContinuationMove(
  state: ContinuationState,
  stepIndex: number,
  san: string,
  uci: string,
  winningFinish = false,
): ContinuationState {
  const best = state.best;
  const isBest = winningFinish ? true : best ? uci === best.bestUci : null;
  const grade: ContinuationGrade = {
    stepIndex,
    san,
    uci,
    isBest,
    bestSan: best?.bestSan ?? null,
    bestUci: best?.bestUci ?? null,
  };
  return { ...state, grades: [...state.grades, grade] };
}

/** Добавляет ход (игрока или Stockfish) в продолжение и пересчитывает итог. */
export function appendContinuationStep(
  state: ContinuationState,
  step: SanLineStep,
): ContinuationState {
  const steps = [...state.steps, step];
  const result = continuationResult(step.fen, state.side);
  return {
    ...state,
    steps,
    resultText: result.text,
    finished: result.finished,
    userWon: result.userWon,
  };
}
