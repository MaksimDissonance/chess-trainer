import { useState, type FormEvent } from 'react';
import type { Profile, ProfileCategory } from '../api';
import type { Stats } from '../puzzle/status';
import type { TheoryStats } from '../puzzle/theoryStats';
import { formatAverageTime } from '../puzzle/time';

interface SettingsPanelProps {
  tacticsStats: Stats;
  openingsStats: Stats;
  theoryStats: TheoryStats;
  profile: Profile | null;
  profileError: string | null;
  onSaveChessComRating: (rating: number) => Promise<boolean>;
  onResetStats: () => void;
  onResetPreferences: () => void;
}

type ConfirmKind = 'stats' | 'prefs' | null;

interface ChessComRatingFormProps {
  initial: number;
  onSave: (rating: number) => Promise<boolean>;
}

function ChessComRatingForm({ initial, onSave }: ChessComRatingFormProps) {
  const [draft, setDraft] = useState(String(initial));
  const [status, setStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const trimmed = draft.trim();
  const parsed = Number.parseInt(trimmed, 10);
  const valid = /^\d+$/.test(trimmed) && parsed >= 100 && parsed <= 3500;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!valid || status === 'saving') return;
    setStatus('saving');
    const ok = await onSave(parsed);
    setStatus(ok ? 'saved' : 'error');
  }

  return (
    <form className="profile-rating-form" onSubmit={submit}>
      <label className="profile-rating-form__label" htmlFor="chess-com-rating">
        Рейтинг на chess.com
      </label>
      <div className="profile-rating-row">
        <input
          id="chess-com-rating"
          className="text-input"
          type="number"
          min={100}
          max={3500}
          step={1}
          value={draft}
          aria-label="Рейтинг на chess.com"
          onChange={(event) => {
            setDraft(event.target.value);
            setStatus('idle');
          }}
        />
        <button
          type="submit"
          className="btn btn--primary"
          disabled={!valid || status === 'saving'}
        >
          Сохранить рейтинг
        </button>
      </div>
      {!valid && trimmed !== '' && (
        <p className="field__hint field__hint--error">Рейтинг должен быть от 100 до 3500.</p>
      )}
      {status === 'saved' && (
        <p className="field__hint" role="status">
          Сохранено: новые категории стартуют с этого рейтинга.
        </p>
      )}
      {status === 'error' && (
        <p className="field__hint field__hint--error" role="alert">
          Не удалось сохранить рейтинг.
        </p>
      )}
    </form>
  );
}

function visibleCategories(profile: Profile): ProfileCategory[] {
  return profile.categories.filter(
    (item) => item.key === 'tactics' || item.key === 'openings' || item.attempts > 0,
  );
}

export function SettingsPanel({
  tacticsStats,
  openingsStats,
  theoryStats,
  profile,
  profileError,
  onSaveChessComRating,
  onResetStats,
  onResetPreferences,
}: SettingsPanelProps) {
  const [confirm, setConfirm] = useState<ConfirmKind>(null);

  return (
    <div className="settings">
      <section className="settings-card" aria-label="Рейтинг и время">
        <h2 className="settings-card__title">Рейтинг и время</h2>
        <p className="settings-card__text">
          Рейтинг тренажёра считается по Glicko-2 в каждой категории: стартует с рейтинга
          chess.com, растёт за верные задачи и снижается за ошибки, медленное решение и открытый
          ответ. Время решения и история попыток хранятся в локальной базе профиля.
        </p>
        {profile ? (
          <>
            <ChessComRatingForm
              key={profile.chessComRating}
              initial={profile.chessComRating}
              onSave={onSaveChessComRating}
            />
            <p className="field__hint">
              Рейтинг chess.com задаёт старт для новых категорий; категории с уже решёнными
              задачами он не меняет.
            </p>
            <table className="profile-table" aria-label="Рейтинг и время по категориям">
              <thead>
                <tr>
                  <th>Категория</th>
                  <th>Рейтинг</th>
                  <th>Решено / попыток</th>
                  <th>Среднее время</th>
                </tr>
              </thead>
              <tbody>
                {visibleCategories(profile).map((item) => (
                  <tr key={item.key} data-profile-category={item.key}>
                    <td>{item.title}</td>
                    <td>
                      {item.rated ? (
                        <>
                          {item.rating}
                          <span className="profile-table__rd"> ±{item.rd}</span>
                        </>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td>
                      {item.solved} / {item.attempts}
                    </td>
                    <td>{formatAverageTime(item.avgTimeMs)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        ) : (
          <p className="settings-card__text">Загружаем профиль…</p>
        )}
        {profileError && (
          <p className="field__hint field__hint--error" role="alert">
            {profileError}
          </p>
        )}
      </section>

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
              Обнулить решённые задачи, ошибки, серии, прогресс теории, рейтинг тренажёра и время
              попыток во всех разделах? Рейтинг chess.com сохранится.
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
          сложность (рейтинг 1300–1899), все приёмы, адаптивную выдачу, французскую защиту, все
          задачи, режим «Соперник». Статистика и рейтинг при этом сохраняются.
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
