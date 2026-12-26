import type { TheoryInfo } from '../api';
import { formatShare, sanSequence } from '../puzzle/theory';
import { formatSolveTime } from '../puzzle/time';
import type { TheoryMode } from '../puzzle/theoryPrefs';
import type { TheoryTrainer } from '../puzzle/useTheoryTrainer';
import { EngineContinuationView } from './EngineContinuationView';
import { ReviewNav, SolutionLine } from './SolutionLine';

interface TheoryPanelProps {
  trainer: TheoryTrainer;
}

function sourceLabel(sources: string[]): string {
  const lichess = sources.includes('lichess');
  const masters = sources.includes('masters');
  if (masters && lichess) return 'партии мастеров и база Lichess (блиц, рапид, классика)';
  if (lichess) return 'база Lichess (блиц, рапид, классика)';
  return 'партии мастеров Lichess';
}

function statusView(trainer: TheoryTrainer): { tone: string; title: string } {
  const { run } = trainer;
  switch (run.phase) {
    case 'loading':
      return { tone: 'loading', title: 'Загружаем позицию…' };
    case 'our-turn':
      return {
        tone: 'player',
        title: run.mode === 'lines' ? 'Ваш ход — продолжите линию.' : 'Ваш ход — сыграйте по теории.',
      };
    case 'opponent-turn':
      return {
        tone: 'loading',
        title: run.mode === 'lines' ? 'Соперник отвечает по линии…' : 'Соперник отвечает по книге…',
      };
    case 'wrong':
      return { tone: 'wrong', title: 'Неверно — перезапустите задачу, чтобы попробовать ещё.' };
    case 'done':
      return {
        tone: 'solved',
        title: run.outcome === 'line-done' ? 'Линия пройдена!' : 'Дебют пройден!',
      };
    case 'error':
      return { tone: 'error', title: 'Не удалось загрузить позицию теории' };
  }
}

function OpeningCards({ trainer }: TheoryPanelProps) {
  const info = trainer.info as TheoryInfo;
  return (
    <div className="field">
      <div className="field__label">Дебют</div>
      <div className="opening-switch" role="group" aria-label="Дебют">
        {info.openings.map((item) => (
          <button
            key={item.id}
            type="button"
            className={`opening-card${item.id === trainer.opening?.id ? ' opening-card--active' : ''}`}
            aria-pressed={item.id === trainer.opening?.id}
            onClick={() => trainer.selectOpening(item.id)}
          >
            <span className="opening-card__title">{item.title}</span>
            <span className="opening-card__meta">
              за {item.ourColor === 'black' ? 'чёрных' : 'белых'} · {item.lines.length} линий
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}

function ModeSwitch({ trainer }: TheoryPanelProps) {
  const modes: { id: TheoryMode; title: string }[] = [
    { id: 'opponent', title: 'Соперник' },
    { id: 'lines', title: 'Линии' },
  ];
  return (
    <div className="field">
      <div className="field__label">Режим</div>
      <div className="segmented segmented--2" role="group" aria-label="Режим тренажёра">
        {modes.map((mode) => (
          <button
            key={mode.id}
            type="button"
            className={`segmented__btn${trainer.run.mode === mode.id ? ' segmented__btn--active' : ''}`}
            aria-pressed={trainer.run.mode === mode.id}
            onClick={() => trainer.selectMode(mode.id)}
          >
            {mode.title}
          </button>
        ))}
      </div>
      <p className="motif-desc">
        {trainer.run.mode === 'opponent'
          ? 'Соперник отвечает популярным книжным ходом, а вы ищете ход по теории. Засчитывается любой книжный ход, главный — самый частый.'
          : 'Проходите линии дебюта ход в ход: ответы соперника играются сами, а подсказка показывает ожидаемый ход.'}
      </p>
    </div>
  );
}

function LinePicker({ trainer }: TheoryPanelProps) {
  const opening = trainer.opening;
  if (!opening) return null;
  return (
    <div className="field">
      <div className="field__label">Линия</div>
      <div className="theory-lines" role="group" aria-label="Линии дебюта">
        {opening.lines.map((item, index) => (
          <button
            key={item.id}
            type="button"
            title={item.san.join(' ')}
            className={`line-option${item.id === trainer.line?.id ? ' line-option--active' : ''}`}
            aria-pressed={item.id === trainer.line?.id}
            onClick={() => trainer.selectLine(item.id)}
          >
            <span className="line-option__num">{item.id === 'main' ? '★' : index + 1}</span>
            <span className="line-option__title">{item.title}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

function HintBlock({ trainer }: TheoryPanelProps) {
  const { run, line, movePreview, viewingHistory, previewActiveKey } = trainer;
  if (run.phase !== 'our-turn' || viewingHistory) return null;
  if (!run.hintOpen) {
    return <p className="theory-hint-closed">Подсказка скрыта — вспомните ход по теории сами.</p>;
  }
  if (run.mode === 'lines') {
    if (!line) return null;
    const expectedSan = line.san[run.step] ?? '';
    const expectedUci = line.moves[run.step];
    const active = Boolean(expectedUci) && previewActiveKey === `hint-${expectedUci}`;
    return (
      <div className="theory-hint" aria-label="Подсказка по теории">
        <div className="theory-hint__title">Ход по линии</div>
        <div className="theory-hint__best">
          <span className="theory-hint__san">
            <button
              type="button"
              className={`move-link${active ? ' move-link--active' : ''}`}
              title={`Показать на доске позицию после хода ${expectedSan}`}
              aria-pressed={active}
              onClick={() => expectedUci && trainer.previewHintMove(expectedUci)}
            >
              {expectedSan}
            </button>
          </span>
          <span className="theory-hint__tag theory-hint__tag--best">
            ход {run.step + 1} из {line.moves.length}
          </span>
        </div>
        <p className="theory-hint__note">
          {movePreview
            ? 'Стрелки ←/→ листают позиции просмотра; «Вернуться к теории» — назад к заданию.'
            : 'Сыграйте этот ход — соперник ответит по линии сам. Нажмите на ход, чтобы посмотреть позицию после него.'}
        </p>
      </div>
    );
  }
  const moves = run.node?.moves ?? [];
  if (moves.length === 0) return null;
  return (
    <div className="theory-hint" aria-label="Подсказка по теории">
      <div className="theory-hint__title">Ходы по теории</div>
      <ul className="theory-hint__moves">
        {moves.map((move) => {
          const active = previewActiveKey === `hint-${move.uci}`;
          return (
            <li
              key={move.uci}
              className={`theory-hint__move${move.isBest ? ' theory-hint__move--best' : ''}`}
            >
              <span className="theory-hint__san">
                <button
                  type="button"
                  className={`move-link${active ? ' move-link--active' : ''}`}
                  title={`Показать на доске позицию после хода ${move.san}`}
                  aria-pressed={active}
                  onClick={() => trainer.previewHintMove(move.uci)}
                >
                  {move.san}
                </button>
              </span>
              <span
                className={`theory-hint__tag${move.isBest ? ' theory-hint__tag--best' : ''}`}
              >
                {move.isBest ? 'лучший ход' : 'также по теории'}
              </span>
              <span
                className="theory-hint__share"
                title={`${move.games.toLocaleString('ru-RU')} партий`}
              >
                {formatShare(move.frequency)} партий
              </span>
            </li>
          );
        })}
      </ul>
      <p className="theory-hint__note">
        {movePreview
          ? 'Стрелки ←/→ листают позиции просмотра; «Вернуться к теории» — назад к заданию.'
          : 'Засчитывается любой из этих ходов; главный — самый популярный у сильных игроков. Нажмите на ход, чтобы посмотреть позицию после него.'}
      </p>
    </div>
  );
}

export function TheoryPanel({ trainer }: TheoryPanelProps) {
  const { info, opening, line, run, stats, ourColor, infoError, loadingInfo } = trainer;
  const header = (
    <h2 className="panel__title">
      <span aria-hidden="true">📚</span> Теория дебютов
    </h2>
  );

  if (!info || !opening) {
    const errorText = infoError ?? run.loadError;
    return (
      <section className="panel panel--theory" aria-label="Теория дебютов">
        {header}
        {errorText ? (
          <>
            <div className="error-box" role="alert">
              <span>{errorText}</span>
            </div>
            <div className="panel__actions">
              <button type="button" className="btn btn--primary" onClick={trainer.retry}>
                Повторить
              </button>
            </div>
          </>
        ) : (
          <p className="motif-desc">{loadingInfo ? 'Загружаем книгу дебютов…' : 'Загружаем…'}</p>
        )}
      </section>
    );
  }

  const preview = trainer.movePreview;
  const previewTotal = preview ? preview.steps.length - 1 : 0;
  const previewStep = preview ? Math.min(Math.max(0, preview.step), previewTotal) : 0;
  const previewSan = preview ? (preview.steps[previewStep]?.san ?? null) : null;
  const historyTotal = trainer.historyTotal;
  const reviewCurrent = Math.max(0, Math.min(historyTotal, trainer.reviewStep));
  const baseStatus = statusView(trainer);
  const status = preview
    ? {
        tone: 'idle',
        title: previewSan
          ? `Просмотр: ${preview.title} — ход ${previewStep} из ${previewTotal} (${previewSan}).`
          : `Просмотр: ${preview.title} — позиция до первого хода.`,
      }
    : trainer.viewingHistory
      ? {
          tone: 'idle',
          title: `Просмотр: ход ${reviewCurrent} из ${historyTotal}. Нажмите «›», чтобы вернуться к текущей позиции.`,
        }
      : baseStatus;
  const isOurTurn = run.phase === 'our-turn';
  const isDone = run.phase === 'done';
  const isError = run.phase === 'error';
  const playedSan = run.path.length > 0 ? sanSequence(opening.rootFen, run.path) : [];
  const modeBadge = run.mode === 'lines' ? 'Линия' : 'Соперник';
  const sideLabel = `За ${ourColor === 'black' ? 'чёрных' : 'белых'}`;
  const lineIndex = line ? opening.lines.findIndex((item) => item.id === line.id) : -1;
  const mainLineSans = (opening.mainLineSan ?? '').trim().split(/\s+/).filter(Boolean);
  const playedPreview = preview?.kind === 'played' ? preview : null;
  const showReviewNav = historyTotal > 0 && run.phase !== 'loading' && run.phase !== 'error';
  const showNav = Boolean(preview) || showReviewNav;
  const navCanPrev = preview ? previewStep > 0 : reviewCurrent > 0;
  const navCanNext = preview ? previewStep < previewTotal : reviewCurrent < historyTotal;
  const continuation = trainer.continuation;
  const theoryMeta = (
    <>
      <span className="badge badge--accent">{opening.title}</span>
      <span className="badge">{modeBadge}</span>
      {run.mode === 'lines' && line && lineIndex >= 0 && (
        <span className="badge">
          Линия {lineIndex + 1} из {opening.lines.length}
        </span>
      )}
      <span className="badge">{sideLabel}</span>
      {run.phase !== 'loading' && run.phase !== 'error' && (
        <span className="badge badge--timer" data-testid="solve-timer" title="Время решения">
          ⏱ {formatSolveTime(trainer.elapsedMs)}
        </span>
      )}
    </>
  );

  return (
    <section className="panel panel--theory" aria-label="Теория дебютов">
      {header}

      <OpeningCards trainer={trainer} />
      <ModeSwitch trainer={trainer} />
      {run.mode === 'lines' && <LinePicker trainer={trainer} />}

      {isError && run.loadError && (
        <div className="error-box" role="alert">
          <span>{run.loadError}</span>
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
          exitLabel="Вернуться к разбору"
          nextLabel={run.mode === 'lines' ? 'Следующая линия' : 'Пройти заново'}
          onNextTask={run.mode === 'lines' ? trainer.nextLine : trainer.restart}
          meta={theoryMeta}
        />
      ) : (
        <>
          {preview && (
            <div className="theory-preview-bar" role="status">
              <span>
                На доске: {preview.title}
                {previewSan
                  ? `, ход ${previewStep} из ${previewTotal} (${previewSan})`
                  : ', позиция до первого хода'}
              </span>
              <button type="button" className="link-btn" onClick={trainer.closePreview}>
                Вернуться к теории
              </button>
            </div>
          )}

          <div
            className={`status-card status-card--${status.tone}${run.phase === 'loading' || run.phase === 'opponent-turn' ? ' status-card--dim' : ''}`}
            aria-live="polite"
          >
            <div className="puzzle-meta">{theoryMeta}</div>
            <div className="status-text">{status.title}</div>
        {run.mode === 'lines' && run.lineTitle && !isDone && !preview && !trainer.viewingHistory && (
          <div className="theory-line-title">{run.lineTitle}</div>
        )}
        {run.notice && !preview && !trainer.viewingHistory && (
          <div className="theory-notice">
            Ход по теории, но главный —{' '}
            <button
              type="button"
              className="move-link"
              title={`Показать на доске позицию после главного хода ${run.notice.best.san}`}
              onClick={trainer.previewNoticeBest}
            >
              {run.notice.best.san}
            </button>{' '}
            ({formatShare(run.notice.best.frequency)} партий).
          </div>
        )}
        {isDone && playedSan.length > 0 && (
          <SolutionLine
            moves={playedSan}
            activePly={playedPreview ? previewStep : 0}
            onSelect={trainer.previewPlayedMove}
          />
        )}
        {isDone && (
          <div className="theory-done-note">
            {run.outcome === 'line-done'
              ? `Линия пройдена за ${run.step} полуходов.`
              : 'Партия вышла из дебюта по теории — книга ходов в этой ветке закончилась.'}
          </div>
        )}
      </div>

      <HintBlock trainer={trainer} />

      <div className="panel__actions">
        {isError ? (
          <button type="button" className="btn btn--primary" onClick={trainer.retry}>
            Повторить
          </button>
        ) : isDone ? (
          <>
            <button
              type="button"
              className="btn btn--primary"
              onClick={run.mode === 'lines' ? trainer.nextLine : trainer.restart}
            >
              {run.mode === 'lines' ? 'Следующая линия' : 'Пройти заново'}
            </button>
            {run.mode === 'lines' && (
              <button type="button" className="btn btn--secondary" onClick={trainer.restart}>
                Пройти линию заново
              </button>
            )}
            <button
              type="button"
              className="btn btn--secondary"
              onClick={trainer.startContinuation}
            >
              Продолжить вариант
            </button>
          </>
        ) : run.phase === 'wrong' ? (
          <button
            type="button"
            className="btn btn--restart"
            aria-label="Перезапустить задачу"
            title="Перезапустить задачу (←)"
            onClick={trainer.restart}
          >
            <span className="btn__icon" aria-hidden="true">
              ↻
            </span>
            <span>Перезапустить задачу</span>
          </button>
        ) : (
          <button
            type="button"
            className="btn btn--primary"
            onClick={trainer.restart}
            disabled={loadingInfo || run.phase === 'loading'}
          >
            Начать заново
          </button>
        )}
        {isOurTurn && (
          <button
            type="button"
            className="btn btn--secondary"
            aria-pressed={run.hintOpen}
            onClick={trainer.toggleHint}
          >
            {run.hintOpen ? 'Скрыть подсказку' : 'Подсказка'}
          </button>
        )}
        {showNav && (
          <ReviewNav
            canPrev={navCanPrev}
            canNext={navCanNext}
            onPrev={preview ? trainer.handlePreviewPrev : trainer.handleReviewPrev}
            onNext={preview ? trainer.handlePreviewNext : trainer.handleReviewNext}
          />
        )}
      </div>
        </>
      )}

      <div className="stats" aria-label="Статистика тренажёра теории">
        <div className="stat">
          <div className="stat__value">{stats.linesDone}</div>
          <div className="stat__label">Пройдено</div>
        </div>
        <div className="stat">
          <div className="stat__value">{stats.correctMoves}</div>
          <div className="stat__label">Верных ходов</div>
        </div>
        <div className="stat">
          <div className="stat__value">{stats.mistakes}</div>
          <div className="stat__label">Ошибок</div>
        </div>
      </div>

      <details className="theory">
        <summary className="theory__summary">Главная линия и источник</summary>
        <div className="theory__body">
          <div className="theory__subtitle">Главная линия {opening.title.toLowerCase()}</div>
          <p className="theory__text theory__text--line">
            {mainLineSans.length > 0
              ? mainLineSans.map((san, index) => {
                  const active = preview?.kind === 'main' && previewStep === index + 1;
                  return (
                    <span key={`${index}-${san}`}>
                      {index > 0 ? ' ' : ''}
                      <button
                        type="button"
                        className={`move-link${active ? ' move-link--active' : ''}`}
                        title={`Показать на доске позицию после хода ${san}`}
                        aria-pressed={active}
                        onClick={() => trainer.previewMainLine(index)}
                      >
                        {san}
                      </button>
                    </span>
                  );
                })
              : '—'}
          </p>
          <p className="theory__text theory-source">
            Статистика ходов: {sourceLabel(info.sources)}
            {info.builtAt ? ` · книга собрана ${info.builtAt.slice(0, 10)}` : ''}.
          </p>
          <p className="theory__text theory-source">
            Корневая позиция: {opening.rootLastMove ? 'после 1.e4' : 'начальная позиция'}.
          </p>
        </div>
      </details>
    </section>
  );
}
