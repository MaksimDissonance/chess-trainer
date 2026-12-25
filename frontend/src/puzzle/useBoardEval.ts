import { useEffect, useState } from 'react';
import { fetchEval, type EvalScore } from '../api';

export type BoardEvalStatus = 'loading' | 'ready' | 'unavailable';

export interface BoardEvalState {
  value: EvalScore | null;
  status: BoardEvalStatus;
}

const MAX_CACHE = 600;
const cache = new Map<string, EvalScore>();

function remember(fen: string, value: EvalScore): void {
  cache.delete(fen);
  cache.set(fen, value);
  while (cache.size > MAX_CACHE) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
}

// Очередь live-оценок: не больше одного запроса в полёте и только самый свежий
// ожидающий FEN (устаревшие ожидающие завершаются null и игнорируются хуком).
let inFlight = false;
let pendingFen: string | null = null;
let pendingWaiters: Array<(value: EvalScore | null) => void> = [];

async function pump(): Promise<void> {
  inFlight = true;
  try {
    while (pendingFen !== null) {
      const fen = pendingFen;
      const waiters = pendingWaiters;
      pendingFen = null;
      pendingWaiters = [];
      try {
        const data = await fetchEval(fen);
        remember(fen, data);
        for (const resolve of waiters) resolve(data);
      } catch {
        for (const resolve of waiters) resolve(null);
      }
    }
  } finally {
    inFlight = false;
  }
}

function loadEval(fen: string): Promise<EvalScore | null> {
  const cached = cache.get(fen);
  if (cached) return Promise.resolve(cached);
  return new Promise((resolve) => {
    if (pendingFen !== null && pendingFen !== fen) {
      // Новый FEN вытесняет ещё не отправленный старый.
      for (const oldResolve of pendingWaiters) oldResolve(null);
      pendingWaiters = [];
    }
    pendingFen = fen;
    pendingWaiters.push(resolve);
    if (!inFlight) void pump();
  });
}

interface EvalRequestState {
  fen: string;
  value: EvalScore | null;
  failed: boolean;
}

export function useBoardEval(fen: string): BoardEvalState {
  const [state, setState] = useState<EvalRequestState>({
    fen: '',
    value: null,
    failed: false,
  });

  useEffect(() => {
    if (cache.has(fen)) return undefined;
    let cancelled = false;
    void loadEval(fen).then((data) => {
      if (cancelled) return;
      setState((prev) => ({ fen, value: data ?? prev.value, failed: data === null }));
    });
    return () => {
      cancelled = true;
    };
  }, [fen]);

  const cached = cache.get(fen);
  if (cached) return { value: cached, status: 'ready' };
  if (state.fen === fen) {
    return { value: state.value, status: state.failed ? 'unavailable' : 'loading' };
  }
  // Пока грузится новая позиция, оставляем предыдущее значение (плавный переход).
  return { value: state.value, status: 'loading' };
}

/** Только для тестов/отладки: очистить модульный кэш оценок. */
export function resetEvalCache(): void {
  cache.clear();
}
