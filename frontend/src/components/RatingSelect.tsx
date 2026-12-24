import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';

interface RatingSelectProps {
  /** Доступное имя кнопки, например «Минимальный рейтинг задачи». */
  label: string;
  /** Префикс значения на кнопке: «от» или «до». */
  prefix: string;
  value: number;
  options: number[];
  onChange: (value: number) => void;
}

/**
 * Кастомный выпадающий список в стилистике сайта (тёмная тема, аккуратный попап).
 * Поддерживает мышь и клавиатуру: ArrowUp/ArrowDown/Home/End, Enter/Space, Escape, Tab.
 */
export function RatingSelect({ label, prefix, value, options, onChange }: RatingSelectProps) {
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const listId = useId();
  const selectedIndex = Math.max(0, options.indexOf(value));

  function openMenu() {
    setActiveIndex(selectedIndex);
    setOpen(true);
  }

  function closeMenu(focusButton: boolean) {
    setOpen(false);
    setActiveIndex(-1);
    if (focusButton) buttonRef.current?.focus();
  }

  function choose(index: number) {
    const next = options[index];
    if (next !== undefined && next !== value) onChange(next);
    closeMenu(true);
  }

  // Клик вне компонента закрывает список.
  useEffect(() => {
    if (!open) return undefined;
    const onPointerDown = (event: MouseEvent | TouchEvent) => {
      const root = rootRef.current;
      if (root && !root.contains(event.target as Node)) closeMenu(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('touchstart', onPointerDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('touchstart', onPointerDown);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Активный (выбранный или под курсором/клавиатурой) пункт всегда виден в прокрутке.
  useEffect(() => {
    if (!open) return;
    const active = listRef.current?.querySelector<HTMLElement>('[data-active="true"]');
    active?.scrollIntoView({ block: 'nearest' });
  }, [open, activeIndex]);

  function handleKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    if (!open) {
      if (
        event.key === 'ArrowDown' ||
        event.key === 'ArrowUp' ||
        event.key === 'Enter' ||
        event.key === ' '
      ) {
        event.preventDefault();
        openMenu();
      }
      return;
    }
    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault();
        setActiveIndex((index) => Math.min(options.length - 1, (index < 0 ? selectedIndex : index) + 1));
        break;
      case 'ArrowUp':
        event.preventDefault();
        setActiveIndex((index) => Math.max(0, (index < 0 ? selectedIndex : index) - 1));
        break;
      case 'Home':
        event.preventDefault();
        setActiveIndex(0);
        break;
      case 'End':
        event.preventDefault();
        setActiveIndex(options.length - 1);
        break;
      case 'Enter':
      case ' ':
        event.preventDefault();
        if (activeIndex >= 0) choose(activeIndex);
        break;
      case 'Escape':
        event.preventDefault();
        closeMenu(true);
        break;
      case 'Tab':
        closeMenu(false);
        break;
      default:
        break;
    }
  }

  return (
    <div className={`rating-select${open ? ' rating-select--open' : ''}`} ref={rootRef}>
      <button
        ref={buttonRef}
        type="button"
        className="rating-select__button"
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-activedescendant={open && activeIndex >= 0 ? `${listId}-opt-${activeIndex}` : undefined}
        onClick={() => (open ? closeMenu(false) : openMenu())}
        onKeyDown={handleKeyDown}
      >
        <span className="rating-select__value">
          {prefix} {value}
        </span>
        <span className="rating-select__chevron" aria-hidden="true" />
      </button>

      {open && (
        <ul
          ref={listRef}
          id={listId}
          className="rating-select__menu"
          role="listbox"
          aria-label={label}
        >
          {options.map((option, index) => {
            const selected = option === value;
            const active = index === activeIndex;
            return (
              <li
                key={option}
                id={`${listId}-opt-${index}`}
                role="option"
                aria-selected={selected}
                data-active={active ? 'true' : undefined}
                className={`rating-select__option${selected ? ' rating-select__option--selected' : ''}${active ? ' rating-select__option--active' : ''}`}
                onMouseEnter={() => setActiveIndex(index)}
                // Не даём клику по пункту увести фокус с кнопки (нужно для клавиатуры).
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => choose(index)}
              >
                <span>{option}</span>
                {selected && (
                  <span className="rating-select__check" aria-hidden="true">
                    ✓
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
