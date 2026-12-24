import type { Difficulty } from '../api';
import { RATING_OPTIONS, presetIdForRange, type RatingRange } from '../puzzle/rating';

interface RatingRangePickerProps {
  difficulties: Difficulty[];
  range: RatingRange;
  onChange: (range: RatingRange) => void;
}

/**
 * Выбор сложности (пресеты) и произвольного диапазона рейтинга задач.
 * Кнопки-пресеты подсвечиваются, только когда диапазон в точности совпадает с их границами.
 */
export function RatingRangePicker({ difficulties, range, onChange }: RatingRangePickerProps) {
  const activePreset = presetIdForRange(range, difficulties);
  const values = new Set<number>(RATING_OPTIONS);
  for (const item of difficulties) {
    values.add(item.min);
    values.add(item.max);
  }
  values.add(range.min);
  values.add(range.max);
  const options = [...values].sort((a, b) => a - b);

  const handleMin = (value: number) => {
    onChange(value > range.max ? { min: value, max: value } : { min: value, max: range.max });
  };
  const handleMax = (value: number) => {
    onChange(value < range.min ? { min: value, max: value } : { min: range.min, max: value });
  };

  return (
    <div className="field">
      <div className="field__label">Сложность</div>
      <div className="segmented" role="group" aria-label="Сложность">
        {difficulties.map((item) => {
          const active = activePreset === item.id;
          return (
            <button
              key={item.id}
              type="button"
              title={`Рейтинг задач ${item.min}–${item.max}`}
              className={`segmented__btn${active ? ' segmented__btn--active' : ''}`}
              aria-pressed={active}
              onClick={() => onChange({ min: item.min, max: item.max })}
            >
              {item.title}
            </button>
          );
        })}
      </div>
      <div className="rating-row">
        <span className="rating-row__label">Рейтинг задач</span>
        <select
          className="rating-select"
          aria-label="Минимальный рейтинг задачи"
          value={range.min}
          onChange={(event) => handleMin(Number(event.target.value))}
        >
          {options.map((value) => (
            <option key={value} value={value}>
              от {value}
            </option>
          ))}
        </select>
        <select
          className="rating-select"
          aria-label="Максимальный рейтинг задачи"
          value={range.max}
          onChange={(event) => handleMax(Number(event.target.value))}
        >
          {options.map((value) => (
            <option key={value} value={value}>
              до {value}
            </option>
          ))}
        </select>
        {activePreset === null && <span className="rating-row__hint">свой диапазон</span>}
      </div>
    </div>
  );
}
