import { useState } from 'react';
import type { Stats } from '../puzzle/status';
import type { TheoryStats } from '../puzzle/theoryStats';

interface SettingsPanelProps {
  tacticsStats: Stats;
  openingsStats: Stats;
  theoryStats: TheoryStats;
  onResetStats: () => void;
  onResetPreferences: () => void;
}

type ConfirmKind = 'stats' | 'prefs' | null;

export function SettingsPanel({
  tacticsStats,
  openingsStats,
  theoryStats,
  onResetStats,
  onResetPreferences,
}: SettingsPanelProps) {
  const [confirm, setConfirm] = useState<ConfirmKind>(null);

  return (
    <div className="settings">
      <section className="settings-card" aria-label="Статистика">
        <h2 className="settings-card__title">Статистика</h2>
        <p className="settings-card__text">
          Счётчики решённых задач, ошибок и серии хранятся в этом браузере. У тактики, дебютов
          и тренажёра теории они отдельные.
        </p>
        <div className="settings-stats">
          <div className="settings-stats__item">
            <div className="settings-stats__name">Задачи</div>
            <div className="settings-stats__nums">
              <span>
                Решено: <b>{tacticsStats.solved}</b>
              </span>
              <span>
                Ошибок: <b>{tacticsStats.mistakes}</b>
              </span>
              <span>
                Серия: <b>{tacticsStats.streak}</b>
              </span>
            </div>
          </div>
          <div className="settings-stats__item">
            <div className="settings-stats__name">Дебюты</div>
            <div className="settings-stats__nums">
              <span>
                Решено: <b>{openingsStats.solved}</b>
              </span>
              <span>
                Ошибок: <b>{openingsStats.mistakes}</b>
              </span>
              <span>
                Серия: <b>{openingsStats.streak}</b>
              </span>
            </div>
          </div>
          <div className="settings-stats__item">
            <div className="settings-stats__name">Теория дебютов</div>
            <div className="settings-stats__nums">
              <span>
                Пройдено: <b>{theoryStats.linesDone}</b>
              </span>
              <span>
                Верных ходов: <b>{theoryStats.correctMoves}</b>
              </span>
              <span>
                Ошибок: <b>{theoryStats.mistakes}</b>
              </span>
            </div>
          </div>
        </div>

        {confirm === 'stats' ? (
          <div className="confirm-row" role="group" aria-label="Подтверждение сброса статистики">
            <span className="confirm-row__text">
              Обнулить решённые задачи, ошибки, серии и прогресс теории во всех разделах?
            </span>
            <button
              type="button"
              className="btn btn--danger"
              onClick={() => {
                onResetStats();
                setConfirm(null);
              }}
            >
              Да, сбросить
            </button>
            <button type="button" className="btn btn--secondary" onClick={() => setConfirm(null)}>
              Отмена
            </button>
          </div>
        ) : (
          <div className="settings-card__actions">
            <button type="button" className="btn btn--danger" onClick={() => setConfirm('stats')}>
              Сбросить статистику
            </button>
          </div>
        )}
      </section>

      <section className="settings-card" aria-label="Настройки тренажёра">
        <h2 className="settings-card__title">Настройки тренажёра</h2>
        <p className="settings-card__text">
          Диапазон рейтинга задач, выбранный тактический приём, дебют и ситуация, а также
          дебют, режим и линия тренажёра теории. Сброс вернёт значения по умолчанию: средняя
          сложность (рейтинг 1300–1899), все приёмы, французская защита, все задачи, режим
          «Соперник». Статистика при этом сохраняется.
        </p>
        {confirm === 'prefs' ? (
          <div className="confirm-row" role="group" aria-label="Подтверждение сброса настроек">
            <span className="confirm-row__text">
              Сбросить выбранные фильтры, диапазоны рейтинга и настройки тренажёра теории?
            </span>
            <button
              type="button"
              className="btn btn--danger"
              onClick={() => {
                onResetPreferences();
                setConfirm(null);
              }}
            >
              Да, сбросить
            </button>
            <button type="button" className="btn btn--secondary" onClick={() => setConfirm(null)}>
              Отмена
            </button>
          </div>
        ) : (
          <div className="settings-card__actions">
            <button type="button" className="btn btn--secondary" onClick={() => setConfirm('prefs')}>
              Сбросить настройки
            </button>
          </div>
        )}
      </section>
    </div>
  );
}
