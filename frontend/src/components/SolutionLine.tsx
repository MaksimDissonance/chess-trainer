interface SolutionLineProps {
  /** SAN-ходы решения по порядку. */
  moves: string[];
  /** Номер просматриваемого полухода (0 — начало задачи, moves.length — конец). */
  activePly: number;
  onSelect: (moveIndex: number) => void;
}

/** Строка решения: каждый ход — кнопка; клик показывает позицию после этого хода. */
export function SolutionLine({ moves, activePly, onSelect }: SolutionLineProps) {
  return (
    <div className="solution-line" aria-label="Ходы решения">
      {moves.map((san, index) => {
        const active = activePly === index + 1;
        return (
          <button
            key={`${index}-${san}`}
            type="button"
            className={`solution-move${active ? ' solution-move--active' : ''}`}
            title={`Позиция после хода ${index + 1}: ${san}`}
            aria-current={active ? 'true' : undefined}
            onClick={() => onSelect(index)}
          >
            {san}
          </button>
        );
      })}
    </div>
  );
}

interface ReviewNavProps {
  canPrev: boolean;
  canNext: boolean;
  onPrev: () => void;
  onNext: () => void;
}

/** Кнопки-стрелки под «Показать решение»: шаг назад/вперёд по ходам решения. */
export function ReviewNav({ canPrev, canNext, onPrev, onNext }: ReviewNavProps) {
  return (
    <div className="review-nav" role="group" aria-label="Перемещение по решению">
      <button
        type="button"
        className="review-nav__btn"
        aria-label="Предыдущий ход"
        title="Предыдущий ход (←)"
        disabled={!canPrev}
        onClick={onPrev}
      >
        <span className="review-nav__chevron review-nav__chevron--prev" aria-hidden="true" />
      </button>
      <button
        type="button"
        className="review-nav__btn"
        aria-label="Следующий ход"
        title="Следующий ход (→)"
        disabled={!canNext}
        onClick={onNext}
      >
        <span className="review-nav__chevron review-nav__chevron--next" aria-hidden="true" />
      </button>
    </div>
  );
}
