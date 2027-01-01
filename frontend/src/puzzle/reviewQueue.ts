/** Интервальное повторение ошибок: 1 → 3 → 7 → 14 → 30 дней, затем задача считается освоенной. */

export const DAY_MS = 86_400_000;
export const REVIEW_INTERVALS_DAYS = [1, 3, 7, 14, 30] as const;
export const REVIEW_STORAGE_KEY = 'trainer.reviewQueue';

export type ReviewLastResult = 'clean' | 'mistake' | 'reveal' | null;

export interface ReviewEntry {
  id: string;
  motif: string | null;
  addedAt: number;
  dueAt: number;
  /** Сколько успешных повторений подряд пройдено (0 после ошибки). */
  stage: number;
  /** Сколько раз задача попадала в ошибки. */
  lapses: number;
  lastResult: ReviewLastResult;
  playedAt: number | null;
}

export interface ReviewAttempt {
  puzzleId?: string;
  motif?: string | null;
  result: 'clean' | 'mistakes' | 'revealed';
}

export interface ReviewSummary {
  due: number;
  total: number;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function parseLastResult(value: unknown): ReviewLastResult {
  return value === 'clean' || value === 'mistake' || value === 'reveal' ? value : null;
}

/** Разбирает сохранённую очередь; битые записи и дубли отбрасываются. */
export function parseReviewQueue(raw: string | null): ReviewEntry[] {
  if (!raw) return [];
  try {
    const data: unknown = JSON.parse(raw);
    if (!Array.isArray(data)) return [];
    const result: ReviewEntry[] = [];
    const seen = new Set<string>();
    for (const item of data) {
      if (!item || typeof item !== 'object') continue;
      const obj = item as Record<string, unknown>;
      if (typeof obj.id !== 'string' || !obj.id || seen.has(obj.id)) continue;
      if (!isFiniteNumber(obj.addedAt) || !isFiniteNumber(obj.dueAt)) continue;
      seen.add(obj.id);
      const stage = isFiniteNumber(obj.stage)
        ? Math.max(0, Math.min(REVIEW_INTERVALS_DAYS.length - 1, Math.floor(obj.stage)))
        : 0;
      const lapses = isFiniteNumber(obj.lapses) ? Math.max(0, Math.floor(obj.lapses)) : 0;
      result.push({
        id: obj.id,
        motif: typeof obj.motif === 'string' && obj.motif ? obj.motif : null,
        addedAt: obj.addedAt,
        dueAt: obj.dueAt,
        stage,
        lapses,
        lastResult: parseLastResult(obj.lastResult),
        playedAt: isFiniteNumber(obj.playedAt) ? obj.playedAt : null,
      });
    }
    return result;
  } catch {
    return [];
  }
}

function lastResultFromAttempt(result: ReviewAttempt['result']): ReviewLastResult {
  if (result === 'clean') return 'clean';
  if (result === 'mistakes') return 'mistake';
  return 'reveal';
}

/**
 * Обновляет очередь после попытки:
 * - ошибка/открытый ответ: новая задача или сброс интервала на 1 день (stage 0);
 * - чистое решение задачи из очереди: следующий интервал; после 5 успешных — освоена и удаляется.
 */
export function applyAttemptToQueue(
  entries: ReviewEntry[],
  attempt: ReviewAttempt,
  now: number = Date.now(),
): ReviewEntry[] {
  const id = attempt.puzzleId;
  if (!id) return entries;
  const existing = entries.find((item) => item.id === id) ?? null;
  const lastResult = lastResultFromAttempt(attempt.result);

  if (attempt.result === 'clean') {
    if (!existing) return entries;
    const nextStage = existing.stage + 1;
    if (nextStage >= REVIEW_INTERVALS_DAYS.length) {
      return entries.filter((item) => item.id !== id);
    }
    return entries.map((item) =>
      item.id === id
        ? {
            ...item,
            stage: nextStage,
            dueAt: now + REVIEW_INTERVALS_DAYS[nextStage] * DAY_MS,
            lastResult,
            playedAt: now,
          }
        : item,
    );
  }

  const dueAt = now + REVIEW_INTERVALS_DAYS[0] * DAY_MS;
  if (existing) {
    return entries.map((item) =>
      item.id === id
        ? {
            ...item,
            motif: item.motif ?? attempt.motif ?? null,
            stage: 0,
            lapses: item.lapses + 1,
            dueAt,
            lastResult,
            playedAt: now,
          }
        : item,
    );
  }
  return [
    ...entries,
    {
      id,
      motif: attempt.motif ?? null,
      addedAt: now,
      dueAt,
      stage: 0,
      lapses: 1,
      lastResult,
      playedAt: now,
    },
  ];
}

export function dueReviewEntries(
  entries: ReviewEntry[],
  now: number = Date.now(),
): ReviewEntry[] {
  return entries
    .filter((item) => item.dueAt <= now)
    .sort((a, b) => a.dueAt - b.dueAt || a.addedAt - b.addedAt);
}

export function reviewSummary(
  entries: ReviewEntry[],
  now: number = Date.now(),
): ReviewSummary {
  return {
    due: entries.filter((item) => item.dueAt <= now).length,
    total: entries.length,
  };
}
