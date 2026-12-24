export function Sidebar() {
  return (
    <aside className="sidebar">
      <div className="sidebar__logo">
        <span className="sidebar__logo-icon" aria-hidden="true">
          ♞
        </span>
        <span>Тренер</span>
      </div>

      <nav className="sidebar__nav" aria-label="Разделы">
        <button type="button" className="sidebar__item sidebar__item--active" aria-current="page">
          <span className="sidebar__item-icon" aria-hidden="true">
            🎯
          </span>
          Задачи
        </button>
        <button type="button" className="sidebar__item" disabled>
          <span className="sidebar__item-icon" aria-hidden="true">
            📊
          </span>
          Анализ партий
          <span className="sidebar__badge">скоро</span>
        </button>
        <button type="button" className="sidebar__item" disabled>
          <span className="sidebar__item-icon" aria-hidden="true">
            🤖
          </span>
          Игра с ботом
          <span className="sidebar__badge">скоро</span>
        </button>
      </nav>

      <div className="sidebar__footer">
        Тактика на задачах Lichess.
        <br />
        10 приёмов · 3 уровня сложности.
      </div>
    </aside>
  );
}
