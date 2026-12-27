import { Chess } from 'chess.js';
import { describe, expect, it } from 'vitest';
import type { GameMistake, GameSummary } from '../api';
import {
  appendContinuationStep,
  applyGameMove,
  buildPvPreview,
  classificationLabel,
  classificationTone,
  continuationResult,
  continuationTurn,
  DEFAULT_GAME_SETTINGS,
  gameHistoryLength,
  gameHistoryPosition,
  gameStatusText,
  gradeContinuationMove,
  isMySide,
  parseGameSettings,
  restartGameAttempt,
  revealGameAttempt,
  startContinuationState,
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

  it('пороги анализа задаются системой, в настройках пользователя только сторона', () => {
    expect(DEFAULT_GAME_SETTINGS).toEqual({ side: 'both' });
  });

  it('из сохранённых настроек берётся только сторона, старые пороги и время игнорируются', () => {
    expect(parseGameSettings(null)).toEqual({ side: 'both' });
    expect(
      parseGameSettings({
        side: 'white',
        inaccuracy: 1,
        mistake: 2,
        blunder: 3,
        movetimeMs: 50,
      }),
    ).toEqual({ side: 'white' });
    expect(parseGameSettings({ side: 'black', inaccuracy: 'bad' })).toEqual({ side: 'black' });
    expect(parseGameSettings({ side: 'weird' })).toEqual({ side: 'both' });
  });
});

describe('продолжение варианта против Stockfish', () => {
  // Мат чёрными (белые получили мат на h4) и пат.
  const BLACK_MATE = 'rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3';
  const STALEMATE = '7k/5Q2/6K1/8/8/8/8/8 b - - 0 1';

  it('определяет ход и итог партии для пользователя', () => {
    expect(continuationTurn(START)).toBe('white');
    expect(continuationTurn(fenAfter('e4'))).toBe('black');
    expect(continuationResult(START, 'white')).toEqual({ finished: false, text: null, userWon: null });
    expect(continuationResult(BLACK_MATE, 'black')).toEqual({
      finished: true,
      userWon: true,
      text: 'Мат! Позиция выиграна.',
    });
    expect(continuationResult(BLACK_MATE, 'white')).toEqual({
      finished: true,
      userWon: false,
      text: 'Мат — Stockfish выиграл.',
    });
    expect(continuationResult(STALEMATE, 'white')).toEqual({
      finished: true,
      userWon: false,
      text: 'Ничья: пат.',
    });
  });

  it('стартует с позиции после хода и добавляет ходы с пересчётом итога', () => {
    const m = mistake();
    const solved = applyGameMove(startGameAttempt(m), m, { from: 'e2', to: 'e4' }, fenAfter('e4'), 'e4');
    const continuation = startContinuationState(m, solved);
    expect(continuation.active).toBe(true);
    expect(continuation.side).toBe('white');
    expect(continuation.steps).toHaveLength(1);
    expect(continuation.steps[0]).toMatchObject({
      fen: fenAfter('e4'),
      lastMove: ['e2', 'e4'],
      san: null,
    });
    expect(continuation.finished).toBe(false);
    expect(continuation.thinking).toBe(false);

    const afterReply = appendContinuationStep(continuation, {
      fen: fenAfter('e4', 'e5'),
      lastMove: ['e7', 'e5'],
      san: 'e5',
    });
    expect(afterReply.steps).toHaveLength(2);
    expect(afterReply.steps[1].san).toBe('e5');
    expect(afterReply.finished).toBe(false);

    const afterMate = appendContinuationStep(afterReply, {
      fen: BLACK_MATE,
      lastMove: ['d8', 'h4'],
      san: 'Qh4#',
    });
    expect(afterMate.finished).toBe(true);
    expect(afterMate.userWon).toBe(false);
    expect(afterMate.resultText).toBe('Мат — Stockfish выиграл.');

    // Если после хода партия сразу завершена, продолжение уже закончено.
    const done = startContinuationState(m, {
      ...solved,
      fen: STALEMATE,
      lastMove: ['f7', 'f7'],
    });
    expect(done.finished).toBe(true);
    expect(done.resultText).toBe('Ничья: пат.');
  });

  it('оценивает ходы пользователя по лучшему ходу Stockfish', () => {
    const m = mistake();
    const solved = applyGameMove(startGameAttempt(m), m, { from: 'e2', to: 'e4' }, fenAfter('e4'), 'e4');
    const base = startContinuationState(m, solved);
    const withBest = {
      ...base,
      best: { bestUci: 'e7e5', bestSan: 'e5', fenAfter: fenAfter('e4', 'e5') },
    };
    const afterBest = gradeContinuationMove(withBest, 2, 'e5', 'e7e5');
    expect(afterBest.grades).toHaveLength(1);
    expect(afterBest.grades[0]).toEqual({
      stepIndex: 2,
      san: 'e5',
      uci: 'e7e5',
      isBest: true,
      bestSan: 'e5',
      bestUci: 'e7e5',
    });
    const afterWorse = gradeContinuationMove(withBest, 2, 'd6', 'd7d6');
    expect(afterWorse.grades[0].isBest).toBe(false);
    expect(afterWorse.grades[0].bestSan).toBe('e5');
    const unknown = gradeContinuationMove(base, 2, 'e5', 'e7e5');
    expect(unknown.grades[0].isBest).toBeNull();
    const mating = gradeContinuationMove(base, 4, 'Qh4#', 'd8h4', true);
    expect(mating.grades[0].isBest).toBe(true);
  });
});
