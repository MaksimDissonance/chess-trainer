import { Chess } from 'chess.js';
import { describe, expect, it } from 'vitest';
import type { GameMistake, GameSummary } from '../api';
import {
  applyGameMove,
  buildPvPreview,
  classificationLabel,
  classificationTone,
  DEFAULT_GAME_SETTINGS,
  gameHistoryLength,
  gameHistoryPosition,
  gameStatusText,
  isMySide,
  restartGameAttempt,
  revealGameAttempt,
  startGameAttempt,
} from './games';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

function mistake(partial: Partial<GameMistake> = {}): GameMistake {
  return {
    id: 1,
    gameId: 7,
    ply: 0,
    moveNumber: 1,
    color: 'white',
    playedUci: 'f2f3',
    playedSan: 'f3',
    bestUci: 'e2e4',
    bestSan: 'e4',
    acceptedUcis: ['e2e4', 'd2d4'],
    fen: START,
    evalBeforeCp: 20,
    evalBeforeMate: null,
    evalAfterCp: -300,
    evalAfterMate: null,
    winBefore: 53,
    winAfter: 25,
    loss: 28,
    classification: 'mistake',
    pvSan: ['e4', 'e5', 'Nf3'],
    hintText: 'Присмотритесь к ходу пешки.',
    ...partial,
  };
}

function fenAfter(...sans: string[]): string {
  const chess = new Chess(START);
  for (const san of sans) chess.move(san);
  return chess.fen();
}

function game(partial: Partial<GameSummary> = {}): GameSummary {
  return {
    id: 1,
    white: 'Alice',
    black: 'Bob',
    whiteElo: 1600,
    blackElo: 1700,
    result: '1-0',
    event: null,
    site: null,
    date: '2026.12.25',
    eco: null,
    opening: null,
    movesCount: 10,
    importedAt: '2026-12-25T10:00:00Z',
    analysis: null,
    ...partial,
  };
}

describe('classification helpers', () => {
  it('переводят класс ошибки в подпись и тон', () => {
    expect(classificationLabel('blunder')).toBe('Зевок');
    expect(classificationLabel('mistake')).toBe('Ошибка');
    expect(classificationLabel('inaccuracy')).toBe('Неточность');
    expect(classificationTone('blunder')).toBe('blunder');
  });
});

describe('isMySide', () => {
  it('сравнивает ник без учёта регистра и пробелов', () => {
    const g = game();
    expect(isMySide(g, 'white', '  alice ')).toBe(true);
    expect(isMySide(g, 'black', 'ALICE')).toBe(false);
    expect(isMySide(g, 'black', 'bob')).toBe(true);
    expect(isMySide(g, 'white', '')).toBe(false);
    expect(isMySide(g, 'white', '   ')).toBe(false);
    expect(isMySide(game({ black: 'Alice' }), 'black', 'alice')).toBe(true);
  });
});

describe('buildPvPreview', () => {
  it('строит шаги варианта от позиции ошибки и подсвечивает выбранный ход', () => {
    const preview = buildPvPreview(mistake(), 1);
    expect(preview).not.toBeNull();
    expect(preview!.title).toBe('Вариант Stockfish');
    expect(preview!.steps).toHaveLength(4);
    expect(preview!.steps[0]).toMatchObject({ fen: START, lastMove: null, san: null });
    expect(preview!.steps[1]).toMatchObject({ lastMove: ['e2', 'e4'], san: 'e4' });
    expect(preview!.steps[2]).toMatchObject({ lastMove: ['e7', 'e5'], san: 'e5' });
    expect(preview!.step).toBe(2);
    expect(preview!.keys).toEqual([null, 'pv-0', 'pv-1', 'pv-2']);
  });

  it('прижимает шаг к краям и возвращает null без варианта', () => {
    expect(buildPvPreview(mistake(), 99)!.step).toBe(3);
    expect(buildPvPreview(mistake(), -5)!.step).toBe(1);
    expect(buildPvPreview(mistake({ pvSan: [] }), 0)).toBeNull();
  });
});

describe('попытка: player → wrong → restart / solved / revealed', () => {
  const afterF3 = fenAfter('f3');

  it('неверный ход остаётся на доске с подсветкой, перезапуск возвращает начало', () => {
    const m = mistake();
    const start = startGameAttempt(m);
    expect(start).toMatchObject({ phase: 'player', fen: START, lastMove: null });
    expect(gameHistoryLength(start)).toBe(0);

    const wrong = applyGameMove(start, m, { from: 'f2', to: 'f3' }, afterF3, 'f3');
    expect(wrong.phase).toBe('wrong');
    expect(wrong.fen).toBe(afterF3);
    expect(wrong.lastMove).toBeNull();
    expect(wrong.wrongSquares).toEqual(['f2', 'f3']);
    expect(wrong.playedUci).toBe('f2f3');
    expect(wrong.playedSan).toBe('f3');
    expect(wrong.accepted).toBe(false);
    expect(gameHistoryLength(wrong)).toBe(1);

    const restarted = restartGameAttempt(m);
    expect(restarted).toMatchObject({
      phase: 'player',
      fen: START,
      lastMove: null,
      wrongSquares: null,
      playedUci: null,
      playedSan: null,
    });
  });

  it('принятый ход (включая альтернативу) засчитывается', () => {
    const m = mistake();
    const start = startGameAttempt(m);
    const solved = applyGameMove(start, m, { from: 'e2', to: 'e4' }, fenAfter('e4'), 'e4');
    expect(solved.phase).toBe('solved');
    expect(solved.accepted).toBe(true);
    expect(solved.wrongSquares).toBeNull();
    expect(solved.lastMove).toEqual(['e2', 'e4']);
    expect(gameStatusText(solved, m)).toBe('Верно! Лучший ход — e4.');

    const alt = applyGameMove(start, m, { from: 'd2', to: 'd4' }, fenAfter('d4'), 'd4');
    expect(alt.phase).toBe('solved');
    expect(gameStatusText(alt, m)).toBe('Верно! Ход входит в число лучших; главный — e4.');
  });

  it('ходы в фазе wrong/solved игнорируются', () => {
    const m = mistake();
    const wrong = applyGameMove(startGameAttempt(m), m, { from: 'f2', to: 'f3' }, afterF3, 'f3');
    expect(applyGameMove(wrong, m, { from: 'e2', to: 'e4' }, fenAfter('e4'), 'e4')).toBe(wrong);
  });

  it('показ ответа ставит позицию после лучшего хода', () => {
    const m = mistake();
    const revealed = revealGameAttempt(m);
    expect(revealed.phase).toBe('revealed');
    expect(revealed.fen).toBe(fenAfter('e4'));
    expect(revealed.lastMove).toEqual(['e2', 'e4']);
    expect(revealed.wrongSquares).toBeNull();
    expect(gameStatusText(revealed, m)).toBe('Ответ: лучший ход — e4.');
  });

  it('статусы игрока и ошибки', () => {
    const m = mistake();
    expect(gameStatusText(startGameAttempt(m), m)).toBe('Ход белых — найдите лучший ход.');
    const blackMistake = mistake({ color: 'black' });
    expect(gameStatusText(startGameAttempt(blackMistake), blackMistake)).toBe(
      'Ход чёрных — найдите лучший ход.',
    );
    const wrong = applyGameMove(startGameAttempt(m), m, { from: 'f2', to: 'f3' }, afterF3, 'f3');
    expect(gameStatusText(wrong, m)).toBe('Неверно — перезапустите задачу, чтобы попробовать ещё.');
  });

  it('история попытки: 0 — исходная позиция, 1 — текущая/ошибочная', () => {
    const m = mistake();
    const start = startGameAttempt(m);
    expect(gameHistoryPosition(m, start, 0)).toEqual({ fen: START, lastMove: null, wrongSquares: null });

    const wrong = applyGameMove(start, m, { from: 'f2', to: 'f3' }, afterF3, 'f3');
    expect(gameHistoryPosition(m, wrong, 0)).toEqual({ fen: START, lastMove: null, wrongSquares: null });
    expect(gameHistoryPosition(m, wrong, 1)).toEqual({
      fen: afterF3,
      lastMove: null,
      wrongSquares: ['f2', 'f3'],
    });
    expect(gameHistoryPosition(m, wrong, 99)).toEqual(gameHistoryPosition(m, wrong, 1));

    const revealed = revealGameAttempt(m);
    expect(gameHistoryPosition(m, revealed, 1)).toEqual({
      fen: fenAfter('e4'),
      lastMove: ['e2', 'e4'],
      wrongSquares: null,
    });
  });

  it('настройки по умолчанию совпадают с дизайном', () => {
    expect(DEFAULT_GAME_SETTINGS).toEqual({
      side: 'both',
      inaccuracy: 10,
      mistake: 20,
      blunder: 30,
      movetimeMs: 500,
    });
  });
});
