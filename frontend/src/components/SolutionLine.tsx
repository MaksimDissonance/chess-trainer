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
  /** Доступные имена кнопок (для навигации по варианту теории — свои). */
  prevLabel?: string;
  nextLabel?: string;
  /** Компактный вариант (внутри всплывающей теории). */
  compact?: boolean;
}

/** Кнопки-стрелки «‹» / «›»: шаг назад/вперёд по ходам решения, истории или варианта теории. */
export function ReviewNav({
  canPrev,
  canNext,
  onPrev,
  onNext,
  prevLabel = 'Предыдущий ход',
  nextLabel = 'Следующий ход',
  compact = false,
}: ReviewNavProps) {
  return (
    <div
      className={`review-nav${compact ? ' review-nav--compact' : ''}`}
      role="group"
      aria-label="Перемещение по ходам"
    >
      <button
        type="button"
        className="review-nav__btn"
        aria-label={prevLabel}
        title={`${prevLabel} (←)`}
        disabled={!canPrev}
        onClick={onPrev}
      >
        <span className="review-nav__chevron review-nav__chevron--prev" aria-hidden="true" />
      </button>
      <button
        type="button"
        className="review-nav__btn"
        aria-label={nextLabel}
        title={`${nextLabel} (→)`}
        disabled={!canNext}
        onClick={onNext}
      >
        <span className="review-nav__chevron review-nav__chevron--next" aria-hidden="true" />
      </button>
    </div>
  );
}
