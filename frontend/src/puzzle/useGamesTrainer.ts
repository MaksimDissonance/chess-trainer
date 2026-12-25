import { useCallback, useEffect, useRef, useState } from 'react';
import { Chess } from 'chess.js';
import {
  analyzeGame as analyzeGameApi,
  deleteGame as deleteGameApi,
  describeError,
  fetchEngineMove,
  fetchGameMistakes,
  fetchGames,
  importGames,
  type EngineMove,
  type EngineStatus,
  type GameAnalysisSettings,
  type GameMistake,
  type GameSummary,
  type ImportGamesResult,
  type PlayerColor,
} from '../api';
import {
  appendContinuationStep,
  applyGameMove,
  buildPvPreview,
  continuationResult,
  continuationTurn,
  DEFAULT_GAME_SETTINGS,
  gameHistoryLength,
  gameHistoryPosition,
  GAME_LIMITS,
  gradeContinuationMove,
  moveUci,
  restartGameAttempt,
  revealGameAttempt,
  startContinuationState,
  startGameAttempt,
  type ContinuationState,
  type GameAttemptPhase,
  type GameAttemptState,
  type GamePvPreview,
  type UiGameMove,
} from './games';
import type { SanLineStep } from './theory';
import type { PromoPiece } from './session';

const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const STORAGE_TAB = 'trainer.gamesTab';
const STORAGE_NICKNAME = 'trainer.games.nickname';
const STORAGE_SETTINGS = 'trainer.games.settings';
const POLL_MS = 500;

export type GamesTab = 'games' | 'training';

function readSetting(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeSetting(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // localStorage может быть недоступен — не критично
  }
}

function normalizeSettings(raw: unknown): GameAnalysisSettings {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_GAME_SETTINGS };
  const data = raw as Record<string, unknown>;
  const side = data.side === 'white' || data.side === 'black' || data.side === 'both' ? data.side : 'both';
  const toNumber = (value: unknown, fallback: number) =>
    typeof value === 'number' && Number.isFinite(value) ? value : fallback;
  let inaccuracy = toNumber(data.inaccuracy, DEFAULT_GAME_SETTINGS.inaccuracy);
  let mistake = toNumber(data.mistake, DEFAULT_GAME_SETTINGS.mistake);
  let blunder = toNumber(data.blunder, DEFAULT_GAME_SETTINGS.blunder);
  let movetimeMs = toNumber(data.movetimeMs, DEFAULT_GAME_SETTINGS.movetimeMs);
  inaccuracy = Math.max(GAME_LIMITS.minThreshold, Math.min(GAME_LIMITS.maxThreshold, inaccuracy));
  mistake = Math.max(inaccuracy, Math.min(GAME_LIMITS.maxThreshold, mistake));
  blunder = Math.max(mistake, Math.min(GAME_LIMITS.maxThreshold, blunder));
  movetimeMs = Math.max(
    GAME_LIMITS.minMovetimeMs,
    Math.min(GAME_LIMITS.maxMovetimeMs, Math.round(movetimeMs)),
  );
  return { side, inaccuracy, mistake, blunder, movetimeMs };
}

function loadSettings(): GameAnalysisSettings {
  const raw = readSetting(STORAGE_SETTINGS);
  if (!raw) return { ...DEFAULT_GAME_SETTINGS };
  try {
    return normalizeSettings(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_GAME_SETTINGS };
  }
}

export interface GamesTrainer {
  games: GameSummary[];
  engine: EngineStatus | null;
  loading: boolean;
  error: string | null;
  tab: GamesTab;
  setTab: (tab: GamesTab) => void;
  nickname: string;
  setNickname: (value: string) => void;
  settings: GameAnalysisSettings;
  updateSettings: (partial: Partial<GameAnalysisSettings>) => void;
  importing: boolean;
  importError: string | null;
  lastImport: ImportGamesResult | null;
  actionError: string | null;
  importPgn: (pgn: string) => Promise<ImportGamesResult | null>;
  analyze: (id: number) => Promise<void>;
  removeGame: (id: number) => Promise<void>;
  refresh: () => Promise<void>;
  ensureLoaded: () => void;
  resetPreferences: () => void;

  filterGameId: number | null;
  tasks: GameMistake[];
  mistakesLoading: boolean;
  mistakesError: string | null;
  completed: boolean;
  taskIndex: number;
  taskNumber: number;
  activeTask: GameMistake | null;
  openTrainingForGame: (id: number) => void;
  openTrainingAll: () => void;

  attempt: GameAttemptState | null;
  phase: GameAttemptPhase | null;
  hintOpen: boolean;
  toggleHint: () => void;
  handleBoardMove: (from: string, to: string, promotion?: PromoPiece) => void;
  restart: () => void;
  reveal: () => void;
  skipOrNext: () => void;
  startOver: () => void;

  continuation: ContinuationState | null;
  continuationActive: boolean;
  startContinuation: () => void;
  exitContinuation: () => void;
  previewContinuationMove: (moveIndex: number) => void;
  playBestContinuationMove: () => void;

  preview: GamePvPreview | null;
  previewStep: number;
  previewActiveKey: string | null;
  previewPvMove: (moveIndex: number) => void;
  handlePreviewPrev: () => void;
  handlePreviewNext: () => void;
  closePreview: () => void;

  historyTotal: number;
  reviewStep: number;
  viewingHistory: boolean;
  handleReviewPrev: () => void;
  handleReviewNext: () => void;

  boardFen: string;
  boardLastMove: [string, string] | null;
  boardWrongSquares: [string, string] | null;
  movableColor: PlayerColor | undefined;
  orientation: PlayerColor;
  clearTransient: () => void;
}

export function useGamesTrainer(): GamesTrainer {
  const [games, setGames] = useState<GameSummary[]>([]);
  const [engine, setEngine] = useState<EngineStatus | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const loadedRef = useRef(false);
  const refreshRunRef = useRef(0);

  const [tab, setTabState] = useState<GamesTab>(() =>
    readSetting(STORAGE_TAB) === 'training' ? 'training' : 'games',
  );
  const [nickname, setNicknameState] = useState<string>(() => readSetting(STORAGE_NICKNAME) ?? '');
  const [settings, setSettings] = useState<GameAnalysisSettings>(() => loadSettings());
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const [lastImport, setLastImport] = useState<ImportGamesResult | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const [filterGameId, setFilterGameId] = useState<number | null>(null);
  const [mistakes, setMistakes] = useState<GameMistake[]>([]);
  const [mistakesLoading, setMistakesLoading] = useState(false);
  const [mistakesError, setMistakesError] = useState<string | null>(null);
  const [taskIndex, setTaskIndex] = useState(0);
  const [completed, setCompleted] = useState(false);
  const [attempt, setAttempt] = useState<GameAttemptState | null>(null);
  const [hintOpen, setHintOpen] = useState(false);
  const [preview, setPreview] = useState<GamePvPreview | null>(null);
  const [reviewPinned, setReviewPinned] = useState<number | null>(null);
  const [continuation, setContinuation] = useState<ContinuationState | null>(null);
  const continuationRunRef = useRef(0);

  const gamesRef = useRef(games);

  const refresh = useCallback(async (): Promise<void> => {
    const runId = ++refreshRunRef.current;
    try {
      const data = await fetchGames();
      if (runId !== refreshRunRef.current) return;
      setGames(data.games);
      setEngine(data.engine);
      setError(null);
    } catch (err) {
      if (runId === refreshRunRef.current) {
        setError(describeError(err, 'Не удалось загрузить партии'));
      }
    }
  }, []);

  const ensureLoaded = useCallback(() => {
    if (loadedRef.current) return;
    loadedRef.current = true;
    setLoading(true);
    void refresh().finally(() => setLoading(false));
  }, [refresh]);

  const polling = games.some(
    (game) =>
      game.analysis?.status === 'queued' || game.analysis?.status === 'analyzing',
  );
  useEffect(() => {
    if (!polling) return undefined;
    const timer = window.setInterval(() => {
      void refresh();
    }, POLL_MS);
    return () => window.clearInterval(timer);
  }, [polling, refresh]);

  // Держим актуальный список партий для эффекта загрузки ошибок, не перезапуская его
  // на каждом тике опроса прогресса.
  useEffect(() => {
    gamesRef.current = games;
  }, [games]);

  // Если выбранная для тренировки партия исчезла (удалена), сбрасываем фильтр.
  useEffect(() => {
    if (filterGameId !== null && !games.some((game) => game.id === filterGameId)) {
      setFilterGameId(null);
    }
  }, [games, filterGameId]);

  // Загрузка ошибок для вкладки «Тренировка ошибок».
  const mistakesSourceKey = games
    .map(
      (game) =>
        `${game.id}:${game.analysis?.status ?? ''}:${game.analysis?.analyzedAt ?? ''}:${
          game.analysis?.counts.mistake ?? 0
        }:${game.analysis?.counts.blunder ?? 0}`,
    )
    .join('|');

  useEffect(() => {
    if (tab !== 'training') return undefined;
    let cancelled = false;
    const currentGames = gamesRef.current;
    const targetIds =
      filterGameId !== null
        ? [filterGameId]
        : currentGames
            .filter(
              (game) =>
                game.analysis?.status === 'done' &&
                (game.analysis.counts.mistake > 0 || game.analysis.counts.blunder > 0),
            )
            .map((game) => game.id);
    if (targetIds.length === 0) {
      setMistakes([]);
      setMistakesLoading(false);
      setMistakesError(null);
      return undefined;
    }
    setMistakesLoading(true);
    setMistakesError(null);
    void (async () => {
      try {
        const collected: GameMistake[] = [];
        for (const id of targetIds) {
          const response = await fetchGameMistakes(id);
          if (cancelled) return;
          collected.push(...response.mistakes);
        }
        if (cancelled) return;
        setMistakes(
          collected.filter(
            (item) => item.classification === 'mistake' || item.classification === 'blunder',
          ),
        );
      } catch (err) {
        if (!cancelled) {
          setMistakesError(describeError(err, 'Не удалось загрузить ошибки партий'));
        }
      } finally {
        if (!cancelled) setMistakesLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [tab, filterGameId, mistakesSourceKey]);

  // Сменился набор задач (другой фильтр/новый анализ) — начинаем с первой.
  const prevMistakesKeyRef = useRef('');
  useEffect(() => {
    const key = mistakes.map((item) => item.id).join(',');
    if (key === prevMistakesKeyRef.current) return;
    prevMistakesKeyRef.current = key;
    continuationRunRef.current += 1;
    setContinuation(null);
    setTaskIndex(0);
    setCompleted(false);
    setReviewPinned(null);
    setPreview(null);
  }, [mistakes]);

  const trainingActive = tab === 'training' && !completed && mistakes.length > 0;
  const activeTask = trainingActive ? (mistakes[Math.min(taskIndex, mistakes.length - 1)] ?? null) : null;
  const activeTaskId = activeTask?.id ?? null;

  // Новая активная задача (или экран завершения) — сбрасываем попытку и просмотры.
  useEffect(() => {
    const task = activeTaskId !== null ? (mistakes.find((m) => m.id === activeTaskId) ?? null) : null;
    // mistakes намеренно не в зависимостях: перезапуск только при смене задачи.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    continuationRunRef.current += 1;
    setContinuation(null);
    setAttempt(task ? startGameAttempt(task) : null);
    setHintOpen(false);
    setReviewPinned(null);
    setPreview(null);
  }, [activeTaskId]);

  const handleReviewPrev = useCallback(() => {
    const total =
      continuation && continuation.active
        ? Math.max(0, continuation.steps.length - 1)
        : attempt
          ? attempt.phase === 'player'
            ? 0
            : 1
          : 0;
    if (total <= 0) return;
    setReviewPinned((prev) => {
      const from = prev === null ? total : Math.min(Math.max(0, prev), total);
      const next = Math.max(0, from - 1);
      return next >= total ? null : next;
    });
  }, [attempt, continuation]);

  const handleReviewNext = useCallback(() => {
    const total =
      continuation && continuation.active
        ? Math.max(0, continuation.steps.length - 1)
        : attempt
          ? attempt.phase === 'player'
            ? 0
            : 1
          : 0;
    if (total <= 0) return;
    setReviewPinned((prev) => {
      if (prev === null) return null;
      const next = Math.min(total, Math.min(Math.max(0, prev), total) + 1);
      return next >= total ? null : next;
    });
  }, [attempt, continuation]);

  function clearTransient(): void {
    continuationRunRef.current += 1;
    setContinuation(null);
    setPreview(null);
    setReviewPinned(null);
  }

  function setTab(next: GamesTab): void {
    setTabState(next);
    writeSetting(STORAGE_TAB, next);
    clearTransient();
  }

  function setNickname(value: string): void {
    setNicknameState(value);
    writeSetting(STORAGE_NICKNAME, value);
  }

  function updateSettings(partial: Partial<GameAnalysisSettings>): void {
    setSettings((prev) => {
      const next = normalizeSettings({ ...prev, ...partial });
      writeSetting(STORAGE_SETTINGS, JSON.stringify(next));
      return next;
    });
  }

  async function importPgn(pgn: string): Promise<ImportGamesResult | null> {
    setImporting(true);
    setImportError(null);
    setLastImport(null);
    try {
      const result = await importGames(pgn);
      setLastImport(result);
      await refresh();
      return result;
    } catch (err) {
      setImportError(describeError(err, 'Не удалось импортировать PGN'));
      return null;
    } finally {
      setImporting(false);
    }
  }

  async function analyze(id: number): Promise<void> {
    setActionError(null);
    try {
      await analyzeGameApi(id, settings);
      await refresh();
    } catch (err) {
      setActionError(describeError(err, 'Не удалось запустить анализ'));
    }
  }

  async function removeGame(id: number): Promise<void> {
    setActionError(null);
    try {
      await deleteGameApi(id);
      if (filterGameId === id) setFilterGameId(null);
      await refresh();
    } catch (err) {
      setActionError(describeError(err, 'Не удалось удалить партию'));
    }
  }

  function openTrainingForGame(id: number): void {
    setFilterGameId(id);
    setTab('training');
  }

  function openTrainingAll(): void {
    setFilterGameId(null);
    setTab('training');
  }

  async function requestBestForUser(fen: string, runId: number): Promise<void> {
    if (runId !== continuationRunRef.current) return;
    setContinuation((prev) =>
      prev && prev.active ? { ...prev, bestLoading: true, bestError: null, best: null } : prev,
    );
    try {
      const reply: EngineMove = await fetchEngineMove(fen, 300);
      if (runId !== continuationRunRef.current) return;
      setContinuation((prev) => {
        if (!prev || !prev.active) return prev;
        const live = prev.steps[prev.steps.length - 1];
        if (!live || live.fen !== fen) return prev;
        return { ...prev, best: reply, bestLoading: false, bestError: null };
      });
    } catch (err) {
      if (runId !== continuationRunRef.current) return;
      setContinuation((prev) =>
        prev
          ? {
              ...prev,
              bestLoading: false,
              bestError: describeError(err, 'Не удалось получить лучший ход'),
            }
          : prev,
      );
    }
  }

  async function engineReply(engineFen: string, side: PlayerColor, runId: number): Promise<void> {
    try {
      const reply: EngineMove = await fetchEngineMove(engineFen, 300);
      if (runId !== continuationRunRef.current) return;
      const step: SanLineStep = {
        fen: reply.fenAfter,
        lastMove: [reply.bestUci.slice(0, 2), reply.bestUci.slice(2, 4)],
        san: reply.bestSan,
      };
      const result = continuationResult(reply.fenAfter, side);
      setContinuation((prev) => {
        if (!prev || !prev.active) return prev;
        const next = appendContinuationStep(prev, step);
        return { ...next, thinking: false, error: null };
      });
      if (!result.finished && continuationTurn(reply.fenAfter) === side) {
        void requestBestForUser(reply.fenAfter, runId);
      }
    } catch (err) {
      if (runId !== continuationRunRef.current) return;
      setContinuation((prev) =>
        prev
          ? {
              ...prev,
              thinking: false,
              error: describeError(err, 'Stockfish не ответил'),
            }
          : prev,
      );
    }
  }

  function startContinuation(): void {
    if (!activeTask || !attempt) return;
    if (attempt.phase !== 'solved' && attempt.phase !== 'revealed') return;
    const state = startContinuationState(activeTask, attempt);
    const runId = ++continuationRunRef.current;
    setPreview(null);
    setReviewPinned(null);
    setHintOpen(false);
    setContinuation(state);
    if (state.finished) return;
    const live = state.steps[state.steps.length - 1];
    if (!live) return;
    if (continuationTurn(live.fen) !== state.side) {
      setContinuation((prev) => (prev ? { ...prev, thinking: true } : prev));
      void engineReply(live.fen, state.side, runId);
    } else {
      void requestBestForUser(live.fen, runId);
    }
  }

  function exitContinuation(): void {
    continuationRunRef.current += 1;
    setContinuation(null);
    setReviewPinned(null);
    setPreview(null);
  }

  function previewContinuationMove(moveIndex: number): void {
    if (!continuation || !continuation.active) return;
    const last = continuation.steps.length - 1;
    if (last <= 0) return;
    const target = Math.max(1, Math.min(last, moveIndex + 1));
    setPreview(null);
    setReviewPinned(target >= last ? null : target);
  }

  function playBestContinuationMove(): void {
    if (!continuation || !continuation.active || !continuation.best) return;
    if (continuation.bestLoading || continuation.thinking || continuation.finished) return;
    if (continuation.error !== null || reviewPinned !== null || preview !== null) return;
    const live = continuation.steps[continuation.steps.length - 1];
    if (!live || continuationTurn(live.fen) !== continuation.side) return;
    const uci = continuation.best.bestUci;
    if (uci.length < 4) return;
    handleBoardMove(
      uci.slice(0, 2),
      uci.slice(2, 4),
      uci.length > 4 ? (uci[4] as PromoPiece) : undefined,
    );
  }

  function handleBoardMove(from: string, to: string, promotion?: PromoPiece): void {
    if (tab !== 'training' || !activeTask) return;
    if (continuation && continuation.active) {
      if (
        continuation.thinking ||
        continuation.finished ||
        continuation.error !== null ||
        reviewPinned !== null ||
        preview !== null
      ) {
        return;
      }
      const live = continuation.steps[continuation.steps.length - 1];
      if (!live || continuationTurn(live.fen) !== continuation.side) return;
      const chess = new Chess(live.fen);
      let played;
      try {
        played = chess.move({ from, to, ...(promotion ? { promotion } : {}) });
      } catch {
        return;
      }
      const fenAfter = chess.fen();
      const runId = continuationRunRef.current;
      const result = continuationResult(fenAfter, continuation.side);
      const step: SanLineStep = { fen: fenAfter, lastMove: [played.from, played.to], san: played.san };
      const uci = moveUci({ from, to, ...(promotion ? { promotion } : {}) });
      const stepIndex = continuation.steps.length;
      setContinuation((prev) => {
        if (!prev || !prev.active) return prev;
        const withStep = appendContinuationStep(prev, step);
        const withGrade = gradeContinuationMove(
          withStep,
          stepIndex,
          played.san,
          uci,
          result.finished && result.userWon === true,
        );
        return { ...withGrade, error: null, best: null, bestLoading: false, bestError: null };
      });
      setReviewPinned(null);
      if (!result.finished) {
        setContinuation((prev) => (prev ? { ...prev, thinking: true } : prev));
        void engineReply(fenAfter, continuation.side, runId);
      }
      return;
    }
    if (!attempt || attempt.phase !== 'player') return;
    if (preview !== null || reviewPinned !== null) return;
    const chess = new Chess(attempt.fen);
    let played;
    try {
      played = chess.move({ from, to, ...(promotion ? { promotion } : {}) });
    } catch {
      return;
    }
    const move: UiGameMove = { from, to, ...(promotion ? { promotion } : {}) };
    setAttempt(applyGameMove(attempt, activeTask, move, chess.fen(), played.san));
  }

  function restart(): void {
    if (!activeTask || !attempt || attempt.phase !== 'wrong') return;
    setAttempt(restartGameAttempt(activeTask));
    setReviewPinned(null);
    setPreview(null);
  }

  function reveal(): void {
    if (!activeTask || !attempt) return;
    if (attempt.phase !== 'player' && attempt.phase !== 'wrong') return;
    setAttempt(revealGameAttempt(activeTask));
    setReviewPinned(null);
    setPreview(null);
    setHintOpen(false);
  }

  function skipOrNext(): void {
    if (completed || mistakes.length === 0) return;
    continuationRunRef.current += 1;
    setContinuation(null);
    setPreview(null);
    setReviewPinned(null);
    if (taskIndex + 1 >= mistakes.length) {
      setCompleted(true);
      setTaskIndex(0);
    } else {
      setTaskIndex(taskIndex + 1);
    }
  }

  function startOver(): void {
    if (mistakes.length === 0) return;
    continuationRunRef.current += 1;
    setContinuation(null);
    setCompleted(false);
    setTaskIndex(0);
    setReviewPinned(null);
    setPreview(null);
  }

  function toggleHint(): void {
    if (!activeTask || !attempt || attempt.phase !== 'player') return;
    setHintOpen((prev) => !prev);
  }

  function previewPvMove(moveIndex: number): void {
    if (!activeTask || (continuation && continuation.active)) return;
    const next = buildPvPreview(activeTask, moveIndex);
    if (!next) return;
    setReviewPinned(null);
    setPreview(next);
  }

  function handlePreviewPrev(): void {
    setPreview((prev) => (prev && prev.step > 0 ? { ...prev, step: prev.step - 1 } : prev));
  }

  function handlePreviewNext(): void {
    setPreview((prev) =>
      prev && prev.step < prev.steps.length - 1 ? { ...prev, step: prev.step + 1 } : prev,
    );
  }

  function closePreview(): void {
    setPreview(null);
  }

  function resetPreferences(): void {
    setNicknameState('');
    writeSetting(STORAGE_NICKNAME, '');
    setSettings({ ...DEFAULT_GAME_SETTINGS });
    writeSetting(STORAGE_SETTINGS, JSON.stringify(DEFAULT_GAME_SETTINGS));
    setFilterGameId(null);
    setTaskIndex(0);
    setCompleted(false);
    setMistakes([]);
    prevMistakesKeyRef.current = '';
    clearTransient();
    setTabState('games');
    writeSetting(STORAGE_TAB, 'games');
  }

  const continuationIsActive = continuation !== null && continuation.active;
  const attemptHistoryTotal = activeTask && attempt ? gameHistoryLength(attempt) : 0;
  const historyTotal = continuationIsActive
    ? Math.max(0, continuation.steps.length - 1)
    : attemptHistoryTotal;
  const reviewStep =
    reviewPinned === null ? historyTotal : Math.min(Math.max(0, reviewPinned), historyTotal);
  const viewingHistory = reviewPinned !== null && reviewStep < historyTotal;
  const previewStep = preview
    ? Math.min(Math.max(0, preview.step), preview.steps.length - 1)
    : 0;
  const previewStepView = preview ? preview.steps[previewStep] : null;
  const previewActiveKey = preview ? (preview.keys[previewStep] ?? null) : null;
  const historyView =
    !continuationIsActive && viewingHistory && activeTask && attempt
      ? gameHistoryPosition(activeTask, attempt, reviewStep)
      : null;
  const continuationView =
    continuationIsActive && continuation
      ? continuation.steps[Math.min(reviewStep, continuation.steps.length - 1)] ?? null
      : null;

  const boardFen = previewStepView
    ? previewStepView.fen
    : continuationView
      ? continuationView.fen
      : historyView
        ? historyView.fen
        : activeTask && attempt
          ? attempt.fen
          : START_FEN;
  const boardLastMove = previewStepView
    ? previewStepView.lastMove
    : continuationView
      ? continuationView.lastMove
      : historyView
        ? historyView.lastMove
        : activeTask && attempt
          ? attempt.lastMove
          : null;
  const boardWrongSquares = previewStepView
    ? null
    : continuationView
      ? null
      : historyView
        ? historyView.wrongSquares
        : activeTask && attempt
          ? attempt.wrongSquares
          : null;
  let movableColor: PlayerColor | undefined;
  if (activeTask && attempt && !previewStepView && !viewingHistory) {
    if (continuationIsActive && continuation) {
      const liveStep = continuation.steps[continuation.steps.length - 1];
      if (
        !continuation.thinking &&
        !continuation.finished &&
        continuation.error === null &&
        liveStep &&
        continuationTurn(liveStep.fen) === continuation.side
      ) {
        movableColor = continuation.side;
      }
    } else if (attempt.phase === 'player') {
      movableColor = activeTask.color;
    }
  }
  const orientation: PlayerColor = activeTask ? activeTask.color : 'white';

  return {
    games,
    engine,
    loading,
    error,
    tab,
    setTab,
    nickname,
    setNickname,
    settings,
    updateSettings,
    importing,
    importError,
    lastImport,
    actionError,
    importPgn,
    analyze,
    removeGame,
    refresh,
    ensureLoaded,
    resetPreferences,
    filterGameId,
    tasks: mistakes,
    mistakesLoading,
    mistakesError,
    completed,
    taskIndex,
    taskNumber: completed ? mistakes.length : Math.min(taskIndex + 1, mistakes.length),
    activeTask,
    openTrainingForGame,
    openTrainingAll,
    attempt,
    phase: attempt?.phase ?? null,
    hintOpen,
    toggleHint,
    handleBoardMove,
    restart,
    reveal,
    skipOrNext,
    startOver,
    continuation,
    continuationActive: continuationIsActive,
    startContinuation,
    exitContinuation,
    previewContinuationMove,
    playBestContinuationMove,
    preview,
    previewStep,
    previewActiveKey,
    previewPvMove,
    handlePreviewPrev,
    handlePreviewNext,
    closePreview,
    historyTotal,
    reviewStep,
    viewingHistory,
    handleReviewPrev,
    handleReviewNext,
    boardFen,
    boardLastMove,
    boardWrongSquares,
    movableColor,
    orientation,
    clearTransient,
  };
}
