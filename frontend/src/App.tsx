import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchMeta, fetchNextPuzzle, type Meta } from './api';
import { Board } from './components/Board';
import { PuzzlePanel, type Stats } from './components/PuzzlePanel';
import { Sidebar } from './components/Sidebar';
import {
  applyOpponentReply,
  applyPlayerMove,
  finishWrong,
  revealSolution,
  startSession,
  type PromoPiece,
  type RevealFrame,
  type SessionState,
} from './puzzle/session';

const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const STORAGE_DIFFICULTY = 'trainer.difficulty';
const STORAGE_MOTIF = 'trainer.motif';
const OPPONENT_DELAY_MS = 400;
const WRONG_DELAY_MS = 600;
const REVEAL_STEP_MS = 600;
const RECENT_LIMIT = 20;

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

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    window.setTimeout(resolve, ms);
  });
}

export default function App() {
  const [meta, setMeta] = useState<Meta | null>(null);
  const [metaError, setMetaError] = useState<string | null>(null);
  const [difficulty, setDifficulty] = useState<string>(() => readSetting(STORAGE_DIFFICULTY, 'medium'));
  const [motif, setMotif] = useState<string>(() => readSetting(STORAGE_MOTIF, 'any'));
  const [session, setSession] = useState<SessionState | null>(null);
  const [loading, setLoading] = useState(false);
  const [revealing, setRevealing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [stats, setStats] = useState<Stats>({ solved: 0, mistakes: 0, streak: 0 });
  const [revealFrame, setRevealFrame] = useState<RevealFrame | null>(null);

  const recentRef = useRef<string[]>([]);
  const timerRef = useRef<number | null>(null);
  const runIdRef = useRef(0);
  const sessionRef = useRef<SessionState | null>(null);
  const loadingRef = useRef(false);
  const bootedRef = useRef(false);

  useEffect(() => {
    sessionRef.current = session;
  }, [session]);

  useEffect(() => {
    loadingRef.current = loading;
  }, [loading]);

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const loadPuzzle = useCallback(
    async (nextDifficulty: string, nextMotif: string) => {
      const runId = ++runIdRef.current;
      clearTimer();
      setRevealFrame(null);
      setRevealing(false);

      const current = sessionRef.current;
      if (current && current.phase !== 'solved' && current.phase !== 'revealed') {
        setStats((prev) => (prev.streak === 0 ? prev : { ...prev, streak: 0 }));
      }

      setLoading(true);
      setLoadError(null);
      try {
        const puzzle = await fetchNextPuzzle({
          difficulty: nextDifficulty,
          motif: nextMotif,
          exclude: recentRef.current.slice(-RECENT_LIMIT),
        });
        if (runId !== runIdRef.current) return;
        recentRef.current = [...recentRef.current, puzzle.id].slice(-RECENT_LIMIT);
        setSession(startSession(puzzle));
        setLoading(false);
      } catch (error) {
        if (runId !== runIdRef.current) return;
        setLoadError(error instanceof Error ? error.message : 'Не удалось загрузить задачу');
        setLoading(false);
      }
    },
    [clearTimer],
  );

  const boot = useCallback(async () => {
    setMetaError(null);
    try {
      const metaData = await fetchMeta();
      setMeta(metaData);
      const validDifficulty = metaData.difficulties.some((d) => d.id === difficulty)
        ? difficulty
        : 'medium';
      const validMotif =
        motif === metaData.anyMotif.id || metaData.motifs.some((m) => m.id === motif)
          ? motif
          : 'any';
      setDifficulty(validDifficulty);
      setMotif(validMotif);
      void loadPuzzle(validDifficulty, validMotif);
    } catch (error) {
      setMetaError(
        error instanceof Error ? error.message : 'Не удалось загрузить настройки тренажёра',
      );
    }
  }, [difficulty, motif, loadPuzzle]);

  useEffect(() => {
    if (bootedRef.current) return;
    bootedRef.current = true;
    void boot();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(
    () => () => {
      runIdRef.current += 1;
      clearTimer();
    },
    [clearTimer],
  );

  const handleMove = useCallback(
    (from: string, to: string, promotion?: PromoPiece) => {
      const current = sessionRef.current;
      if (!current || current.phase !== 'player' || loadingRef.current) return;

      const result = applyPlayerMove(current, { from, to, promotion });
      if (result.kind === 'illegal') return;

      if (result.kind === 'wrong') {
        setSession(result.state);
        setStats((prev) => ({ ...prev, mistakes: prev.mistakes + 1, streak: 0 }));
        clearTimer();
        timerRef.current = window.setTimeout(() => {
          timerRef.current = null;
          setSession((prev) => (prev && prev.phase === 'wrong' ? finishWrong(prev) : prev));
        }, WRONG_DELAY_MS);
        return;
      }

      setSession(result.state);

      if (result.kind === 'correct') {
        clearTimer();
        timerRef.current = window.setTimeout(() => {
          timerRef.current = null;
          setSession((prev) => (prev && prev.phase === 'opponent' ? applyOpponentReply(prev) : prev));
        }, OPPONENT_DELAY_MS);
        return;
      }

      // solved
      setStats((prev) => ({
        ...prev,
        solved: prev.solved + 1,
        streak: result.state.mistakes === 0 ? prev.streak + 1 : 0,
      }));
    },
    [clearTimer],
  );

  const handleReveal = useCallback(() => {
    const current = sessionRef.current;
    if (!current || loadingRef.current || loading || revealing) return;
    if (current.phase !== 'player' && current.phase !== 'wrong') return;

    clearTimer();
    const runId = ++runIdRef.current;
    const { state: revealed, frames } = revealSolution(current);
    setStats((prev) => (prev.streak === 0 ? prev : { ...prev, streak: 0 }));

    if (frames.length === 0) {
      setSession(revealed);
      return;
    }

    setRevealing(true);
    void (async () => {
      for (const frame of frames) {
        await delay(REVEAL_STEP_MS);
        if (runIdRef.current !== runId) return;
        setRevealFrame(frame);
      }
      await delay(REVEAL_STEP_MS);
      if (runIdRef.current !== runId) return;
      setSession(revealed);
      setRevealFrame(null);
      setRevealing(false);
    })();
  }, [clearTimer, loading, revealing]);

  const handleDifficulty = useCallback(
    (id: string) => {
      setDifficulty(id);
      writeSetting(STORAGE_DIFFICULTY, id);
      void loadPuzzle(id, motif);
    },
    [loadPuzzle, motif],
  );

  const handleMotif = useCallback(
    (id: string) => {
      setMotif(id);
      writeSetting(STORAGE_MOTIF, id);
      void loadPuzzle(difficulty, id);
    },
    [loadPuzzle, difficulty],
  );

  const handleNew = useCallback(() => {
    void loadPuzzle(difficulty, motif);
  }, [loadPuzzle, difficulty, motif]);

  const handleRetry = useCallback(() => {
    if (!meta) {
      void boot();
      return;
    }
    void loadPuzzle(difficulty, motif);
  }, [meta, boot, loadPuzzle, difficulty, motif]);

  const orientation = session?.playerColor ?? 'white';
  const boardFen = revealFrame?.fen ?? session?.fen ?? START_FEN;
  const boardLastMove = revealFrame ? revealFrame.lastMove : (session?.lastMove ?? null);
  const movableColor =
    session && session.phase === 'player' && !revealFrame && !loading && !revealing
      ? session.playerColor
      : undefined;

  return (
    <div className="app">
      <Sidebar />
      <main className="main">
        <header className="topbar">
          <h1 className="topbar__title">Решать задачи</h1>
          <span className="topbar__subtitle">
            Тактика · база Lichess{meta ? ` · ${meta.motifs.length} приёмов` : ''}
          </span>
        </header>

        {metaError ? (
          <div className="fatal-error">
            <div className="error-box" role="alert">
              Не удалось подключиться к серверу задач: {metaError}. Проверьте, что backend запущен
              на порту 8000.
            </div>
            <button type="button" className="btn btn--primary" onClick={() => void boot()}>
              Повторить
            </button>
          </div>
        ) : (
          <div className="content">
            <section className="board-column" aria-label="Шахматная доска">
              <Board
                fen={boardFen}
                orientation={orientation}
                movableColor={movableColor}
                lastMove={boardLastMove}
                wrongSquares={revealFrame ? null : (session?.wrongSquares ?? null)}
                onMove={handleMove}
              />
            </section>

            {meta && (
              <PuzzlePanel
                meta={meta}
                difficulty={difficulty}
                motif={motif}
                session={session}
                loading={loading}
                revealing={revealing}
                loadError={loadError}
                stats={stats}
                onDifficulty={handleDifficulty}
                onMotif={handleMotif}
                onNew={handleNew}
                onReveal={handleReveal}
                onRetry={handleRetry}
              />
            )}
          </div>
        )}
      </main>
    </div>
  );
}
