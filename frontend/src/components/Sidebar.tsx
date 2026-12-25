export type AppMode = 'tactics' | 'openings' | 'games' | 'settings';

interface SidebarProps {
  mode: AppMode;
  onSelectMode: (mode: AppMode) => void;
}

export function Sidebar({ mode, onSelectMode }: SidebarProps) {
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
        <button type="button" className="sidebar__item" disabled>
          <span className="sidebar__item-icon" aria-hidden="true">
            🤖
          </span>
          Игра с ботом
          <span className="sidebar__badge">скоро</span>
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

      <div className="sidebar__footer">
        Тактика на задачах Lichess.
        <br />
        Дебюты: французская защита и лондонская система.
      </div>
    </aside>
  );
}
