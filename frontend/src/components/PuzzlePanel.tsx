import type { Meta, TrainingStats } from '../api';
import type { RatingRange } from '../puzzle/rating';
import { historyLength, type SessionState } from '../puzzle/session';
import { buildStatus, canRestartPuzzle, type Stats } from '../puzzle/status';
import { formatSolveTime } from '../puzzle/time';
import type { EngineContinuation } from '../puzzle/useEngineContinuation';
import { EngineContinuationView } from './EngineContinuationView';
import { RatingRangePicker } from './RatingRangePicker';
import { ReviewNav, SolutionLine } from './SolutionLine';
import { SolveOptions } from './SolveOptions';
import { TrainingStatsView } from './TrainingStatsView';

interface PuzzlePanelProps {
  meta: Meta;
  range: RatingRange;
  motif: string;
  session: SessionState | null;
  loading: boolean;
  revealing: boolean;
  loadError: string | null;
  stats: Stats;
  elapsedMs: number;
  adaptive: boolean;
  trainerRating: number | null;
  solutionMoves: number | null;
  timeLimitSec: number | null;
  hideMotif: boolean;
  reviewMode: boolean;
  reviewDueCount: number;
  reviewTotalCount: number;
  trainingStats: TrainingStats | null;
  reviewStep: number;
  viewingHistory: boolean;
  continuation: EngineContinuation;
  onStartContinuation: () => void;
  onAdaptive: (next: boolean) => void;
  onHideMotif: (next: boolean) => void;
  onSolutionMoves: (value: number | null) => void;
  onTimeLimit: (value: number | null) => void;
  onStartReview: () => void;
  onExitReview: () => void;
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
  elapsedMs,
  adaptive,
  trainerRating,
  solutionMoves,
  timeLimitSec,
  hideMotif,
  reviewMode,
  reviewDueCount,
  reviewTotalCount,
  trainingStats,
  reviewStep,
  viewingHistory,
  continuation,
  onStartContinuation,
  onAdaptive,
  onHideMotif,
  onSolutionMoves,
  onTimeLimit,
  onStartReview,
  onExitReview,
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
  const selectedMotif = meta.motifs.find((m) => m.id === motif);
  // Для «Все приёмы» подпись не показываем (остаётся только описание выбранного приёма).
  const motifDescription = motif === meta.anyMotif.id ? '' : (selectedMotif?.description ?? '');

  const phase = session?.phase;
  const isSolvedOrRevealed = phase === 'solved' || phase === 'revealed';
  const isFinished = isSolvedOrRevealed || phase === 'timeout';
  const isMixed = motif === meta.anyMotif.id;
  // В смешанном режиме тема скрыта до ответа, чтобы тренировать поиск тактики,
  // а не узнавание подсказки; в тематическом блоке тема известна заранее.
  const motifVisible = !hideMotif || !isMixed || isFinished;
  const revealedMotif =
    session && isFinished && hideMotif && isMixed
      ? (meta.motifs.find((item) => item.id === session.puzzle.motif) ?? null)
      : null;
  const canReveal =
    Boolean(session) &&
    !loading &&
    !revealing &&
    (phase === 'player' || phase === 'wrong' || phase === 'timeout');
  const canRestart = canRestartPuzzle(session, loading, revealing);
  const reviewTotal = session ? historyLength(session) : 0;
  const reviewCurrent = Math.max(0, Math.min(reviewTotal, reviewStep));
  const showSolution = Boolean(session) && isSolvedOrRevealed && reviewTotal > 0;
  const showReviewNav = Boolean(session) && !loading && !revealing && reviewTotal > 0;
  const primaryLabel = reviewMode
    ? reviewDueCount === 0 && isFinished
      ? 'К обычным задачам'
      : 'Следующая задача'
    : isFinished
      ? 'Следующая задача'
      : 'Новая задача';
  const sideLabel = session?.playerColor === 'black' ? 'чёрных' : 'белых';
  const status =
    viewingHistory && session && !isSolvedOrRevealed
      ? {
          tone: 'idle' as const,
          title: `Просмотр: ход ${reviewCurrent} из ${reviewTotal}. Нажмите «›», чтобы вернуться к текущей позиции.`,
        }
      : buildStatus(session, loading, revealing, loadError, timeLimitSec);
  const timerWarning =
    timeLimitSec !== null &&
    !isFinished &&
    elapsedMs >= timeLimitSec * 1000 * 0.8;
  const timerText = `⏱ ${formatSolveTime(elapsedMs)}${
    timeLimitSec !== null ? ` / ${formatSolveTime(timeLimitSec * 1000)}` : ''
  }`;
  const metaBadges = session ? (
    <>
      {motifVisible && (
        <span className="badge badge--accent">{session.puzzle.motifTitle}</span>
      )}
      <span className="badge">Рейтинг задачи: {session.puzzle.rating}</span>
      <span className="badge">Ход {sideLabel}</span>
      <span
        className={`badge badge--timer${timerWarning ? ' badge--timer-warning' : ''}`}
        data-testid="solve-timer"
        title={timeLimitSec !== null ? `Время решения (лимит ${formatSolveTime(timeLimitSec * 1000)})` : 'Время решения'}
      >
        {timerText}
      </span>
    </>
  ) : null;

  return (
    <section className="panel" aria-label="Задачи">
      <h2 className="panel__title">
        <span aria-hidden="true">🎯</span> Задачи
      </h2>

      {reviewMode ? (
        <div className="review-banner" role="status">
          <div className="review-banner__head">
            <span className="field__label">Повторение ошибок</span>
            <span className="badge badge--review">На сегодня: {reviewDueCount}</span>
          </div>
          <p className="field__hint">
            Задачи, где вы ошибались или открывали решение, возвращаются по интервалам
            1–3–7–14–30 дней; чистое решение увеличивает интервал.
          </p>
          <button
            type="button"
            className="btn btn--secondary btn--small"
            onClick={onExitReview}
          >
            Выйти из повторения
          </button>
        </div>
      ) : (
        <>
          <div className="adaptive-row">
            <label className="toggle">
              <input
                type="checkbox"
                checked={adaptive}
                onChange={(event) => onAdaptive(event.target.checked)}
              />
              <span>Адаптивная выдача</span>
            </label>
            {trainerRating !== null && (
              <span className="badge badge--rating" data-trainer-rating={trainerRating}>
                Рейтинг тренажёра: {trainerRating}
              </span>
            )}
          </div>
          {adaptive ? (
            <p className="adaptive-hint">
              Задачи подбираются по рейтингу тренажёра, рейтингу chess.com и времени решения.
            </p>
          ) : (
            <RatingRangePicker difficulties={meta.difficulties} range={range} onChange={onRange} />
          )}

          <div className="field">
            <div className="field__label field__label--row">
              <span>Тактический приём</span>
              <label
                className="toggle toggle--small"
                title="В «Все приёмы» тема скрыта до ответа — как в партии, где тактику нужно заметить самому"
              >
                <input
                  type="checkbox"
                  checked={hideMotif}
                  onChange={(event) => onHideMotif(event.target.checked)}
                />
                <span>Скрывать тему</span>
              </label>
            </div>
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
                  title={item.description || undefined}
                  className={`chip${motif === item.id ? ' chip--active' : ''}`}
                  aria-pressed={motif === item.id}
                  onClick={() => onMotif(item.id)}
                >
                  {item.title}
                </button>
              ))}
            </div>
            {motifDescription && <p className="motif-desc">{motifDescription}</p>}
          </div>

          <SolveOptions
            solutionMoves={solutionMoves}
            timeLimitSec={timeLimitSec}
            onSolutionMoves={onSolutionMoves}
            onTimeLimit={onTimeLimit}
          />

          <div
            className="review-box"
            aria-label="Повторение ошибок"
            title={`Ошибки и открытые ответы возвращаются через 1, 3, 7, 14 и 30 дней.${
              reviewTotalCount > 0 ? ` В очереди: ${reviewTotalCount}.` : ''
            }`}
          >
            <span className="field__label">Повторение</span>
            <span className="badge badge--review" data-testid="review-due">
              {reviewDueCount > 0 ? `На сегодня: ${reviewDueCount}` : 'На сегодня нет'}
            </span>
            <button
              type="button"
              className="btn btn--secondary btn--small"
              disabled={reviewDueCount === 0}
              onClick={onStartReview}
            >
              Повторить ошибки
            </button>
          </div>
        </>
      )}

      {trainingStats && <TrainingStatsView stats={trainingStats} />}

      {loadError && (
        <div className="error-box" role="alert">
          <span>{loadError}</span>
          <button type="button" className="link-btn" onClick={onRetry}>
            Повторить
          </button>
        </div>
      )}

      {continuation.active && continuation.state ? (
        <EngineContinuationView
          state={continuation.state}
          reviewStep={continuation.reviewStep}
          historyTotal={continuation.historyTotal}
          viewingHistory={continuation.viewingHistory}
          onPreviewMove={continuation.previewMove}
          onPrev={continuation.handleReviewPrev}
          onNext={continuation.handleReviewNext}
          onPlayBest={continuation.playBestMove}
          onExit={continuation.stop}
          exitLabel="Вернуться к задаче"
          nextLabel={primaryLabel}
          onNextTask={onNew}
          meta={metaBadges}
        />
      ) : (
        <>
          <div
            className={`status-card status-card--${status.tone}${loading || revealing ? ' status-card--dim' : ''}`}
            aria-live="polite"
          >
            {session && <div className="puzzle-meta">{metaBadges}</div>}
            <div className="status-text">{status.title}</div>
            {revealedMotif && session && (
              <p className="motif-reveal" data-testid="motif-reveal">
                <b>Приём:</b> {session.puzzle.motifTitle}
                {revealedMotif.description ? ` — ${revealedMotif.description}` : ''}
              </p>
            )}
            {showSolution && session && (
              <SolutionLine
                moves={session.solutionSan}
                activePly={reviewCurrent}
                onSelect={onReviewSelect}
              />
            )}
          </div>

          <div className="panel__actions">
            {canRestart ? (
              <button
                type="button"
                className="btn btn--restart"
                aria-label="Перезапустить задачу"
                title="Перезапустить задачу (←)"
                onClick={onRestart}
              >
                <span className="btn__icon" aria-hidden="true">
                  ↻
                </span>
                <span>Перезапустить задачу</span>
              </button>
            ) : (
              <button type="button" className="btn btn--primary" onClick={onNew} disabled={loading}>
                {primaryLabel}
              </button>
            )}
            {session && isSolvedOrRevealed && (
              <button type="button" className="btn btn--secondary" onClick={onStartContinuation}>
                Продолжить вариант
              </button>
            )}
            <button type="button" className="btn btn--secondary" onClick={onReveal} disabled={!canReveal}>
              Показать решение
            </button>
            {showReviewNav && (
              <ReviewNav
                canPrev={reviewCurrent > 0}
                canNext={reviewCurrent < reviewTotal}
                onPrev={onReviewPrev}
                onNext={onReviewNext}
              />
            )}
          </div>
        </>
      )}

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
