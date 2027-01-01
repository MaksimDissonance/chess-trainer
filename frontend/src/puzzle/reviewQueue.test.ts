import { describe, expect, it } from 'vitest';
import {
  DAY_MS,
  REVIEW_INTERVALS_DAYS,
  applyAttemptToQueue,
  dueReviewEntries,
  parseReviewQueue,
  reviewSummary,
  type ReviewEntry,
} from './reviewQueue';

const NOW = 1_800_000_000_000;

function entry(partial: Partial<ReviewEntry> = {}): ReviewEntry {
  return {
    id: 'p1',
    motif: 'fork',
    addedAt: NOW - 2 * DAY_MS,
    dueAt: NOW - DAY_MS,
    stage: 0,
    lapses: 1,
    lastResult: 'mistake',
    playedAt: NOW - 2 * DAY_MS,
    ...partial,
  };
}

describe('review queue (spaced repetition of mistakes)', () => {
  it('интервалы повторения: 1, 3, 7, 14, 30 дней', () => {
    expect(REVIEW_INTERVALS_DAYS).toEqual([1, 3, 7, 14, 30]);
    expect(DAY_MS).toBe(86_400_000);
  });

  it('ошибка или открытый ответ добавляют задачу с повтором через день', () => {
    const added = applyAttemptToQueue(
      [],
      { puzzleId: 'p1', motif: 'fork', result: 'mistakes' },
      NOW,
    );
    expect(added).toEqual([
      {
        id: 'p1',
        motif: 'fork',
        addedAt: NOW,
        dueAt: NOW + DAY_MS,
        stage: 0,
        lapses: 1,
        lastResult: 'mistake',
        playedAt: NOW,
      },
    ]);
    const revealed = applyAttemptToQueue(
      added,
      { puzzleId: 'p1', motif: 'fork', result: 'revealed' },
      NOW + 1000,
    );
    expect(revealed[0]).toMatchObject({
      stage: 0,
      lapses: 2,
      dueAt: NOW + 1000 + DAY_MS,
      lastResult: 'reveal',
    });
  });

  it('чистое решение сдвигает интервал 1 → 3 → 7 → 14 → 30 → mastered', () => {
    let queue: ReviewEntry[] = [
      entry({ dueAt: NOW, stage: 0 }),
    ];
    const expectedDelays = [3, 7, 14, 30];
    for (let i = 0; i < expectedDelays.length; i += 1) {
      queue = applyAttemptToQueue(
        queue,
        { puzzleId: 'p1', result: 'clean' },
        NOW,
      );
      expect(queue).toHaveLength(1);
      expect(queue[0].stage).toBe(i + 1);
      expect(queue[0].dueAt).toBe(NOW + expectedDelays[i] * DAY_MS);
      expect(queue[0].lastResult).toBe('clean');
    }
    queue = applyAttemptToQueue(queue, { puzzleId: 'p1', result: 'clean' }, NOW);
    expect(queue).toEqual([]);
  });

  it('чистое решение задачи вне очереди не добавляет её в повторение', () => {
    expect(
      applyAttemptToQueue([], { puzzleId: 'p-new', motif: 'pin', result: 'clean' }, NOW),
    ).toEqual([]);
  });

  it('повторная ошибка сбрасывает интервал на первый день и увеличивает lapses', () => {
    const queue = applyAttemptToQueue(
      [entry({ stage: 3, lapses: 2, dueAt: NOW })],
      { puzzleId: 'p1', result: 'mistakes' },
      NOW,
    );
    expect(queue[0]).toMatchObject({
      stage: 0,
      lapses: 3,
      dueAt: NOW + DAY_MS,
      lastResult: 'mistake',
    });
  });

  it('dueReviewEntries отдаёт только наступившие сроки по порядку', () => {
    const entries = [
      entry({ id: 'later', dueAt: NOW + 1 }),
      entry({ id: 'due-2', dueAt: NOW - 1 }),
      entry({ id: 'due-1', dueAt: NOW - 2 }),
      entry({ id: 'today', dueAt: NOW }),
    ];
    expect(dueReviewEntries(entries, NOW).map((item) => item.id)).toEqual([
      'due-1',
      'due-2',
      'today',
    ]);
    expect(reviewSummary(entries, NOW)).toEqual({ due: 3, total: 4 });
  });

  it('parseReviewQueue отбрасывает битые записи и чинит stage/motif', () => {
    expect(parseReviewQueue(null)).toEqual([]);
    expect(parseReviewQueue('not json')).toEqual([]);
    expect(parseReviewQueue('{"a":1}')).toEqual([]);
    const raw = JSON.stringify([
      { id: 'ok', motif: 'pin', addedAt: 10, dueAt: 20, stage: 2, lapses: 1 },
      'bad',
      { id: 123 },
      { id: 'clamp', motif: 42, addedAt: 1, dueAt: 2, stage: 99, lapses: -5 },
      { id: 'ok', motif: 'fork', addedAt: 30, dueAt: 40, stage: 0, lapses: 0 },
    ]);
    const parsed = parseReviewQueue(raw);
    expect(parsed.map((item) => item.id)).toEqual(['ok', 'clamp']);
    expect(parsed[0]).toMatchObject({
      id: 'ok',
      motif: 'pin',
      stage: 2,
      lapses: 1,
      lastResult: null,
    });
    expect(parsed[1]).toMatchObject({
      id: 'clamp',
      motif: null,
      stage: REVIEW_INTERVALS_DAYS.length - 1,
      lapses: 0,
    });
  });
});
