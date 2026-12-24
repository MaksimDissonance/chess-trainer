import { useCallback, useEffect, useRef, useState } from 'react';
import {
  describeError,
  fetchMeta,
  fetchNextOpeningPuzzle,
  fetchNextPuzzle,
  fetchOpenings,
  type Meta,
  type OpeningsMeta,
} from './api';
import { Board } from './components/Board';
import { OpeningsPanel } from './components/OpeningsPanel';
import { PuzzlePanel } from './components/PuzzlePanel';
import { Sidebar, type AppMode } from './components/Sidebar';
import { usePuzzleRunner } from './puzzle/usePuzzleRunner';

const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const STORAGE_MODE = 'trainer.mode';
const STORAGE_DIFFICULTY = 'trainer.difficulty';
const STORAGE_MOTIF = 'trainer.motif';
const STORAGE_OPENING = 'trainer.opening';
const STORAGE_SITUATION = 'trainer.situation';
const STORAGE_OPENING_DIFFICULTY = 'trainer.openingDifficulty';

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

export default function App() {
  const [mode, setMode] = useState<AppMode>(() =>
    readSetting(STORAGE_MODE, 'tactics') === 'openings' ? 'openings' : 'tactics',
  );

  // --- Раздел «Задачи» (тактика) ---
  const [meta, setMeta] = useState<Meta | null>(null);
  const [metaError, setMetaError] = useState<string | null>(null);
  const [difficulty, setDifficulty] = useState<string>(() => readSetting(STORAGE_DIFFICULTY, 'medium'));
  const [motif, setMotif] = useState<string>(() => readSetting(STORAGE_MOTIF, 'any'));
  const bootedTacticsRef = useRef(false);
  const tactics = usePuzzleRunner();
  const { loadWith: loadTacticsWith, reload: reloadTactics } = tactics;

  // --- Раздел «Дебюты» ---
  const [openings, setOpenings] = useState<OpeningsMeta | null>(null);
  const [openingsError, setOpeningsError] = useState<string | null>(null);
  const openingsRequestedRef = useRef(false);
  const [openingId, setOpeningId] = useState<string>(() => readSetting(STORAGE_OPENING, 'french'));
  const [situationId, setSituationId] = useState<string>(() => readSetting(STORAGE_SITUATION, 'all'));
  const [openingDifficulty, setOpeningDifficulty] = useState<string>(() =>
    readSetting(STORAGE_OPENING_DIFFICULTY, 'medium'),
  );
  const openingRunner = usePuzzleRunner();
  const { loadWith: loadOpeningWith, reload: reloadOpening } = openingRunner;

  const loadTactics = useCallback(
    (nextDifficulty: string, nextMotif: string) => {
      void loadTacticsWith((exclude) =>
        fetchNextPuzzle({ difficulty: nextDifficulty, motif: nextMotif, exclude }),
      );
    },
    [loadTacticsWith],
  );

  const bootTactics = useCallback(async () => {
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
      loadTactics(validDifficulty, validMotif);
    } catch (error) {
      setMetaError(describeError(error, 'Не удалось загрузить настройки тренажёра'));
    }
  }, [difficulty, motif, loadTactics]);

  useEffect(() => {
    if (bootedTacticsRef.current) return;
    bootedTacticsRef.current = true;
    void bootTactics();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const fetchOpeningsData = useCallback(async () => {
    openingsRequestedRef.current = true;
    setOpeningsError(null);
    try {
      const data = await fetchOpenings();
      setOpenings(data);
      const opening = data.openings.find((o) => o.id === openingId) ?? data.openings[0];
      const situation =
        opening?.situations.find((s) => s.id === situationId) ?? opening?.situations[0];
      const validDifficulty = data.difficulties.some((d) => d.id === openingDifficulty)
        ? openingDifficulty
        : (data.difficulties.find((d) => d.id === 'medium')?.id ?? 'medium');
      if (!opening || !situation) return;
      setOpeningId(opening.id);
      setSituationId(situation.id);
      setOpeningDifficulty(validDifficulty);
      writeSetting(STORAGE_OPENING, opening.id);
      writeSetting(STORAGE_SITUATION, situation.id);
      writeSetting(STORAGE_OPENING_DIFFICULTY, validDifficulty);
      void loadOpeningWith((exclude) =>
        fetchNextOpeningPuzzle({
          opening: opening.id,
          situation: situation.id,
          difficulty: validDifficulty,
          exclude,
        }),
      );
    } catch (error) {
      setOpeningsError(describeError(error, 'Не удалось загрузить дебюты'));
    }
  }, [openingId, situationId, openingDifficulty, loadOpeningWith]);

  useEffect(() => {
    if (mode !== 'openings' || openings !== null || openingsRequestedRef.current) return undefined;
    // Запускаем загрузку из таймера, чтобы не менять состояние синхронно внутри эффекта.
    const timer = window.setTimeout(() => {
      void fetchOpeningsData();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [mode, openings, fetchOpeningsData]);

  const handleSelectMode = useCallback((next: AppMode) => {
    setMode(next);
    writeSetting(STORAGE_MODE, next);
  }, []);

  const handleDifficulty = useCallback(
    (id: string) => {
      setDifficulty(id);
      writeSetting(STORAGE_DIFFICULTY, id);
      loadTactics(id, motif);
    },
    [loadTactics, motif],
  );

  const handleMotif = useCallback(
    (id: string) => {
      setMotif(id);
      writeSetting(STORAGE_MOTIF, id);
      loadTactics(difficulty, id);
    },
    [loadTactics, difficulty],
  );

  const handleTacticsNew = useCallback(() => {
    void reloadTactics();
  }, [reloadTactics]);

  const handleTacticsRetry = useCallback(() => {
    if (!meta) {
      void bootTactics();
      return;
    }
    void reloadTactics();
  }, [meta, bootTactics, reloadTactics]);

  const handleOpening = useCallback(
    (nextOpeningId: string) => {
      if (!openings) return;
      const opening = openings.openings.find((o) => o.id === nextOpeningId);
      if (!opening) return;
      const situation = opening.situations[0];
      if (!situation) return;
      setOpeningId(opening.id);
      setSituationId(situation.id);
      writeSetting(STORAGE_OPENING, opening.id);
      writeSetting(STORAGE_SITUATION, situation.id);
      void loadOpeningWith((exclude) =>
        fetchNextOpeningPuzzle({
          opening: opening.id,
          situation: situation.id,
          difficulty: openingDifficulty,
          exclude,
        }),
      );
    },
    [openings, openingDifficulty, loadOpeningWith],
  );

  const handleSituation = useCallback(
    (nextSituationId: string) => {
      setSituationId(nextSituationId);
      writeSetting(STORAGE_SITUATION, nextSituationId);
      void loadOpeningWith((exclude) =>
        fetchNextOpeningPuzzle({
          opening: openingId,
          situation: nextSituationId,
          difficulty: openingDifficulty,
          exclude,
        }),
      );
    },
    [openingId, openingDifficulty, loadOpeningWith],
  );

  const handleOpeningDifficulty = useCallback(
    (nextDifficulty: string) => {
      setOpeningDifficulty(nextDifficulty);
      writeSetting(STORAGE_OPENING_DIFFICULTY, nextDifficulty);
      void loadOpeningWith((exclude) =>
        fetchNextOpeningPuzzle({
          opening: openingId,
          situation: situationId,
          difficulty: nextDifficulty,
          exclude,
        }),
      );
    },
    [openingId, situationId, loadOpeningWith],
  );

  const handleOpeningsNew = useCallback(() => {
    if (!openings) {
      if (!openingsRequestedRef.current) void fetchOpeningsData();
      return;
    }
    void reloadOpening();
  }, [openings, reloadOpening, fetchOpeningsData]);

  const handleOpeningsRetry = useCallback(() => {
    if (!openings) {
      openingsRequestedRef.current = false;
      void fetchOpeningsData();
      return;
    }
    void reloadOpening();
  }, [openings, fetchOpeningsData, reloadOpening]);

  const activeRunner = mode === 'tactics' ? tactics : openingRunner;
  const activeSession = activeRunner.session;
  const orientation = activeSession?.playerColor ?? 'white';
  const boardFen = activeRunner.revealFrame?.fen ?? activeSession?.fen ?? START_FEN;
  const boardLastMove = activeRunner.revealFrame
    ? activeRunner.revealFrame.lastMove
    : (activeSession?.lastMove ?? null);
  const movableColor =
    activeSession &&
    activeSession.phase === 'player' &&
    !activeRunner.revealFrame &&
    !activeRunner.loading &&
    !activeRunner.revealing
      ? activeSession.playerColor
      : undefined;

  const fatalError = mode === 'tactics' ? metaError : null;
  const subtitle =
    mode === 'tactics'
      ? `Тактика · база Lichess${meta ? ` · ${meta.motifs.length} приёмов` : ''}`
      : 'Французская защита и лондонская система · теория и типовые задачи';

  return (
    <div className="app">
      <Sidebar mode={mode} onSelectMode={handleSelectMode} />
      <main className="main">
        <header className="topbar">
          <h1 className="topbar__title">{mode === 'tactics' ? 'Решать задачи' : 'Дебюты'}</h1>
          <span className="topbar__subtitle">{subtitle}</span>
        </header>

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

        {!fatalError && (
          <div className="content">
            <section className="board-column" aria-label="Шахматная доска">
              <Board
                fen={boardFen}
                orientation={orientation}
                movableColor={movableColor}
                lastMove={boardLastMove}
                wrongSquares={activeRunner.revealFrame ? null : (activeSession?.wrongSquares ?? null)}
                onMove={activeRunner.handleMove}
              />
            </section>

            {mode === 'tactics' ? (
              meta && (
                <PuzzlePanel
                  meta={meta}
                  difficulty={difficulty}
                  motif={motif}
                  session={tactics.session}
                  loading={tactics.loading}
                  revealing={tactics.revealing}
                  loadError={tactics.loadError}
                  stats={tactics.stats}
                  onDifficulty={handleDifficulty}
                  onMotif={handleMotif}
                  onNew={handleTacticsNew}
                  onReveal={tactics.handleReveal}
                  onRetry={handleTacticsRetry}
                />
              )
            ) : openings ? (
              <OpeningsPanel
                meta={openings}
                openingId={openingId}
                situationId={situationId}
                difficulty={openingDifficulty}
                session={openingRunner.session}
                loading={openingRunner.loading}
                revealing={openingRunner.revealing}
                loadError={openingRunner.loadError}
                stats={openingRunner.stats}
                onOpening={handleOpening}
                onSituation={handleSituation}
                onDifficulty={handleOpeningDifficulty}
                onNew={handleOpeningsNew}
                onReveal={openingRunner.handleReveal}
                onRetry={handleOpeningsRetry}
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
                      <button type="button" className="btn btn--primary" onClick={handleOpeningsRetry}>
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
      </main>
    </div>
  );
}
