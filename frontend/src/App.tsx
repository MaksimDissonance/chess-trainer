import { useCallback, useEffect, useRef, useState } from 'react';
import {
  describeError,
  fetchMeta,
  fetchNextOpeningPuzzle,
  fetchNextPuzzle,
  fetchOpenings,
  fetchPuzzleById,
  profileCategory,
  type AttemptInput,
  type Meta,
  type OpeningsMeta,
  type Puzzle,
} from './api';
import { Board } from './components/Board';
import { GamesPanel } from './components/GamesPanel';
import { OpeningsPanel } from './components/OpeningsPanel';
import { PuzzlePanel } from './components/PuzzlePanel';
import { SettingsPanel } from './components/SettingsPanel';
import { Sidebar, type AppMode } from './components/Sidebar';
import { TheoryPanel } from './components/TheoryPanel';
import {
  DEFAULT_RATING_RANGE,
  normalizeRatingRange,
  type RatingRange,
} from './puzzle/rating';
import { usePuzzleRunner, type LoadOptions } from './puzzle/usePuzzleRunner';
import { useProfile } from './puzzle/useProfile';
import { historyPosition } from './puzzle/session';
import { theoryPreviewStep, type TheoryPreview } from './puzzle/openingsTheory';
import { parseSolutionMoves, parseTimeLimitSec } from './puzzle/solveOptions';
import { useGamesTrainer } from './puzzle/useGamesTrainer';
import { useReviewQueue } from './puzzle/useReviewQueue';
import { useTheoryTrainer } from './puzzle/useTheoryTrainer';

const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const STORAGE_MODE = 'trainer.mode';
const STORAGE_ADAPTIVE = 'trainer.adaptive';
const STORAGE_HIDE_MOTIF = 'trainer.hideMotif';
const STORAGE_SOLUTION_MOVES = 'trainer.solutionMoves';
const STORAGE_TIME_LIMIT = 'trainer.timeLimitSec';
const STORAGE_MOTIF = 'trainer.motif';
const STORAGE_RANGE_MIN = 'trainer.ratingMin';
const STORAGE_RANGE_MAX = 'trainer.ratingMax';
const STORAGE_OPENING = 'trainer.opening';
const STORAGE_SITUATION = 'trainer.situation';
const STORAGE_OPENING_RANGE_MIN = 'trainer.openingRatingMin';
const STORAGE_OPENING_RANGE_MAX = 'trainer.openingRatingMax';
const STATS_KEY_TACTICS = 'trainer.stats.tactics';
const STATS_KEY_OPENINGS = 'trainer.stats.openings';
const STORAGE_OPENINGS_TAB = 'trainer.openingsTab';

type OpeningsTab = 'puzzles' | 'theory';

function readSetting(key: string, fallback: string): string {
  try {
    return window.localStorage.getItem(key) ?? fallback;
  } catch {
    return fallback;
  }
}

function writeSetting(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // localStorage может быть недоступен — не критично
  }
}

function readRatingRange(minKey: string, maxKey: string): RatingRange {
  const min = Number.parseInt(readSetting(minKey, ''), 10);
  const max = Number.parseInt(readSetting(maxKey, ''), 10);
  if (Number.isFinite(min) && Number.isFinite(max)) return normalizeRatingRange(min, max);
  return { ...DEFAULT_RATING_RANGE };
}

function writeRatingRange(minKey: string, maxKey: string, range: RatingRange): void {
  writeSetting(minKey, String(range.min));
  writeSetting(maxKey, String(range.max));
}

export default function App() {
  const [mode, setMode] = useState<AppMode>(() => {
    const saved = readSetting(STORAGE_MODE, 'tactics');
    return saved === 'openings' || saved === 'games' || saved === 'settings' ? saved : 'tactics';
  });

  // --- Профиль: рейтинг тренажёра, время решения, история попыток ---
  const profile = useProfile();
  const { recordAttempt: recordProfileAttempt, resetProfile: resetProfileState } = profile;
  const review = useReviewQueue();
  const {
    recordAttempt: recordReviewAttempt,
    dueEntries: getDueReviewEntries,
    clear: clearReviewQueue,
    dueCount: reviewDueCount,
    totalCount: reviewTotalCount,
  } = review;
  const recordAttempt = useCallback(
    (input: AttemptInput) => {
      recordProfileAttempt(input);
      recordReviewAttempt(input);
    },
    [recordProfileAttempt, recordReviewAttempt],
  );

  // --- Раздел «Задачи» (тактика) ---
  const [meta, setMeta] = useState<Meta | null>(null);
  const [metaError, setMetaError] = useState<string | null>(null);
  const [adaptive, setAdaptive] = useState<boolean>(
    () => readSetting(STORAGE_ADAPTIVE, '1') !== '0',
  );
  const [hideMotif, setHideMotif] = useState<boolean>(
    () => readSetting(STORAGE_HIDE_MOTIF, '1') !== '0',
  );
  const [reviewMode, setReviewMode] = useState(false);
  const [solutionMoves, setSolutionMoves] = useState<number | null>(() =>
    parseSolutionMoves(readSetting(STORAGE_SOLUTION_MOVES, '')),
  );
  const [timeLimitSec, setTimeLimitSec] = useState<number | null>(() =>
    parseTimeLimitSec(readSetting(STORAGE_TIME_LIMIT, '')),
  );
  const [range, setRange] = useState<RatingRange>(() =>
    readRatingRange(STORAGE_RANGE_MIN, STORAGE_RANGE_MAX),
  );
  const [motif, setMotif] = useState<string>(() => readSetting(STORAGE_MOTIF, 'any'));
  const bootedTacticsRef = useRef(false);
  const tactics = usePuzzleRunner(STATS_KEY_TACTICS, recordAttempt, 'tactics', timeLimitSec);
  const {
    loadWith: loadTacticsWith,
    reload: reloadTactics,
    restart: restartTactics,
    resetStats: resetTacticsStats,
  } = tactics;

  // --- Раздел «Дебюты» ---
  const [openings, setOpenings] = useState<OpeningsMeta | null>(null);
  const [openingsError, setOpeningsError] = useState<string | null>(null);
  const openingsRequestedRef = useRef(false);
  const openingsRunRef = useRef(0);
  const [openingId, setOpeningId] = useState<string>(() => readSetting(STORAGE_OPENING, 'french'));
  const [situationId, setSituationId] = useState<string>(() => readSetting(STORAGE_SITUATION, 'all'));
  const [openingRange, setOpeningRange] = useState<RatingRange>(() =>
    readRatingRange(STORAGE_OPENING_RANGE_MIN, STORAGE_OPENING_RANGE_MAX),
  );
  const openingRunner = usePuzzleRunner(
    STATS_KEY_OPENINGS,
    recordAttempt,
    'opening',
    timeLimitSec,
  );
  const {
    loadWith: loadOpeningWith,
    reload: reloadOpening,
    restart: restartOpening,
    handleReveal: revealOpening,
    resetStats: resetOpeningStats,
  } = openingRunner;

  // --- Подраздел «Теория» в «Дебютах» ---
  const [openingsTab, setOpeningsTab] = useState<OpeningsTab>(() =>
    readSetting(STORAGE_OPENINGS_TAB, 'puzzles') === 'theory' ? 'theory' : 'puzzles',
  );
  // Просмотр хода из теории дебюта на доске (вкладка «Задачи» раздела «Дебюты»).
  const [theoryPreview, setTheoryPreview] = useState<TheoryPreview | null>(null);
  const theory = useTheoryTrainer(recordAttempt);
  const {
    ensureLoaded: ensureTheoryLoaded,
    resetStats: resetTheoryStats,
    resetPreferences: resetTheoryPreferences,
    handleMove: handleTheoryMove,
  } = theory;
  // --- Подраздел «Анализ партий» ---
  const games = useGamesTrainer(recordAttempt);
  const {
    ensureLoaded: ensureGamesLoaded,
    resetPreferences: resetGamePreferences,
    clearTransient: clearGamesTransient,
  } = games;

  const loadTactics = useCallback(
    (
      nextRange: RatingRange,
      nextMotif: string,
      options?: LoadOptions,
      nextAdaptive: boolean = adaptive,
      nextSolutionMoves: number | null = solutionMoves,
    ) => {
      void loadTacticsWith(
        (exclude) =>
          fetchNextPuzzle(
            nextAdaptive
              ? {
                  motif: nextMotif,
                  exclude,
                  adaptive: true,
                  solutionMoves: nextSolutionMoves,
                }
              : {
                  motif: nextMotif,
                  minRating: nextRange.min,
                  maxRating: nextRange.max,
                  exclude,
                  solutionMoves: nextSolutionMoves,
                },
          ),
        options,
      );
    },
    [loadTacticsWith, adaptive, solutionMoves],
  );

  const bootTactics = useCallback(async () => {
    setMetaError(null);
    try {
      const metaData = await fetchMeta();
      setMeta(metaData);
      const validRange = normalizeRatingRange(range.min, range.max);
      const validMotif =
        motif === metaData.anyMotif.id || metaData.motifs.some((m) => m.id === motif)
          ? motif
          : 'any';
      setRange(validRange);
      setMotif(validMotif);
      writeRatingRange(STORAGE_RANGE_MIN, STORAGE_RANGE_MAX, validRange);
      writeSetting(STORAGE_MOTIF, validMotif);
      loadTactics(validRange, validMotif);
    } catch (error) {
      setMetaError(describeError(error, 'Не удалось загрузить настройки тренажёра'));
    }
  }, [range, motif, loadTactics]);

  useEffect(() => {
    if (bootedTacticsRef.current) return;
    bootedTacticsRef.current = true;
    void bootTactics();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const fetchOpeningsData = useCallback(
    async (
      nextRange: RatingRange,
      wantOpening: string,
      wantSituation: string,
      options?: LoadOptions,
      nextAdaptive: boolean = adaptive,
      nextSolutionMoves: number | null = solutionMoves,
    ) => {
      openingsRequestedRef.current = true;
      const runId = ++openingsRunRef.current;
      setTheoryPreview(null);
      setOpeningsError(null);
      try {
        const data = await fetchOpenings(nextAdaptive ? undefined : nextRange);
        // Пока шёл запрос, пользователь мог выбрать другой диапазон — устаревший ответ игнорируем.
        if (runId !== openingsRunRef.current) return;
        setOpenings(data);
        const opening = data.openings.find((o) => o.id === wantOpening) ?? data.openings[0];
        const situation =
          opening?.situations.find((s) => s.id === wantSituation) ?? opening?.situations[0];
        if (!opening || !situation) return;
        const validRange = normalizeRatingRange(nextRange.min, nextRange.max);
        setOpeningId(opening.id);
        setSituationId(situation.id);
        setOpeningRange(validRange);
        writeSetting(STORAGE_OPENING, opening.id);
        writeSetting(STORAGE_SITUATION, situation.id);
        writeRatingRange(STORAGE_OPENING_RANGE_MIN, STORAGE_OPENING_RANGE_MAX, validRange);
        void loadOpeningWith(
          (exclude) =>
            fetchNextOpeningPuzzle(
              nextAdaptive
                ? {
                    opening: opening.id,
                    situation: situation.id,
                    exclude,
                    adaptive: true,
                    solutionMoves: nextSolutionMoves,
                  }
                : {
                    opening: opening.id,
                    situation: situation.id,
                    minRating: validRange.min,
                    maxRating: validRange.max,
                    exclude,
                    solutionMoves: nextSolutionMoves,
                  },
            ),
          options,
        );
      } catch (error) {
        if (runId !== openingsRunRef.current) return;
        setOpeningsError(describeError(error, 'Не удалось загрузить дебюты'));
      }
    },
    [loadOpeningWith, adaptive, solutionMoves],
  );

  useEffect(() => {
    if (mode !== 'openings' || openings !== null || openingsRequestedRef.current) return undefined;
    // Запускаем загрузку из таймера, чтобы не менять состояние синхронно внутри эффекта.
    const timer = window.setTimeout(() => {
      void fetchOpeningsData(openingRange, openingId, situationId);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [mode, openings, fetchOpeningsData, openingRange, openingId, situationId]);

  useEffect(() => {
    if (mode === 'openings' && openingsTab === 'theory') ensureTheoryLoaded();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, openingsTab]);

  useEffect(() => {
    if (mode === 'games') ensureGamesLoaded();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode]);

  const handleOpeningsTab = useCallback((tab: OpeningsTab) => {
    setTheoryPreview(null);
    setOpeningsTab(tab);
    writeSetting(STORAGE_OPENINGS_TAB, tab);
  }, []);

  const handleSelectMode = useCallback(
    (next: AppMode) => {
      setTheoryPreview(null);
      clearGamesTransient();
      setMode(next);
      writeSetting(STORAGE_MODE, next);
    },
    [clearGamesTransient],
  );

  const handleRange = useCallback(
    (nextRange: RatingRange) => {
      const normalized = normalizeRatingRange(nextRange.min, nextRange.max);
      setRange(normalized);
      writeRatingRange(STORAGE_RANGE_MIN, STORAGE_RANGE_MAX, normalized);
      loadTactics(normalized, motif);
    },
    [loadTactics, motif],
  );

  const handleMotif = useCallback(
    (id: string) => {
      setMotif(id);
      writeSetting(STORAGE_MOTIF, id);
      loadTactics(range, id);
    },
    [loadTactics, range],
  );

  const handleAdaptive = useCallback(
    (next: boolean) => {
      setAdaptive(next);
      writeSetting(STORAGE_ADAPTIVE, next ? '1' : '0');
      loadTactics(range, motif, undefined, next, solutionMoves);
      if (openings) {
        void fetchOpeningsData(
          openingRange,
          openingId,
          situationId,
          undefined,
          next,
          solutionMoves,
        );
      }
    },
    [
      range,
      motif,
      loadTactics,
      openings,
      fetchOpeningsData,
      openingRange,
      openingId,
      situationId,
      solutionMoves,
    ],
  );

  const handleSolutionMoves = useCallback(
    (next: number | null) => {
      setSolutionMoves(next);
      writeSetting(STORAGE_SOLUTION_MOVES, next === null ? '' : String(next));
      loadTactics(range, motif, undefined, adaptive, next);
      if (openings) {
        void fetchOpeningsData(
          openingRange,
          openingId,
          situationId,
          undefined,
          adaptive,
          next,
        );
      }
    },
    [
      range,
      motif,
      loadTactics,
      openings,
      fetchOpeningsData,
      openingRange,
      openingId,
      situationId,
      adaptive,
    ],
  );

  const handleTimeLimit = useCallback((next: number | null) => {
    setTimeLimitSec(next);
    writeSetting(STORAGE_TIME_LIMIT, next === null ? '' : String(next));
  }, []);

  const handleHideMotif = useCallback((next: boolean) => {
    setHideMotif(next);
    writeSetting(STORAGE_HIDE_MOTIF, next ? '1' : '0');
  }, []);

  const fetchReviewPuzzle = useCallback(
    async (exclude: string[]): Promise<Puzzle> => {
      const dueAll = getDueReviewEntries();
      const due = dueAll.filter((item) => !exclude.includes(item.id));
      const next = due[0] ?? dueAll[0];
      if (!next) throw new Error('На сегодня ошибок для повторения нет');
      return fetchPuzzleById(next.id);
    },
    [getDueReviewEntries],
  );

  const handleStartReview = useCallback(() => {
    setTheoryPreview(null);
    setReviewMode(true);
    void loadTacticsWith((exclude) => fetchReviewPuzzle(exclude));
  }, [loadTacticsWith, fetchReviewPuzzle]);

  const handleExitReview = useCallback(() => {
    setReviewMode(false);
    loadTactics(range, motif);
  }, [loadTactics, range, motif]);

  const handleTacticsNew = useCallback(() => {
    if (reviewMode) {
      if (reviewDueCount === 0) {
        handleExitReview();
        return;
      }
      void reloadTactics();
      return;
    }
    void reloadTactics();
  }, [reloadTactics, reviewMode, reviewDueCount, handleExitReview]);

  const handleTacticsRetry = useCallback(() => {
    if (!meta) {
      void bootTactics();
      return;
    }
    void reloadTactics();
  }, [meta, bootTactics, reloadTactics]);

  const handleOpening = useCallback(
    (nextOpeningId: string) => {
      if (!openings || nextOpeningId === openingId) return;
      const opening = openings.openings.find((o) => o.id === nextOpeningId);
      if (!opening) return;
      const situation = opening.situations[0];
      if (!situation) return;
      setTheoryPreview(null);
      setOpeningId(opening.id);
      setSituationId(situation.id);
      writeSetting(STORAGE_OPENING, opening.id);
      writeSetting(STORAGE_SITUATION, situation.id);
      void loadOpeningWith((exclude) =>
        fetchNextOpeningPuzzle(
          adaptive
            ? {
                opening: opening.id,
                situation: situation.id,
                exclude,
                adaptive: true,
                solutionMoves,
              }
            : {
                opening: opening.id,
                situation: situation.id,
                minRating: openingRange.min,
                maxRating: openingRange.max,
                exclude,
                solutionMoves,
              },
        ),
      );
    },
    [openings, openingId, openingRange, loadOpeningWith, adaptive, solutionMoves],
  );

  const handleSituation = useCallback(
    (nextSituationId: string) => {
      if (nextSituationId === situationId) return;
      setTheoryPreview(null);
      setSituationId(nextSituationId);
      writeSetting(STORAGE_SITUATION, nextSituationId);
      void loadOpeningWith((exclude) =>
        fetchNextOpeningPuzzle(
          adaptive
            ? {
                opening: openingId,
                situation: nextSituationId,
                exclude,
                adaptive: true,
                solutionMoves,
              }
            : {
                opening: openingId,
                situation: nextSituationId,
                minRating: openingRange.min,
                maxRating: openingRange.max,
                exclude,
                solutionMoves,
              },
        ),
      );
    },
    [openingId, situationId, openingRange, loadOpeningWith, adaptive, solutionMoves],
  );

  const handleOpeningRange = useCallback(
    (nextRange: RatingRange) => {
      const normalized = normalizeRatingRange(nextRange.min, nextRange.max);
      setOpeningRange(normalized);
      writeRatingRange(STORAGE_OPENING_RANGE_MIN, STORAGE_OPENING_RANGE_MAX, normalized);
      // Перезапрашиваем список ситуаций, чтобы обновить счётчики под новый диапазон,
      // и сразу грузим новую задачу.
      void fetchOpeningsData(normalized, openingId, situationId);
    },
    [fetchOpeningsData, openingId, situationId],
  );

  const handleOpeningsNew = useCallback(() => {
    setTheoryPreview(null);
    if (!openings) {
      if (!openingsRequestedRef.current) {
        void fetchOpeningsData(openingRange, openingId, situationId);
      }
      return;
    }
    void reloadOpening();
  }, [openings, fetchOpeningsData, openingRange, openingId, situationId, reloadOpening]);

  const handleOpeningsRetry = useCallback(() => {
    setTheoryPreview(null);
    if (openingsError) {
      void fetchOpeningsData(openingRange, openingId, situationId);
      return;
    }
    if (!openings) {
      openingsRequestedRef.current = false;
      void fetchOpeningsData(openingRange, openingId, situationId);
      return;
    }
    void reloadOpening();
  }, [openingsError, openings, fetchOpeningsData, openingRange, openingId, situationId, reloadOpening]);

  const handleOpeningsRestart = useCallback(() => {
    setTheoryPreview(null);
    restartOpening();
  }, [restartOpening]);

  const handleOpeningsReveal = useCallback(() => {
    setTheoryPreview(null);
    revealOpening();
  }, [revealOpening]);

  // Стрелки в выбранном варианте теории: шаг назад/вперёд по его ходам.
  const handleTheoryPrev = useCallback(() => {
    setTheoryPreview((prev) => (prev && prev.step > 0 ? { ...prev, step: prev.step - 1 } : prev));
  }, []);

  const handleTheoryNext = useCallback(() => {
    setTheoryPreview((prev) =>
      prev && prev.step < prev.steps.length - 1 ? { ...prev, step: prev.step + 1 } : prev,
    );
  }, []);

  const handleResetStats = useCallback(() => {
    resetTacticsStats();
    resetOpeningStats();
    resetTheoryStats();
    clearReviewQueue();
    setReviewMode(false);
    void resetProfileState();
  }, [
    resetTacticsStats,
    resetOpeningStats,
    resetTheoryStats,
    clearReviewQueue,
    resetProfileState,
  ]);

  const handleResetPreferences = useCallback(() => {
    const defaults: RatingRange = { ...DEFAULT_RATING_RANGE };
    setRange(defaults);
    writeRatingRange(STORAGE_RANGE_MIN, STORAGE_RANGE_MAX, defaults);
    setMotif('any');
    writeSetting(STORAGE_MOTIF, 'any');
    setAdaptive(true);
    writeSetting(STORAGE_ADAPTIVE, '1');
    setHideMotif(true);
    writeSetting(STORAGE_HIDE_MOTIF, '1');
    setReviewMode(false);
    setSolutionMoves(null);
    writeSetting(STORAGE_SOLUTION_MOVES, '');
    setTimeLimitSec(null);
    writeSetting(STORAGE_TIME_LIMIT, '');
    setOpeningId('french');
    writeSetting(STORAGE_OPENING, 'french');
    setSituationId('all');
    writeSetting(STORAGE_SITUATION, 'all');
    setOpeningRange(defaults);
    writeRatingRange(STORAGE_OPENING_RANGE_MIN, STORAGE_OPENING_RANGE_MAX, defaults);
    // Сброс настроек не должен молча обнулять серию — перезагружаем ленты, сохраняя счётчики.
    loadTactics(defaults, 'any', { preserveStreak: true }, true, null);
    void fetchOpeningsData(defaults, 'french', 'all', { preserveStreak: true }, true, null);
    resetTheoryPreferences();
    resetGamePreferences();
  }, [loadTactics, fetchOpeningsData, resetTheoryPreferences, resetGamePreferences]);

  const isTheoryView = mode === 'openings' && openingsTab === 'theory';
  const isGamesView = mode === 'games';
  const activeRunner = mode === 'tactics' ? tactics : openingRunner;
  const activeSession = activeRunner.session;
  const runnerCont = activeRunner.continuation;
  const orientation = isTheoryView
    ? theory.ourColor
    : isGamesView
      ? games.orientation
      : (activeSession?.playerColor ?? 'white');
  // Просмотр варианта из теории дебюта (только на вкладке «Задачи» раздела «Дебюты»).
  const preview = mode === 'openings' && openingsTab === 'puzzles' ? theoryPreview : null;
  const previewStep = preview ? theoryPreviewStep(preview) : null;
  // Доска показывает позицию из истории текущей попытки: по умолчанию — текущую/конечную
  // (reviewStep = historyLength), а стрелками можно вернуться на ход назад и вперёд.
  const reviewView = activeSession
    ? historyPosition(activeSession, activeRunner.reviewStep)
    : null;
  const boardFen = isTheoryView
    ? theory.fen
    : isGamesView
      ? games.boardFen
      : runnerCont.active
        ? (runnerCont.boardFen ?? START_FEN)
        : previewStep
          ? previewStep.fen
          : (activeRunner.revealFrame?.fen ?? reviewView?.fen ?? activeSession?.fen ?? START_FEN);
  const boardLastMove = isTheoryView
    ? theory.lastMove
    : isGamesView
      ? games.boardLastMove
      : runnerCont.active
        ? runnerCont.boardLastMove
        : previewStep
          ? previewStep.lastMove
          : activeRunner.revealFrame
            ? activeRunner.revealFrame.lastMove
            : (reviewView?.lastMove ?? null);
  const boardWrongSquares = isTheoryView
    ? theory.wrongSquares
    : isGamesView
      ? games.boardWrongSquares
      : runnerCont.active
        ? null
        : preview
          ? null
          : activeRunner.revealFrame || activeRunner.revealing
            ? null
            : (reviewView?.wrongSquares ?? null);
  const movableColor = isTheoryView
    ? theory.continuation.active
      ? theory.continuation.movableColor
      : theory.phase === 'our-turn' && !theory.viewingHistory && !theory.movePreview
        ? theory.ourColor
        : undefined
    : isGamesView
      ? games.movableColor
      : runnerCont.active
        ? runnerCont.movableColor
        : preview
          ? undefined
          : activeSession &&
              activeSession.phase === 'player' &&
              !activeRunner.revealFrame &&
              !activeRunner.loading &&
              !activeRunner.revealing &&
              !activeRunner.viewingHistory
            ? activeSession.playerColor
            : undefined;
  const handleBoardMove = isTheoryView
    ? handleTheoryMove
    : isGamesView
      ? games.handleBoardMove
      : activeRunner.handleMove;

  // Стрелки клавиатуры ← / → листают историю ходов попытки или шаги просмотра
  // (те же действия, что у кнопок «‹» / «›») — в любом разделе, где есть доска.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
      if (mode === 'settings') return;
      const target = event.target as HTMLElement | null;
      if (target) {
        const tag = target.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable) return;
        if (target.closest('.rating-select__menu')) return;
      }
      const isLeft = event.key === 'ArrowLeft';
      const isRight = event.key === 'ArrowRight';
      if (!isLeft && !isRight) return;
      if (theoryPreview) {
        event.preventDefault();
        if (isLeft) handleTheoryPrev();
        else handleTheoryNext();
        return;
      }
      if (isTheoryView) {
        if (theory.phase === 'wrong' && isLeft) {
          event.preventDefault();
          theory.restart();
          return;
        }
        if (theory.continuation.active) {
          event.preventDefault();
          if (isLeft) theory.continuation.handleReviewPrev();
          else theory.continuation.handleReviewNext();
          return;
        }
        if (theory.movePreview) {
          event.preventDefault();
          if (isLeft) theory.handlePreviewPrev();
          else theory.handlePreviewNext();
          return;
        }
        if (theory.phase === 'loading' || theory.phase === 'error') return;
        event.preventDefault();
        if (isLeft) theory.handleReviewPrev();
        else theory.handleReviewNext();
        return;
      }
      if (isGamesView) {
        if (games.phase === 'wrong' && isLeft) {
          event.preventDefault();
          games.restart();
          return;
        }
        if (games.preview) {
          event.preventDefault();
          if (isLeft) games.handlePreviewPrev();
          else games.handlePreviewNext();
          return;
        }
        if (games.historyTotal > 0) {
          event.preventDefault();
          if (isLeft) games.handleReviewPrev();
          else games.handleReviewNext();
        }
        return;
      }
      if (activeRunner.continuation.active) {
        event.preventDefault();
        if (isLeft) activeRunner.continuation.handleReviewPrev();
        else activeRunner.continuation.handleReviewNext();
        return;
      }
      if (activeRunner.session?.phase === 'wrong' && isLeft) {
        event.preventDefault();
        activeRunner.restart();
        return;
      }
      if (activeRunner.loading || activeRunner.revealing) return;
      event.preventDefault();
      if (isLeft) activeRunner.handleReviewPrev();
      else activeRunner.handleReviewNext();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    mode,
    openingsTab,
    activeRunner,
    theoryPreview,
    handleTheoryPrev,
    handleTheoryNext,
    isTheoryView,
    isGamesView,
    theory,
    games,
  ]);

  const fatalError = mode === 'tactics' ? metaError : null;
  const tacticsTrainerRating =
    profileCategory(profile.profile, motif === 'any' ? 'tactics' : `tactics:${motif}`)?.rating ??
    null;
  const openingsTrainerRating =
    profileCategory(profile.profile, 'openings')?.rating ?? null;
  const title =
    mode === 'tactics'
      ? 'Решать задачи'
      : mode === 'openings'
        ? 'Дебюты'
        : mode === 'games'
          ? 'Анализ партий'
          : 'Настройки';
  const subtitle =
    mode === 'tactics'
      ? `Тактика · база Lichess${meta ? ` · ${meta.motifs.length} приёмов` : ''}`
      : mode === 'openings'
        ? isTheoryView
          ? 'Тренажёр теории: французская защита и лондонская система'
          : 'Французская защита и лондонская система · теория и типовые задачи'
        : mode === 'games'
          ? 'PGN с chess.com, ошибки Stockfish и задачи «найди лучший ход»'
          : 'Статистика и сброс настроек тренажёра';

  return (
    <div className="app">
      <Sidebar
        mode={mode}
        onSelectMode={handleSelectMode}
        solvedTotal={profile.profile?.totalSolved ?? 0}
      />
      <main className="main">
        <header className="topbar">
          <h1 className="topbar__title">{title}</h1>
          <span className="topbar__subtitle">{subtitle}</span>
        </header>

        {mode === 'settings' ? (
          <SettingsPanel
            tacticsStats={tactics.stats}
            openingsStats={openingRunner.stats}
            theoryStats={theory.stats}
            profile={profile.profile}
            profileError={profile.error}
            onSaveChessComRating={profile.saveChessComRating}
            onResetStats={handleResetStats}
            onResetPreferences={handleResetPreferences}
          />
        ) : (
          <>
            {fatalError && (
              <div className="fatal-error">
                <div className="error-box" role="alert">
                  {fatalError}
                </div>
                <button type="button" className="btn btn--primary" onClick={() => void bootTactics()}>
                  Повторить
                </button>
              </div>
            )}

            {!fatalError && mode === 'openings' && (
              <div className="tabs" role="tablist" aria-label="Подразделы дебютов">
                <button
                  type="button"
                  role="tab"
                  aria-selected={openingsTab === 'puzzles'}
                  className={`tabs__btn${openingsTab === 'puzzles' ? ' tabs__btn--active' : ''}`}
                  onClick={() => handleOpeningsTab('puzzles')}
                >
                  Задачи
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={openingsTab === 'theory'}
                  className={`tabs__btn${openingsTab === 'theory' ? ' tabs__btn--active' : ''}`}
                  onClick={() => handleOpeningsTab('theory')}
                >
                  Теория
                </button>
              </div>
            )}

            {!fatalError && mode === 'games' && (
              <div className="tabs" role="tablist" aria-label="Подразделы анализа партий">
                <button
                  type="button"
                  role="tab"
                  aria-selected={games.tab === 'games'}
                  className={`tabs__btn${games.tab === 'games' ? ' tabs__btn--active' : ''}`}
                  onClick={() => games.setTab('games')}
                >
                  Партии
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={games.tab === 'training'}
                  className={`tabs__btn${games.tab === 'training' ? ' tabs__btn--active' : ''}`}
                  onClick={() => games.setTab('training')}
                >
                  Тренировка ошибок
                </button>
              </div>
            )}

            {!fatalError && (
              <div className="content">
                <section className="board-column" aria-label="Шахматная доска">
                  <Board
                    fen={boardFen}
                    orientation={orientation}
                    movableColor={movableColor}
                    lastMove={boardLastMove}
                    wrongSquares={boardWrongSquares}
                    onMove={handleBoardMove}
                  />
                </section>

                {mode === 'tactics' ? (
                  meta && (
                    <PuzzlePanel
                      meta={meta}
                      range={range}
                      motif={motif}
                      session={tactics.session}
                      loading={tactics.loading}
                      revealing={tactics.revealing}
                      loadError={tactics.loadError}
                      stats={tactics.stats}
                      elapsedMs={tactics.elapsedMs}
                      adaptive={adaptive}
                      trainerRating={tacticsTrainerRating}
                      solutionMoves={solutionMoves}
                      timeLimitSec={timeLimitSec}
                      hideMotif={hideMotif}
                      reviewMode={reviewMode}
                      reviewDueCount={reviewDueCount}
                      reviewTotalCount={reviewTotalCount}
                      trainingStats={profile.profile?.trainingStats ?? null}
                      onAdaptive={handleAdaptive}
                      onHideMotif={handleHideMotif}
                      onSolutionMoves={handleSolutionMoves}
                      onTimeLimit={handleTimeLimit}
                      onStartReview={handleStartReview}
                      onExitReview={handleExitReview}
                      onRange={handleRange}
                      onMotif={handleMotif}
                      onNew={handleTacticsNew}
                      onRestart={restartTactics}
                      onReveal={tactics.handleReveal}
                      onRetry={handleTacticsRetry}
                      reviewStep={tactics.reviewStep}
                      viewingHistory={tactics.viewingHistory}
                      continuation={tactics.continuation}
                      onStartContinuation={tactics.startContinuation}
                      onReviewSelect={tactics.handleReviewSelect}
                      onReviewPrev={tactics.handleReviewPrev}
                      onReviewNext={tactics.handleReviewNext}
                    />
                  )
                ) : isTheoryView ? (
                  <TheoryPanel trainer={theory} />
                ) : isGamesView ? (
                  <GamesPanel trainer={games} />
                ) : openings ? (
                  <OpeningsPanel
                    meta={openings}
                    openingId={openingId}
                    situationId={situationId}
                    range={openingRange}
                    session={openingRunner.session}
                    loading={openingRunner.loading}
                    revealing={openingRunner.revealing}
                    loadError={openingsError ?? openingRunner.loadError}
                    stats={openingRunner.stats}
                    elapsedMs={openingRunner.elapsedMs}
                    adaptive={adaptive}
                    trainerRating={openingsTrainerRating}
                    solutionMoves={solutionMoves}
                    timeLimitSec={timeLimitSec}
                    onAdaptive={handleAdaptive}
                    onSolutionMoves={handleSolutionMoves}
                    onTimeLimit={handleTimeLimit}
                    onOpening={handleOpening}
                    onSituation={handleSituation}
                    onRange={handleOpeningRange}
                    onNew={handleOpeningsNew}
                    onRestart={handleOpeningsRestart}
                    onReveal={handleOpeningsReveal}
                    onRetry={handleOpeningsRetry}
                    reviewStep={openingRunner.reviewStep}
                    viewingHistory={openingRunner.viewingHistory}
                    continuation={openingRunner.continuation}
                    onStartContinuation={openingRunner.startContinuation}
                    theoryPreview={theoryPreview}
                    onReviewSelect={openingRunner.handleReviewSelect}
                    onReviewPrev={openingRunner.handleReviewPrev}
                    onReviewNext={openingRunner.handleReviewNext}
                    onTheoryPreview={setTheoryPreview}
                    onTheoryPrev={handleTheoryPrev}
                    onTheoryNext={handleTheoryNext}
                  />
                ) : (
                  <section className="panel" aria-label="Дебюты">
                    <h2 className="panel__title">
                      <span aria-hidden="true">📖</span> Дебюты
                    </h2>
                    {openingsError ? (
                      <>
                        <div className="error-box" role="alert">
                          {openingsError}
                        </div>
                        <div className="panel__actions">
                          <button
                            type="button"
                            className="btn btn--primary"
                            onClick={handleOpeningsRetry}
                          >
                            Повторить
                          </button>
                        </div>
                      </>
                    ) : (
                      <p className="motif-desc">Загружаем дебюты…</p>
                    )}
                  </section>
                )}
              </div>
            )}
          </>
        )}
      </main>
    </div>
  );
}
