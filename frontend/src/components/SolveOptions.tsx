import {
  SOLUTION_MOVE_CHOICES,
  TIME_LIMIT_CHOICES,
} from '../puzzle/solveOptions';

interface SolveOptionsProps {
  solutionMoves: number | null;
  timeLimitSec: number | null;
  onSolutionMoves: (value: number | null) => void;
  onTimeLimit: (value: number | null) => void;
}

/**
 * Параметры решения задачи: сколько ходов в решении (любое или 1..5)
 * и лимит времени, отведённый на задачу.
 */
export function SolveOptions({
  solutionMoves,
  timeLimitSec,
  onSolutionMoves,
  onTimeLimit,
}: SolveOptionsProps) {
  return (
    <div className="solve-options">
      <div className="solve-options__row">
        <span className="field__label" title="Сколько ходов должен сделать игрок в решении задачи">
          Ходов в решении
        </span>
        <div className="solve-options__choices" role="group" aria-label="Ходов в решении">
          {SOLUTION_MOVE_CHOICES.map((value) => (
            <button
              key={value === null ? 'any' : value}
              type="button"
              className={`solve-option${solutionMoves === value ? ' solve-option--active' : ''}`}
              aria-pressed={solutionMoves === value}
              title={
                value === null
                  ? 'Любое количество ходов в решении'
                  : `Решение ровно в ${value} ${value === 1 ? 'ход' : 'хода'}`
              }
              onClick={() => onSolutionMoves(value)}
            >
              {value === null ? 'Любое' : value}
            </button>
          ))}
        </div>
      </div>
      <div className="solve-options__row">
        <span className="field__label" title="Сколько времени отводится на одну задачу">
          Лимит времени
        </span>
        <div className="solve-options__choices" role="group" aria-label="Лимит времени на задачу">
          {TIME_LIMIT_CHOICES.map((item) => (
            <button
              key={item.value === null ? 'none' : item.value}
              type="button"
              className={`solve-option${timeLimitSec === item.value ? ' solve-option--active' : ''}`}
              aria-pressed={timeLimitSec === item.value}
              title={
                item.value === null
                  ? 'Без ограничения времени'
                  : `Лимит времени на задачу: ${item.label}`
              }
              onClick={() => onTimeLimit(item.value)}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
