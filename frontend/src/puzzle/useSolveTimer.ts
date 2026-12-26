import { useCallback, useEffect, useRef, useState } from 'react';

export interface SolveTimer {
  /** Прошедшее время в мс (обновляется, пока таймер идёт, и замирает после stop). */
  elapsedMs: number;
  running: boolean;
  /** Запустить таймер с нуля. */
  start: () => void;
  /** Остановить и вернуть итоговое время в мс. */
  stop: () => number;
  /** Сбросить в 0 и остановить (новая задача/новая попытка). */
  reset: () => void;
}

/** Секундомер решения задачи: тикает, пока идёт попытка, перезапуск его не сбрасывает. */
export function useSolveTimer(): SolveTimer {
  const [elapsedMs, setElapsedMs] = useState(0);
  const [running, setRunning] = useState(false);
  const startedAtRef = useRef<number | null>(null);
  const lastElapsedRef = useRef(0);
  const intervalRef = useRef<number | null>(null);

  const clearTick = useCallback(() => {
    if (intervalRef.current !== null) {
      window.clearInterval(intervalRef.current);
      intervalRef.current = null;
    }
  }, []);

  useEffect(() => clearTick, [clearTick]);

  const start = useCallback(() => {
    clearTick();
    startedAtRef.current = Date.now();
    lastElapsedRef.current = 0;
    setElapsedMs(0);
    setRunning(true);
    intervalRef.current = window.setInterval(() => {
      if (startedAtRef.current === null) return;
      const ms = Date.now() - startedAtRef.current;
      lastElapsedRef.current = ms;
      setElapsedMs(ms);
    }, 200);
  }, [clearTick]);

  const stop = useCallback(() => {
    clearTick();
    const ms =
      startedAtRef.current === null ? lastElapsedRef.current : Date.now() - startedAtRef.current;
    startedAtRef.current = null;
    lastElapsedRef.current = ms;
    setElapsedMs(ms);
    setRunning(false);
    return ms;
  }, [clearTick]);

  const reset = useCallback(() => {
    clearTick();
    startedAtRef.current = null;
    lastElapsedRef.current = 0;
    setElapsedMs(0);
    setRunning(false);
  }, [clearTick]);

  return { elapsedMs, running, start, stop, reset };
}
