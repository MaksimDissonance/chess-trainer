import { useRef, useState } from 'react';
import type { GameAnalysisSettings, GameMistake, GameSide, GameSummary, PlayerColor } from '../api';
import { formatEvalScore } from '../puzzle/eval';
import {
  classificationLabel,
  classificationTone,
  GAME_LIMITS,
  gameStatusText,
  isMySide,
  type GameAttemptState,
} from '../puzzle/games';
import type { GamesTrainer } from '../puzzle/useGamesTrainer';
import { ReviewNav, SolutionLine } from './SolutionLine';

interface GamesPanelProps {
  trainer: GamesTrainer;
}

const SIDE_OPTIONS: { id: GameSide; label: string }[] = [
  { id: 'both', label: 'Обе стороны' },
  { id: 'white', label: 'Белые' },
  { id: 'black', label: 'Чёрные' },
];

function sideLabel(color: PlayerColor): string {
  return color === 'white' ? 'белых' : 'чёрных';
}

function evalLabel(cp: number | null, mate: number | null, mover: PlayerColor): string {
  if (mate === 0) return mover === 'white' ? '1-0' : '0-1';
  return formatEvalScore({ cp, mate, win: 50 });
}

function PlayerName({
  name,
  elo,
  isMe,
}: {
  name: string;
  elo: number | null;
  isMe: boolean;
}) {
  return (
    <span className={`game-player${isMe ? ' game-player--me' : ''}`}>
      <span className="game-player__name">{name}</span>
      {elo !== null && <span className="game-player__elo">{elo}</span>}
      {isMe && <span className="game-you">вы</span>}
    </span>
  );
}

function AnalysisStatus({ game }: { game: GameSummary }) {
  const analysis = game.analysis;
  if (!analysis) return <span className="game-status-line">Не анализировалась</span>;
  if (analysis.status === 'queued') {
    return <span className="game-status-line">В очереди на анализ…</span>;
  }
  if (analysis.status === 'analyzing') {
    const percent = analysis.total > 0 ? Math.round((analysis.progress / analysis.total) * 100) : 0;
    return (
      <div className="game-progress">
        <div className="game-progress__label">
          Анализ: {analysis.progress} / {analysis.total}
        </div>
        <div
          className="game-progress__bar"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={analysis.total}
          aria-valuenow={analysis.progress}
        >
          <div className="game-progress__fill" style={{ width: `${percent}%` }} />
        </div>
      </div>
    );
  }
  if (analysis.status === 'error') {
    return (
      <span className="game-status-line game-status-line--error">
        Ошибка анализа: {analysis.error ?? 'не удалось проанализировать партию'}
      </span>
    );
  }
  return (
    <span className="game-status-line game-status-line--done">
      Готово: неточностей {analysis.counts.inaccuracy} · ошибок {analysis.counts.mistake} · зевков{' '}
      {analysis.counts.blunder}
    </span>
  );
}

function AnalysisCard({
  trainer,
  task,
  attempt,
}: {
  trainer: GamesTrainer;
  task: GameMistake;
  attempt: GameAttemptState | null;
}) {
  const preview = trainer.preview;
  const before = evalLabel(task.evalBeforeCp, task.evalBeforeMate, task.color);
  const after = evalLabel(task.evalAfterCp, task.evalAfterMate, task.color);
  const side = sideLabel(task.color);
  const altMove =
    attempt?.phase === 'solved' &&
    attempt.playedUci !== null &&
    attempt.playedUci !== task.bestUci;
  return (
    <div className="game-analysis">
      <div className="game-analysis__row">
        <span className={`game-badge game-badge--${classificationTone(task.classification)}`}>
          {classificationLabel(task.classification)}
        </span>
        <span>
          В партии было: <strong className="game-analysis__san">{task.playedSan}</strong>
        </span>
      </div>
      <div className="game-analysis__row">
        <span>
          Лучший ход: <strong className="game-analysis__san">{task.bestSan}</strong>
        </span>
        {altMove && (
          <span className="game-analysis__alt">засчитан ваш ход {attempt?.playedSan}</span>
        )}
      </div>
      {task.pvSan.length > 0 && (
        <div className="game-analysis__pv">
          <div className="field__label">Вариант Stockfish</div>
          <SolutionLine
            moves={task.pvSan}
            activePly={preview ? preview.step : 0}
            onSelect={trainer.previewPvMove}
          />
        </div>
      )}
      <div className="game-analysis__evals">
        <span>Оценка (за белых): {before} → {after}</span>
        <span>
          Шансы {side}: {Math.round(task.winBefore)}% → {Math.round(task.winAfter)}%, потеря{' '}
          {Math.round(task.loss)}%
        </span>
      </div>
    </div>
  );
}

function GamesListView({ trainer }: GamesPanelProps) {
  const [pgnText, setPgnText] = useState('');
  const [fileName, setFileName] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const engineAvailable = trainer.engine?.available ?? false;

  async function handleFile(file: File | null): Promise<void> {
    if (!file) return;
    try {
      const text = await file.text();
      setPgnText(text);
      setFileName(file.name);
    } catch {
      setFileName(null);
    }
  }

  async function handleImport(): Promise<void> {
    if (!pgnText.trim() || trainer.importing) return;
    const result = await trainer.importPgn(pgnText);
    if (result) {
      setPgnText('');
      setFileName(null);
      if (fileRef.current) fileRef.current.value = '';
    }
  }

  const updateNumber = (key: keyof GameAnalysisSettings, value: number, min: number, max: number) => {
    if (!Number.isFinite(value)) return;
    trainer.updateSettings({ [key]: Math.max(min, Math.min(max, value)) });
  };

  return (
    <>
      <div className="game-settings">
        <div className="field">
          <label className="field__label" htmlFor="games-nickname">
            Мой ник на chess.com
          </label>
          <input
            id="games-nickname"
            type="text"
            className="text-input"
            value={trainer.nickname}
            placeholder="Например, MaksimDissonance"
            autoComplete="off"
            onChange={(event) => trainer.setNickname(event.target.value)}
          />
        </div>
        <div className="field">
          <div className="field__label">Сторона анализа</div>
          <div className="segmented segmented--3" role="group" aria-label="Сторона анализа">
            {SIDE_OPTIONS.map((option) => (
              <button
                key={option.id}
                type="button"
                className={`segmented__btn${trainer.settings.side === option.id ? ' segmented__btn--active' : ''}`}
                aria-pressed={trainer.settings.side === option.id}
                onClick={() => trainer.updateSettings({ side: option.id })}
              >
                {option.label}
              </button>
            ))}
          </div>
        </div>
        <div className="game-thresholds">
          <label className="game-threshold">
            <span className="field__label">Неточность, %</span>
            <input
              type="number"
              className="number-input"
              min={GAME_LIMITS.minThreshold}
              max={GAME_LIMITS.maxThreshold}
              step={1}
              value={trainer.settings.inaccuracy}
              onChange={(e) =>
                updateNumber('inaccuracy', e.target.valueAsNumber, GAME_LIMITS.minThreshold, GAME_LIMITS.maxThreshold)
              }
            />
          </label>
          <label className="game-threshold">
            <span className="field__label">Ошибка, %</span>
            <input
              type="number"
              className="number-input"
              min={GAME_LIMITS.minThreshold}
              max={GAME_LIMITS.maxThreshold}
              step={1}
              value={trainer.settings.mistake}
              onChange={(e) =>
                updateNumber('mistake', e.target.valueAsNumber, GAME_LIMITS.minThreshold, GAME_LIMITS.maxThreshold)
              }
            />
          </label>
          <label className="game-threshold">
            <span className="field__label">Зевок, %</span>
            <input
              type="number"
              className="number-input"
              min={GAME_LIMITS.minThreshold}
              max={GAME_LIMITS.maxThreshold}
              step={1}
              value={trainer.settings.blunder}
              onChange={(e) =>
                updateNumber('blunder', e.target.valueAsNumber, GAME_LIMITS.minThreshold, GAME_LIMITS.maxThreshold)
              }
            />
          </label>
          <label className="game-threshold">
            <span className="field__label">Время на позицию, мс</span>
            <input
              type="number"
              className="number-input"
              min={GAME_LIMITS.minMovetimeMs}
              max={GAME_LIMITS.maxMovetimeMs}
              step={100}
              value={trainer.settings.movetimeMs}
              onChange={(e) =>
                updateNumber(
                  'movetimeMs',
                  Math.round(e.target.valueAsNumber),
                  GAME_LIMITS.minMovetimeMs,
                  GAME_LIMITS.maxMovetimeMs,
                )
              }
            />
          </label>
        </div>
      </div>

      <div className="game-import">
        <div className="field__label">Импорт PGN с chess.com</div>
        <div className="game-import__file-row">
          <label className="btn btn--secondary btn--small game-import__file">
            Выбрать .pgn-файл
            <input
              ref={fileRef}
              type="file"
              accept=".pgn,text/plain"
              onChange={(event) => void handleFile(event.target.files?.[0] ?? null)}
            />
          </label>
          <span className="game-import__filename">{fileName ?? 'Файл не выбран'}</span>
        </div>
        <textarea
          className="game-import__text"
          aria-label="PGN для импорта"
          placeholder="Или вставьте PGN сюда…"
          rows={3}
          value={pgnText}
          onChange={(event) => setPgnText(event.target.value)}
        />
        <div className="game-import__actions">
          <button
            type="button"
            className="btn btn--primary"
            disabled={trainer.importing || !pgnText.trim()}
            onClick={() => void handleImport()}
          >
            {trainer.importing ? 'Импортируем…' : 'Импортировать'}
          </button>
        </div>
        {trainer.importError && (
          <div className="error-box" role="alert">
            <span>{trainer.importError}</span>
          </div>
        )}
        {trainer.lastImport && (
          <div className="game-import__result" role="status">
            Импортировано: {trainer.lastImport.imported.length} · пропущено:{' '}
            {trainer.lastImport.skipped.length} · дублей: {trainer.lastImport.duplicates}
            {trainer.lastImport.skipped.length > 0 && (
              <ul className="game-import__skipped">
                {trainer.lastImport.skipped.map((item) => (
                  <li key={`${item.index}-${item.reason}`}>
                    Партия {item.index + 1}: {item.reason}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
        {trainer.engine && !engineAvailable && (
          <div className="error-box" role="alert">
            <span>{trainer.engine.error ?? 'Stockfish не найден.'}</span>
          </div>
        )}
        {trainer.actionError && (
          <div className="error-box" role="alert">
            <span>{trainer.actionError}</span>
          </div>
        )}
      </div>

      {trainer.error && (
        <div className="error-box" role="alert">
          <span>{trainer.error}</span>
          <button type="button" className="link-btn" onClick={() => void trainer.refresh()}>
            Повторить
          </button>
        </div>
      )}

      {trainer.loading && trainer.games.length === 0 ? (
        <p className="motif-desc">Загружаем партии…</p>
      ) : trainer.games.length === 0 ? (
        <p className="motif-desc">
          Партий пока нет. Импортируйте PGN с chess.com — файлом или вставкой текста.
        </p>
      ) : (
        <ul className="game-list" aria-label="Импортированные партии">
          {trainer.games.map((game) => {
            const busy =
              game.analysis?.status === 'queued' || game.analysis?.status === 'analyzing';
            const canTrain =
              game.analysis?.status === 'done' &&
              game.analysis.counts.mistake + game.analysis.counts.blunder > 0;
            const metaParts = [
              game.date,
              game.event,
              game.eco && game.opening ? `${game.eco} ${game.opening}` : game.eco ?? game.opening,
            ].filter(Boolean);
            return (
              <li key={game.id} className="game-card">
                <div className="game-card__head">
                  <div className="game-card__players">
                    <PlayerName
                      name={game.white}
                      elo={game.whiteElo}
                      isMe={isMySide(game, 'white', trainer.nickname)}
                    />
                    <span className="game-card__dash">—</span>
                    <PlayerName
                      name={game.black}
                      elo={game.blackElo}
                      isMe={isMySide(game, 'black', trainer.nickname)}
                    />
                  </div>
                  <span className="game-card__result">{game.result}</span>
                </div>
                <div className="game-card__meta">
                  {metaParts.length > 0 && <span>{metaParts.join(' · ')}</span>}
                  <span>{game.movesCount} ход.</span>
                </div>
                <div className="game-card__analysis">
                  <AnalysisStatus game={game} />
                </div>
                <div className="game-card__actions">
                  <button
                    type="button"
                    className="btn btn--primary btn--small"
                    disabled={!engineAvailable || busy}
                    title={
                      engineAvailable
                        ? undefined
                        : 'Stockfish не найден — запустите python scripts/download_stockfish.py'
                    }
                    onClick={() => void trainer.analyze(game.id)}
                  >
                    {busy ? 'Анализируется…' : game.analysis ? 'Переанализировать' : 'Анализировать'}
                  </button>
                  {canTrain && (
                    <button
                      type="button"
                      className="btn btn--secondary btn--small"
                      onClick={() => trainer.openTrainingForGame(game.id)}
                    >
                      Тренировать ошибки
                    </button>
                  )}
                  <button
                    type="button"
                    className="link-btn game-card__delete"
                    disabled={busy}
                    onClick={() => void trainer.removeGame(game.id)}
                  >
                    Удалить
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}

function TrainingView({ trainer }: GamesPanelProps) {
  const task = trainer.activeTask;
  const attempt = trainer.attempt;
  const tasks = trainer.tasks;
  const preview = trainer.preview;
  const filterGame =
    trainer.filterGameId !== null
      ? trainer.games.find((game) => game.id === trainer.filterGameId) ?? null
      : null;

  if (trainer.mistakesError) {
    return (
      <div className="error-box" role="alert">
        <span>{trainer.mistakesError}</span>
      </div>
    );
  }

  if (trainer.mistakesLoading && tasks.length === 0) {
    return <p className="motif-desc">Загружаем ошибки…</p>;
  }

  if (tasks.length === 0) {
    return (
      <div className="game-empty">
        <p className="motif-desc">
          {trainer.filterGameId !== null
            ? 'В этой партии нет ошибок и зевков для тренировки.'
            : 'Пока нет ошибок для тренировки. Импортируйте партию и запустите анализ.'}
        </p>
        {trainer.filterGameId !== null && (
          <button type="button" className="btn btn--secondary" onClick={trainer.openTrainingAll}>
            Все партии
          </button>
        )}
        <button type="button" className="btn btn--secondary" onClick={() => trainer.setTab('games')}>
          К партиям
        </button>
      </div>
    );
  }

  if (trainer.completed) {
    return (
      <>
        <div className="status-card status-card--solved" aria-live="polite">
          <div className="status-text">Все ошибки пройдены</div>
          <div className="game-done-note">
            Вы разобрали {tasks.length} задач{tasks.length === 1 ? 'у' : ''} из ошибок и зевков.
          </div>
        </div>
        <div className="panel__actions">
          <button type="button" className="btn btn--primary" onClick={trainer.startOver}>
            Начать заново
          </button>
        </div>
      </>
    );
  }

  if (!task || !attempt) {
    return <p className="motif-desc">Загружаем задачу…</p>;
  }

  const sourceGame = trainer.games.find((game) => game.id === task.gameId) ?? null;
  const sourceText = sourceGame
    ? `${sourceGame.white} — ${sourceGame.black}`
    : `Партия ${task.gameId}`;
  const trainerHead = (
    <div className="game-trainer-head">
      <span className="badge">Ошибка {trainer.taskNumber} из {tasks.length}</span>
      {trainer.filterGameId !== null && (
        <>
          <span className="badge">
            {filterGame ? `${filterGame.white} — ${filterGame.black}` : sourceText}
          </span>
          <button type="button" className="link-btn" onClick={trainer.openTrainingAll}>
            Все партии
          </button>
        </>
      )}
    </div>
  );
  const sourceBlock = (
    <div className="game-source">
      {sourceGame ? (
        <>
          <PlayerName
            name={sourceGame.white}
            elo={null}
            isMe={isMySide(sourceGame, 'white', trainer.nickname)}
          />
          <span> — </span>
          <PlayerName
            name={sourceGame.black}
            elo={null}
            isMe={isMySide(sourceGame, 'black', trainer.nickname)}
          />
        </>
      ) : (
        sourceText
      )}
    </div>
  );

  const continuation = trainer.continuation;
  if (trainer.continuationActive && continuation) {
    const contMoves = continuation.steps.slice(1).map((step) => step.san ?? '');
    const contViewing = trainer.viewingHistory;
    let contTone = 'player';
    let contText = 'Продолжение варианта — ваш ход.';
    if (contViewing) {
      contTone = 'idle';
      contText = `Просмотр: ход ${trainer.reviewStep} из ${trainer.historyTotal}. Нажмите «›», чтобы вернуться к текущей позиции.`;
    } else if (continuation.error) {
      contTone = 'wrong';
      contText = `Не удалось продолжить вариант: ${continuation.error}`;
    } else if (continuation.finished && continuation.resultText) {
      contTone = continuation.userWon ? 'solved' : 'idle';
      contText = continuation.resultText;
    } else if (continuation.thinking) {
      contTone = 'loading';
      contText = 'Stockfish отвечает…';
    }
    const contActivePly = contViewing ? trainer.reviewStep : contMoves.length;
    return (
      <>
        {trainerHead}
        <div
          className={`status-card status-card--${contTone}${continuation.thinking ? ' status-card--dim' : ''}`}
          aria-live="polite"
        >
          <div className="puzzle-meta">
            <span className={`game-badge game-badge--${classificationTone(task.classification)}`}>
              {classificationLabel(task.classification)}
            </span>
            <span className="badge">Ход {sideLabel(task.color)}</span>
            <span className="badge">Продолжение варианта</span>
          </div>
          <div className="status-text">{contText}</div>
          {sourceBlock}
          <div className="game-continuation">
            <div className="field__label">Продолжение варианта</div>
            {!contViewing &&
              !continuation.finished &&
              !continuation.thinking &&
              !continuation.error && (
                <div className="game-best-move">
                  <span>
                    Лучший ход {continuation.side === 'white' ? 'белых' : 'чёрных'}:
                  </span>
                  {continuation.best ? (
                    <button
                      type="button"
                      className="move-link game-best-move__san"
                      title={`Сыграть лучший ход ${continuation.best.bestSan}`}
                      onClick={trainer.playBestContinuationMove}
                    >
                      {continuation.best.bestSan}
                    </button>
                  ) : continuation.bestError ? (
                    <span className="game-best-move__error">{continuation.bestError}</span>
                  ) : (
                    <span className="game-best-move__loading">
                      {continuation.bestLoading ? 'ищем…' : '…'}
                    </span>
                  )}
                </div>
              )}
            {contMoves.length > 0 ? (
              <SolutionLine
                moves={contMoves}
                activePly={contActivePly}
                onSelect={trainer.previewContinuationMove}
              />
            ) : (
              <p className="game-continuation__empty">
                {continuation.thinking
                  ? 'Stockfish думает…'
                  : 'Сделайте ход — Stockfish ответит лучшим продолжением.'}
              </p>
            )}
            {continuation.grades.length > 0 && (
              <div className="game-grades" aria-label="Проверка ваших ходов">
                <div className="field__label">Ваши ходы</div>
                <ul className="game-grades__list">
                  {continuation.grades.map((grade) => (
                    <li
                      key={`${grade.stepIndex}-${grade.uci}`}
                      className={`game-grade ${
                        grade.isBest === true
                          ? 'game-grade--best'
                          : grade.isBest === false
                            ? 'game-grade--worse'
                            : 'game-grade--unknown'
                      }`}
                    >
                      <span className="game-grade__san">{grade.san}</span>
                      {grade.isBest === true ? (
                        <span className="game-grade__note">лучший ход</span>
                      ) : grade.isBest === false ? (
                        <span className="game-grade__note">
                          не лучший{grade.bestSan ? `, лучший — ${grade.bestSan}` : ''}
                        </span>
                      ) : (
                        <span className="game-grade__note">лучший ход не проверен</span>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        </div>
        <div className="panel__actions">
          <button type="button" className="btn btn--primary" onClick={trainer.skipOrNext}>
            Следующая ошибка
          </button>
          <button type="button" className="btn btn--secondary" onClick={trainer.exitContinuation}>
            Вернуться к разбору
          </button>
          {trainer.historyTotal > 0 && (
            <ReviewNav
              canPrev={trainer.reviewStep > 0}
              canNext={trainer.reviewStep < trainer.historyTotal}
              onPrev={trainer.handleReviewPrev}
              onNext={trainer.handleReviewNext}
            />
          )}
        </div>
      </>
    );
  }

  const showAnalysis = attempt.phase === 'solved' || attempt.phase === 'revealed';
  const statusTone =
    attempt.phase === 'wrong'
      ? 'wrong'
      : attempt.phase === 'player'
        ? 'player'
        : attempt.phase === 'solved'
          ? 'solved'
          : 'revealed';
  const previewStep = preview ? preview.step : 0;
  const previewTotal = preview ? preview.steps.length - 1 : 0;
  const previewSan = preview ? (preview.steps[preview.step]?.san ?? null) : null;
  const previewing = preview !== null;
  const viewing = trainer.viewingHistory;
  let statusText = '';
  if (previewing) {
    statusText = previewSan
      ? `Просмотр: вариант Stockfish — ход ${previewStep} из ${previewTotal} (${previewSan}).`
      : 'Просмотр: вариант Stockfish — исходная позиция.';
  } else if (viewing) {
    statusText = `Просмотр: ход ${trainer.reviewStep} из ${trainer.historyTotal}. Нажмите «›», чтобы вернуться к текущей позиции.`;
  } else {
    statusText = gameStatusText(attempt, task);
  }
  const showNav = previewing || trainer.historyTotal > 0;
  const navCanPrev = previewing ? previewStep > 0 : trainer.reviewStep > 0;
  const navCanNext = previewing ? previewStep < previewTotal : trainer.reviewStep < trainer.historyTotal;
  return (
    <>
      {trainerHead}

      {preview && (
        <div className="game-preview-bar" role="status">
          <span>
            На доске: вариант Stockfish
            {previewSan
              ? `, ход ${previewStep} из ${previewTotal} (${previewSan})`
              : ', исходная позиция'}
          </span>
          <button type="button" className="link-btn" onClick={trainer.closePreview}>
            Вернуться к задаче
          </button>
        </div>
      )}

      <div className={`status-card status-card--${previewing || viewing ? 'idle' : statusTone}`} aria-live="polite">
        <div className="puzzle-meta">
          <span className={`game-badge game-badge--${classificationTone(task.classification)}`}>
            {classificationLabel(task.classification)}
          </span>
          <span className="badge">Ход {sideLabel(task.color)}</span>
          <span className="badge">
            {task.moveNumber}
            {task.color === 'black' ? '...' : '.'}
          </span>
        </div>
        <div className="status-text">{statusText}</div>
        {sourceBlock}
        {showAnalysis && <AnalysisCard trainer={trainer} task={task} attempt={attempt} />}
      </div>

      {attempt.phase === 'player' && trainer.hintOpen && (
        <div className="game-hint" aria-label="Подсказка">
          <div className="theory-hint__title">Подсказка</div>
          <p className="game-hint__text">{task.hintText}</p>
        </div>
      )}

      <div className="panel__actions">
        {attempt.phase === 'wrong' ? (
          <button
            type="button"
            className="btn btn--restart"
            aria-label="Перезапустить задачу"
            title="Перезапустить задачу"
            onClick={trainer.restart}
          >
            <span className="btn__icon" aria-hidden="true">
              ↻
            </span>
            <span>Перезапустить задачу</span>
          </button>
        ) : attempt.phase === 'player' ? (
          <button type="button" className="btn btn--primary" onClick={trainer.skipOrNext}>
            Пропустить
          </button>
        ) : (
          <button type="button" className="btn btn--primary" onClick={trainer.skipOrNext}>
            Следующая ошибка
          </button>
        )}

        {attempt.phase === 'player' && (
          <button
            type="button"
            className="btn btn--secondary"
            aria-pressed={trainer.hintOpen}
            onClick={trainer.toggleHint}
          >
            {trainer.hintOpen ? 'Скрыть подсказку' : 'Подсказка'}
          </button>
        )}

        {(attempt.phase === 'player' || attempt.phase === 'wrong') && (
          <button type="button" className="btn btn--secondary" onClick={trainer.reveal}>
            Показать ответ
          </button>
        )}

        {showAnalysis && (
          <button type="button" className="btn btn--secondary" onClick={trainer.startContinuation}>
            Продолжить вариант
          </button>
        )}

        {showNav && (
          <ReviewNav
            canPrev={navCanPrev}
            canNext={navCanNext}
            onPrev={previewing ? trainer.handlePreviewPrev : trainer.handleReviewPrev}
            onNext={previewing ? trainer.handlePreviewNext : trainer.handleReviewNext}
          />
        )}
      </div>
    </>
  );
}

export function GamesPanel({ trainer }: GamesPanelProps) {
  return (
    <section className="panel panel--games" aria-label="Анализ партий">
      <h2 className="panel__title">
        <span aria-hidden="true">📊</span> Анализ партий
      </h2>
      {trainer.tab === 'games' ? <GamesListView trainer={trainer} /> : <TrainingView trainer={trainer} />}
    </section>
  );
}
