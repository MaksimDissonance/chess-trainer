import { useRef, useState } from 'react';
import { Chess } from 'chess.js';
import {
  describeError,
  fetchEngineMove,
  type EngineMove,
  type PlayerColor,
} from '../api';
import {
  appendContinuationStep,
  continuationResult,
  continuationTurn,
  createContinuationState,
  gradeContinuationMove,
  moveUci,
  type ContinuationState,
} from './games';
import type { SanLineStep } from './theory';
import type { PromoPiece } from './session';

export interface EngineContinuation {
  state: ContinuationState | null;
  active: boolean;
  /** Запустить продолжение с позиции после решения; движок сам ответит, если ход его. */
  start: (fen: string, side: PlayerColor, lastMove?: [string, string] | null) => void;
  stop: () => void;
  /** Ход пользователя в продолжении; false — ход не принят (не его очередь/занято). */
  applyMove: (from: string, to: string, promotion?: PromoPiece) => boolean;
  /** Сыграть показанный лучший ход Stockfish. */
  playBestMove: () => void;
  boardFen: string | null;
  boardLastMove: [string, string] | null;
  movableColor: PlayerColor | undefined;
  historyTotal: number;
  reviewStep: number;
  viewingHistory: boolean;
  handleReviewPrev: () => void;
  handleReviewNext: () => void;
  previewMove: (moveIndex: number) => void;
}

/**
 * Универсальное продолжение варианта против Stockfish после решения задачи/линии:
 * движок отвечает лучшими ходами, для хода пользователя показывает лучший ход и оценивает
 * каждый сделанный ход; история продолжения листается стрелками и кликами по ходам.
 */
export function useEngineContinuation(): EngineContinuation {
  const [state, setState] = useState<ContinuationState | null>(null);
  const [reviewPinned, setReviewPinned] = useState<number | null>(null);
  const runRef = useRef(0);

  async function requestBestForUser(fen: string, runId: number): Promise<void> {
    if (runId !== runRef.current) return;
    setState((prev) =>
      prev && prev.active ? { ...prev, bestLoading: true, bestError: null, best: null } : prev,
    );
    try {
      const reply: EngineMove = await fetchEngineMove(fen, 300);
      if (runId !== runRef.current) return;
      setState((prev) => {
        if (!prev || !prev.active) return prev;
        const live = prev.steps[prev.steps.length - 1];
        if (!live || live.fen !== fen) return prev;
        return { ...prev, best: reply, bestLoading: false, bestError: null };
      });
    } catch (err) {
      if (runId !== runRef.current) return;
      setState((prev) =>
        prev
          ? {
              ...prev,
              bestLoading: false,
              bestError: describeError(err, 'Не удалось получить лучший ход'),
            }
          : prev,
      );
    }
  }

  async function engineReply(engineFen: string, side: PlayerColor, runId: number): Promise<void> {
    try {
      const reply: EngineMove = await fetchEngineMove(engineFen, 300);
      if (runId !== runRef.current) return;
      const step: SanLineStep = {
        fen: reply.fenAfter,
        lastMove: [reply.bestUci.slice(0, 2), reply.bestUci.slice(2, 4)],
        san: reply.bestSan,
      };
      const result = continuationResult(reply.fenAfter, side);
      setState((prev) => {
        if (!prev || !prev.active) return prev;
        const next = appendContinuationStep(prev, step);
        return { ...next, thinking: false, error: null };
      });
      if (!result.finished && continuationTurn(reply.fenAfter) === side) {
        void requestBestForUser(reply.fenAfter, runId);
      }
    } catch (err) {
      if (runId !== runRef.current) return;
      setState((prev) =>
        prev
          ? {
              ...prev,
              thinking: false,
              error: describeError(err, 'Stockfish не ответил'),
            }
          : prev,
      );
    }
  }

  function start(
    fen: string,
    side: PlayerColor,
    lastMove: [string, string] | null = null,
  ): void {
    const initial = createContinuationState(fen, side, lastMove);
    const runId = ++runRef.current;
    setReviewPinned(null);
    setState(initial);
    if (initial.finished) return;
    const live = initial.steps[initial.steps.length - 1];
    if (!live) return;
    if (continuationTurn(live.fen) !== side) {
      setState((prev) => (prev ? { ...prev, thinking: true } : prev));
      void engineReply(live.fen, side, runId);
    } else {
      void requestBestForUser(live.fen, runId);
    }
  }

  function stop(): void {
    runRef.current += 1;
    setState(null);
    setReviewPinned(null);
  }

  function applyMove(from: string, to: string, promotion?: PromoPiece): boolean {
    const cur = state;
    if (!cur || !cur.active) return false;
    if (cur.thinking || cur.finished || cur.error !== null || reviewPinned !== null) return false;
    const live = cur.steps[cur.steps.length - 1];
    if (!live || continuationTurn(live.fen) !== cur.side) return false;
    const chess = new Chess(live.fen);
    let played;
    try {
      played = chess.move({ from, to, ...(promotion ? { promotion } : {}) });
    } catch {
      return false;
    }
    const fenAfter = chess.fen();
    const runId = runRef.current;
    const result = continuationResult(fenAfter, cur.side);
    const step: SanLineStep = { fen: fenAfter, lastMove: [played.from, played.to], san: played.san };
    const uci = moveUci({ from, to, ...(promotion ? { promotion } : {}) });
    const stepIndex = cur.steps.length;
    setState((prev) => {
      if (!prev || !prev.active) return prev;
      const withStep = appendContinuationStep(prev, step);
      const withGrade = gradeContinuationMove(
        withStep,
        stepIndex,
        played.san,
        uci,
        result.finished && result.userWon === true,
      );
      return { ...withGrade, error: null, best: null, bestLoading: false, bestError: null };
    });
    setReviewPinned(null);
    if (!result.finished) {
      setState((prev) => (prev ? { ...prev, thinking: true } : prev));
      void engineReply(fenAfter, cur.side, runId);
    }
    return true;
  }

  function playBestMove(): void {
    const cur = state;
    if (!cur || !cur.active || !cur.best) return;
    if (cur.bestLoading || cur.thinking || cur.finished || cur.error !== null) return;
    if (reviewPinned !== null) return;
    const live = cur.steps[cur.steps.length - 1];
    if (!live || continuationTurn(live.fen) !== cur.side) return;
    const uci = cur.best.bestUci;
    if (uci.length < 4) return;
    applyMove(
      uci.slice(0, 2),
      uci.slice(2, 4),
      uci.length > 4 ? (uci[4] as PromoPiece) : undefined,
    );
  }

  const active = state !== null && state.active;
  const historyTotal = active && state ? Math.max(0, state.steps.length - 1) : 0;
  const reviewStep =
    reviewPinned === null ? historyTotal : Math.min(Math.max(0, reviewPinned), historyTotal);
  const viewingHistory = reviewPinned !== null && reviewStep < historyTotal;
  const step = active && state ? state.steps[Math.min(reviewStep, state.steps.length - 1)] : null;
  const boardFen = step ? step.fen : null;
  const boardLastMove = step ? step.lastMove : null;
  const movableColor: PlayerColor | undefined =
    active &&
    state &&
    !viewingHistory &&
    !state.thinking &&
    !state.finished &&
    state.error === null &&
    step &&
    continuationTurn(step.fen) === state.side
      ? state.side
      : undefined;

  function handleReviewPrev(): void {
    if (historyTotal <= 0) return;
    setReviewPinned((prev) => {
      const from = prev === null ? historyTotal : Math.min(Math.max(0, prev), historyTotal);
      const next = Math.max(0, from - 1);
      return next >= historyTotal ? null : next;
    });
  }

  function handleReviewNext(): void {
    if (historyTotal <= 0) return;
    setReviewPinned((prev) => {
      if (prev === null) return null;
      const next = Math.min(historyTotal, Math.min(Math.max(0, prev), historyTotal) + 1);
      return next >= historyTotal ? null : next;
    });
  }

  function previewMove(moveIndex: number): void {
    if (!active || !state) return;
    const last = state.steps.length - 1;
    if (last <= 0) return;
    const target = Math.max(1, Math.min(last, moveIndex + 1));
    setReviewPinned(target >= last ? null : target);
  }

  return {
    state,
    active,
    start,
    stop,
    applyMove,
    playBestMove,
    boardFen,
    boardLastMove,
    movableColor,
    historyTotal,
    reviewStep,
    viewingHistory,
    handleReviewPrev,
    handleReviewNext,
    previewMove,
  };
}
