import { useCallback, useEffect, useRef, useState } from 'react';
import {
  describeError,
  type AttemptInput,
  type AttemptResultKind,
  type Puzzle,
} from '../api';
import {
  applyOpponentReply,
  applyPlayerMove,
  historyLength,
  revealSolution,
  startSession,
  type PromoPiece,
  type RevealFrame,
  type SessionState,
} from './session';
import { useEngineContinuation, type EngineContinuation } from './useEngineContinuation';
import { useSolveTimer } from './useSolveTimer';
import type { Stats } from './status';
import { EMPTY_STATS, loadStats, saveStats } from './statsStorage';

const OPPONENT_DELAY_MS = 400;
/** Скорость показа решения: чуть медленнее, чтобы ходы успевали прочитаться. */
const REVEAL_STEP_MS = 850;
const RECENT_LIMIT = 20;

/** Загружает следующую задачу; exclude — последние показанные id. */
export type PuzzleFetcher = (exclude: string[]) => Promise<Puzzle>;

export interface LoadOptions {
  /** Не обнулять серию за нерешённую задачу (используется при сбросе настроек). */
  preserveStreak?: boolean;
}

export interface PuzzleRunner {
  session: SessionState | null;
  loading: boolean;
  revealing: boolean;
  revealFrame: RevealFrame | null;
  loadError: string | null;
  stats: Stats;
  /** Время решения текущей задачи в мс (идёт от показа до решения/показа ответа). */
  elapsedMs: number;
  /** Просматриваемый ход истории (0 — начало задачи, historyLength — текущая позиция). */
  reviewStep: number;
  /** Пользователь отмотал историю назад: доска показывает прошлую позицию, ходы недоступны. */
  viewingHistory: boolean;
  /** Загрузить задачу явным fetcher'ом (смена фильтров, первый запуск). */
  loadWith: (fetcher: PuzzleFetcher, options?: LoadOptions) => Promise<void>;
  /** Загрузить следующую задачу тем же fetcher'ом, что и в прошлый раз. */
  reload: () => Promise<void>;
  handleMove: (from: string, to: string, promotion?: PromoPiece) => void;
  handleReveal: () => void;
  /** Показать позицию после хода решения с индексом moveIndex (0-based). */
  handleReviewSelect: (moveIndex: number) => void;
  handleReviewPrev: () => void;
  handleReviewNext: () => void;
  /** Начать текущую задачу заново с исходной позиции (статистика раздела сохраняется). */
  restart: () => void;
  /** Обнулить статистику раздела (решено, ошибок, серия) и очистить историю показанных задач. */
  resetStats: () => void;
  /** Продолжение варианта против Stockfish после решения/показа ответа. */
  continuation: EngineContinuation;
  startContinuation: () => void;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    window.setTimeout(resolve, ms);
  });
}

/**
 * Вся логика одной ленты задач (тактика или дебюты): загрузка, ходы, ошибки,
 * ответы соперника, показ решения и статистика сессии. Не зависит от разметки,
 * поэтому используется двумя независимыми раннерами (mode 'tactics' | 'openings').
 */
export function usePuzzleRunner(
  storageKey: string,
  reportAttempt: (input: AttemptInput) => void,
  kind: 'tactics' | 'opening' = 'tactics',
  timeLimitSec: number | null = null,
): PuzzleRunner {
  const [session, setSession] = useState<SessionState | null>(null);
  const [loading, setLoading] = useState(false);
  const [revealing, setRevealing] = useState(false);
  const [revealFrame, setRevealFrame] = useState<RevealFrame | null>(null);
  // Закреплённый шаг истории; null — следовать за текущей позицией задачи.
  const [reviewPinned, setReviewPinned] = useState<number | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  // Статистика переживает перезагрузку страницы; сбрасывается в настройках.
  const [stats, setStats] = useState<Stats>(() => loadStats(storageKey));
  const continuation = useEngineContinuation();
  const {
    elapsedMs,
    start: startTimer,
    stop: stopTimer,
    reset: resetTimer,
  } = useSolveTimer();

  useEffect(() => {
    saveStats(storageKey, stats);
  }, [storageKey, stats]);

  const fetcherRef = useRef<PuzzleFetcher | null>(null);
  const recentRef = useRef<string[]>([]);
  const timerRef = useRef<number | null>(null);
  const runIdRef = useRef(0);
  const sessionRef = useRef<SessionState | null>(null);
  const loadingRef = useRef(false);
  // Была ли ошибка в текущей задаче (в том числе до её перезапуска): такая задача
  // не продлевает серию, даже если после «Перезапустить задачу» она решена без новых ошибок.
  const hadMistakeRef = useRef(false);
  // Попытка по текущей задаче уже отправлена (решение или показ ответа) — не дублируем.
  const attemptRecordedRef = useRef(false);
  const reportRef = useRef(reportAttempt);
  useEffect(() => {
    reportRef.current = reportAttempt;
  }, [reportAttempt]);

  const sendAttempt = useCallback(
    (puzzle: Puzzle, result: AttemptResultKind, durationMs: number) => {
      reportRef.current({
        kind,
        result,
        durationMs,
        puzzleId: puzzle.id,
        puzzleRating: puzzle.rating,
        ...(kind === 'tactics'
          ? {
              motif: puzzle.motif ?? undefined,
              // Ходы игрока в решении (как в фильтре solution_moves на бэкенде).
              solutionMoves: Math.ceil(puzzle.moves.length / 2),
            }
          : { openingId: puzzle.openingId }),
      });
    },
    [kind],
  );

  useEffect(() => {
    sessionRef.current = session;
  }, [session]);

  useEffect(() => {
    loadingRef.current = loading;
  }, [loading]);

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const loadWith = useCallback(
    async (fetcher: PuzzleFetcher, options?: LoadOptions) => {
      fetcherRef.current = fetcher;
      const runId = ++runIdRef.current;
      clearTimer();
      resetTimer();
      attemptRecordedRef.current = false;
      continuation.stop();
      setRevealFrame(null);
      setRevealing(false);
      setReviewPinned(null);

      const current = sessionRef.current;
      if (
        !options?.preserveStreak &&
        current &&
        current.phase !== 'solved' &&
        current.phase !== 'revealed'
      ) {
        setStats((prev) => (prev.streak === 0 ? prev : { ...prev, streak: 0 }));
      }

      setLoading(true);
      setLoadError(null);
      try {
        const puzzle = await fetcher(recentRef.current.slice(-RECENT_LIMIT));
        if (runId !== runIdRef.current) return;
        recentRef.current = [...recentRef.current, puzzle.id].slice(-RECENT_LIMIT);
        hadMistakeRef.current = false;
        attemptRecordedRef.current = false;
        resetTimer();
        startTimer();
        setReviewPinned(null);
        setSession(startSession(puzzle));
        setLoading(false);
      } catch (error) {
        if (runId !== runIdRef.current) return;
        resetTimer();
        setLoadError(describeError(error, 'Не удалось загрузить задачу'));
        setLoading(false);
      }
    },
    [clearTimer, continuation, resetTimer, startTimer],
  );

  const reload = useCallback(async () => {
    const fetcher = fetcherRef.current;
    if (fetcher) await loadWith(fetcher);
  }, [loadWith]);

  useEffect(
    () => () => {
      runIdRef.current += 1;
      clearTimer();
    },
    [clearTimer],
  );

  const handleMove = useCallback(
    (from: string, to: string, promotion?: PromoPiece) => {
      if (continuation.active) {
        continuation.applyMove(from, to, promotion);
        return;
      }
      const current = sessionRef.current;
      if (!current || current.phase !== 'player' || loadingRef.current) return;

      const result = applyPlayerMove(current, { from, to, promotion });
      if (result.kind === 'illegal') return;

      if (result.kind === 'wrong') {
        // Ошибочный ход остаётся на доске до перезапуска задачи (или показа решения).
        hadMistakeRef.current = true;
        clearTimer();
        setStats((prev) => ({ ...prev, mistakes: prev.mistakes + 1, streak: 0 }));
        setSession(result.state);
        return;
      }

      setSession(result.state);

      if (result.kind === 'correct') {
        clearTimer();
        timerRef.current = window.setTimeout(() => {
          timerRef.current = null;
          setSession((prev) => (prev && prev.phase === 'opponent' ? applyOpponentReply(prev) : prev));
        }, OPPONENT_DELAY_MS);
        return;
      }

      // solved
      const clean = result.state.mistakes === 0 && !hadMistakeRef.current;
      setStats((prev) => ({
        ...prev,
        solved: prev.solved + 1,
        streak: clean ? prev.streak + 1 : 0,
      }));
      if (!attemptRecordedRef.current) {
        attemptRecordedRef.current = true;
        const durationMs = stopTimer();
        sendAttempt(result.state.puzzle, clean ? 'clean' : 'mistakes', durationMs);
      }
    },
    [clearTimer, continuation, sendAttempt, stopTimer],
  );

  const handleReveal = useCallback(() => {
    if (continuation.active) return;
    const current = sessionRef.current;
    if (!current || loadingRef.current || loading || revealing) return;
    if (
      current.phase !== 'player' &&
      current.phase !== 'wrong' &&
      current.phase !== 'timeout'
    ) {
      return;
    }

    clearTimer();
    if (!attemptRecordedRef.current) {
      attemptRecordedRef.current = true;
      const durationMs = stopTimer();
      sendAttempt(current.puzzle, 'revealed', durationMs);
    }
    const runId = ++runIdRef.current;
    const { state: revealed, frames } = revealSolution(current);
    setStats((prev) => (prev.streak === 0 ? prev : { ...prev, streak: 0 }));
    setReviewPinned(null);

    if (frames.length === 0) {
      setSession(revealed);
      return;
    }

    setRevealing(true);
    void (async () => {
      for (const frame of frames) {
        await delay(REVEAL_STEP_MS);
        if (runIdRef.current !== runId) return;
        setRevealFrame(frame);
      }
      await delay(REVEAL_STEP_MS);
      if (runIdRef.current !== runId) return;
      setSession(revealed);
      setRevealFrame(null);
      setRevealing(false);
    })();
  }, [clearTimer, loading, revealing, continuation, sendAttempt, stopTimer]);

  // Навигация по истории текущей попытки (включая просмотр решения и решённую задачу).
  const handleReviewSelect = useCallback((moveIndex: number) => {
    if (continuation.active) return;
    const current = sessionRef.current;
    if (!current || (current.phase !== 'solved' && current.phase !== 'revealed')) return;
    const total = historyLength(current);
    const next = Math.max(0, Math.min(total, moveIndex + 1));
    setReviewPinned(next >= total ? null : next);
  }, [continuation]);

  const handleReviewPrev = useCallback(() => {
    if (continuation.active) {
      continuation.handleReviewPrev();
      return;
    }
    const current = sessionRef.current;
    if (!current) return;
    const total = historyLength(current);
    if (total <= 0) return;
    setReviewPinned((prev) => {
      const from = prev === null ? total : Math.min(Math.max(0, prev), total);
      const next = Math.max(0, from - 1);
      return next >= total ? null : next;
    });
  }, [continuation]);

  const handleReviewNext = useCallback(() => {
    if (continuation.active) {
      continuation.handleReviewNext();
      return;
    }
    const current = sessionRef.current;
    if (!current) return;
    const total = historyLength(current);
    if (total <= 0) return;
    setReviewPinned((prev) => {
      if (prev === null) return null;
      const next = Math.min(total, Math.min(Math.max(0, prev), total) + 1);
      return next >= total ? null : next;
    });
  }, [continuation]);

  const startContinuation = useCallback(() => {
    const current = sessionRef.current;
    if (!current) return;
    if (current.phase !== 'solved' && current.phase !== 'revealed') return;
    setReviewPinned(null);
    continuation.start(current.fen, current.playerColor, current.lastMove);
  }, [continuation]);

  const restart = useCallback(() => {
    const current = sessionRef.current;
    if (!current || loadingRef.current) return;
    clearTimer();
    // Отменяем возможный незавершённый показ решения и возвращаем задачу в начало.
    continuation.stop();
    runIdRef.current += 1;
    setRevealing(false);
    setRevealFrame(null);
    setReviewPinned(null);
    const next = startSession(current.puzzle);
    sessionRef.current = next;
    setSession(next);
  }, [clearTimer, continuation]);

  // Лимит времени на задачу: по истечении задача завершается как нерешённая
  // (фиксируем время/попытку как revealed, блокируем ходы, показываем «Время вышло»).
  useEffect(() => {
    if (timeLimitSec === null || loading || revealing) return;
    if (elapsedMs < timeLimitSec * 1000) return;
    const current = session;
    if (!current) return;
    if (current.phase !== 'player' && current.phase !== 'opponent' && current.phase !== 'wrong') {
      return;
    }
    clearTimer();
    runIdRef.current += 1;
    if (!attemptRecordedRef.current) {
      attemptRecordedRef.current = true;
      const durationMs = stopTimer();
      sendAttempt(current.puzzle, 'revealed', durationMs);
    } else {
      stopTimer();
    }
    setStats((prev) => (prev.streak === 0 ? prev : { ...prev, streak: 0 }));
    const timedOut: SessionState = { ...current, phase: 'timeout', wrongSquares: null };
    sessionRef.current = timedOut;
    setSession(timedOut);
  }, [
    elapsedMs,
    timeLimitSec,
    loading,
    revealing,
    session,
    clearTimer,
    sendAttempt,
    stopTimer,
  ]);

  const resetStats = useCallback(() => {
    // Таймеры перехода (ответ соперника/откат ошибки) не трогаем — сбрасываем только счётчики.
    recentRef.current = [];
    setStats({ ...EMPTY_STATS });
  }, []);

  const reviewTotal = session ? historyLength(session) : 0;
  const puzzleReviewStep =
    reviewPinned === null ? reviewTotal : Math.min(Math.max(0, reviewPinned), reviewTotal);
  const reviewStep = continuation.active ? continuation.reviewStep : puzzleReviewStep;
  const viewingHistory = continuation.active
    ? continuation.viewingHistory
    : reviewPinned !== null && puzzleReviewStep < reviewTotal;

  return {
    session,
    loading,
    revealing,
    revealFrame,
    loadError,
    stats,
    elapsedMs,
    reviewStep,
    viewingHistory,
    loadWith,
    reload,
    handleMove,
    handleReveal,
    handleReviewSelect,
    handleReviewPrev,
    handleReviewNext,
    restart,
    resetStats,
    continuation,
    startContinuation,
  };
}
