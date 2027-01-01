export type AppMode = 'tactics' | 'openings' | 'games' | 'settings';

interface SidebarProps {
  mode: AppMode;
  onSelectMode: (mode: AppMode) => void;
  /** Решено задач за всё время (тактика, дебютные задачи, тренировка ошибок). */
  solvedTotal: number;
}

export function Sidebar({ mode, onSelectMode, solvedTotal }: SidebarProps) {
  return (
    <aside className="sidebar">
      <div className="sidebar__logo">
        <span className="sidebar__logo-icon" aria-hidden="true">
          ♞
        </span>
        <span>Тренер</span>
      </div>

      <nav className="sidebar__nav" aria-label="Разделы">
        <button
          type="button"
          className={`sidebar__item${mode === 'tactics' ? ' sidebar__item--active' : ''}`}
          aria-current={mode === 'tactics' ? 'page' : undefined}
          onClick={() => onSelectMode('tactics')}
        >
          <span className="sidebar__item-icon" aria-hidden="true">
            🎯
          </span>
          Задачи
        </button>
        <button
          type="button"
          className={`sidebar__item${mode === 'openings' ? ' sidebar__item--active' : ''}`}
          aria-current={mode === 'openings' ? 'page' : undefined}
          onClick={() => onSelectMode('openings')}
        >
          <span className="sidebar__item-icon" aria-hidden="true">
            📖
          </span>
          Дебюты
        </button>
        <button
          type="button"
          className={`sidebar__item${mode === 'games' ? ' sidebar__item--active' : ''}`}
          aria-current={mode === 'games' ? 'page' : undefined}
          onClick={() => onSelectMode('games')}
        >
          <span className="sidebar__item-icon" aria-hidden="true">
            📊
          </span>
          Анализ партий
        </button>
        <button
          type="button"
          className={`sidebar__item${mode === 'settings' ? ' sidebar__item--active' : ''}`}
          aria-current={mode === 'settings' ? 'page' : undefined}
          onClick={() => onSelectMode('settings')}
        >
          <span className="sidebar__item-icon" aria-hidden="true">
            ⚙️
          </span>
          Настройки
        </button>
      </nav>

      <div
        className="sidebar__counter"
        data-testid="solved-total"
        title="Решено задач за всё время: тактика, дебютные задачи и тренировка ошибок"
      >
        <span className="sidebar__counter-value">{solvedTotal}</span>
        <span className="sidebar__counter-label">решено задач</span>
      </div>

      <div className="sidebar__footer">
        Тактика на задачах Lichess.
        <br />
        Дебюты: французская защита и лондонская система.
      </div>
    </aside>
  );
}
