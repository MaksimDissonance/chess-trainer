import { useMemo } from 'react';
import type { OpeningsMeta } from '../api';
import type { RatingRange } from '../puzzle/rating';
import { historyLength, type SessionState } from '../puzzle/session';
import {
  parseOpeningTheoryLine,
  theoryPreviewAt,
  type TheoryPreview,
} from '../puzzle/openingsTheory';
import { buildStatus, canRestartPuzzle, type Stats } from '../puzzle/status';
import { formatSolveTime } from '../puzzle/time';
import type { EngineContinuation } from '../puzzle/useEngineContinuation';
import { EngineContinuationView } from './EngineContinuationView';
import { RatingRangePicker } from './RatingRangePicker';
import { ReviewNav, SolutionLine } from './SolutionLine';
import { SolveOptions } from './SolveOptions';

interface OpeningsPanelProps {
  meta: OpeningsMeta;
  openingId: string;
  situationId: string;
  range: RatingRange;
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
  reviewStep: number;
  viewingHistory: boolean;
  continuation: EngineContinuation;
  onStartContinuation: () => void;
  theoryPreview: TheoryPreview | null;
  onAdaptive: (next: boolean) => void;
  onSolutionMoves: (value: number | null) => void;
  onTimeLimit: (value: number | null) => void;
  onOpening: (id: string) => void;
  onSituation: (id: string) => void;
  onRange: (range: RatingRange) => void;
  onNew: () => void;
  onRestart: () => void;
  onReveal: () => void;
  onRetry: () => void;
  onReviewSelect: (moveIndex: number) => void;
  onReviewPrev: () => void;
  onReviewNext: () => void;
  onTheoryPreview: (preview: TheoryPreview | null) => void;
  onTheoryPrev: () => void;
  onTheoryNext: () => void;
}

export function OpeningsPanel({
  meta,
  openingId,
  situationId,
  range,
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
  reviewStep,
  viewingHistory,
  continuation,
  onStartContinuation,
  theoryPreview,
  onAdaptive,
  onSolutionMoves,
  onTimeLimit,
  onOpening,
  onSituation,
  onRange,
  onNew,
  onRestart,
  onReveal,
  onRetry,
  onReviewSelect,
  onReviewPrev,
  onReviewNext,
  onTheoryPreview,
  onTheoryPrev,
  onTheoryNext,
}: OpeningsPanelProps) {
  const opening = meta.openings.find((o) => o.id === openingId) ?? meta.openings[0];
  const situation =
    opening?.situations.find((s) => s.id === situationId) ?? opening?.situations[0];
  const parsedLines = useMemo(
    () => (opening ? opening.lines.map((line) => parseOpeningTheoryLine(opening.id, line)) : []),
    [opening],
  );

  const phase = session?.phase;
  const isSolvedOrRevealed = phase === 'solved' || phase === 'revealed';
  const isFinished = isSolvedOrRevealed || phase === 'timeout';
  const canReveal =
    Boolean(session) &&
    !loading &&
    !revealing &&
    (phase === 'player' || phase === 'wrong' || phase === 'timeout');
  const canRestart = canRestartPuzzle(session, loading, revealing);
  const reviewTotal = session ? historyLength(session) : 0;
  const reviewCurrent = Math.max(0, Math.min(reviewTotal, reviewStep));
  const showSolution = session !== null && isSolvedOrRevealed && reviewTotal > 0;
  const showReviewNav = Boolean(session) && !loading && !revealing && reviewTotal > 0;
  const primaryLabel = isFinished ? 'Следующая задача' : 'Новая задача';
  const sideLabel = session?.playerColor === 'black' ? 'чёрных' : 'белых';
  const theoryTotal = theoryPreview ? theoryPreview.steps.length - 1 : 0;
  const theoryStep = theoryPreview ? theoryPreview.steps[theoryPreview.step] : null;
  const status = theoryPreview
    ? {
        tone: 'idle' as const,
        title: theoryStep?.san
          ? `Теория: ${theoryPreview.title} — ход ${theoryPreview.step} из ${theoryTotal} (${theoryStep.san}). Стрелки ←/→ листают ходы.`
          : `Теория: ${theoryPreview.title} — исходная позиция. Нажмите «›» или →, чтобы листать ходы.`,
      }
    : viewingHistory && session && !isSolvedOrRevealed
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
      <span className="badge badge--accent">
        {session.puzzle.openingTitle ?? opening?.title ?? ''}
      </span>
      <span className="badge">{session.puzzle.situationTitle ?? situation?.title ?? ''}</span>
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

  if (!opening || !situation) return null;

  return (
    <section className="panel panel--openings" aria-label="Дебюты">
      <h2 className="panel__title">
        <span aria-hidden="true">📖</span> Дебюты
      </h2>

      <div className="field">
        <div className="field__label">Дебют</div>
        <div className="opening-switch" role="group" aria-label="Дебют">
          {meta.openings.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`opening-card${item.id === opening.id ? ' opening-card--active' : ''}`}
              aria-pressed={item.id === opening.id}
              onClick={() => onOpening(item.id)}
            >
              <span className="opening-card__title">{item.title}</span>
              <span className="opening-card__meta">
                {item.moves} · {item.eco}
              </span>
            </button>
          ))}
        </div>
      </div>

      <details className="theory">
        <summary className="theory__summary">Теория: идеи и основные варианты</summary>
        <div className="theory__body">
          <p className="theory__text">{opening.summary}</p>
          <div className="theory__subtitle">Ключевые идеи</div>
          <ul className="theory__list">
            {opening.ideas.map((idea, index) => (
              <li key={index}>{idea}</li>
            ))}
          </ul>
          <div className="theory__subtitle">Основные варианты</div>
          <ul className="theory__list theory__list--lines">
            {parsedLines.map((parsed, lineIndex) => {
              const selected =
                theoryPreview?.openingId === opening.id && theoryPreview.lineIndex === lineIndex;
              const activeStep = selected
                ? theoryPreview.steps[theoryPreview.step]
                : null;
              const activeKey = activeStep?.activeKey ?? null;
              return (
                <li
                  key={lineIndex}
                  className={`theory-line${selected ? ' theory-line--active' : ''}`}
                  onClick={(event) => {
                    // Клик по тексту строки выбирает вариант целиком (позиция до первого хода).
                    if ((event.target as HTMLElement).closest('button')) return;
                    onTheoryPreview(theoryPreviewAt(opening.id, lineIndex, parsed, 0));
                  }}
                >
                  {parsed.tokens.map((token, tokenIndex) => {
                    const gap = tokenIndex > 0 ? ' ' : '';
                    if (token.kind === 'text') {
                      return (
                        <span key={tokenIndex}>
                          {gap}
                          {token.text}
                        </span>
                      );
                    }
                    const moveIndex = parsed.moves.indexOf(token);
                    const active = activeKey === `${lineIndex}-${moveIndex}`;
                    return (
                      <span key={tokenIndex}>
                        {gap}
                        {token.moveNumber !== null && (
                          <span className="theory-move-num">{token.moveNumber}.</span>
                        )}
                        <button
                          type="button"
                          className={`theory-move${active ? ' theory-move--active' : ''}`}
                          title={`Показать на доске позицию после хода ${token.san}`}
                          aria-pressed={active}
                          onClick={(event) => {
                            event.stopPropagation();
                            onTheoryPreview(
                              theoryPreviewAt(opening.id, lineIndex, parsed, moveIndex + 1),
                            );
                          }}
                        >
                          {token.san}
                        </button>
                      </span>
                    );
                  })}
                  {parsed.note && (
                    <>
                      {' — '}
                      <button
                        type="button"
                        className="theory-variant-btn"
                        title="Выбрать вариант и листать его ходы стрелками"
                        onClick={(event) => {
                          event.stopPropagation();
                          onTheoryPreview(theoryPreviewAt(opening.id, lineIndex, parsed, 0));
                        }}
                      >
                        {parsed.note}
                      </button>
                    </>
                  )}
                </li>
              );
            })}
          </ul>
          {theoryPreview && theoryPreview.openingId === opening.id && (
            <div className="theory-variant-nav">
              <span className="theory-variant-nav__label">
                {theoryPreview.step} / {theoryTotal} · {theoryStep?.san ?? 'начало'}
              </span>
              <ReviewNav
                compact
                prevLabel="Предыдущий ход варианта"
                nextLabel="Следующий ход варианта"
                canPrev={theoryPreview.step > 0}
                canNext={theoryPreview.step < theoryTotal}
                onPrev={onTheoryPrev}
                onNext={onTheoryNext}
              />
              <button
                type="button"
                className="link-btn theory-variant-nav__back"
                title="Вернуться к задаче"
                onClick={() => onTheoryPreview(null)}
              >
                К задаче
              </button>
            </div>
          )}
        </div>
      </details>

      <div className="field">
        <div className="field__label">Типовые ситуации</div>
        <div className="situations" role="group" aria-label="Типовые ситуации">
          {opening.situations.map((item) => {
            const count = item.rangeCount ?? item.count;
            return (
              <button
                key={item.id}
                type="button"
                title={`Всего задач: ${item.count.toLocaleString('ru-RU')}`}
                className={`situation${item.id === situation.id ? ' situation--active' : ''}`}
                aria-pressed={item.id === situation.id}
                onClick={() => onSituation(item.id)}
              >
                <span className="situation__title">{item.title}</span>
                <span className="situation__count">{count.toLocaleString('ru-RU')}</span>
              </button>
            );
          })}
        </div>
        <p className="motif-desc">{situation.description}</p>
      </div>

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
          Задачи подбираются по рейтингу тренажёра и времени решения.
        </p>
      ) : (
        <RatingRangePicker difficulties={meta.difficulties} range={range} onChange={onRange} />
      )}

      <SolveOptions
        solutionMoves={solutionMoves}
        timeLimitSec={timeLimitSec}
        onSolutionMoves={onSolutionMoves}
        onTimeLimit={onTimeLimit}
      />

      {loadError && (
        <div className="error-box" role="alert">
          <span>{loadError}</span>
          <button type="button" className="link-btn" onClick={onRetry}>
            Повторить
          </button>
        </div>
      )}

      {!continuation.active && theoryPreview && (
        <div className="theory-preview-bar" role="status">
          <span>
            На доске: теория — {theoryPreview.title}
            {theoryStep?.san
              ? `, ход ${theoryPreview.step} из ${theoryTotal} (${theoryStep.san})`
              : ', исходная позиция'}
          </span>
          <button type="button" className="link-btn" onClick={() => onTheoryPreview(null)}>
            Вернуться к задаче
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
            {showSolution && !theoryPreview && session && (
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
            {session && isSolvedOrRevealed && !theoryPreview && (
              <button type="button" className="btn btn--secondary" onClick={onStartContinuation}>
                Продолжить вариант
              </button>
            )}
            <button type="button" className="btn btn--secondary" onClick={onReveal} disabled={!canReveal}>
              Показать решение
            </button>
            {(showReviewNav || theoryPreview) && (
              <ReviewNav
                canPrev={theoryPreview ? theoryPreview.step > 0 : reviewCurrent > 0}
                canNext={
                  theoryPreview
                    ? theoryPreview.step < theoryPreview.steps.length - 1
                    : reviewCurrent < reviewTotal
                }
                onPrev={theoryPreview ? onTheoryPrev : onReviewPrev}
                onNext={theoryPreview ? onTheoryNext : onReviewNext}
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
