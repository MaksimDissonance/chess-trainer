# Адаптивная выдача задач, рейтинг и время — план реализации

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans (native, без субагентов) или superpowers:subagent-driven-development. Шаги отмечены `- [ ]`.

**Goal:** Glicko-2-рейтинг тренажёра, учёт времени решения и адаптивный подбор тактических и дебютных задач с хранением профиля в `data/profile.sqlite`.

**Architecture:** новый backend-модуль профиля (SQLite + Glicko-2 + adaptive-выбор) и API `/api/profile*` + параметр `adaptive` у `/api/puzzles/next` и `/api/openings/next`; на frontend — хук профиля, таймер решения во всех тренажёрах, переключатель адаптивной выдачи и карточка рейтинга/времени в настройках.

**Tech Stack:** Python 3 / FastAPI / SQLite / pytest; React + TypeScript + Vite / Vitest / Playwright E2E.

**Spec:** `docs/superpowers/specs/2026-12-26-adaptive-tasks-design.md`

## Global Constraints

- Весь UI — на русском; тёмная тема; без CDN; данные в `data/` и в git не попадают.
- Ручной режим (приём + диапазон рейтинга) и все существующие сценарии/тексты не ломаются.
- Игры пользователя в `data/games.sqlite` не трогать; E2E-очистка удаляет только `Event LIKE 'E2E %'`.
- Существующие инварианты: ошибка остаётся на доске, ← перезапускает в состоянии ошибки, столбик оценки у доски, продолжение варианта, кликабельные ходы.
- Тесты backend — `cd backend; ..\.venv\Scripts\python -m pytest -q`; frontend — `cd frontend; npm test`, `npm run build`, `npm run lint`, `npm run e2e`.
- Профиль по умолчанию: `data/profile.sqlite`, переопределение `CHESS_TRAINER_PROFILE_DB`.

## Review Focus

- Попытка записывается ровно один раз на задачу (решение/ошибка+решение/показ решения; перезапуск и просмотр истории не создают вторую попытку).
- Таймер не сбрасывается при перезапуске задачи, но сбрасывается на новой задаче/новой линии/новом дебюте.
- Адаптивная выдача не возвращает уже встречавшуюся задачу, пока есть альтернативы, и уважает `exclude`; при пустом окне вокруг цели не падает 404, а расширяет поиск.
- Смена рейтинга chess.com обновляет только категории без попыток.
- Ошибка сети при `POST /api/profile/attempt` не ломает решение задачи.
- Сброс статистики обнуляет рейтинги/попытки, но сохраняет введённый рейтинг chess.com.

---

### Task 1: Glicko-2 и оценка результата

**Files:**
- Create: `backend/app/glicko.py`
- Test: `backend/tests/test_glicko.py`

**Interfaces:**
- Produces: `GlickoRating(rating: float, rd: float, volatility: float)`, `INITIAL_RD = 350.0`, `MIN_RD = 30.0`, `INITIAL_VOLATILITY = 0.06`, `update_rating(state, opponent_rating, score, opponent_rd=80.0) -> GlickoRating`, `performance_score(result: str, duration_ms: int) -> float`, `time_target_shift(avg_ms: float | None) -> int`.

- [ ] Тесты: равный рейтинг, `score=1` → рейтинг растёт, `score=0` → падает; RD уменьшается; `score=0.5` при рейтинге выше рейтинга задачи → рейтинг падает; `score=1` на задаче на 400 выше → рост больше, чем на равной; `performance_score('clean', 10000)==1.0`, `('clean', 90000)==0.7`, `('clean', 200000)==0.7`, `('mistakes', 30000)==0.5`, `('mistakes', 120000)==0.35`, `('mistakes', 200000)==0.35`, `('revealed', 5000)==0.0`; `time_target_shift(10000)==50`, `(30000)==0`, `(90000)==-50`, `(None)==0`.
- [ ] Реализовать `glicko.py` (алгоритм Glickman, итерация волатильности до `1e-6`, `tau=0.5`) и `performance_score`, `time_target_shift`; прогнать тесты и закоммитить.

### Task 2: Профиль в SQLite и сервис

**Files:**
- Create: `backend/app/profile_db.py`, `backend/app/profile_service.py`
- Modify: `backend/app/schemas.py`
- Test: `backend/tests/test_profile.py`

**Interfaces:**
- Produces:
  - `profile_db.py`: `default_profile_db_path() -> Path`, `connect_profile(path: Path) -> sqlite3.Connection` (создаёт файл и таблицы `settings`, `ratings`, `attempts`).
  - `profile_service.py`: `CATEGORY_KEYS`, `get_profile(con) -> ProfileOut`, `set_chess_com_rating(con, rating: int) -> ProfileOut`, `record_attempt(con, data: AttemptIn) -> AttemptResultOut`, `reset_profile(con) -> ProfileOut`, `load_rating_states(con) -> dict[str, GlickoRating]`, `recent_avg_duration_ms(con, kind: str, motif: str | None = None) -> float | None`, `attempted_puzzle_ids(con, kind: str) -> set[str]`.
  - Схемы: `ProfileCategoryOut(key, title, rated, rating, rd, attempts, solved, avg_time_ms, last_duration_ms)`, `ProfileOut(chess_com_rating, total_attempts, categories)`, `ProfileSettingsIn(chess_com_rating: int)`, `AttemptIn(kind, result, duration_ms, puzzle_id=None, puzzle_rating=None, motif=None, opening_id=None)`, `AttemptResultOut(profile, score)`.
- [ ] Тесты: дефолтный профиль (1200, категории tactics/openings/10 приёмов/theory/game_mistakes, attempts 0); `PUT` рейтинга обновляет пустые категории, после попытки категория не меняется; запись tactics-попытки обновляет `tactics` и `tactics:fork`, `openings` — только `openings`; повторный `POST` не создаёт дублей случайно (каждая запись = попытка); `reset` обнуляет попытки/рейтинги и сохраняет chess.com рейтинг; валидация kind/result/duration/puzzle_rating/motif → 422; теория/ошибки партий пишутся без рейтинга; `avgTimeMs` считается по решенным (clean/mistakes), а не revealed; `lastDurationMs` — по последней; `attempted_puzzle_ids` возвращает id.
- [ ] Реализовать `profile_db.py`, `profile_service.py`, схемы; прогнать тесты и закоммитить.

### Task 3: API профиля и адаптивная выдача

**Files:**
- Create: `backend/app/adaptive.py`
- Modify: `backend/app/puzzle_service.py`, `backend/app/main.py`
- Test: `backend/tests/test_adaptive_api.py`

**Interfaces:**
- Produces:
  - `puzzle_service.py`: `pick_puzzle_near_rating(con, motif, target, exclude, rng=None, sigma=80.0) -> sqlite3.Row | None`, `pick_opening_puzzle_near_rating(con, opening_id, situation_id, target, exclude, rng=None, sigma=80.0) -> sqlite3.Row | None`.
  - `adaptive.py`: `motif_weights(states, attempts_by_cat) -> dict[str, float]`, `choose_adaptive_tactics(db_con, profile_con, motif, exclude, rng=None) -> tuple[sqlite3.Row, str, int]`, `choose_adaptive_opening(db_con, profile_con, opening_id, situation_id, exclude, rng=None) -> tuple[sqlite3.Row, int]`.
  - `main.py`: `create_app(..., profile_db_path: Path | None = None)`; маршруты `GET/PUT /api/profile`, `POST /api/profile/attempt`, `POST /api/profile/reset`; `adaptive: bool = False` у `/api/puzzles/next` и `/api/openings/next`.
- [ ] Тесты API: `GET /api/profile`; `PUT /api/profile` (422 вне 100…3500); `POST /api/profile/attempt` меняет рейтинг и возвращает профиль; `POST /api/profile/reset`; `GET /api/puzzles/next?adaptive=1` возвращает валидную задачу; при chess.com 3200 задача заметно выше, чем при 500 (по выборке из нескольких запросов); `motif=fork` + adaptive → тема fork; `exclude` и уже попытанные id не возвращаются, пока есть альтернативы; `adaptive=1` на дебютных задачах; `adaptive=false` не меняет старую выдачу.
- [ ] Реализовать `adaptive.py`, доработать `puzzle_service.py` и `main.py`; прогнать все backend-тесты и закоммитить.

### Task 4: Frontend API и хук профиля

**Files:**
- Modify: `frontend/src/api.ts`
- Create: `frontend/src/puzzle/useProfile.ts`, `frontend/src/puzzle/useSolveTimer.ts`, `frontend/src/puzzle/time.ts`, `frontend/src/puzzle/useProfile.test.ts` (или `time.test.ts`)
- Test: `frontend/src/puzzle/time.test.ts`

**Interfaces:**
- Produces:
  - `api.ts`: типы `ProfileCategory`, `Profile`, `AttemptInput`, `AttemptResult`; `fetchProfile()`, `updateChessComRating(rating)`, `postAttempt(input)`, `resetProfileApi()`; `fetchNextPuzzle`/`fetchNextOpeningPuzzle` принимают `adaptive?: boolean`, у дебютной `minRating/maxRating` опциональны.
  - `useProfile(): { profile, error, recordAttempt, saveChessComRating, resetProfile }`.
  - `useSolveTimer(): { elapsedMs, running, start, stop, reset }`.
  - `time.ts`: `formatSolveTime(ms): string` (`0:07`, `1:23`).
- [ ] Тесты `time.test.ts` для `formatSolveTime`; затем реализация API/хука/таймера; `npm test`, сборка, коммит.

### Task 5: Тактика и дебютные задачи — таймер, попытки, адаптив

**Files:**
- Modify: `frontend/src/puzzle/usePuzzleRunner.ts`, `frontend/src/App.tsx`, `frontend/src/components/PuzzlePanel.tsx`, `frontend/src/components/OpeningsPanel.tsx`, `frontend/src/components/SettingsPanel.tsx`, `frontend/src/styles.css`

**Interfaces:**
- Consumes: `useProfile`, `useSolveTimer`, `formatSolveTime`, `AttemptInput`.
- Produces: `usePuzzleRunner(storageKey: string, reportAttempt: (input: AttemptInput) => void, kind: 'tactics' | 'opening')` возвращает `elapsedMs: number`; в `App` состояние `adaptive` (localStorage `trainer.adaptive`, по умолчанию включено), передаётся в `PuzzlePanel`/`OpeningsPanel`/`SettingsPanel`; `onAdaptive` в панелях; при адаптиве запросы идут с `adaptive: true` без диапазона; в настройках карточка «Рейтинг и время» (поле «Рейтинг на chess.com», кнопка «Сохранить рейтинг», таблица категорий), сброс статистики вызывает `resetProfile`.
- [ ] Реализовать: таймер и запись попыток в `usePuzzleRunner` (clean/mistakes/revealed, один раз на задачу, рестарт не сбрасывает таймер); адаптивные fetchers в `App`; переключатели/бейджи/таймер в панелях; настройки; стили; `npm test`, `npm run build`, `npm run lint`, коммит.

### Task 6: Теория и тренировка ошибок — таймер и попытки

**Files:**
- Modify: `frontend/src/puzzle/useTheoryTrainer.ts`, `frontend/src/puzzle/useGamesTrainer.ts`, `frontend/src/components/TheoryPanel.tsx`, `frontend/src/components/GamesPanel.tsx`

**Interfaces:**
- Consumes: `useSolveTimer`, `formatSolveTime`, `reportAttempt`.
- Produces: `useTheoryTrainer(reportAttempt)` и `useGamesTrainer(reportAttempt)` возвращают `elapsedMs`; попытки `kind: 'theory' | 'game_mistakes'` с результатом clean/mistakes (теория) и clean/mistakes/revealed (ошибки партий); бейдж `⏱ m:ss` в панелях.
- [ ] Реализовать эффекты жизненного цикла попыток/таймера, бейджи, `npm test`, `npm run build`, `npm run lint`, коммит.

### Task 7: E2E, документация, проверка и пуш

**Files:**
- Modify: `frontend/scripts/e2e-smoke.mjs`, `README.md`, `docs/superpowers/specs/2026-12-24-chess-trainer-stage1-design.md`
- [ ] Обновить E2E: первый экран работает с адаптивом; выключить адаптив переключателем перед проверками ручного диапазона; отдельный блок про адаптив/рейтинг/таймер/настройки (рейтинг chess.com меняет бейдж, решаемая задача даёт таймер и рейтинг, сброс статистики обнуляет рейтинг и сохраняет chess.com рейтинг); запускать E2E с backend на отдельной `CHESS_TRAINER_PROFILE_DB`, чтобы не портить профиль пользователя.
- [ ] Обновить README и appendix §28 в stage1-спеке; прогнать backend pytest, frontend test/build/lint, полный E2E; закоммитить и запушить в `main`.
