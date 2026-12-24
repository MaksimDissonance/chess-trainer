import type { Meta } from '../api';
import type { RatingRange } from '../puzzle/rating';
import type { SessionState } from '../puzzle/session';
import { buildStatus, canRestartPuzzle, type Stats } from '../puzzle/status';
import { RatingRangePicker } from './RatingRangePicker';
import { ReviewNav, SolutionLine } from './SolutionLine';

interface PuzzlePanelProps {
  meta: Meta;
  range: RatingRange;
  motif: string;
  session: SessionState | null;
  loading: boolean;
  revealing: boolean;
  loadError: string | null;
  stats: Stats;
  reviewStep: number;
  onRange: (range: RatingRange) => void;
  onMotif: (id: string) => void;
  onNew: () => void;
  onRestart: () => void;
  onReveal: () => void;
  onRetry: () => void;
  onReviewSelect: (moveIndex: number) => void;
  onReviewPrev: () => void;
  onReviewNext: () => void;
}

export function PuzzlePanel({
  meta,
  range,
  motif,
  session,
  loading,
  revealing,
  loadError,
  stats,
  reviewStep,
  onRange,
  onMotif,
  onNew,
  onRestart,
  onReveal,
  onRetry,
  onReviewSelect,
  onReviewPrev,
  onReviewNext,
}: PuzzlePanelProps) {
  const status = buildStatus(session, loading, revealing, loadError);
  const selectedMotif = meta.motifs.find((m) => m.id === motif);
  // Для «Все приёмы» подпись не показываем (остаётся только описание выбранного приёма).
  const motifDescription = motif === meta.anyMotif.id ? '' : (selectedMotif?.description ?? '');

  const phase = session?.phase;
  const isFinished = phase === 'solved' || phase === 'revealed';
  const canReveal = Boolean(session) && !loading && !revealing && (phase === 'player' || phase === 'wrong');
  const canRestart = canRestartPuzzle(session, loading, revealing);
  const reviewTotal = session?.solutionSan.length ?? 0;
  const reviewCurrent = Math.max(0, Math.min(reviewTotal, reviewStep));
  const showSolution = Boolean(session) && isFinished && reviewTotal > 0;
  const primaryLabel = isFinished ? 'Следующая задача' : 'Новая задача';
  const sideLabel = session?.playerColor === 'black' ? 'чёрных' : 'белых';

  return (
    <section className="panel" aria-label="Задачи">
      <h2 className="panel__title">
        <span aria-hidden="true">🎯</span> Задачи
      </h2>

      <RatingRangePicker difficulties={meta.difficulties} range={range} onChange={onRange} />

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
      </div>

      {(canRestart || motifDescription) && (
        <div className="puzzle-toolbar">
          {canRestart && (
            <button
              type="button"
              className="btn btn--restart"
              aria-label="Перезапустить задачу"
              title="Перезапустить задачу"
              onClick={onRestart}
            >
              <span className="btn__icon" aria-hidden="true">
                ↻
              </span>
            </button>
          )}
          {motifDescription && <p className="motif-desc">{motifDescription}</p>}
        </div>
      )}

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
          <SolutionLine
            moves={session.solutionSan}
            activePly={reviewCurrent}
            onSelect={onReviewSelect}
          />
        )}
      </div>

      <div className="panel__actions">
        <button type="button" className="btn btn--primary" onClick={onNew} disabled={loading}>
          {primaryLabel}
        </button>
        <button type="button" className="btn btn--secondary" onClick={onReveal} disabled={!canReveal}>
          Показать решение
        </button>
        {showSolution && (
          <ReviewNav
            canPrev={reviewCurrent > 0}
            canNext={reviewCurrent < reviewTotal}
            onPrev={onReviewPrev}
            onNext={onReviewNext}
          />
        )}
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
