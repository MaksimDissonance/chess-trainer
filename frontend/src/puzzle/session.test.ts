import { describe, expect, it } from 'vitest';
import { Chess } from 'chess.js';
import {
  applyOpponentReply,
  applyPlayerMove,
  historyLength,
  historyPosition,
  positionAtPly,
  revealSolution,
  reviewPosition,
  startSession,
  type PromoPiece,
  type SessionState,
} from './session';
import { altMatePuzzle, comboPuzzle, promoPuzzle } from './testPuzzles';

function uciMove(uci: string) {
  return {
    from: uci.slice(0, 2),
    to: uci.slice(2, 4),
    promotion: uci.length > 4 ? (uci[4] as PromoPiece) : undefined,
  };
}

function replay(fen: string, moves: string[]): string {
  const chess = new Chess(fen);
  for (const uci of moves) chess.move(uciMove(uci));
  return chess.fen();
}

const COMBO_SAN = ['Rxe7', 'Qb1+', 'Nc1', 'Qxc1+', 'Qxc1'];

describe('startSession', () => {
  it('создаёт начальное состояние из задачи', () => {
    const state = startSession(comboPuzzle);
    expect(state.phase).toBe('player');
    expect(state.step).toBe(0);
    expect(state.fen).toBe(comboPuzzle.fen);
    expect(state.lastMove).toBeNull();
    expect(state.mistakes).toBe(0);
    expect(state.wrongSquares).toBeNull();
    expect(state.solutionSan).toEqual([]);
    expect(state.playerColor).toBe('white');
  });
});

describe('applyPlayerMove', () => {
  it('нелегальный ход возвращает illegal и не меняет состояние', () => {
    const state = startSession(comboPuzzle);
    const result = applyPlayerMove(state, { from: 'a1', to: 'a8' });
    expect(result.kind).toBe('illegal');
    expect(result.state).toEqual(state);
  });

  it('неверный ход засчитывается и остаётся на доске: фигура на поле назначения, оба поля подсвечены', () => {
    const state = startSession(comboPuzzle);
    const result = applyPlayerMove(state, { from: 'd3', to: 'd4' });
    expect(result.kind).toBe('wrong');
    expect(result.state.phase).toBe('wrong');
    // на доске показывается позиция после ошибочного хода (до перезапуска задачи)
    expect(result.state.fen).toBe(replay(comboPuzzle.fen, ['d3d4']));
    expect(result.state.lastMove).toBeNull();
    expect(result.state.step).toBe(0);
    expect(result.state.mistakes).toBe(1);
    expect(result.state.wrongSquares).toEqual(['d3', 'd4']);
    expect(result.state.solutionSan).toEqual([]);
  });

  it('перезапуск задачи (startSession) возвращает исходную позицию и сбрасывает ошибки задачи', () => {
    const wrong = applyPlayerMove(startSession(comboPuzzle), { from: 'd3', to: 'd4' }).state;
    const restarted = startSession(comboPuzzle);
    expect(restarted.phase).toBe('player');
    expect(restarted.wrongSquares).toBeNull();
    expect(restarted.fen).toBe(comboPuzzle.fen);
    expect(restarted.mistakes).toBe(0);
    expect(wrong.phase).toBe('wrong');
  });

  it('во время фазы wrong ходы игнорируются (пока задачу не перезапустили)', () => {
    const wrong = applyPlayerMove(startSession(comboPuzzle), { from: 'd3', to: 'd4' }).state;
    const result = applyPlayerMove(wrong, { from: 'e6', to: 'e7' });
    expect(result.kind).toBe('illegal');
    expect(result.state).toEqual(wrong);
  });

  it('верный первый ход переводит в фазу ответа соперника', () => {
    const state = startSession(comboPuzzle);
    const result = applyPlayerMove(state, { from: 'e6', to: 'e7' });
    expect(result.kind).toBe('correct');
    expect(result.state.phase).toBe('opponent');
    expect(result.state.step).toBe(1);
    expect(result.state.fen).toBe(replay(comboPuzzle.fen, ['e6e7']));
    expect(result.state.lastMove).toEqual(['e6', 'e7']);
    expect(result.state.solutionSan).toEqual(['Rxe7']);
  });

  it('полная цепочка ходов приводит к solved и правильной SAN-строке', () => {
    let state: SessionState = startSession(comboPuzzle);
    const kinds: string[] = [];
    const playerMoves = comboPuzzle.moves.filter((_, i) => i % 2 === 0);
    playerMoves.forEach((uci, idx) => {
      const result = applyPlayerMove(state, uciMove(uci));
      kinds.push(result.kind);
      state = result.state;
      if (result.kind === 'correct') {
        expect(state.phase).toBe('opponent');
        state = applyOpponentReply(state);
        expect(state.phase).toBe('player');
        const reply = comboPuzzle.moves[idx * 2 + 1];
        expect(state.lastMove).toEqual([reply.slice(0, 2), reply.slice(2, 4)]);
      }
    });
    expect(kinds).toEqual(['correct', 'correct', 'solved']);
    expect(state.phase).toBe('solved');
    expect(state.step).toBe(5);
    expect(state.solutionSan).toEqual(COMBO_SAN);
    expect(state.fen).toBe(replay(comboPuzzle.fen, comboPuzzle.moves));
    expect(state.mistakes).toBe(0);
  });
});

describe('applyOpponentReply', () => {
  it('применяет ответ соперника и возвращает ход игроку', () => {
    const afterMove = applyPlayerMove(startSession(comboPuzzle), { from: 'e6', to: 'e7' }).state;
    const afterReply = applyOpponentReply(afterMove);
    expect(afterReply.phase).toBe('player');
    expect(afterReply.step).toBe(2);
    expect(afterReply.lastMove).toEqual(['b2', 'b1']);
    expect(afterReply.solutionSan).toEqual(['Rxe7', 'Qb1+']);
    expect(afterReply.fen).toBe(replay(comboPuzzle.fen, ['e6e7', 'b2b1']));
  });

  it('в фазе player ничего не делает', () => {
    const state = startSession(comboPuzzle);
    expect(applyOpponentReply(state)).toEqual(state);
  });
});

describe('альтернативный мат в mateIn1', () => {
  it('засчитывает другой мат и показывает в решении фактический ход игрока', () => {
    const result = applyPlayerMove(startSession(altMatePuzzle), { from: 'b1', to: 'b8' });
    expect(result.kind).toBe('solved');
    expect(result.state.phase).toBe('solved');
    expect(result.state.solutionSan).toEqual(['Rb8#']);
    expect(result.state.step).toBe(0);
    expect(new Chess(result.state.fen).isCheckmate()).toBe(true);
  });

  it('обычный неверный ход (не мат) в mateIn1 — ошибка', () => {
    const result = applyPlayerMove(startSession(altMatePuzzle), { from: 'a1', to: 'a2' });
    expect(result.kind).toBe('wrong');
    expect(result.state.mistakes).toBe(1);
  });
});

describe('превращение пешки', () => {
  it('ход пешкой на последнюю горизонталь без выбора фигуры нелегален', () => {
    const result = applyPlayerMove(startSession(promoPuzzle), { from: 'g7', to: 'g8' });
    expect(result.kind).toBe('illegal');
  });

  it('неверная фигура — ошибка с превращённой фигурой на доске; после перезапуска верная фигура засчитывается', () => {
    const wrong = applyPlayerMove(startSession(promoPuzzle), { from: 'g7', to: 'g8', promotion: 'n' });
    expect(wrong.kind).toBe('wrong');
    expect(wrong.state.fen).toBe(replay(promoPuzzle.fen, ['g7g8n']));
    expect(wrong.state.wrongSquares).toEqual(['g7', 'g8']);
    expect(wrong.state.mistakes).toBe(1);
    // пока задачу не перезапустили, ходы игнорируются
    expect(applyPlayerMove(wrong.state, { from: 'g7', to: 'g8', promotion: 'q' }).kind).toBe('illegal');

    const solved = applyPlayerMove(startSession(promoPuzzle), { from: 'g7', to: 'g8', promotion: 'q' });
    expect(solved.kind).toBe('solved');
    expect(solved.state.solutionSan).toEqual(['g8=Q#']);
    expect(new Chess(solved.state.fen).isCheckmate()).toBe(true);
  });
});

describe('revealSolution', () => {
  it('из начала задачи проигрывает все ходы по одному', () => {
    const state = startSession(comboPuzzle);
    const { state: revealed, frames } = revealSolution(state);
    expect(frames).toHaveLength(5);
    expect(frames.map((f) => f.lastMove)).toEqual([
      ['e6', 'e7'],
      ['b2', 'b1'],
      ['b3', 'c1'],
      ['b1', 'c1'],
      ['h6', 'c1'],
    ]);
    expect(frames[4].fen).toBe(revealed.fen);
    expect(revealed.fen).toBe(replay(comboPuzzle.fen, comboPuzzle.moves));
    expect(revealed.phase).toBe('revealed');
    expect(revealed.step).toBe(5);
    expect(revealed.solutionSan).toEqual(COMBO_SAN);
    expect(revealed.wrongSquares).toBeNull();
  });

  it('из середины решения продолжает с текущего места и сохраняет уже сыгранные ходы', () => {
    const afterMove = applyPlayerMove(startSession(comboPuzzle), { from: 'e6', to: 'e7' }).state;
    const mid = applyOpponentReply(afterMove);
    const { state: revealed, frames } = revealSolution(mid);
    expect(frames).toHaveLength(3);
    expect(revealed.solutionSan).toEqual(COMBO_SAN);
    expect(revealed.fen).toBe(replay(comboPuzzle.fen, comboPuzzle.moves));
  });

  it('после ошибки решение проигрывается с позиции до ошибки', () => {
    const wrong = applyPlayerMove(startSession(comboPuzzle), { from: 'd3', to: 'd4' }).state;
    expect(wrong.fen).not.toBe(comboPuzzle.fen); // ошибочный ход остался на доске
    const { state: revealed, frames } = revealSolution(wrong);
    expect(frames).toHaveLength(5);
    expect(frames[0].lastMove).toEqual(['e6', 'e7']);
    expect(revealed.wrongSquares).toBeNull();
    expect(revealed.solutionSan).toEqual(COMBO_SAN);
    expect(revealed.fen).toBe(replay(comboPuzzle.fen, comboPuzzle.moves));
  });

  it('для уже решённой задачи возвращает пустые frames и то же состояние', () => {
    const solved = applyPlayerMove(startSession(altMatePuzzle), { from: 'b1', to: 'b8' }).state;
    const { state, frames } = revealSolution(solved);
    expect(frames).toEqual([]);
    expect(state).toEqual(solved);
  });
});

describe('просмотр решения (positionAtPly / reviewPosition)', () => {
  it('positionAtPly возвращает позицию после N полуходов от начала задачи', () => {
    const state = startSession(comboPuzzle);
    expect(positionAtPly(state, 0)).toEqual({ fen: comboPuzzle.fen, lastMove: null });
    const after1 = positionAtPly(state, 1);
    expect(after1.fen).toBe(replay(comboPuzzle.fen, ['e6e7']));
    expect(after1.lastMove).toEqual(['e6', 'e7']);
    const all = positionAtPly(state, 99);
    expect(all.fen).toBe(replay(comboPuzzle.fen, comboPuzzle.moves));
    expect(all.lastMove).toEqual(['h6', 'c1']);
  });

  it('reviewPosition: конец решения — конечная позиция задачи, промежуточные — по ходам решения', () => {
    const revealed = revealSolution(startSession(comboPuzzle)).state;
    expect(revealed.phase).toBe('revealed');
    expect(reviewPosition(revealed, 5)).toEqual({ fen: revealed.fen, lastMove: revealed.lastMove });
    expect(reviewPosition(revealed, 2)).toEqual(positionAtPly(revealed, 2));
    expect(reviewPosition(revealed, 0)).toEqual({ fen: comboPuzzle.fen, lastMove: null });
    // шаг больше длины решения прижимается к конечной позиции
    expect(reviewPosition(revealed, 99).fen).toBe(revealed.fen);
  });

  it('reviewPosition для альтернативного мата: конец — фактическая позиция (b1b8), шаг назад — начало', () => {
    const solved = applyPlayerMove(startSession(altMatePuzzle), { from: 'b1', to: 'b8' }).state;
    expect(solved.phase).toBe('solved');
    expect(solved.solutionSan).toEqual(['Rb8#']);
    expect(reviewPosition(solved, 1)).toEqual({ fen: solved.fen, lastMove: ['b1', 'b8'] });
    expect(reviewPosition(solved, 0)).toEqual({ fen: altMatePuzzle.fen, lastMove: null });
  });
});

describe('история ходов текущей попытки (historyLength / historyPosition)', () => {
  it('в начале задачи история пуста, нулевая позиция — исходная', () => {
    const state = startSession(comboPuzzle);
    expect(historyLength(state)).toBe(0);
    expect(historyPosition(state, 0)).toEqual({
      fen: comboPuzzle.fen,
      lastMove: null,
      wrongSquares: null,
    });
  });

  it('после наших ходов и ответов соперника история растёт по полуходам', () => {
    const afterOur = applyPlayerMove(startSession(comboPuzzle), { from: 'e6', to: 'e7' }).state;
    expect(historyLength(afterOur)).toBe(1);
    expect(historyPosition(afterOur, 1)).toEqual({
      fen: replay(comboPuzzle.fen, ['e6e7']),
      lastMove: ['e6', 'e7'],
      wrongSquares: null,
    });
    const afterReply = applyOpponentReply(afterOur);
    expect(historyLength(afterReply)).toBe(2);
    expect(historyPosition(afterReply, 2)).toEqual({
      fen: replay(comboPuzzle.fen, ['e6e7', 'b2b1']),
      lastMove: ['b2', 'b1'],
      wrongSquares: null,
    });
    expect(historyPosition(afterReply, 1)).toEqual({
      fen: replay(comboPuzzle.fen, ['e6e7']),
      lastMove: ['e6', 'e7'],
      wrongSquares: null,
    });
    // индекс прижимается к границам истории
    expect(historyPosition(afterReply, 99)).toEqual(historyPosition(afterReply, 2));
  });

  it('в фазе wrong ошибочный ход — последний элемент истории, на ранних шагах подсветки ошибки нет', () => {
    const wrong = applyPlayerMove(startSession(comboPuzzle), { from: 'd3', to: 'd4' }).state;
    expect(historyLength(wrong)).toBe(1);
    expect(historyPosition(wrong, 1)).toEqual({
      fen: replay(comboPuzzle.fen, ['d3d4']),
      lastMove: null,
      wrongSquares: ['d3', 'd4'],
    });
    expect(historyPosition(wrong, 0)).toEqual({
      fen: comboPuzzle.fen,
      lastMove: null,
      wrongSquares: null,
    });
  });

  it('для решённой задачи и показанного решения последний элемент — конечная позиция', () => {
    const solvedAlt = applyPlayerMove(startSession(altMatePuzzle), { from: 'b1', to: 'b8' }).state;
    expect(historyLength(solvedAlt)).toBe(1);
    expect(historyPosition(solvedAlt, 1)).toEqual({
      fen: solvedAlt.fen,
      lastMove: ['b1', 'b8'],
      wrongSquares: null,
    });
    expect(historyPosition(solvedAlt, 0)).toEqual({
      fen: altMatePuzzle.fen,
      lastMove: null,
      wrongSquares: null,
    });

    const revealed = revealSolution(startSession(comboPuzzle)).state;
    expect(historyLength(revealed)).toBe(5);
    expect(historyPosition(revealed, 5)).toEqual({
      fen: revealed.fen,
      lastMove: revealed.lastMove,
      wrongSquares: null,
    });
    expect(historyPosition(revealed, 2).fen).toBe(replay(comboPuzzle.fen, comboPuzzle.moves.slice(0, 2)));
  });
});
