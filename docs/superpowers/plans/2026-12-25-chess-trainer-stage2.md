# Этап 2: анализ партий, ошибки Stockfish и столбик оценки — план реализации

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Добавить локальный импорт PGN с chess.com, фоновый анализ партий Stockfish NNUE, классификацию ошибок по win%, тренажёр «найди лучший ход» с подсказками/разбором и живой столбик оценки у каждой доски.

**Architecture:** FastAPI + SQLite (`data/games.sqlite`) + `python-chess` + Stockfish NNUE; PGN парсится и хранится на бэкенде, анализ идёт фоновым воркером с опросом прогресса; live-оценка для столбика — отдельный экземпляр движка с LRU-кэшем. Фронтенд получает новый раздел «Анализ партий» с вкладками «Партии»/«Тренировка ошибок»; `Board` сам запрашивает оценку FEN и рисует `EvalBar` во всех разделах.

**Tech Stack:** Python 3.11, FastAPI 0.168, Pydantic v2, `python-chess` 1.999, SQLite, Stockfish NNUE; React 19 + TypeScript, Vite, chess.js, Vitest, Playwright-core (E2E).

**Spec:** `docs/superpowers/specs/2026-12-25-chess-trainer-stage2-design.md`

## Global Constraints

- Русский интерфейс и тексты; тёмная тема; локальные данные; без CDN.
- `data/games.sqlite` и `data/stockfish/` не попадают в git; данные локальные.
- Задачи тренировки — только `mistake` и `blunder` (сильные просадки win% для стороны, делавшей ход; при `side=both` — обе стороны).
- Пороги по умолчанию `10/20/30` % win%, время на позицию `500` мс; допустимо `0 < inaccuracy <= mistake <= blunder <= 100`, `movetimeMs` 100…5000.
- Все кнопки перезапуска — `.btn--restart` с «↻» и текстом «Перезапустить задачу».
- Названия ходов в разборе/варианте кликабельны; стрелки ‹/› и ←/→ работают везде, где есть доска; ошибочный ход остаётся с крестиком и без отката.
- PGN до 5 МБ; дубли не импортируются; удаление партии во время анализа — 409.
- Вёрстка стабильна: заголовок/вкладки/доска не сдвигаются при переключении вкладок и раскрытии теории; столбик оценки слева от доски.
- Каждый шаг заканчивается тестом/проверкой и коммитом; в конце — полный прогон backend/frontend/E2E и push в `main`.

## Review Focus

- Битый/огромный/пустой PGN и смесь хороших и плохих партий в одном файле: хорошие импортируются, плохие пропускаются с причиной, дубли не плодятся.
- Терминальные позиции (мат/пат/ничья) в анализе и в live-оценке: не падать на движке и давать корректные 0/50/100%.
- Гонки опроса прогресса/фонового воркера и удаления/повторного анализа: нет зависших `queued/analyzing`, 409 при конфликте, зависшие после рестарта помечаются ошибкой.
- Гонки live-оценки: устаревший ответ для старого FEN не перетирает новый, нет шторма запросов, отсутствие движка даёт нейтральный столбик без блокировки доски.
- Переходы тренажёра: неверный ход (крестик, перезапуск), принятый альтернативный ход, показ ответа, история/вариант, «Пропустить» и экран «Все ошибки пройдены» после последней задачи.

---

### Task 1: Оценка позиций, поиск Stockfish, движок и скрипт скачивания

**Files:**
- Create: `backend/app/evaluation.py`
- Create: `backend/app/stockfish_engine.py`
- Create: `scripts/download_stockfish.py`
- Test: `backend/tests/test_evaluation.py`, `backend/tests/test_stockfish_engine.py`

**Interfaces:**
- `evaluation.EvalScore` (dataclass: `cp: int | None`, `mate: int | None`, `win: float` — белая перспектива); `win_percent_from_cp(cp: int) -> float`; `win_percent(cp: int | None, mate: int | None) -> float`; `terminal_eval(board: chess.Board) -> EvalScore`; `classify_loss(loss, inaccuracy, mistake, blunder) -> str | None`; `DEFAULT_SETTINGS` (`side='both'`, `inaccuracy=10.0`, `mistake=20.0`, `blunder=30.0`, `movetime_ms=500`); `AnalysisSettings` dataclass + `validate_settings(...)`.
- `stockfish_engine.find_stockfish(explicit_path: Path | str | None = None) -> Path | None` (env `STOCKFISH_PATH` → `data/stockfish/**/stockfish*.exe` → PATH); `EngineUnavailableError`, `InvalidFenError`; `EngineLine(score: EvalScore, pv_uci: list[str])`; `StockfishRunner(path, ...)` с `analyse(fen, movetime_ms, multipv=1) -> list[EngineLine]`, `close()`; `LiveEvaluator(explicit_path=None, movetime_ms=200)` с `evaluate(fen) -> EvalScore` (LRU-кэш, отдельный движок, лок; терминальные без движка; `InvalidFenError`/`EngineUnavailableError`); `EngineStatus` dataclass/`engine_status`.
- `scripts/download_stockfish.py` — скачивает официальный Windows x86-64 AVX2 NNUE zip в `data/stockfish/`, кладёт `stockfish.exe`, проверяет `uci`/`isready`; `--force`.

- [ ] **Step 1:** `backend/tests/test_evaluation.py` — тесты win% (cp 0 → 50, cp > 0 > 50, mate → 100/0), `classify_loss` с `>=` на границе и кастомными порогами, `terminal_eval` для мата/пата, `validate_settings` (side, порядок порогов, границы времени). Запустить: `cd backend; ..\.venv\Scripts\python -m pytest tests/test_evaluation.py -q` → FAIL (модуля нет).
- [ ] **Step 2:** Реализовать `evaluation.py`; тесты → PASS.
- [ ] **Step 3:** `backend/tests/test_stockfish_engine.py` — поиск движка (env, `data/stockfish`, PATH на monkeypatch), `LiveEvaluator`: кэш (один вызов движка на FEN), терминальный FEN без движка, `InvalidFenError`, `EngineUnavailableError`, поворот белой перспективы; `StockfishRunner` с фейковым `SimpleEngine` (monkeypatch) отдаёт `EngineLine`. FAIL → реализовать `stockfish_engine.py` → PASS.
- [ ] **Step 4:** `scripts/download_stockfish.py` (urllib, GitHub API latest release, выбор asset `windows-x86-64-avx2`, распаковка zip, проверка UCI); прогнать скрипт, убедиться, что `data/stockfish/stockfish.exe` работает и `find_stockfish()` его находит, а `git status` не показывает движок.
- [ ] **Step 5:** `cd backend; ..\.venv\Scripts\python -m pytest tests/test_evaluation.py tests/test_stockfish_engine.py -q` → PASS; коммит.

---

### Task 2: База партий и импорт PGN

**Files:**
- Create: `backend/app/game_db.py`
- Create: `backend/app/pgn_service.py`
- Create: `backend/app/game_service.py` (CRUD/выборки)
- Test: `backend/tests/test_games_pgn.py`

**Interfaces:**
- `game_db.default_games_db_path()`, `connect_games(path) -> sqlite3.Connection`, `init_games_db(path)`; таблицы `games`, `game_analyses`, `game_mistakes` строго по §6 спеки.
- `pgn_service.parse_pgn(text) -> tuple[list[ParsedGame], list[SkippedGame]]`: `ParsedGame` (fingerprint, white, black, white_elo, black_elo, result, event, site, date, eco, opening, start_fen, moves: list[dict{uci,san}]), `SkippedGame(index, reason)`; `MAX_PGN_BYTES = 5 * 1024 * 1024`.
- `game_service.import_pgn(conn, text) -> tuple[list[int], list[dict], int]` (ids, skipped, duplicates); `list_games(conn) -> list[dict]` (с `analysis` и `counts`, новые сверху); `get_game(conn, id) -> dict | None`; `delete_game(conn, id) -> bool`; `get_mistakes(conn, game_id) -> list[dict]`.

- [ ] **Step 1:** Тесты `test_games_pgn.py`: PGN с двумя партиями и chess.com-комментариями (`{ [%clk ...] }`, `[%eval]`), заголовки, превращение/рокировка; пустой PGN; мусор; партия без ходов; смесь валидной и битой; дубль не импортируется; >5 МБ → ошибка; каскадное удаление; id/порядок. FAIL.
- [ ] **Step 2:** Реализовать `game_db.py`, `pgn_service.py`, `game_service.py` (часть про импорт/список/удаление/ошибки; запись анализа добавится в Task 4). PASS, коммит.

---

### Task 3: Алгоритм анализа: классификация, принятые ходы, подсказки, PV

**Files:**
- Create: `backend/app/game_analysis.py` (чистая часть анализа)
- Test: `backend/tests/test_game_analysis.py`

**Interfaces:**
- `AnalysisSettings` из `evaluation.py`; протокол движка `analyse(fen, movetime_ms, multipv) -> list[EngineLine]`.
- `analyze_game(start_fen: str, moves: list[dict], runner, settings, progress: Callable[[int, int], None] | None = None) -> list[dict]` — возвращает записи для `game_mistakes` (snake_case поля как колонки БД: `ply, move_number, color, played_uci, played_san, best_uci, best_san, accepted_json, fen, eval_before_cp, eval_before_mate, eval_after_cp, eval_after_mate, win_before, win_after, loss, classification, pv_json, hint_text`).
- `build_hint(board, best_move) -> str`; `win_loss_for_move(score_before, score_after, mover_color) -> float`; `accepted_moves_from_lines(lines, mover_color, inaccuracy) -> list[str]`; `pv_to_san(board, pv_uci, limit=10) -> list[str]`.

- [ ] **Step 1:** Тесты `test_game_analysis.py` с фейковым движком по сценариям: сильная просадка для белых и для чёрных при `side=both`; при `side=white` только белые; `side=black` только чёрные; потеря на границе порога; неточность сохраняется в `game_mistakes`, но не задача; `played_uci == best_uci` не ошибка; accepted только ходы в пределах порога неточности (MultiPV 3); PV в SAN до 10; подсказка содержит фигуру/признак и не содержит готовый SAN/поле; терминальный мат/пат без падения; прогресс вызывается `1..n+1` раз. FAIL.
- [ ] **Step 2:** Реализовать анализ; тесты PASS, коммит.

---

### Task 4: Фоновая очередь анализа и хранение результатов

**Files:**
- Modify: `backend/app/game_analysis.py` (менеджер), `backend/app/game_service.py` (запись/чтение анализа)
- Test: `backend/tests/test_game_analysis_manager.py`

**Interfaces:**
- `GameAnalysisManager(db_path, runner_factory=None, stockfish_path=None)`:
  - `engine_status() -> EngineStatus`;
  - `start_analysis(game_id: int, settings: AnalysisSettings) -> None` (валидация/наличие партии — в API; здесь: занятость → `GameBusyError`; движок недоступен → `EngineUnavailableError`; пишет `game_analyses` (`queued`, `progress=0`, `total=len(moves)+1`, настройки) и чистит старые `game_mistakes`; ставит в очередь);
  - `is_active(game_id) -> bool`; `recover_interrupted()` при создании (переводит `queued/analyzing` в `error`).
- Воркер: daemon-поток, по одной партии; `analyzing` → на каждом шаге `progress`; при успехе одной транзакцией вставляет ошибки и ставит `done`/`analyzed_at`; при исключении — `error` с текстом; `runner.close()` в `finally`.

- [ ] **Step 1:** Тесты с фейковым runner_factory и временной БД: полный цикл `start_analysis` → polling до `done`, ошибки в БД, счётчики; ошибка движка → `error`; повторный запуск во время анализа → `GameBusyError`; движок недоступен → `EngineUnavailableError`; `recover_interrupted`; повторный анализ заменяет старые ошибки; удаление партии во время анализа не проходит на уровне API (проверим в Task 5) — здесь `is_active`. FAIL.
- [ ] **Step 2:** Реализовать менеджер и запись; тесты PASS, коммит.

---

### Task 5: API партий, ошибок и live-оценки

**Files:**
- Modify: `backend/app/schemas.py`, `backend/app/main.py`
- Test: `backend/tests/test_games_api.py`

**Interfaces:**
- `create_app(db_path=None, book_path=None, games_db_path=None, game_manager=None, live_evaluator=None)` — новые опциональные параметры для тестов/инъекции; состояние `application.state.game_manager/live_evaluator`.
- Эндпоинты и схемы из §9 спеки: `GET /api/games/engine`, `GET /api/games`, `POST /api/games/import`, `DELETE /api/games/{id}`, `POST /api/games/{id}/analyze`, `GET /api/games/{id}/mistakes`, `GET /api/eval?fen=...`; коды 422/404/409/503.
- `GET /api/games` (импорт — `POST /api/games/import`) → `ImportGamesResultOut { imported: [GameSummaryOut], skipped: [SkippedGameOut], duplicates }`.
- `GET /api/eval` → `EvalOut { fen, cp, mate, win }`.

- [ ] **Step 1:** Тесты `test_games_api.py`: импорт/список/удаление; анализ с фейковым менеджером/`runner_factory` до `done`; 409 при повторном запуске и удалении во время анализа; 503 без движка; 422 пустой/битый PGN, неверные пороги/время/сторона; 404 несуществующая партия; `/api/eval` с фейковым `live_evaluator` (cp/mate/win, 422 битый FEN, 503 EngineUnavailable). FAIL.
- [ ] **Step 2:** Реализовать схемы и эндпоинты; тесты PASS; `pytest -q` все backend-тесты PASS; коммит.

---

### Task 6: Frontend API-клиент и чистая логика (`games.ts`, `eval.ts`)

**Files:**
- Modify: `frontend/src/api.ts`
- Create: `frontend/src/puzzle/eval.ts`, `frontend/src/puzzle/games.ts`
- Test: `frontend/src/puzzle/eval.test.ts`, `frontend/src/puzzle/games.test.ts`

**Interfaces:**
- `api.ts`: типы `EngineStatus`, `EvalScore`, `GameAnalysis`, `GameSummary`, `GameMistake`, `GameAnalysisSettings`, `ImportGamesResult`; функции `fetchEval(fen, signal?)`, `fetchGames()`, `importGames(pgn)`, `deleteGame(id)`, `analyzeGame(id, settings)`, `fetchGameMistakes(id)`.
- `eval.ts`: `formatEvalScore({cp,mate,win})` (`+0.4`, `−1.2`, `#3`, `−#2`, `1-0`, `0-1`, `0.0`), `formatEvalDescription(eval)` (aria/title: «Оценка: +0.4, белые 56%», «Мат за белых через 3», «Ничья»), `clampWin(win)`.
- `games.ts`: `DEFAULT_GAME_SETTINGS` (`side='both'`, `inaccuracy=10`, `mistake=20`, `blunder=30`, `movetimeMs=500`); `classificationLabel(cls)` (`inaccuracy→Неточность`, `mistake→Ошибка`, `blunder→Зевок`), `classificationTone`; `isMySide(game, color, nickname)` (trim/case-insensitive); `buildPvPreview(mistake, moveIndex)` (`GamePvPreview { steps: SanLineStep[]; keys; step }` from `mistake.fen` + `mistake.pvSan`); `startGameAttempt/solveGameMove/revealGameAttempt/restartGameAttempt`; `gameHistoryLength/gameHistoryPosition`; `gameStatusText(...)`.

- [ ] **Step 1:** Тесты `eval.test.ts` и `games.test.ts` (форматирование, ник, PV-шаги, переходы попытки, wrong/solved/reveal/restart, история 0↔1, подсказка/принятые ходы). FAIL.
- [ ] **Step 2:** Реализовать `eval.ts`, `games.ts`, API-клиент; `npm test` PASS; коммит.

---

### Task 7: Столбик оценки у каждой доски

**Files:**
- Create: `frontend/src/puzzle/useBoardEval.ts`, `frontend/src/components/EvalBar.tsx`
- Modify: `frontend/src/components/Board.tsx`, `frontend/src/styles.css`
- Test: `frontend/src/puzzle/eval.test.ts` (доп. тесты очереди/кэша, если вынесена чистая логика)

**Interfaces:**
- `useBoardEval(fen) -> { value: EvalScore | null; status: 'loading'|'ready'|'unavailable' }`: модульный кэш FEN, не более одного запроса в полёте, актуален только последний FEN, ошибки → `unavailable`.
- `EvalBar({fen, orientation})`: `.eval-bar` слева от `.board-wrap` внутри `.board-column`; `role="img"`, `aria-label`/`title` из `formatEvalDescription`; `data-eval`, `data-white-win`; белая доля снизу для `orientation='white'`, сверху для `'black'`; нейтральный 50/50 при загрузке/недоступности; плавный переход.
- `Board.tsx`: обёртка `<EvalBar fen={fen} orientation={orientation} />` + `.board-wrap` внутри `.board-column`; CSS `.board-column { display:flex; gap:10px; width: calc(var(--board-size) + 32px); }`, `.board-wrap { flex: 0 0 var(--board-size); width: var(--board-size); }`, адаптив ≤1080px.

- [ ] **Step 1:** Тесты чистой логики (если выделить `evalQueue`/format) FAIL → реализовать `useBoardEval.ts`, `EvalBar.tsx`, обёртку Board и CSS; `npm test`, `npm run build`, `npm run lint` PASS.
- [ ] **Step 2:** Визуально/через быстрый Playwright проверить, что `.eval-bar` есть в задачах/дебютах/теории, обновляется после хода и переворота; коммит.

---

### Task 8: Хук тренажёра `useGamesTrainer`

**Files:**
- Create: `frontend/src/puzzle/useGamesTrainer.ts`

**Interfaces:**
- `useGamesTrainer()` → поля для App/Board/Panel: `games`, `engine`, `loading`, `error`, `tab`, `setTab`, `nickname`, `setNickname`, `settings`, `updateSettings`, `importPgn`, `lastImport`, `importing`, `analyzeGame`, `removeGame`, `refresh`, `ensureLoaded`; тренировка: `mistakes`, `mistakesLoading`, `filterGameId`, `activeTask`, `taskIndex`, `completed`, `phase`, `hintOpen`, `toggleHint`, `handleBoardMove`, `restart`, `reveal`, `skipOrNext`, `startOver`, `openTrainingForGame(id)`, `openTrainingAll()`, `preview`, `previewStep`, `activePreviewKey`, `previewPvMove(index)`, `handlePreviewPrev/Next`, `closePreview`, `reviewStep`, `historyTotal`, `viewingHistory`, `handleReviewPrev/Next`, `boardFen`, `boardLastMove`, `boardWrongSquares`, `movableColor`, `orientation`, `transitionToGameTab`/`clearTransient`.
- Polling `GET /api/games` каждые 500 мс, пока есть `queued/analyzing`; ошибки API → `error`; localStorage ключи `trainer.gamesTab`, `trainer.games.nickname`, `trainer.games.settings`.

- [ ] **Step 1:** Реализовать хук; проверить `tsc` (сборка) и затем E2E-сценарий в Task 10; юнит-тесты логики уже в Task 6. Коммит после интеграции UI.

---

### Task 9: UI раздела «Анализ партий» и интеграция в App/Sidebar

**Files:**
- Create: `frontend/src/components/GamesPanel.tsx`
- Modify: `frontend/src/components/Sidebar.tsx`, `frontend/src/App.tsx`, `frontend/src/styles.css`
- Test: существующие E2E + новые проверки (Task 10)

**Interfaces:**
- `Sidebar`: `AppMode` включает `'games'`; кнопка «📊 Анализ партий» активна, «Игра с ботом» disabled.
- `App`: `mode === 'games'` — заголовок «Анализ партий», вкладки `role=tab` «Партии» / «Тренировка ошибок» (как в дебютах), `<GamesPanel trainer={games} />`, board props из `games.*`, `Board` получает `fen/orientation/movableColor/lastMove/wrongSquares/onMove`; клавиатура ←/→: preview варианта → его шаги, иначе история попытки; `useEffect` ensureLoaded при входе в раздел; `handleResetPreferences` сбрасывает настройки игр.
- `GamesPanel`:
  - вкладка «Партии»: настройки (ник, сторона, пороги, время), импорт (файл/textarea/кнопка), сообщение импорта, карточки партий с «вы», статусом/прогрессом, кнопками «Анализировать»/«Переанализировать», «Тренировать ошибки», «Удалить», предупреждение об отсутствии движка;
  - вкладка «Тренировка ошибок»: фильтр партии/«Все партии», пустые состояния, карточка задачи (бейджи, статус, подсказка, `.game-analysis` после ответа, PV через `SolutionLine`), плашка `.game-preview-bar`, `.panel__actions` с `.btn--restart` в wrong, «Пропустить»/«Показать ответ»/«Следующая ошибка»/«Начать заново», `ReviewNav`, экран «Все ошибки пройдены»;
  - стили в духе существующих `.panel`, `.status-card`, `.solution-line`, `.theory-hint`, `.theory-preview-bar`, `.tabs`.

- [ ] **Step 1:** Реализовать компоненты/интеграцию; `npm run build`/`npm run lint`/`npm test` PASS.
- [ ] **Step 2:** Визуальная проверка базовых экранов (список, задача, разбор, ошибка) и отсутствия сдвигов заголовка/вкладок/доски; коммит.

---

### Task 10: E2E и проверка с реальным Stockfish

**Files:**
- Modify: `frontend/scripts/e2e-smoke.mjs`
- Test: `frontend/scripts/e2e-smoke.mjs`

**Interfaces/сценарий:**
- Скачанный `data/stockfish/stockfish.exe` доступен бэкенду; перед E2E перезапустить Vite `--force` при необходимости.
- В E2E добавить сценарий «Анализ партий»: открыть раздел, ввести ник, импортировать короткий PGN с явным зевком (уникальный Event/дата), проверить «вы» у своей стороны, прогресс, «Готово», тренировку: подсказка-идея, неверный ход (крестик/подсветка/«↻ Перезапустить задачу»/статус/перезапуск), стрелки истории ‹/› и ←/→, верный ход из API (accepted) → разбор, клик по ходу варианта → плашка/стрелки/возврат, «Показать ответ» и переход к экрану «Все ошибки пройдены»/«Начать заново» (если ошибок >1, проверить переход), удалить тестовую партию в конце; проверить `.eval-bar` в задачах/дебютах/теории/анализе и `data-white-win` после хода.
- Старые проверки не ломаются (layout-стабильность и т.д.); при необходимости поправить селекторы/ожидания из-за столбика оценки.

- [ ] **Step 1:** Обновить E2E, прогнать `npm run e2e` до зелёного; проверить скриншоты 1600×1000 (список партий, тренировка, разбор, ошибка, столбик оценки в тактике/теории).
- [ ] **Step 2:** Коммит.

---

### Task 11: Документация и финальная проверка

**Files:**
- Modify: `README.md`, `docs/superpowers/specs/2026-12-24-chess-trainer-stage1-design.md` (краткая отсылка/дополнение), при необходимости `docs/superpowers/specs/2026-12-25-chess-trainer-stage2-design.md` (статус, если нужно).

- [ ] **Step 1:** Обновить README: возможности этапа 2, установка Stockfish (`scripts/download_stockfish.py`, `STOCKFISH_PATH`), «Анализ партий», API, данные (`games.sqlite`, `data/stockfish`), команды тестов/E2E, актуальные числа тестов.
- [ ] **Step 2:** Финальный прогон: backend `pytest -q` (все), frontend `npm test`, `npm run build`, `npm run lint`, `npm run e2e`; проверить `git status` (нет временных файлов, движок и БД не в git), закоммитить и запушить в `main`.
