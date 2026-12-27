import { describe, expect, it } from 'vitest';
import type { CoachAnswer } from '../api';
import {
  buildCandidateChips,
  buildCoachTextSegments,
  buildSanPreview,
  formatCoachLoss,
  verdictLabel,
} from './coach';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

function answer(partial: Partial<CoachAnswer> = {}): CoachAnswer {
  return {
    meta: {
      source: 'deterministic',
      model: null,
      cached: false,
      engine: 'Stockfish',
      movetimeMs: 500,
      multipv: 3,
      depth: 12,
    },
    position: {
      fenBefore: START,
      fenAfter: START,
      ply: 0,
      moveNumber: 1,
      mover: 'white',
      playedUci: 'f2f3',
      playedSan: 'f3',
    },
    target: {
      uci: 'g1f3',
      san: 'Nf3',
      verdict: 'inaccuracy',
      loss: 10.9,
      winForMoverBefore: 51.8,
      winForMoverAfter: 40.9,
      classification: 'inaccuracy',
    },
    best: {
      uci: 'e2e4',
      san: 'e4',
      rank: 1,
      winForMover: 51.8,
      pvSan: ['e4', 'e5', 'Nf3'],
    },
    refutation: null,
    alternatives: [
      { uci: 'e2e4', san: 'e4', winForMover: 51.8, loss: 0, accepted: true, pvSan: [] },
      { uci: 'd2d4', san: 'd4', winForMover: 48.2, loss: 3.6, accepted: true, pvSan: [] },
      { uci: 'g1f3', san: 'Nf3', winForMover: 40.9, loss: 10.9, accepted: false, pvSan: [] },
    ],
    answer: { title: 'Ход Nf3 — неточность', paragraphs: [], facts: [] },
    llmComment: null,
    suggestedQuestions: [],
    ...partial,
  };
}

describe('coach helpers', () => {
  it('переводит вердикт хода в русскую подпись', () => {
    expect(verdictLabel('best')).toBe('Лучший ход');
    expect(verdictLabel('acceptable')).toBe('Допустимый ход');
    expect(verdictLabel('inaccuracy')).toBe('Неточность');
    expect(verdictLabel('mistake')).toBe('Ошибка');
    expect(verdictLabel('blunder')).toBe('Зевок');
    expect(verdictLabel('unknown')).toBe('unknown');
  });

  it('форматирует потерю шансов в п.п.', () => {
    expect(formatCoachLoss(12.34)).toBe('12.3 п.п.');
    expect(formatCoachLoss(0)).toBe('0.0 п.п.');
    expect(formatCoachLoss(Number.NaN)).toBe('—');
  });

  it('собирает чипы кандидатов без дублей: лучший, сыгранный, допустимые, цель', () => {
    const chips = buildCandidateChips(answer());
    expect(chips.map((item) => item.value)).toEqual(['e2e4', 'f2f3', 'd2d4', 'g1f3']);
    expect(chips[0]).toMatchObject({ label: 'e4', hint: 'лучший ход' });
    expect(chips[1]).toMatchObject({ label: 'f3', hint: 'сыгранный ход' });
    expect(chips[2]).toMatchObject({ label: 'd4', hint: 'допустимый ход' });
    expect(chips[3]).toMatchObject({ label: 'Nf3', hint: 'неточность' });
  });

  it('не дублирует цель, если она уже есть среди кандидатов', () => {
    const chips = buildCandidateChips(
      answer({
        target: {
          uci: 'e2e4',
          san: 'e4',
          verdict: 'best',
          loss: 0,
          winForMoverBefore: 51.8,
          winForMoverAfter: 51.8,
          classification: null,
        },
      }),
    );
    expect(chips.map((item) => item.value)).toEqual(['e2e4', 'f2f3', 'd2d4']);
  });

  it('строит превью варианта по SAN-линии с выбранным шагом', () => {
    const preview = buildSanPreview(START, ['e4', 'e5', 'Nf3'], 1);
    expect(preview).not.toBeNull();
    expect(preview?.steps.length).toBe(4);
    expect(preview?.step).toBe(2);
    expect(preview?.title).toBe('Вариант Stockfish');
    expect(preview?.keys).toEqual([null, 'pv-0', 'pv-1', 'pv-2']);
    expect(preview?.steps[2].san).toBe('e5');
    // некорректная линия не даёт превью
    expect(buildSanPreview(START, ['e4', 'неход'], 0)).not.toBeNull();
    expect(buildSanPreview(START, ['неход'], 0)).toBeNull();
  });

  it('обрезает шаг превью по границам линии', () => {
    const preview = buildSanPreview(START, ['e4', 'e5'], 99);
    expect(preview?.step).toBe(2);
    expect(buildSanPreview(START, ['e4', 'e5'], 0)?.step).toBe(1);
  });

  it('делает названия ходов кликабельными в абзаце о лучшем ходе', () => {
    const data = answer({
      best: { uci: 'e2e4', san: 'e4', rank: 1, winForMover: 51.8, pvSan: ['e4', 'e5', 'Nf3'] },
    });
    const segments = buildCoachTextSegments(
      data,
      'Лучший ход по Stockfish — e4. Шансы белых: 52%. Главный вариант: e4 e5 Nf3.',
      'paragraph',
    );
    const moves = segments.filter((item) => item.move).map((item) => item.text);
    expect(moves).toEqual(['e4', 'e4', 'e5', 'Nf3']);
    const firstMove = segments.find((item) => item.move)!;
    expect(firstMove.move).toMatchObject({
      fen: START,
      line: ['e4', 'e5', 'Nf3'],
      moveIndex: 0,
      lineKind: 'best',
    });
    const lastMove = segments.filter((item) => item.move).at(-1)!;
    expect(lastMove.move).toMatchObject({ moveIndex: 2, lineKind: 'best' });
    // обычный текст сохраняется как текст, не-ходы не становятся кнопками
    expect(segments.map((item) => item.text).join('')).toBe(
      'Лучший ход по Stockfish — e4. Шансы белых: 52%. Главный вариант: e4 e5 Nf3.',
    );
    expect(
      buildCoachTextSegments(data, 'Упражнение 15, оценка 0.3.', 'paragraph').every((item) => !item.move),
    ).toBe(true);
  });

  it('в опровержении кликабельны и сыгранный ход, и ответ соперника, и продолжение линии', () => {
    const data = answer({
      position: {
        fenBefore: START,
        fenAfter: null,
        ply: 0,
        moveNumber: 1,
        mover: 'white',
        playedUci: 'f2f3',
        playedSan: 'f3',
      },
      refutation: {
        uci: 'd7d5',
        san: 'd5',
        winForMoverAfter: 40.9,
        scoreCp: -100,
        scoreMate: null,
        pvSan: ['f3', 'd5', 'd4'],
      },
    });
    const text =
      'После f3 шансы белых меняются. Соперник отвечает d5. Вариант опровержения: f3 d5 d4.';
    const moves = buildCoachTextSegments(data, text, 'paragraph').filter((item) => item.move);
    expect(moves.map((item) => item.text)).toEqual(['f3', 'd5', 'f3', 'd5', 'd4']);
    expect(moves.every((item) => item.move?.lineKind === 'refutation')).toBe(true);
    expect(moves[0].move).toMatchObject({ moveIndex: 0, line: ['f3', 'd5', 'd4'] });
    expect(moves[1].move).toMatchObject({ moveIndex: 1 });
    expect(moves[4].move).toMatchObject({ moveIndex: 2 });
  });

  it('отдельный допустимый ход в списке альтернатив кликабелен от исходной позиции', () => {
    const data = answer();
    const segments = buildCoachTextSegments(
      data,
      'Кроме того, в пределах порога неточности допустимы: d4.',
      'paragraph',
    );
    const move = segments.find((item) => item.move)!;
    expect(move.text).toBe('d4');
    expect(move.move).toMatchObject({
      fen: START,
      line: ['d4'],
      moveIndex: 0,
      lineKind: null,
    });
  });

  it('распознаёт рокировку с шахом в тексте учителя', () => {
    const data = answer({
      best: { uci: 'e1g1', san: 'O-O+', rank: 1, winForMover: 60, pvSan: ['O-O+'] },
    });
    const segments = buildCoachTextSegments(data, 'Лучший ход — O-O+.', 'title');
    const move = segments.find((item) => item.move);
    expect(move?.text).toBe('O-O+');
    expect(move?.move).toMatchObject({ line: ['O-O+'], moveIndex: 0 });
  });
});
