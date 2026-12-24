import { useEffect, useRef, useState } from 'react';
import { Chess } from 'chess.js';
import {
  describeError,
  fetchTheoryInfo,
  fetchTheoryNode,
  type PlayerColor,
  type TheoryInfo,
  type TheoryLine,
  type TheoryNode,
  type TheoryOpening,
} from '../api';
import {
  nextLineOf,
  nonBestNotice,
  ourColorFor,
  parseUci,
  pickOpponentMove,
  resolveLine,
  uciOfMove,
} from './theory';
import { loadTheoryPrefs, resetTheoryPrefs, saveTheoryPref, type TheoryMode } from './theoryPrefs';
import { EMPTY_THEORY_STATS, loadTheoryStats, saveTheoryStats, type TheoryStats } from './theoryStats';
import type { PromoPiece } from './session';

const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
/** Пауза перед тем, как показать ответ соперника (после нашего хода / в линии). */
const OPPONENT_DELAY_MS = 600;
/** Пауза после нашего хода в режиме «Соперник»: успевает проиграться анимация. */
const OUR_MOVE_DELAY_MS = 320;
const WRONG_DELAY_MS = 600;

export type TheoryPhase = 'loading' | 'our-turn' | 'opponent-turn' | 'wrong' | 'done' | 'error';
export type TheoryOutcome = 'opening-done' | 'line-done';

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
  /** Пояснение после правильного, но не главного хода. */
  notice: string | null;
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
  fen: string;
  lastMove: [string, string] | null;
  wrongSquares: [string, string] | null;
  phase: TheoryPhase;
  stats: TheoryStats;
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
export function useTheoryTrainer(): TheoryTrainer {
  const [run, setRunState] = useState<TheoryRunState>(initialRuntime);
  const runRef = useRef(run);
  const [info, setInfo] = useState<TheoryInfo | null>(null);
  const infoRef = useRef<TheoryInfo | null>(null);
  const [loadingInfo, setLoadingInfo] = useState(false);
  const [infoError, setInfoError] = useState<string | null>(null);
  const [stats, setStats] = useState<TheoryStats>(() => loadTheoryStats());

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

  function registerWrong(squares: [string, string]): void {
    clearTimer();
    const runId = runIdRef.current;
    setStats((prev) => ({ ...prev, mistakes: prev.mistakes + 1 }));
    setRun((prev) => ({ ...prev, phase: 'wrong', wrongSquares: squares, notice: null }));
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      if (runId !== runIdRef.current) return;
      setRun((prev) =>
        prev.phase === 'wrong' ? { ...prev, phase: 'our-turn', wrongSquares: null } : prev,
      );
    }, WRONG_DELAY_MS);
  }

  function handleMove(from: string, to: string, promotion?: PromoPiece): void {
    const cur = runRef.current;
    if (cur.phase !== 'our-turn') return;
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
        registerWrong(squares);
        return;
      }
      handleLineOurMove(line, chess.fen(), squares, uci);
      return;
    }

    const node = cur.node;
    if (!node) return;
    const move = node.moves.find((m) => m.uci === uci);
    if (!move) {
      registerWrong(squares);
      return;
    }
    const notice = nonBestNotice(move, node.moves);
    const newPath = [...cur.path, uci];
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

  return {
    info,
    loadingInfo,
    infoError,
    opening,
    line,
    ourColor: ourColorFor(run.openingId, info),
    run,
    fen: run.fen,
    lastMove: run.lastMove,
    wrongSquares: run.wrongSquares,
    phase: run.phase,
    stats,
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
  };
}
