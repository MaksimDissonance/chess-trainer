import type { Meta } from '../api';
import type { SessionState } from '../puzzle/session';

export interface Stats {
  solved: number;
  mistakes: number;
  streak: number;
}

interface PuzzlePanelProps {
  meta: Meta;
  difficulty: string;
  motif: string;
  session: SessionState | null;
  loading: boolean;
  revealing: boolean;
  loadError: string | null;
  stats: Stats;
  onDifficulty: (id: string) => void;
  onMotif: (id: string) => void;
  onNew: () => void;
  onReveal: () => void;
  onRetry: () => void;
}

interface StatusView {
  tone: 'idle' | 'player' | 'wrong' | 'solved' | 'revealed' | 'loading' | 'error';
  title: string;
}

function buildStatus(
  session: SessionState | null,
  loading: boolean,
  revealing: boolean,
  loadError: string | null,
): StatusView {
  if (loading) return { tone: 'loading', title: 'Загружаем задачу…' };
  if (revealing) return { tone: 'revealed', title: 'Показываю решение…' };
  if (!session) {
    return loadError
      ? { tone: 'error', title: 'Не удалось загрузить задачу' }
      : { tone: 'loading', title: 'Загружаем задачу…' };
  }
  switch (session.phase) {
    case 'player':
      return {
        tone: 'player',
        title:
          session.step === 0
            ? 'Ваш ход — найдите лучшую комбинацию.'
            : 'Продолжайте комбинацию.',
      };
    case 'opponent':
      return { tone: 'loading', title: 'Соперник отвечает…' };
    case 'wrong':
      return { tone: 'wrong', title: 'Неверно — попробуйте ещё.' };
    case 'solved':
      return { tone: 'solved', title: 'Решено!' };
    case 'revealed':
      return { tone: 'revealed', title: 'Решение:' };
  }
}

export function PuzzlePanel({
  meta,
  difficulty,
  motif,
  session,
  loading,
  revealing,
  loadError,
  stats,
  onDifficulty,
  onMotif,
  onNew,
  onReveal,
  onRetry,
}: PuzzlePanelProps) {
  const status = buildStatus(session, loading, revealing, loadError);
  const selectedMotif = meta.motifs.find((m) => m.id === motif);
  const motifDescription =
    motif === meta.anyMotif.id
      ? 'Задачи всех приёмов вперемешку.'
      : (selectedMotif?.description ?? '');

  const phase = session?.phase;
  const isFinished = phase === 'solved' || phase === 'revealed';
  const canReveal = Boolean(session) && !loading && !revealing && (phase === 'player' || phase === 'wrong');
  const showSolution = Boolean(session) && isFinished && (session?.solutionSan.length ?? 0) > 0;
  const primaryLabel = isFinished ? 'Следующая задача' : 'Новая задача';
  const sideLabel = session?.playerColor === 'black' ? 'чёрных' : 'белых';

  return (
    <section className="panel" aria-label="Задачи">
      <h2 className="panel__title">
        <span aria-hidden="true">🎯</span> Задачи
      </h2>

      <div className="field">
        <div className="field__label">Сложность</div>
        <div className="segmented" role="group" aria-label="Сложность">
          {meta.difficulties.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`segmented__btn${item.id === difficulty ? ' segmented__btn--active' : ''}`}
              aria-pressed={item.id === difficulty}
              onClick={() => onDifficulty(item.id)}
            >
              {item.title}
            </button>
          ))}
        </div>
      </div>

      <div className="field">
        <div className="field__label">Тактический приём</div>
        <div className="chips" role="group" aria-label="Тактический приём">
          <button
            type="button"
            title="Все приёмы вперемешку"
            className={`chip${motif === meta.anyMotif.id ? ' chip--active' : ''}`}
            aria-pressed={motif === meta.anyMotif.id}
            onClick={() => onMotif(meta.anyMotif.id)}
          >
            {meta.anyMotif.title}
          </button>
          {meta.motifs.map((item) => (
            <button
              key={item.id}
              type="button"
              title={item.description}
              className={`chip${motif === item.id ? ' chip--active' : ''}`}
              aria-pressed={motif === item.id}
              onClick={() => onMotif(item.id)}
            >
              {item.title}
            </button>
          ))}
        </div>
        <p className="motif-desc">{motifDescription}</p>
      </div>

      {loadError && (
        <div className="error-box" role="alert">
          <span>{loadError}</span>
          <button type="button" className="link-btn" onClick={onRetry}>
            Повторить
          </button>
        </div>
      )}

      <div
        className={`status-card status-card--${status.tone}${loading || revealing ? ' status-card--dim' : ''}`}
        aria-live="polite"
      >
        {session && (
          <div className="puzzle-meta">
            <span className="badge badge--accent">{session.puzzle.motifTitle}</span>
            <span className="badge">Рейтинг задачи: {session.puzzle.rating}</span>
            <span className="badge">Ход {sideLabel}</span>
          </div>
        )}
        <div className="status-text">{status.title}</div>
        {showSolution && session && (
          <div className="solution-line">{session.solutionSan.join(' ')}</div>
        )}
      </div>

      <div className="panel__actions">
        <button type="button" className="btn btn--primary" onClick={onNew} disabled={loading}>
          {primaryLabel}
        </button>
        <button type="button" className="btn btn--secondary" onClick={onReveal} disabled={!canReveal}>
          Показать решение
        </button>
      </div>

      <div className="stats" aria-label="Статистика сессии">
        <div className="stat">
          <div className="stat__value">{stats.solved}</div>
          <div className="stat__label">Решено</div>
        </div>
        <div className="stat">
          <div className="stat__value">{stats.mistakes}</div>
          <div className="stat__label">Ошибок</div>
        </div>
        <div className="stat stat--streak">
          <div className="stat__value">{stats.streak}</div>
          <div className="stat__label">Серия</div>
        </div>
      </div>
    </section>
  );
}
