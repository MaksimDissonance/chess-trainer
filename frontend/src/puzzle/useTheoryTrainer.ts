import { useEffect, useRef, useState } from 'react';
import { Chess } from 'chess.js';
import {
  describeError,
  fetchTheoryInfo,
  fetchTheoryNode,
  type AttemptInput,
  type PlayerColor,
  type TheoryInfo,
  type TheoryLine,
  type TheoryMove,
  type TheoryNode,
  type TheoryOpening,
} from '../api';
import {
  nextLineOf,
  nonBestMove,
  ourColorFor,
  parseUci,
  pickOpponentMove,
  resolveLine,
  sanLineSteps,
  uciOfMove,
  type SanLineStep,
} from './theory';
import { loadTheoryPrefs, resetTheoryPrefs, saveTheoryPref, type TheoryMode } from './theoryPrefs';
import { theoryHistoryLength, theoryHistoryPosition } from './theoryReview';
import { useEngineContinuation, type EngineContinuation } from './useEngineContinuation';
import { useSolveTimer } from './useSolveTimer';
import { EMPTY_THEORY_STATS, loadTheoryStats, saveTheoryStats, type TheoryStats } from './theoryStats';
import type { PromoPiece } from './session';

const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
/** Пауза перед тем, как показать ответ соперника (после нашего хода / в линии). */
const OPPONENT_DELAY_MS = 600;
/** Пауза после нашего хода в режиме «Соперник»: успевает проиграться анимация. */
const OUR_MOVE_DELAY_MS = 320;

export type TheoryPhase = 'loading' | 'our-turn' | 'opponent-turn' | 'wrong' | 'done' | 'error';
export type TheoryOutcome = 'opening-done' | 'line-done';

/** Запоминаем главный ход для кликабельного пояснения «но главный — Nd7 (… партий)». */
export interface TheoryNotice {
  best: TheoryMove;
  /** Позиция до нашего хода (откуда возможен главный ход). */
  fenBefore: string;
}

/** Вид просмотра позиции по клику на название хода (для подсветки активного хода). */
export type TheoryPreviewKind = 'hint' | 'notice' | 'main' | 'played';

/** Просмотр позиции по клику на название хода (подсказка, главный ход, главная линия). */
export interface TheoryMovePreview {
  title: string;
  kind: TheoryPreviewKind;
  /** Шаги: 0 — позиция до хода (или корень линии), k — после k-го хода. */
  steps: SanLineStep[];
  /** Ключ подсвечиваемого названия хода для каждого шага (null — нет активного). */
  keys: (string | null)[];
  step: number;
}

export interface TheoryRunState {
  openingId: string;
  mode: TheoryMode;
  lineId: string;
  /** Текущий узел книги (режим «Соперник»); в режиме линий не используется. */
  node: TheoryNode | null;
  /** UCI-ходы от корня книги до текущей позиции. */
  path: string[];
  /** Сколько полуходов сделано в текущем прохождении. */
  step: number;
  fen: string;
  lastMove: [string, string] | null;
  phase: TheoryPhase;
  wrongSquares: [string, string] | null;
  outcome: TheoryOutcome | null;
  /** Правильный, но не главный ход: структурированное пояснение с кликабельным ходом. */
  notice: TheoryNotice | null;
  loadError: string | null;
  hintOpen: boolean;
  lineTitle: string | null;
  totalPlies: number | null;
}

export interface TheoryTrainer {
  info: TheoryInfo | null;
  loadingInfo: boolean;
  infoError: string | null;
  opening: TheoryOpening | null;
  line: TheoryLine | null;
  ourColor: PlayerColor;
  run: TheoryRunState;
  /** Показываемая позиция (с учётом просмотра истории или хода по ссылке). */
  fen: string;
  lastMove: [string, string] | null;
  wrongSquares: [string, string] | null;
  phase: TheoryPhase;
  /** Длина истории попытки (в фазе wrong ошибочный ход — последний элемент). */
  historyTotal: number;
  /** Текущий просматриваемый шаг истории (0…historyTotal). */
  reviewStep: number;
  /** Пользователь отмотал историю назад: доска показывает прошлую позицию. */
  viewingHistory: boolean;
  /** Активный просмотр хода/линии по клику на название хода. */
  movePreview: TheoryMovePreview | null;
  /** Ключ активного названия хода в movePreview (для подсветки). */
  previewActiveKey: string | null;
  stats: TheoryStats;
  /** Время прохождения текущей линии/дебюта в мс. */
  elapsedMs: number;
  /** Загрузить книгу дебютов (один раз; повторные вызовы ничего не делают). */
  ensureLoaded: () => void;
  /** Повторить неудачный запрос (книги или позиции). */
  retry: () => void;
  selectOpening: (openingId: string) => void;
  selectMode: (mode: TheoryMode) => void;
  selectLine: (lineId: string) => void;
  restart: () => void;
  nextLine: () => void;
  toggleHint: () => void;
  handleMove: (from: string, to: string, promotion?: PromoPiece) => void;
  resetStats: () => void;
  /** Вернуть выбор дебюта/режима/линии к значениям по умолчанию (статистика сохраняется). */
  resetPreferences: () => void;
  // Навигация по истории попытки (стрелки ‹/› и клавиши ←/→).
  handleReviewPrev: () => void;
  handleReviewNext: () => void;
  // Навигация по просматриваемому ходу/линии.
  handlePreviewPrev: () => void;
  handlePreviewNext: () => void;
  closePreview: () => void;
  /** Показать позицию после книжного хода из подсказки (UCI из текущей позиции). */
  previewHintMove: (uci: string) => void;
  /** Показать позицию после главного хода из пояснения «но главный — …». */
  previewNoticeBest: () => void;
  /** Показать позицию после хода главной линии (индекс SAN в mainLineSan). */
  previewMainLine: (moveIndex: number) => void;
  /** Показать позицию после хода сыгранной линии/партии (индекс SAN в истории). */
  previewPlayedMove: (moveIndex: number) => void;
  /** Продолжение варианта против Stockfish после пройденного дебюта/линии. */
  continuation: EngineContinuation;
  startContinuation: () => void;
}

function initialRuntime(): TheoryRunState {
  const prefs = loadTheoryPrefs();
  return {
    openingId: prefs.openingId,
    mode: prefs.mode,
    lineId: prefs.lineId,
    node: null,
    path: [],
    step: 0,
    fen: START_FEN,
    lastMove: null,
    phase: 'loading',
    wrongSquares: null,
    outcome: null,
    notice: null,
    loadError: null,
    hintOpen: true,
    lineTitle: null,
    totalPlies: null,
  };
}

/**
 * Тренажёр теории дебютов. Два режима:
 *  - «Соперник»: на наш ход принимается любой книжный ход (главный помечен, но и
 *    остальные засчитываются), соперник отвечает случайным книжным ходом по весам;
 *  - «Линии»: главная линия (или выбранная) проходится ход в ход, ответы соперника
 *    играются автоматически.
 * Позиции книги запрашиваются по пути (/api/theory/node), статистика хранится локально.
 */
export function useTheoryTrainer(
  reportAttempt: (input: AttemptInput) => void,
): TheoryTrainer {
  const [run, setRunState] = useState<TheoryRunState>(initialRuntime);
  const runRef = useRef(run);
  const [info, setInfo] = useState<TheoryInfo | null>(null);
  const infoRef = useRef<TheoryInfo | null>(null);
  const [loadingInfo, setLoadingInfo] = useState(false);
  const [infoError, setInfoError] = useState<string | null>(null);
  const [stats, setStats] = useState<TheoryStats>(() => loadTheoryStats());
  // История попытки: null — следовать за текущей позицией; число — закреплённый шаг.
  const [reviewPinned, setReviewPinned] = useState<number | null>(null);
  // Просмотр позиции по клику на название хода (подсказка / главный ход / главная линия).
  const [movePreview, setMovePreview] = useState<TheoryMovePreview | null>(null);
  const continuation = useEngineContinuation();
  const {
    elapsedMs,
    running: timerRunning,
    start: startTimer,
    stop: stopTimer,
    reset: resetTimer,
  } = useSolveTimer();

  // Таймер и запись попытки теории: попытка — прохождение линии/дебюта от первого хода
  // до экрана завершения. Ошибка переводит результат в «mistakes», перезапуск время
  // не сбрасывает, смена линии/дебюта/режима начинает новую попытку.
  const reportRef = useRef(reportAttempt);
  useEffect(() => {
    reportRef.current = reportAttempt;
  }, [reportAttempt]);
  const attemptKey = `${run.openingId}:${run.mode}:${run.mode === 'lines' ? run.lineId : 'opponent'}`;
  const prevAttemptKeyRef = useRef(attemptKey);
  const hadMistakeRef = useRef(false);
  const recordedKeyRef = useRef<string | null>(null);

  useEffect(() => {
    const phase = run.phase;
    const keyChanged = attemptKey !== prevAttemptKeyRef.current;
    prevAttemptKeyRef.current = attemptKey;

    if (keyChanged) {
      hadMistakeRef.current = false;
      recordedKeyRef.current = null;
      resetTimer();
    }

    if (phase === 'done') {
      if (recordedKeyRef.current !== attemptKey) {
        recordedKeyRef.current = attemptKey;
        const durationMs = stopTimer();
        reportRef.current({
          kind: 'theory',
          result: hadMistakeRef.current ? 'mistakes' : 'clean',
          durationMs,
          openingId: run.openingId,
        });
      }
      return;
    }

    if (phase === 'wrong') hadMistakeRef.current = true;

    const active = phase === 'our-turn' || phase === 'opponent-turn' || phase === 'wrong';
    if (active && recordedKeyRef.current !== attemptKey && (keyChanged || !timerRunning)) {
      startTimer();
    }
  }, [attemptKey, run.phase, run.openingId, timerRunning, resetTimer, startTimer, stopTimer]);

  const infoRequestedRef = useRef(false);
  const infoRunRef = useRef(0);
  const runIdRef = useRef(0);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    saveTheoryStats(stats);
  }, [stats]);

  useEffect(
    () => () => {
      runIdRef.current += 1;
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    },
    [],
  );

  // Все изменения runtime идут через setRun: ref обновляется синхронно, поэтому
  // таймеры и асинхронные ответы всегда видят актуальное состояние.
  function setRun(updater: (prev: TheoryRunState) => TheoryRunState): void {
    const next = updater(runRef.current);
    runRef.current = next;
    setRunState(next);
  }

  function clearTimer(): void {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }

  function findOpening(openingId: string): TheoryOpening | null {
    return infoRef.current?.openings.find((o) => o.id === openingId) ?? null;
  }

  // ---------- Загрузка книги и узлов ----------

  async function loadInfo(): Promise<void> {
    const requestId = ++infoRunRef.current;
    setLoadingInfo(true);
    setInfoError(null);
    try {
      const data = await fetchTheoryInfo();
      if (requestId !== infoRunRef.current) return;
      infoRef.current = data;
      setInfo(data);
      setLoadingInfo(false);
      const cur = runRef.current;
      const opening = data.openings.find((o) => o.id === cur.openingId) ?? data.openings[0];
      if (!opening) {
        setRun((prev) => ({
          ...prev,
          phase: 'error',
          loadError: 'В книге дебютов нет ни одного дебюта.',
        }));
        return;
      }
      if (cur.mode === 'lines') startLine(opening, cur.lineId, cur.hintOpen);
      else void startOpponent(opening, cur.hintOpen);
    } catch (error) {
      if (requestId !== infoRunRef.current) return;
      setLoadingInfo(false);
      setInfoError(describeError(error, 'Не удалось загрузить теорию дебютов'));
    }
  }

  async function fetchNode(
    openingId: string,
    path: string[],
    runId: number,
  ): Promise<TheoryNode | null> {
    try {
      const node = await fetchTheoryNode(openingId, path);
      if (runId !== runIdRef.current) return null;
      return node;
    } catch (error) {
      if (runId === runIdRef.current) {
        setRun((prev) => ({
          ...prev,
          phase: 'error',
          loadError: describeError(error, 'Не удалось загрузить позицию теории'),
          wrongSquares: null,
        }));
      }
      return null;
    }
  }

  // ---------- Режим «Соперник» ----------

  async function startOpponent(opening: TheoryOpening, hintOpen: boolean): Promise<void> {
    clearTimer();
    continuation.stop();
    setReviewPinned(null);
    setMovePreview(null);
    const runId = ++runIdRef.current;
    setRun((prev) => ({
      ...prev,
      openingId: opening.id,
      mode: 'opponent',
      node: null,
      path: [],
      step: 0,
      fen: opening.rootFen,
      lastMove: opening.rootLastMove,
      phase: 'loading',
      wrongSquares: null,
      outcome: null,
      notice: null,
      loadError: null,
      hintOpen,
      lineTitle: null,
      totalPlies: null,
    }));
    const node = await fetchNode(opening.id, [], runId);
    if (!node || runId !== runIdRef.current) return;
    applyNode(node, [], runId);
  }

  function finishOpening(base: Partial<TheoryRunState>): void {
    setRun((prev) => ({
      ...prev,
      ...base,
      phase: 'done',
      outcome: 'opening-done',
      wrongSquares: null,
      loadError: null,
    }));
    setStats((prev) => ({ ...prev, linesDone: prev.linesDone + 1 }));
  }

  /** Пришли в узел книги по пути path: свой ход, ход соперника или конец теории. */
  function applyNode(node: TheoryNode, path: string[], runId: number): void {
    if (runId !== runIdRef.current) return;
    const base: Partial<TheoryRunState> = {
      node,
      path,
      step: path.length,
      fen: node.fen,
      lastMove: node.lastMove,
      wrongSquares: null,
      loadError: null,
    };
    if (node.terminal) {
      finishOpening(base);
      return;
    }
    if (node.ourTurn) {
      setRun((prev) => ({ ...prev, ...base, phase: 'our-turn' }));
      return;
    }
    const opponentMove = pickOpponentMove(node.moves);
    if (!opponentMove) {
      finishOpening(base);
      return;
    }
    setRun((prev) => ({ ...prev, ...base, phase: 'opponent-turn' }));
    clearTimer();
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      if (runId !== runIdRef.current) return;
      if (runRef.current.phase !== 'opponent-turn') return;
      const chess = new Chess(node.fen);
      let played;
      try {
        played = chess.move(parseUci(opponentMove.uci));
      } catch {
        setRun((prev) => ({
          ...prev,
          phase: 'error',
          loadError: 'В книге дебютов найден некорректный ход соперника.',
        }));
        return;
      }
      const nextPath = [...path, opponentMove.uci];
      const squares: [string, string] = [played.from, played.to];
      setRun((prev) => ({
        ...prev,
        fen: chess.fen(),
        lastMove: squares,
        path: nextPath,
        step: nextPath.length,
        phase: 'loading',
        wrongSquares: null,
      }));
      void (async () => {
        const nextNode = await fetchNode(node.opening, nextPath, runId);
        if (!nextNode || runId !== runIdRef.current) return;
        applyNode(nextNode, nextPath, runId);
      })();
    }, OPPONENT_DELAY_MS);
  }

  // ---------- Режим «Линии» ----------

  function startLine(opening: TheoryOpening, wantedLineId: string, hintOpen: boolean): void {
    clearTimer();
    continuation.stop();
    setReviewPinned(null);
    setMovePreview(null);
    runIdRef.current += 1;
    const line = resolveLine(opening, wantedLineId);
    if (!line) {
      setRun((prev) => ({
        ...prev,
        openingId: opening.id,
        mode: 'lines',
        lineId: wantedLineId,
        node: null,
        path: [],
        step: 0,
        fen: opening.rootFen,
        lastMove: opening.rootLastMove,
        phase: 'error',
        wrongSquares: null,
        outcome: null,
        notice: null,
        loadError: 'В книге нет линий для этого дебюта.',
        hintOpen,
        lineTitle: null,
        totalPlies: null,
      }));
      return;
    }
    if (line.id !== wantedLineId) saveTheoryPref('lineId', line.id);
    setRun((prev) => ({
      ...prev,
      openingId: opening.id,
      mode: 'lines',
      lineId: line.id,
      node: null,
      path: [],
      step: 0,
      fen: opening.rootFen,
      lastMove: opening.rootLastMove,
      phase: 'our-turn',
      wrongSquares: null,
      outcome: null,
      notice: null,
      loadError: null,
      hintOpen,
      lineTitle: line.title,
      totalPlies: line.moves.length,
    }));
  }

  function handleLineOurMove(
    line: TheoryLine,
    fenAfter: string,
    squares: [string, string],
    uci: string,
  ): void {
    const cur = runRef.current;
    const nextStep = cur.step + 1;
    const nextPath = [...cur.path, uci];
    setStats((prev) => ({ ...prev, correctMoves: prev.correctMoves + 1 }));
    if (nextStep >= line.moves.length) {
      setStats((prev) => ({ ...prev, linesDone: prev.linesDone + 1 }));
      setRun((prev) => ({
        ...prev,
        fen: fenAfter,
        lastMove: squares,
        path: nextPath,
        step: nextStep,
        phase: 'done',
        outcome: 'line-done',
        wrongSquares: null,
        notice: null,
        loadError: null,
      }));
      return;
    }
    setRun((prev) => ({
      ...prev,
      fen: fenAfter,
      lastMove: squares,
      path: nextPath,
      step: nextStep,
      phase: 'opponent-turn',
      wrongSquares: null,
      notice: null,
      loadError: null,
    }));
    clearTimer();
    const runId = runIdRef.current;
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      if (runId !== runIdRef.current) return;
      const current = runRef.current;
      if (current.phase !== 'opponent-turn') return;
      const oppUci = line.moves[nextStep];
      const board = new Chess(current.fen);
      let reply;
      try {
        reply = board.move(parseUci(oppUci));
      } catch {
        setRun((prev) => ({
          ...prev,
          phase: 'error',
          loadError: 'В книге дебютов найдена некорректная линия.',
        }));
        return;
      }
      const stepAfter = nextStep + 1;
      const oppSquares: [string, string] = [reply.from, reply.to];
      const pathAfter = [...current.path, oppUci];
      if (stepAfter >= line.moves.length) {
        setStats((prev) => ({ ...prev, linesDone: prev.linesDone + 1 }));
        setRun((prev) => ({
          ...prev,
          fen: board.fen(),
          lastMove: oppSquares,
          path: pathAfter,
          step: stepAfter,
          phase: 'done',
          outcome: 'line-done',
          wrongSquares: null,
        }));
        return;
      }
      setRun((prev) => ({
        ...prev,
        fen: board.fen(),
        lastMove: oppSquares,
        path: pathAfter,
        step: stepAfter,
        phase: 'our-turn',
        wrongSquares: null,
      }));
    }, OPPONENT_DELAY_MS);
  }

  // ---------- Ходы игрока ----------

  function registerWrong(fenAfter: string, squares: [string, string]): void {
    // Ошибочный ход остаётся на доске, как в задачах: фигура на поле назначения,
    // подсветка ошибки и крестик; ходы заблокированы до перезапуска.
    clearTimer();
    setReviewPinned(null);
    setMovePreview(null);
    setStats((prev) => ({ ...prev, mistakes: prev.mistakes + 1 }));
    setRun((prev) => ({
      ...prev,
      phase: 'wrong',
      fen: fenAfter,
      lastMove: null,
      wrongSquares: squares,
      notice: null,
      loadError: null,
    }));
  }

  function handleMove(from: string, to: string, promotion?: PromoPiece): void {
    if (continuation.active) {
      continuation.applyMove(from, to, promotion);
      return;
    }
    const cur = runRef.current;
    if (cur.phase !== 'our-turn') return;
    if (reviewPinned !== null || movePreview !== null) return;
    const opening = findOpening(cur.openingId);
    if (!opening) return;
    const chess = new Chess(cur.fen);
    let played;
    try {
      played = chess.move({ from, to, ...(promotion ? { promotion } : {}) });
    } catch {
      return;
    }
    const uci = uciOfMove(played);
    const squares: [string, string] = [played.from, played.to];

    if (cur.mode === 'lines') {
      const line = resolveLine(opening, cur.lineId);
      if (!line) return;
      if (uci !== line.moves[cur.step]) {
        registerWrong(chess.fen(), squares);
        return;
      }
      handleLineOurMove(line, chess.fen(), squares, uci);
      return;
    }

    const node = cur.node;
    if (!node) return;
    const move = node.moves.find((m) => m.uci === uci);
    if (!move) {
      registerWrong(chess.fen(), squares);
      return;
    }
    const best = nonBestMove(move, node.moves);
    const notice: TheoryNotice | null = best ? { best, fenBefore: node.fen } : null;
    const newPath = [...cur.path, uci];
    setReviewPinned(null);
    setMovePreview(null);
    setStats((prev) => ({ ...prev, correctMoves: prev.correctMoves + 1 }));
    setRun((prev) => ({
      ...prev,
      fen: chess.fen(),
      lastMove: squares,
      path: newPath,
      step: newPath.length,
      phase: 'opponent-turn',
      wrongSquares: null,
      notice,
      loadError: null,
    }));
    clearTimer();
    const runId = runIdRef.current;
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      if (runId !== runIdRef.current) return;
      void (async () => {
        const child = await fetchNode(node.opening, newPath, runId);
        if (!child || runId !== runIdRef.current) return;
        applyNode(child, newPath, runId);
      })();
    }, OUR_MOVE_DELAY_MS);
  }

  // ---------- История ходов и кликабельные названия ходов ----------

  function handleReviewPrev(): void {
    if (continuation.active) {
      continuation.handleReviewPrev();
      return;
    }
    const cur = runRef.current;
    const total = theoryHistoryLength(cur);
    if (total <= 0) return;
    setReviewPinned((prev) => {
      const from = prev === null ? total : Math.min(Math.max(0, prev), total);
      const next = Math.max(0, from - 1);
      return next >= total ? null : next;
    });
  }

  function handleReviewNext(): void {
    if (continuation.active) {
      continuation.handleReviewNext();
      return;
    }
    const cur = runRef.current;
    const total = theoryHistoryLength(cur);
    if (total <= 0) return;
    setReviewPinned((prev) => {
      if (prev === null) return null;
      const next = Math.min(total, Math.min(Math.max(0, prev), total) + 1);
      return next >= total ? null : next;
    });
  }

  function startContinuation(): void {
    const cur = runRef.current;
    if (cur.phase !== 'done') return;
    const currentOpening = findOpening(cur.openingId);
    if (!currentOpening) return;
    setReviewPinned(null);
    setMovePreview(null);
    continuation.start(cur.fen, ourColorFor(cur.openingId, info), cur.lastMove);
  }

  function handlePreviewPrev(): void {
    setMovePreview((prev) => (prev && prev.step > 0 ? { ...prev, step: prev.step - 1 } : prev));
  }

  function handlePreviewNext(): void {
    setMovePreview((prev) =>
      prev && prev.step < prev.steps.length - 1 ? { ...prev, step: prev.step + 1 } : prev,
    );
  }

  function closePreview(): void {
    setMovePreview(null);
  }

  function previewHintMove(uci: string): void {
    if (reviewPinned !== null) return;
    const cur = runRef.current;
    const chess = new Chess(cur.fen);
    let played;
    try {
      played = chess.move(parseUci(uci));
    } catch {
      return;
    }
    const before: SanLineStep = { fen: cur.fen, lastMove: cur.lastMove, san: null };
    const after: SanLineStep = {
      fen: chess.fen(),
      lastMove: [played.from, played.to],
      san: played.san,
    };
    setMovePreview({
      title: cur.mode === 'lines' ? 'Ход по линии' : 'Ход по теории',
      kind: 'hint',
      steps: [before, after],
      keys: [null, `hint-${uci}`],
      step: 1,
    });
  }

  function previewNoticeBest(): void {
    const cur = runRef.current;
    const notice = cur.notice;
    if (!notice) return;
    const chess = new Chess(notice.fenBefore);
    let played;
    try {
      played = chess.move(parseUci(notice.best.uci));
    } catch {
      return;
    }
    const before: SanLineStep = { fen: notice.fenBefore, lastMove: null, san: null };
    const after: SanLineStep = {
      fen: chess.fen(),
      lastMove: [played.from, played.to],
      san: played.san,
    };
    setReviewPinned(null);
    setMovePreview({
      title: 'Главный ход',
      kind: 'notice',
      steps: [before, after],
      keys: [null, 'notice-best'],
      step: 1,
    });
  }

  function previewMainLine(moveIndex: number): void {
    const cur = runRef.current;
    const opening = findOpening(cur.openingId);
    if (!opening) return;
    const sans = (opening.mainLineSan ?? '').trim().split(/\s+/).filter(Boolean);
    const steps = sanLineSteps(opening.rootFen, sans);
    const step = moveIndex + 1;
    if (step <= 0 || step >= steps.length) return;
    setReviewPinned(null);
    setMovePreview({
      title: 'Главная линия',
      kind: 'main',
      steps,
      keys: [null, ...sans.slice(0, steps.length - 1).map((_, i) => `main-${i}`)],
      step,
    });
  }

  function previewPlayedMove(moveIndex: number): void {
    const cur = runRef.current;
    const opening = findOpening(cur.openingId);
    if (!opening || cur.phase !== 'done') return;
    const chess = new Chess(opening.rootFen);
    const steps: SanLineStep[] = [
      { fen: opening.rootFen, lastMove: opening.rootLastMove, san: null },
    ];
    for (const uci of cur.path) {
      try {
        const played = chess.move(parseUci(uci));
        steps.push({
          fen: chess.fen(),
          lastMove: [played.from, played.to],
          san: played.san,
        });
      } catch {
        break;
      }
    }
    if (steps.length < 2) return;
    const step = Math.max(1, Math.min(steps.length - 1, moveIndex + 1));
    setReviewPinned(null);
    setMovePreview({
      title: cur.mode === 'lines' ? 'Пройденная линия' : 'Пройденная партия',
      kind: 'played',
      steps,
      keys: [null, ...steps.slice(1).map((_, i) => `played-${i}`)],
      step,
    });
  }

  // ---------- Действия интерфейса ----------

  function ensureLoaded(): void {
    if (infoRef.current || infoRequestedRef.current) return;
    infoRequestedRef.current = true;
    void loadInfo();
  }

  function retry(): void {
    if (!infoRef.current) {
      void loadInfo();
      return;
    }
    const cur = runRef.current;
    if (cur.phase !== 'error') return;
    const opening = findOpening(cur.openingId);
    if (!opening) {
      // Книга пуста или в ней нет нужного дебюта — перезапрашиваем оглавление.
      void loadInfo();
      return;
    }
    if (cur.mode === 'lines') {
      startLine(opening, cur.lineId, cur.hintOpen);
      return;
    }
    if (!cur.node) {
      void startOpponent(opening, cur.hintOpen);
      return;
    }
    // Ошибка сети после нашего/соперника хода: путь уже новый, доигрываем с него.
    clearTimer();
    const runId = ++runIdRef.current;
    const path = cur.path;
    const openingId = cur.openingId;
    setRun((prev) => ({ ...prev, phase: 'loading', loadError: null }));
    void (async () => {
      const node = await fetchNode(openingId, path, runId);
      if (!node || runId !== runIdRef.current) return;
      applyNode(node, path, runId);
    })();
  }

  function selectOpening(openingId: string): void {
    const opening = infoRef.current?.openings.find((o) => o.id === openingId);
    if (!opening) return;
    saveTheoryPref('openingId', openingId);
    const cur = runRef.current;
    if (cur.mode === 'lines') startLine(opening, cur.lineId, cur.hintOpen);
    else void startOpponent(opening, cur.hintOpen);
  }

  function selectMode(mode: TheoryMode): void {
    const cur = runRef.current;
    if (cur.mode === mode) return;
    saveTheoryPref('mode', mode);
    const opening = findOpening(cur.openingId);
    if (!opening) {
      setRun((prev) => ({ ...prev, mode }));
      return;
    }
    if (mode === 'lines') startLine(opening, cur.lineId, cur.hintOpen);
    else void startOpponent(opening, cur.hintOpen);
  }

  function selectLine(lineId: string): void {
    const cur = runRef.current;
    const opening = findOpening(cur.openingId);
    if (!opening) return;
    saveTheoryPref('lineId', lineId);
    startLine(opening, lineId, cur.hintOpen);
  }

  function restart(): void {
    const cur = runRef.current;
    const opening = findOpening(cur.openingId);
    if (!opening) {
      if (!infoRef.current) void loadInfo();
      return;
    }
    if (cur.mode === 'lines') startLine(opening, cur.lineId, cur.hintOpen);
    else void startOpponent(opening, cur.hintOpen);
  }

  function nextLine(): void {
    const cur = runRef.current;
    const opening = findOpening(cur.openingId);
    if (!opening) return;
    const line = nextLineOf(opening, cur.lineId);
    if (!line) return;
    saveTheoryPref('lineId', line.id);
    startLine(opening, line.id, cur.hintOpen);
  }

  function toggleHint(): void {
    setRun((prev) => ({ ...prev, hintOpen: !prev.hintOpen }));
  }

  function resetStats(): void {
    setStats({ ...EMPTY_THEORY_STATS });
  }

  function resetPreferences(): void {
    clearTimer();
    continuation.stop();
    runIdRef.current += 1;
    resetTheoryPrefs();
    const base: TheoryRunState = { ...initialRuntime(), phase: 'loading', hintOpen: true };
    const data = infoRef.current;
    if (!data) {
      setRun(() => base);
      return;
    }
    const opening = data.openings.find((o) => o.id === 'french') ?? data.openings[0];
    if (!opening) {
      setRun(() => ({ ...base, phase: 'error', loadError: 'В книге дебютов нет ни одного дебюта.' }));
      return;
    }
    setRun(() => ({ ...base, openingId: opening.id }));
    void startOpponent(opening, true);
  }

  const opening = info?.openings.find((o) => o.id === run.openingId) ?? null;
  const line = opening && run.mode === 'lines' ? resolveLine(opening, run.lineId) : null;

  const historyTotal = theoryHistoryLength(run);
  const reviewStep =
    reviewPinned === null ? historyTotal : Math.min(Math.max(0, reviewPinned), historyTotal);
  const viewingHistory = reviewPinned !== null && reviewStep < historyTotal;
  // Позиция истории попытки (когда пользователь отмотал назад стрелками).
  const historyView =
    viewingHistory && opening ? theoryHistoryPosition(opening.rootFen, run, reviewStep) : null;
  // Шаг просматриваемого хода/линии (шаг 0 — позиция до хода или корень линии).
  const previewIndex = movePreview
    ? Math.min(Math.max(0, movePreview.step), movePreview.steps.length - 1)
    : 0;
  const previewStepView = movePreview ? movePreview.steps[previewIndex] : null;
  const contActive = continuation.active;
  const fen = contActive && continuation.boardFen
    ? continuation.boardFen
    : previewStepView
      ? previewStepView.fen
      : (historyView?.fen ?? run.fen);
  const lastMove = contActive
    ? continuation.boardLastMove
    : previewStepView
      ? previewStepView.lastMove
      : (historyView?.lastMove ?? run.lastMove);
  const wrongSquares = contActive
    ? null
    : previewStepView
      ? null
      : historyView
        ? historyView.wrongSquares
        : run.wrongSquares;

  return {
    info,
    loadingInfo,
    infoError,
    opening,
    line,
    ourColor: ourColorFor(run.openingId, info),
    run,
    fen,
    lastMove,
    wrongSquares,
    phase: run.phase,
    historyTotal,
    reviewStep,
    viewingHistory,
    movePreview,
    previewActiveKey: movePreview ? (movePreview.keys[previewIndex] ?? null) : null,
    stats,
    elapsedMs,
    ensureLoaded,
    retry,
    selectOpening,
    selectMode,
    selectLine,
    restart,
    nextLine,
    toggleHint,
    handleMove,
    resetStats,
    resetPreferences,
    handleReviewPrev,
    handleReviewNext,
    handlePreviewPrev,
    handlePreviewNext,
    closePreview,
    previewHintMove,
    previewNoticeBest,
    previewMainLine,
    previewPlayedMove,
    continuation,
    startContinuation,
  };
}
