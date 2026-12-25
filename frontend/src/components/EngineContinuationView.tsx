import type { ReactNode } from 'react';
import type { ContinuationState } from '../puzzle/games';
import { ReviewNav, SolutionLine } from './SolutionLine';

interface EngineContinuationViewProps {
  state: ContinuationState;
  reviewStep: number;
  historyTotal: number;
  viewingHistory: boolean;
  onPreviewMove: (moveIndex: number) => void;
  onPrev: () => void;
  onNext: () => void;
  onPlayBest: () => void;
  onExit: () => void;
  exitLabel: string;
  nextLabel: string;
  onNextTask: () => void;
  /** Бейджи задачи (мотив/рейтинг/сторона и т. п.). */
  meta?: ReactNode;
  /** Дополнительная строка под статусом (например, партия источник). */
  source?: ReactNode;
}

/**
 * Общий вид продолжения варианта против Stockfish для задач, дебютов, теории и анализа партий:
 * статус, лучший ход для хода пользователя, строка ходов, оценка ходов пользователя и стрелки.
 */
export function EngineContinuationView({
  state,
  reviewStep,
  historyTotal,
  viewingHistory,
  onPreviewMove,
  onPrev,
  onNext,
  onPlayBest,
  onExit,
  exitLabel,
  nextLabel,
  onNextTask,
  meta,
  source,
}: EngineContinuationViewProps) {
  const moves = state.steps.slice(1).map((step) => step.san ?? '');
  let tone = 'player';
  let text = 'Продолжение варианта — ваш ход.';
  if (viewingHistory) {
    tone = 'idle';
    text = `Просмотр: ход ${reviewStep} из ${historyTotal}. Нажмите «›», чтобы вернуться к текущей позиции.`;
  } else if (state.error) {
    tone = 'wrong';
    text = `Не удалось продолжить вариант: ${state.error}`;
  } else if (state.finished && state.resultText) {
    tone = state.userWon ? 'solved' : 'idle';
    text = state.resultText;
  } else if (state.thinking) {
    tone = 'loading';
    text = 'Stockfish отвечает…';
  }
  const activePly = viewingHistory ? reviewStep : moves.length;
  const showBest = !viewingHistory && !state.finished && !state.thinking && !state.error;

  return (
    <>
      <div
        className={`status-card status-card--${tone}${state.thinking ? ' status-card--dim' : ''}`}
        aria-live="polite"
      >
        <div className="puzzle-meta">
          {meta}
          <span className="badge">Продолжение варианта</span>
        </div>
        <div className="status-text">{text}</div>
        {source}
        <div className="game-continuation">
          <div className="field__label">Продолжение варианта</div>
          {showBest && (
            <div className="game-best-move">
              <span>Лучший ход {state.side === 'white' ? 'белых' : 'чёрных'}:</span>
              {state.best ? (
                <button
                  type="button"
                  className="move-link game-best-move__san"
                  title={`Сыграть лучший ход ${state.best.bestSan}`}
                  onClick={onPlayBest}
                >
                  {state.best.bestSan}
                </button>
              ) : state.bestError ? (
                <span className="game-best-move__error">{state.bestError}</span>
              ) : (
                <span className="game-best-move__loading">
                  {state.bestLoading ? 'ищем…' : '…'}
                </span>
              )}
            </div>
          )}
          {moves.length > 0 ? (
            <SolutionLine moves={moves} activePly={activePly} onSelect={onPreviewMove} />
          ) : (
            <p className="game-continuation__empty">
              {state.thinking
                ? 'Stockfish думает…'
                : 'Сделайте ход — Stockfish ответит лучшим продолжением.'}
            </p>
          )}
          {state.grades.length > 0 && (
            <div className="game-grades" aria-label="Проверка ваших ходов">
              <div className="field__label">Ваши ходы</div>
              <ul className="game-grades__list">
                {state.grades.map((grade) => (
                  <li
                    key={`${grade.stepIndex}-${grade.uci}`}
                    className={`game-grade ${
                      grade.isBest === true
                        ? 'game-grade--best'
                        : grade.isBest === false
                          ? 'game-grade--worse'
                          : 'game-grade--unknown'
                    }`}
                  >
                    <span className="game-grade__san">{grade.san}</span>
                    {grade.isBest === true ? (
                      <span className="game-grade__note">лучший ход</span>
                    ) : grade.isBest === false ? (
                      <span className="game-grade__note">
                        не лучший{grade.bestSan ? `, лучший — ${grade.bestSan}` : ''}
                      </span>
                    ) : (
                      <span className="game-grade__note">лучший ход не проверен</span>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </div>
      <div className="panel__actions">
        <button type="button" className="btn btn--primary" onClick={onNextTask}>
          {nextLabel}
        </button>
        <button type="button" className="btn btn--secondary" onClick={onExit}>
          {exitLabel}
        </button>
        {historyTotal > 0 && (
          <ReviewNav
            canPrev={reviewStep > 0}
            canNext={reviewStep < historyTotal}
            onPrev={onPrev}
            onNext={onNext}
          />
        )}
      </div>
    </>
  );
}
