import { useCallback, useEffect, useRef, useState } from 'react';
import { describeError, type Puzzle } from '../api';
import {
  applyOpponentReply,
  applyPlayerMove,
  finishWrong,
  revealSolution,
  startSession,
  type PromoPiece,
  type RevealFrame,
  type SessionState,
} from './session';
import type { Stats } from './status';
import { EMPTY_STATS, loadStats, saveStats } from './statsStorage';

const OPPONENT_DELAY_MS = 400;
const WRONG_DELAY_MS = 600;
const REVEAL_STEP_MS = 600;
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
  /** Загрузить задачу явным fetcher'ом (смена фильтров, первый запуск). */
  loadWith: (fetcher: PuzzleFetcher, options?: LoadOptions) => Promise<void>;
  /** Загрузить следующую задачу тем же fetcher'ом, что и в прошлый раз. */
  reload: () => Promise<void>;
  handleMove: (from: string, to: string, promotion?: PromoPiece) => void;
  handleReveal: () => void;
  /** Начать текущую задачу заново с исходной позиции (статистика раздела сохраняется). */
  restart: () => void;
  /** Обнулить статистику раздела (решено, ошибок, серия) и очистить историю показанных задач. */
  resetStats: () => void;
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
export function usePuzzleRunner(storageKey: string): PuzzleRunner {
  const [session, setSession] = useState<SessionState | null>(null);
  const [loading, setLoading] = useState(false);
  const [revealing, setRevealing] = useState(false);
  const [revealFrame, setRevealFrame] = useState<RevealFrame | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  // Статистика переживает перезагрузку страницы; сбрасывается в настройках.
  const [stats, setStats] = useState<Stats>(() => loadStats(storageKey));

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
      setRevealFrame(null);
      setRevealing(false);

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
        setSession(startSession(puzzle));
        setLoading(false);
      } catch (error) {
        if (runId !== runIdRef.current) return;
        setLoadError(describeError(error, 'Не удалось загрузить задачу'));
        setLoading(false);
      }
    },
    [clearTimer],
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
      const current = sessionRef.current;
      if (!current || current.phase !== 'player' || loadingRef.current) return;

      const result = applyPlayerMove(current, { from, to, promotion });
      if (result.kind === 'illegal') return;

      if (result.kind === 'wrong') {
        hadMistakeRef.current = true;
        setSession(result.state);
        setStats((prev) => ({ ...prev, mistakes: prev.mistakes + 1, streak: 0 }));
        clearTimer();
        timerRef.current = window.setTimeout(() => {
          timerRef.current = null;
          setSession((prev) => (prev && prev.phase === 'wrong' ? finishWrong(prev) : prev));
        }, WRONG_DELAY_MS);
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
      setStats((prev) => ({
        ...prev,
        solved: prev.solved + 1,
        streak: result.state.mistakes === 0 && !hadMistakeRef.current ? prev.streak + 1 : 0,
      }));
    },
    [clearTimer],
  );

  const handleReveal = useCallback(() => {
    const current = sessionRef.current;
    if (!current || loadingRef.current || loading || revealing) return;
    if (current.phase !== 'player' && current.phase !== 'wrong') return;

    clearTimer();
    const runId = ++runIdRef.current;
    const { state: revealed, frames } = revealSolution(current);
    setStats((prev) => (prev.streak === 0 ? prev : { ...prev, streak: 0 }));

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
  }, [clearTimer, loading, revealing]);

  const restart = useCallback(() => {
    const current = sessionRef.current;
    if (!current || loadingRef.current) return;
    clearTimer();
    // Отменяем возможный незавершённый показ решения и возвращаем задачу в начало.
    runIdRef.current += 1;
    setRevealing(false);
    setRevealFrame(null);
    const next = startSession(current.puzzle);
    sessionRef.current = next;
    setSession(next);
  }, [clearTimer]);

  const resetStats = useCallback(() => {
    // Таймеры перехода (ответ соперника/откат ошибки) не трогаем — сбрасываем только счётчики.
    recentRef.current = [];
    setStats({ ...EMPTY_STATS });
  }, []);

  return {
    session,
    loading,
    revealing,
    revealFrame,
    loadError,
    stats,
    loadWith,
    reload,
    handleMove,
    handleReveal,
    restart,
    resetStats,
  };
}
