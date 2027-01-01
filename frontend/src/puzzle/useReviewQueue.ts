import { useCallback, useEffect, useRef, useState } from 'react';
import type { AttemptInput } from '../api';
import {
  REVIEW_STORAGE_KEY,
  applyAttemptToQueue,
  dueReviewEntries,
  parseReviewQueue,
  reviewSummary,
  type ReviewEntry,
} from './reviewQueue';

function readStorage(): ReviewEntry[] {
  try {
    return parseReviewQueue(window.localStorage.getItem(REVIEW_STORAGE_KEY));
  } catch {
    return [];
  }
}

function writeStorage(entries: ReviewEntry[]): void {
  try {
    window.localStorage.setItem(REVIEW_STORAGE_KEY, JSON.stringify(entries));
  } catch {
    // localStorage может быть недоступен — не критично
  }
}

export interface ReviewQueueApi {
  entries: ReviewEntry[];
  dueCount: number;
  totalCount: number;
  /** Обновить очередь по попытке тактической задачи (ошибки/открытый ответ/чистое решение). */
  recordAttempt: (input: AttemptInput) => void;
  /** Задачи, срок повторения которых наступил (по порядку dueAt). */
  dueEntries: () => ReviewEntry[];
  clear: () => void;
}

/** Очередь интервального повторения ошибок в localStorage. */
export function useReviewQueue(): ReviewQueueApi {
  const [entries, setEntries] = useState<ReviewEntry[]>(readStorage);
  const entriesRef = useRef(entries);

  useEffect(() => {
    entriesRef.current = entries;
    writeStorage(entries);
  }, [entries]);

  const recordAttempt = useCallback((input: AttemptInput) => {
    // В очередь попадают только тактические задачи (их можно загрузить по id).
    if (input.kind !== 'tactics' || !input.puzzleId) return;
    const next = applyAttemptToQueue(entriesRef.current, {
      puzzleId: input.puzzleId,
      motif: input.motif ?? null,
      result: input.result,
    });
    entriesRef.current = next;
    setEntries(next);
    writeStorage(next);
  }, []);

  const dueEntries = useCallback(() => dueReviewEntries(entriesRef.current), []);

  const clear = useCallback(() => {
    entriesRef.current = [];
    setEntries([]);
    writeStorage([]);
  }, []);

  const summary = reviewSummary(entries);
  return {
    entries,
    dueCount: summary.due,
    totalCount: summary.total,
    recordAttempt,
    dueEntries,
    clear,
  };
}
