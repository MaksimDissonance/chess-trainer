import { useCallback, useEffect, useRef, useState } from 'react';
import {
  askCoach,
  describeError,
  type CoachAnswer,
  type CoachQuestion,
  type GameMistake,
} from '../api';

export interface GameCoach {
  answer: CoachAnswer | null;
  pending: boolean;
  error: string | null;
  ask: (question: CoachQuestion, candidate?: string | null) => void;
  clear: () => void;
}

/**
 * Диалог с детерминированным учителем по текущей ошибке: запросы к /api/coach/ask,
 * отмена устаревших ответов при смене задачи, ошибки не ломают тренировку.
 */
export function useGameCoach(task: GameMistake | null): GameCoach {
  const [answer, setAnswer] = useState<CoachAnswer | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const runIdRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const taskId = task?.id ?? null;

  useEffect(() => {
    runIdRef.current += 1;
    abortRef.current?.abort();
    abortRef.current = null;
    setAnswer(null);
    setPending(false);
    setError(null);
    return () => {
      abortRef.current?.abort();
    };
  }, [taskId]);

  const ask = useCallback(
    (question: CoachQuestion, candidate?: string | null) => {
      if (!task) return;
      const runId = ++runIdRef.current;
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      setPending(true);
      setError(null);
      void askCoach(
        { gameId: task.gameId, ply: task.ply, question, candidate: candidate ?? null },
        controller.signal,
      )
        .then((result) => {
          if (runId !== runIdRef.current) return;
          setAnswer(result);
          setPending(false);
        })
        .catch((err) => {
          if (runId !== runIdRef.current || controller.signal.aborted) return;
          setError(describeError(err, 'Не удалось получить ответ учителя'));
          setPending(false);
        });
    },
    [task],
  );

  const clear = useCallback(() => {
    runIdRef.current += 1;
    abortRef.current?.abort();
    abortRef.current = null;
    setAnswer(null);
    setPending(false);
    setError(null);
  }, []);

  return { answer, pending, error, ask, clear };
}
