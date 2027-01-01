import { describe, expect, it } from 'vitest';
import { applyPlayerMove, startSession, type SessionState } from './session';
import { buildStatus, canRestartPuzzle, turnLabel } from './status';
import { comboPuzzle, makePuzzle } from './testPuzzles';

describe('turnLabel', () => {
  it('называет очередь хода по цвету', () => {
    expect(turnLabel('white')).toBe('Ход белых');
    expect(turnLabel('black')).toBe('Ход чёрных');
  });
});

describe('buildStatus', () => {
  it('в начале задачи пишет, чей ход, и предлагает найти лучшую комбинацию', () => {
    const white = startSession(comboPuzzle);
    expect(buildStatus(white, false, false, null)).toEqual({
      tone: 'player',
      title: 'Ход белых — найдите лучшую комбинацию.',
    });

    const blackPuzzle = makePuzzle({
      id: 'black',
      fen: 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1',
      moves: ['c7c5', 'g1f3'],
      sideToMove: 'black',
    });
    const black = startSession(blackPuzzle);
    expect(buildStatus(black, false, false, null)).toEqual({
      tone: 'player',
      title: 'Ход чёрных — найдите лучшую комбинацию.',
    });
  });

  it('после первого хода оставляет «Продолжайте комбинацию.»', () => {
    const afterFirst: SessionState = { ...startSession(comboPuzzle), step: 1 };
    expect(buildStatus(afterFirst, false, false, null).title).toBe('Продолжайте комбинацию.');
  });

  it('сохраняет остальные статусы', () => {
    const state = startSession(comboPuzzle);
    const wrong = applyPlayerMove(state, { from: 'd3', to: 'd4' }).state;
    expect(buildStatus(wrong, false, false, null)).toEqual({
      tone: 'wrong',
      title: 'Неверно — перезапустите задачу, чтобы попробовать ещё.',
    });
    expect(buildStatus(null, true, false, null).title).toBe('Загружаем задачу…');
    expect(buildStatus(null, false, false, 'сеть').tone).toBe('error');
    expect(buildStatus(state, false, true, null).tone).toBe('revealed');
  });

  it('в состоянии timeout сообщает, что время вышло, и показывает лимит', () => {
    const timeout: SessionState = { ...startSession(comboPuzzle), phase: 'timeout' };
    expect(buildStatus(timeout, false, false, null).tone).toBe('timeout');
    expect(buildStatus(timeout, false, false, null, 60).title).toContain('Время вышло');
    expect(buildStatus(timeout, false, false, null, 60).title).toContain('1:00');
    expect(buildStatus(timeout, false, false, null).title).toContain('Время вышло');
  });
});

describe('canRestartPuzzle', () => {
  const fresh = startSession(comboPuzzle);
  const withMistake: SessionState = { ...fresh, mistakes: 1 };

  it('появляется только после ошибки в текущей задаче', () => {
    expect(canRestartPuzzle(null, false, false)).toBe(false);
    expect(canRestartPuzzle(fresh, false, false)).toBe(false);
    expect(canRestartPuzzle(withMistake, false, false)).toBe(true);
    expect(canRestartPuzzle({ ...withMistake, phase: 'wrong' }, false, false)).toBe(true);
    expect(canRestartPuzzle({ ...withMistake, phase: 'opponent' }, false, false)).toBe(true);
  });

  it('скрывается при загрузке, показе решения и после решения', () => {
    expect(canRestartPuzzle(withMistake, true, false)).toBe(false);
    expect(canRestartPuzzle(withMistake, false, true)).toBe(false);
    expect(canRestartPuzzle({ ...withMistake, phase: 'solved' }, false, false)).toBe(false);
    expect(canRestartPuzzle({ ...withMistake, phase: 'revealed' }, false, false)).toBe(false);
    expect(canRestartPuzzle({ ...withMistake, phase: 'timeout' }, false, false)).toBe(false);
  });
});
