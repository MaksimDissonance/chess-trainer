# Шахматный тренажёр, этап 1 — план реализации

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Локальное веб-приложение «Шахматный тренажёр»: доска в стиле chess.com (клик + перетаскивание, превращение пешки), задачи из базы Lichess, 10 тактических приёмов, 3 уровня сложности, реакция на ходы и ошибки, показ решения, счётчики сессии.

**Architecture:** `backend/` — FastAPI + SQLite (`data/puzzles.sqlite`, строится импортом из `data/lichess_db_puzzle.csv.zst`), отдаёт метаданные и случайную задачу по (приём, сложность). `frontend/` — React 19 + Vite 8 + TypeScript, доска на `chessground` (Lichess), правила на `chess.js`; чистая логика задачи в `src/puzzle/session.ts` под Vitest. В dev-режиме Vite проксирует `/api` на `127.0.0.1:8000`.

**Tech Stack:** Python 3.11, FastAPI 0.168.4, uvicorn 0.58.0, python-chess 1.999, zstandard 0.26.0, pytest 9.2.0, httpx 0.29.0; React 19.3, Vite 8.4.6, TypeScript 7.1, chessground 9.2.1, chess.js 1.4.0, Vitest 5.1.2.

**Spec:** `docs/superpowers/specs/2026-12-24-chess-trainer-stage1-design.md`

## Global Constraints

- Интерфейс и сообщения об ошибках — на русском; комментарии в коде — на русском или английском, единообразно внутри файла.
- 10 приёмов строго в порядке: `fork` (Вилка), `pin` (Связка), `discoveredAttack` (Вскрытое нападение), `deflection` (Отвлечение), `attraction` (Завлечение), `hangingPiece` (Незащищённая фигура), `backRankMate` (Мат на последней горизонтали), `skewer` (Сквозной удар), `discoveredCheck` (Вскрытый шах), `trappedPiece` (Ловушка для фигуры).
- Сложности: `easy` «Лёгкая» 600–1299, `medium` «Средняя» 1300–1899, `hard` «Сложная» 1900–3299 (рейтинг Lichess, включительно).
- Фильтры тренировочных задач: `Popularity >= 80`, `NbPlays >= 20`, есть тема из `{advantage, crushing, mate}`, есть хотя бы один из 10 приёмов, рейтинг в одном из трёх диапазонов.
- `data/*.zst`, `data/*.sqlite`, `.venv/`, `node_modules/` не коммитятся.
- Никаких CDN и внешних шрифтов/картинок: доска, фигуры (cburnett из `chessground`), SVG-подложка — локально.
- Окружение уже готово: `.venv` в корне с зависимостями, `frontend/node_modules` установлен (react, vite, chessground 9.2.1, chess.js 1.4.0, vitest 5.1.2), `data/lichess_db_puzzle.csv.zst` скачан (311 МБ, 6 217 718 задач).
- Команды: backend-тесты — `cd backend; ..\.venv\Scripts\python -m pytest -q`; frontend-тесты — `cd frontend; npm test`; сборка — `cd frontend; npm run build`.

## Review Focus

- Крошечная выборка и `exclude`: сервер не должен застревать в 404/повторах — тесты Task 3 (`exclude` обоих id из 2 задач → 200; пустая выборка → 404).
- Битые строки CSV (не то число колонок, нечисловой рейтинг): импорт не падает, строка пропускается и считается в `bad_rows` — тест Task 2.
- Превращение пешки: выбор фигуры должен сравниваться с UCI-решением (`g7g8q`), неверная фигура — ошибка, после неё можно выбрать верную — тесты Task 5.
- Неверный ход не сдвигает позицию и решение, повторные ошибки копят счётчик и не портят `solutionSan` — тест Task 5.
- Альтернативный мат в `mateIn1`: засчитывается, в `solutionSan` только фактический мат игрока — тест Task 5.
- Импорт идемпотентен (повторный запуск даёт те же таблицы без дублей) — тест Task 2.

---

### Task 1: Скелет backend, конфиг, `/api/health` и `/api/meta`

**Files:**
- Create: `backend/requirements.txt`, `backend/pytest.ini`, `backend/app/__init__.py`, `backend/app/config.py`, `backend/app/schemas.py`, `backend/app/main.py`
- Test: `backend/tests/test_api_meta.py`

**Interfaces:**
- Produces:
  - `app.config`: `Motif(id, title, description)`, `Difficulty(id, title, min_rating, max_rating)`, `MOTIFS: list[Motif]`, `DIFFICULTIES: list[Difficulty]`, `MOTIF_IDS: tuple[str, ...]`, `ANY_MOTIF = "any"`, `WINNING_THEMES: frozenset[str]`, `MIN_POPULARITY = 80`, `MIN_PLAYS = 20`.
  - `app.schemas`: `MotifOut`, `AnyMotifOut(id, title)`, `DifficultyOut(id, title, min, max)`, `MetaOut(motifs, difficulties, any_motif)` (camelCase-алиасы: `anyMotif`), `HealthOut(status)`.
  - `app.main.create_app(db_path: Path | None = None) -> FastAPI`, модульная переменная `app = create_app()`.
- `backend/pytest.ini`: `[pytest]\npythonpath = .\ntestpaths = tests\n`
- `backend/requirements.txt`: `fastapi==0.168.4`, `uvicorn==0.58.0`, `python-chess==1.999`, `zstandard==0.26.0`, `pytest==9.2.0`, `httpx==0.29.0`.
- Pydantic-модели ответов — с `model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)` (`from pydantic.alias_generators import to_camel`), чтобы JSON был camelCase (`anyMotif`, позже `motifTitle`, `sideToMove`, `gameUrl`).

- [ ] **Step 1: Написать падающий тест** `backend/tests/test_api_meta.py`: `TestClient(create_app()).get("/api/health")` → 200, `{"status": "ok"}`; `GET /api/meta` → 200; `[m["id"] for m in motifs]` равен списку 10 приёмов в порядке Global Constraints; у каждого непустые `title`, `description`; `difficulties` = `[{"id":"easy","title":"Лёгкая","min":600,"max":1299}, {"id":"medium","title":"Средняя","min":1300,"max":1899}, {"id":"hard","title":"Сложная","min":1900,"max":3299}]`; `anyMotif == {"id": "any", "title": "Все приёмы"}`.
- [ ] **Step 2: Запустить тест — падает** (`ModuleNotFoundError` / 404).
- [ ] **Step 3: Реализовать** `config.py` (данные из Global Constraints + короткие описания приёмов по-русски в 1 предложение), `schemas.py`, `main.py` (`/api/health`, `/api/meta`; `db_path` пока просто сохраняется в `app.state.db_path = db_path or default_db_path()` — саму `default_db_path` можно определить здесь и переиспользовать в Task 3).
- [ ] **Step 4: Запустить тест — PASS.**
- [ ] **Step 5: Commit:** `git add backend; git commit -m "feat(backend): скелет FastAPI, конфиг приёмов и /api/meta"`

---

### Task 2: Импортёр базы Lichess → SQLite

**Files:**
- Create: `backend/app/importer.py`, `scripts/import_puzzles.py`
- Test: `backend/tests/test_importer.py`

**Interfaces:**
- Produces:
  - `app.importer.ImportStats(total_rows: int, bad_rows: int, eligible: int, motif_rows: int)`
  - `app.importer.import_puzzles(zst_path: Path, db_path: Path) -> ImportStats`
  - `app.importer.HEADER = ["PuzzleId","FEN","Moves","Rating","RatingDeviation","Popularity","NbPlays","Themes","GameUrl","OpeningTags","DailyDate"]`
  - `scripts/import_puzzles.py`: `main(argv: list[str] | None = None) -> int`, argparse `--zst` (по умолчанию `<repo>/data/lichess_db_puzzle.csv.zst`), `--db` (по умолчанию `<repo>/data/puzzles.sqlite`); добавляет `<repo>/backend` в `sys.path`, вызывает `import_puzzles`, печатает статистику.
- Схема БД:
  - `puzzles(id TEXT PRIMARY KEY, fen TEXT NOT NULL, moves TEXT NOT NULL, rating INTEGER NOT NULL, rd INTEGER, popularity INTEGER NOT NULL, nb_plays INTEGER NOT NULL, themes TEXT NOT NULL, game_url TEXT, opening_tags TEXT) WITHOUT ROWID`
  - `training(motif TEXT NOT NULL, difficulty TEXT NOT NULL, seq INTEGER NOT NULL, puzzle_id TEXT NOT NULL, PRIMARY KEY(motif, difficulty, seq)) WITHOUT ROWID`
  - `training_counts(motif TEXT NOT NULL, difficulty TEXT NOT NULL, n INTEGER NOT NULL, PRIMARY KEY(motif, difficulty)) WITHOUT ROWID`
- Алгоритм: потоково читать `.zst` через `zstandard.ZstdDecompressor().stream_reader(f, read_across_frames=True)` + `io.TextIOWrapper(..., encoding="utf-8", newline="")` + `csv.reader`; первая строка должна совпасть с `HEADER` (иначе `ValueError`). Строка с `len(row) != 11` или нечисловыми `Rating/Popularity/NbPlays` → `bad_rows += 1`, пропустить. Для подходящей задачи (`total_rows += 1`): определить `difficulty` по `rating` (первый диапазон, куда попал; вне диапазонов — не подходит), проверить `popularity >= MIN_POPULARITY`, `nb_plays >= MIN_PLAYS`, `themes ∩ WINNING_THEMES ≠ ∅`, `found = [m for m in MOTIF_IDS if m in themes]` непуст; если подходит (`eligible += 1`): вставить в `puzzles`; для каждого `m in found + [ANY_MOTIF]` вставить в `training` строку `(m, difficulty, seq, puzzle_id)` где `seq` — текущий счётчик для пары `(m, difficulty)` (начинается с 0, увеличивается на 1), `motif_rows += 1`. В конце записать `training_counts`. Батчевые `executemany` каждые 20 000 строк, одна транзакция; `PRAGMA journal_mode=OFF; synchronous=OFF;`; писать во временный файл `<db>.tmp`, затем `os.replace(tmp, db_path)`. `themes` и `moves` хранить через пробел; `rd` — из `RatingDeviation`.
- [ ] **Step 1: Написать падающий тест** `test_importer.py`: вспомогательная функция `write_zst(path, rows)` (csv.writer + `zstandard.ZstdCompressor().stream_writer`). Набор строк (легальность ходов не требуется импортёру, но FEN/ходы возьми осмысленные):
  - A: `id=A`, themes `advantage fork`, rating 1000, pop 90, plays 100 → easy; fork, any.
  - B: `B`, `crushing pin`, 1500, 85, 50 → medium; pin, any.
  - C: `C`, `mate mateIn2 fork pin`, 2000, 80, 20 → hard; fork, pin, any.
  - D: `D`, `advantage fork`, 1000, 79, 100 → исключена (популярность).
  - E: `E`, `advantage fork`, 1000, 90, 19 → исключена (попытки).
  - F: `F`, `endgame short`, 1000, 90, 100 → исключена (нет выигрышной темы/приёма).
  - G: `G`, `advantage fork`, 450, 90, 100 → исключена (рейтинг вне диапазонов).
  - H: `H`, `mate mateIn1`, 1000, 90, 100 → исключена (нет приёма из 10).
  - I (битая): 5 колонок → `bad_rows`.
  Ожидания: `ImportStats(total_rows=8, bad_rows=1, eligible=3, motif_rows=6)`; в `puzzles` ровно A, B, C; `training_counts`: `(fork,easy)=1, (pin,medium)=1, (fork,hard)=1, (pin,hard)=1, (any,easy)=1, (any,medium)=1, (any,hard)=1` и нет других пар; `training` для `(fork,hard)` → seq 0 = C; повторный вызов `import_puzzles` с тем же `db_path` даёт ту же статистику и те же числа строк (идемпотентность).
- [ ] **Step 2: Запустить — падает.**
- [ ] **Step 3: Реализовать** `importer.py` и `scripts/import_puzzles.py`.
- [ ] **Step 4: Запустить — PASS.**
- [ ] **Step 5: Commit:** `git add backend scripts; git commit -m "feat: импортёр задач Lichess в SQLite и CLI-скрипт"`

---

### Task 3: Выборка задач и `GET /api/puzzles/next`

**Files:**
- Create: `backend/app/db.py`, `backend/app/puzzle_service.py`, `backend/tests/fixtures/sample_puzzles.json`, `backend/tests/test_puzzles_api.py`
- Modify: `backend/app/schemas.py` (добавить `PuzzleOut`), `backend/app/main.py` (эндпоинт)
- Test: `backend/tests/test_puzzles_api.py`, `backend/tests/conftest.py`

**Interfaces:**
- Produces:
  - `app.db.default_db_path() -> Path` (`$CHESS_TRAINER_DB` или `<repo>/data/puzzles.sqlite`), `app.db.PuzzleDBError(RuntimeError)`, `app.db.connect(db_path: Path) -> sqlite3.Connection` (read-only, `row_factory=sqlite3.Row`, нет файла → `PuzzleDBError` с русским текстом «База задач не найдена: … Запустите: python scripts/import_puzzles.py»).
  - `app.schemas.PuzzleOut(id, fen, moves: list[str], rating: int, themes: list[str], motif: str | None, motif_title: str, difficulty: str, side_to_move: str, game_url: str | None)` → JSON `id, fen, moves, rating, themes, motif, motifTitle, difficulty, sideToMove, gameUrl`.
  - `app.puzzle_service.count_puzzles(con, motif, difficulty) -> int`, `app.puzzle_service.pick_puzzle(con, motif, difficulty, exclude: set[str], rng: random.Random | None = None) -> sqlite3.Row | None` (до 5 попыток мимо `exclude`, затем случайная без учёта `exclude`; `None` только если `n == 0`), `app.puzzle_service.build_puzzle(row, requested_motif: str, difficulty: str) -> PuzzleOut` (python-chess: `chess.Board(row["fen"])`, `board.push(chess.Move.from_uci(uci[0]))`, `fen = board.fen()`, `moves = uci[1:]`, `side_to_move = "white" if board.turn == chess.WHITE else "black"`; `motif` = `requested_motif`, либо для `any` первый из `MOTIF_IDS`, встретившийся в `themes`; `motif_title` — `title` приёма или «Тактика», если `motif is None`).
  - `create_app(db_path=None)`: эндпоинт `GET /api/puzzles/next` с query-параметрами `motif="any"`, `difficulty="easy"`, `exclude=""` (id через запятую). Валидация: `motif` ∈ `MOTIF_IDS ∪ {ANY_MOTIF}`, `difficulty` ∈ id сложностей, `len(exclude_ids) <= 20`, иначе 422 (`HTTPException(422, detail)` по-русски). Нет БД → 503 с текстом из `PuzzleDBError`. Пустая выборка → 404 «Нет задач для выбранных параметров». Обе ошибки — `{"detail": "..."}`.
- `backend/tests/fixtures/sample_puzzles.json`: 66 реальных задач из `data/lichess_db_puzzle.csv.zst` — по 2 на каждую из 33 пар «приём × сложность» (приём из `training`-логики, подходят по фильтрам). Формат: JSON-массив объектов `{"id","fen","moves","rating","rd","popularity","nb_plays","themes","game_url","opening_tags"}`. Сгенерировать одноразовым скриптом при выполнении (потоково пройти `.zst`, для каждой пары взять первые 2 подходящие задачи), сохранить в репозиторий. `conftest.py`: фикстура `sample_db(tmp_path_factory)` собирает `.zst` из этого JSON через `csv.writer` (колонки в порядке `HEADER`, `moves`/`themes` через пробел, `rd` из `rd`, `popularity`, `nb_plays`, `opening_tags` или пусто, `daily_date` пусто) и вызывает `import_puzzles`, возвращает `Path` к SQLite; фикстура `client(sample_db)` → `TestClient(create_app(sample_db))`.
- [ ] **Step 1: Сгенерировать** `sample_puzzles.json` (2 задачи на каждую пару из 33; проверить, что файл непустой, 66 элементов) и написать `conftest.py`.
- [ ] **Step 2: Написать падающие тесты** `test_puzzles_api.py`:
  - параметризованно по всем 33 парам: 200; `rating` в диапазоне сложности; `motif` в `themes`; для `motif != "any"` поле `motif == motif`; `sideToMove == "white"` при ходе белых в `fen`; `fen` — валидный FEN, ход в нём — цвет игрока; `chess.Board(fen)` + последовательное применение `moves` легально; `len(moves) >= 1`, чётная длина; первый ход не является матом (для не-`mateIn1`); `themes` содержит одну из `{advantage, crushing, mate}`.
  - для каждой пары из 2 задач: 20 вызовов дают оба id; `exclude=<первый id>` (10 вызовов) никогда не возвращает первый id; `exclude=<оба id>` → 200 и id из этих двух.
  - `motif=unknown` → 422; `difficulty=insane` → 422; `exclude` из 21 id → 422.
  - клиент с БД без задач (собрать БД из одного JSON-объекта с easy-задачей и запросить `hard`) → 404; клиент с `create_app(tmp_path / "missing.sqlite")` → 503, `detail` содержит имя файла.
  - `GET /api/health` при отсутствующей БД всё ещё 200.
- [ ] **Step 3: Запустить — падают.**
- [ ] **Step 4: Реализовать** `db.py`, `puzzle_service.py`, `PuzzleOut`, эндпоинт.
- [ ] **Step 5: Запустить — PASS.**
- [ ] **Step 6: Commit:** `git add backend; git commit -m "feat(backend): выборка случайных задач и /api/puzzles/next"`

---

### Task 4: Импорт реальной базы и smoke-тест на ней

**Files:**
- Create: `backend/tests/test_real_db.py`
- Run: `scripts/import_puzzles.py` → `data/puzzles.sqlite`

**Interfaces:**
- `test_real_db.py`: `@pytest.mark.skipif(not default_db_path().exists(), reason="нет data/puzzles.sqlite")`; один тест на все 33 пары + `any`: через `TestClient(create_app())` запросить задачу, проверить инварианты из Task 3 (рейтинг в диапазоне, приём в темах, ходы легальны, фильтры popularity/plays, `fen` после первого хода соперника).
- [ ] **Step 1: Написать** `test_real_db.py`. **Step 2:** запустить — skip (файла ещё нет). **Step 3:** выполнить `.\.venv\Scripts\python scripts\import_puzzles.py` из корня; ожидается `eligible == 1852483` (или близкое к этому число, если база обновилась), `data/puzzles.sqlite` существует. **Step 4:** `cd backend; ..\.venv\Scripts\python -m pytest -q` — все тесты, включая `test_real_db.py`, PASS. **Step 5:** Commit `test(backend): smoke-тест на реальной базе задач`.

---

### Task 5: Чистая логика задачи `frontend/src/puzzle/session.ts` (Vitest)

**Files:**
- Create: `frontend/src/puzzle/session.ts`, `frontend/src/puzzle/session.test.ts`, `frontend/src/puzzle/testPuzzles.ts`
- Modify: `frontend/package.json` (скрипт `"test": "vitest run"`, имя `"chess-trainer-frontend"`, версия `0.1.0`), `frontend/vite.config.ts` (при необходимости — совместимость с vitest; тесты в node-окружении, `/// <reference types="vitest/config" />` не нужен, если `vitest run` и так работает).

**Interfaces:**
- `export type Phase = 'player' | 'opponent' | 'wrong' | 'solved' | 'revealed'`
- `export interface UiMove { from: string; to: string; promotion?: 'q' | 'r' | 'b' | 'n' }`
- `export interface SessionState { puzzle: Puzzle; fen: string; phase: Phase; step: number; lastMove: [string, string] | null; mistakes: number; wrongSquares: [string, string] | null; solutionSan: string[]; playerColor: 'white' | 'black' }`
- `export type MoveResult = { kind: 'illegal'; state: SessionState } | { kind: 'wrong'; state: SessionState } | { kind: 'correct'; state: SessionState } | { kind: 'solved'; state: SessionState }`
- `export function startSession(puzzle: Puzzle): SessionState`
- `export function applyPlayerMove(state: SessionState, move: UiMove): MoveResult` — precondition: `state.phase === 'player'`; при другой фазе возвращает `{kind: 'illegal', state}`.
- `export function finishWrong(state: SessionState): SessionState` — только если `phase === 'wrong'`: `phase = 'player'`, `wrongSquares = null`.
- `export function applyOpponentReply(state: SessionState): SessionState` — только если `phase === 'opponent'`: применить `puzzle.moves[state.step]` (это индекс ответа соперника), `step + 1`, `phase = 'player'`, `lastMove` = ход соперника, `solutionSan` += SAN.
- `export interface RevealFrame { fen: string; lastMove: [string, string] }`
- `export function revealSolution(state: SessionState): { state: SessionState; frames: RevealFrame[] }` — если `phase` уже `'solved'` или `'revealed'`, вернуть `{state, frames: []}`. Иначе проиграть `puzzle.moves.slice(state.step)` на копии `Chess(state.fen)`, собрать `frames` (по одному после каждого хода) и финальное состояние: `phase = 'revealed'`, `step = puzzle.moves.length`, `fen` = финальный FEN, `lastMove` = последний ход (или прежний, если ходов не осталось), `solutionSan` = прежние SAN + SAN оставшихся ходов, `wrongSquares = null`.
- Правила `applyPlayerMove` (см. спеку, раздел 6): `new Chess(state.fen).move({from, to, ...(promotion ? {promotion} : {})})`; исключение → `illegal`. UCI хода = `from + to + (move.promotion ?? '')`. Совпал с `puzzle.moves[step]` → correct: `fen = chess.fen()`, `lastMove = [from, to]`, `solutionSan + [move.san]`. Если `step + 1 >= puzzle.moves.length` → `solved` (`step + 1`), иначе `phase = 'opponent'`, `step + 1`. Не совпал, но `chess.isCheckmate() && puzzle.themes.includes('mateIn1')` → `solved` с `solutionSan + [move.san]`, `fen = chess.fen()`, `lastMove` (step не меняем). Иначе → `wrong`: `mistakes + 1`, `wrongSquares = [from, to]`, остальные поля без изменений (включая `fen`).
- `testPuzzles.ts`: `makePuzzle(partial: Partial<Puzzle>): Puzzle` и готовые:
  - `comboPuzzle` (реальная задача `00008`): `fen` = FEN после `f2g3` (`r6k/pp2r2p/4Rp1Q/3p4/8/1N1P2R1/PqP2bPP/7K b - - 0 24` с применённым `f2g3` — получить через `new Chess(base).move({from:'f2',to:'g3'})` и зафиксировать строкой в тесте), `moves: ['e6e7','b2b1','b3c1','b1c1','h6c1']`, `themes` как в базе (`crushing hangingPiece long middlegame`), `sideToMove: 'white'`, `motif: 'hangingPiece'`, `rating: 1866`. SAN-ожидания сверить с `chess.js` при написании теста (ожидаемо: `Re7`, `Qb1+`, `Nc1`, `Qxc1+`, `Qxc1#` / `Qh6xc1` — взять фактические).
  - `altMatePuzzle`: `fen: '7k/6pp/8/8/8/8/6PP/RR4K1 w - - 0 1'`, `moves: ['a1a8']`, `themes: ['mate','mateIn1','backRankMate','short']`, `motif: 'backRankMate'`, `sideToMove: 'white'`. (Мат также `b1b8`.)
  - `promoPuzzle`: `fen: '7k/5KP1/8/8/8/8/8/8 w - - 0 1'`, `moves: ['g7g8q']`, `themes: ['mate','mateIn1','promotion','short']`, `sideToMove: 'white'`, `motif: 'hangingPiece'`.
- [ ] **Step 1: Написать тесты** `session.test.ts` (падающие — модуля нет): старт; нелегальный ход `a1a8` в `comboPuzzle` → `illegal`; неверный `d3d4` → `wrong`, `mistakes 1`, `fen` не изменился, `wrongSquares ['d3','d4']`, `solutionSan []`; `finishWrong` → `player`, `wrongSquares null`, `mistakes 1`; затем верная цепочка из 5 ходов с `applyOpponentReply` между ними → `solved`, `solutionSan.length === 5`, финальный `fen` = позиция после всех ходов; повторная ошибка после первой (после `finishWrong` снова неверный ход) → `mistakes 2`; `altMatePuzzle`: `applyPlayerMove b1b8` → `solved`, `solutionSan` = `['Rb8#']` (сверить SAN), финальная позиция — мат; `promoPuzzle`: `g7g8` без promotion → `wrong` (chess.js бросит исключение — нелегально без фигуры → `illegal`; уточнить поведение chess.js и ожидать `illegal`, затем `g7g8` c `promotion: 'n'` → `wrong`, затем с `'q'` → `solved`, `solutionSan ['g8=Q#']`); `revealSolution` из начала: `frames.length === 5`, `frames.at(-1).fen === state.fen`, `phase === 'revealed'`, `solutionSan` = полная SAN-строка, `step === 5`; `revealSolution` из середины (после `e6e7` и ответа соперника): `frames.length === 3`, `solutionSan` начинается с первых двух; `revealSolution` на решённой задаче → `frames: []`, фаза `'solved'`.
- [ ] **Step 2: Запустить `npm test` — падает.**
- [ ] **Step 3: Реализовать `session.ts`** (чистые функции, без таймеров и DOM; SAN берётся из `Move.san`).
- [ ] **Step 4: `npm test` — PASS.**
- [ ] **Step 5: Commit:** `git add frontend; git commit -m "feat(frontend): чистая логика сессии задачи и тесты"`

---

### Task 6: UI — тема, сайдбар, доска, панель задачи, сборка в `App`

**Files:**
- Create: `frontend/src/api.ts`, `frontend/src/components/Sidebar.tsx`, `frontend/src/components/Board.tsx`, `frontend/src/components/PuzzlePanel.tsx`, `frontend/src/styles.css`, `frontend/public/board-green.svg`
- Modify: `frontend/src/App.tsx`, `frontend/src/main.tsx`, `frontend/vite.config.ts` (proxy `/api` → `http://127.0.0.1:8000`), `frontend/index.html` (`lang="ru"`, `<title>Шахматный тренер</title>`)
- Delete: `frontend/src/App.css`, `frontend/src/index.css`, `frontend/src/assets/react.svg`, `frontend/public/vite.svg` (если больше не используются)
- Test: ручная проверка в браузере (Task 7), `npm run build`.

**Interfaces:**
- `api.ts`: `Motif`, `Difficulty`, `Meta`, `Puzzle` (зеркало JSON backend: `id, fen, moves, rating, themes, motif: string | null, motifTitle, difficulty, sideToMove: 'white' | 'black', gameUrl: string | null`), `fetchMeta(): Promise<Meta>`, `fetchNextPuzzle(params: { motif: string; difficulty: string; exclude: string[] }): Promise<Puzzle>` (ошибка → `Error(detail || "Ошибка сервера (N)")`).
- `Board.tsx`: props `{ fen: string; orientation: 'white' | 'black'; movableColor?: 'white' | 'black'; lastMove: [string, string] | null; wrongSquares?: [string, string] | null; onMove: (from: string, to: string, promotion?: 'q'|'r'|'b'|'n') => void }`. Инициализация `Chessground(node, config)` в `useEffect(..., [])`; при изменении props — `ground.set({ fen, orientation, turnColor, movable: { free: false, color: movableColor, showDests: false, events: { after } }, lastMove: lastMove ?? undefined, check: inCheck ? turnColor : false, highlight: { lastMove: true, check: true } })`; `turnColor` и `check` вычислять через `new Chess(fen)` (`turn()`, `inCheck()`); `destroy()` на unmount. В `after(orig, dest)`: если `ground.state.pieces.get(dest)` — пешка на последней горизонтали (`dest[1] === (color === 'white' ? '8' : '1')`), показать оверлей выбора из 4 фигур (ферзь, конь, ладья, слон — `<piece class="queen white">` и т.п. внутри контейнера с классом `cg-wrap`, чтобы подхватились SVG cburnett), по клику вызвать `onMove(orig, dest, role)`; иначе `onMove(orig, dest)`. Оверлеи (координаты, красные клетки ошибки, выбор при превращении) — соседние элементы внутри `.board-wrap`, chessground-узел отдельный (`renderWrap` очищает свой элемент). Координаты: файлы a–h в нижнем ряду, цифры 1–8 в левом столбце, цвет — противоположный цвету клетки. `board-green.svg`: 8×8, светлые `#eeeed2`, тёмные `#769656`, a8 светлая, `shape-rendering="crispEdges"`, ссылка из CSS `cg-board { background-image: url('/board-green.svg'); background-size: 100% 100%; background-color: #eeeed2; }`.
- `PuzzlePanel.tsx`: props со всеми данными/колбэками (meta, difficulty, motif, session, loading, loadError, stats, onDifficulty, onMotif, onNew, onReveal, onRetry). Разметка: карточка «Задачи»; сегмент сложности; чипы приёмов (11, с `title`-подсказкой описания), под чипами описание выбранного приёма; строка текущей задачи: бейдж приёма, «Рейтинг задачи: N», «Ход белых/чёрных»; статус-сообщение по `phase`/`loading`/`loadError`; строка решения после `solved`/`revealed`; кнопки: зелёная «Новая задача» / «Следующая задача» (после solved/revealed), серая «Показать решение» (активна в `player`/`wrong`); статистика сессии (Решено, Ошибок, Серия).
- `App.tsx`: загрузка `meta` и первой задачи при монтировании; состояние `difficulty`/`motif` (старт из `localStorage`, ключи `trainer.difficulty`, `trainer.motif`, значения по умолчанию `medium` и `any`; при изменении — сохранять и сразу грузить новую задачу); `session`, `loading`, `loadError`, `stats {solved, mistakes, streak}`; `recentRef` (последние 20 id); `timerRef`/`runIdRef` для отложенных шагов. Обработчики:
  - `loadPuzzle(diff, mot)`: `runIdRef.current += 1`, сброс таймера и reveal-кадра; если текущая сессия в `player`/`opponent`/`wrong` (не решена и не раскрыта) и `stats` уже есть — `streak = 0`; `loading = true`; `fetchNextPuzzle({motif: mot, difficulty: diff, exclude: recentRef.current})`; успех → `startSession(puzzle)`, в `recentRef` добавить id (хранить последние 20); ошибка → `loadError = e.message` (сессию не трогать).
  - `handleMove(from, to, promotion)`: только при `phase === 'player'` и без reveal-кадра; `applyPlayerMove`; `wrong` → `setSession`, `stats.mistakes + 1`, `stats.streak = 0`, таймер 600 мс → `finishWrong`; `correct` → `setSession`, таймер 400 мс → `applyOpponentReply`; `solved` → `setSession`, `stats.solved + 1`, `stats.streak = state.mistakes === 0 ? streak + 1 : 0`; `illegal` → ничего.
  - `handleReveal()`: `revealSolution(session)`; если `frames` пусто — просто `setSession(revealed)`; иначе `runIdRef.current += 1`, `stats.streak = 0`, последовательно с задержкой 600 мс показывать `frames[i]` (`revealFrame`), затем `setSession(revealed)`, `revealFrame = null`; при смене задачи/размонтировании цикл прерывается по `runId`.
  - `boardFen = revealFrame?.fen ?? session?.fen ?? START_FEN`; `boardLastMove = revealFrame ? revealFrame.lastMove : session?.lastMove ?? null`; `movableColor = session?.phase === 'player' && !revealFrame && !loading ? session.playerColor : undefined`.
- `styles.css` (палитра из спеки): фон `#312e2b`, сайдбар `#262421`, карточка `#262522`, внутренние кнопки/чипы `#3c3a38`, акцент `#81b64c` (hover `#a3d160`), текст `#ffffff`/`#e9e8e6`, вторичный `#9e9d9b`, ошибка `#e05d5d`, предупреждение `#f7c631`; подсветка `square.last-move`, `square.selected` — `rgba(246, 246, 105, 0.55)`; красные клетки `.wrong-square` — `rgba(224, 93, 93, 0.55)`; скругления 8–12 px; сетка: сайдбар 230 px + основная область (доска `width: min(70vh, 640px)`, `aspect-ratio: 1`, панель 380 px), при ширине < 1000 px — колонка. Подключение CSS в `main.tsx` в порядке: `chessground.base.css`, `chessground.brown.css`, `chessground.cburnett.css`, затем `./styles.css`.
- [ ] **Step 1:** `api.ts`, `board-green.svg`, `styles.css`, `Sidebar.tsx`, `Board.tsx`, `PuzzlePanel.tsx`, `App.tsx`, `main.tsx`, прокси в `vite.config.ts`.
- [ ] **Step 2:** `cd frontend; npm run build` — без ошибок TypeScript и Vite; `npm test` — зелёные.
- [ ] **Step 3: Commit:** `git add frontend; git commit -m "feat(frontend): интерфейс тренажёра — доска, панель задач, тёмная тема"`

---

### Task 7: Запуск, проверка в браузере, README

**Files:**
- Create: `README.md`
- Modify: при необходимости — исправления по итогам проверки.

- [ ] **Step 1:** Запустить backend (`cd backend; ..\.venv\Scripts\python -m uvicorn app.main:app --port 8000`) и frontend (`cd frontend; npm run dev`) в фоне; проверить `GET http://127.0.0.1:5173/api/meta` через прокси.
- [ ] **Step 2:** Открыть `http://127.0.0.1:5173` в браузере (навык `browser`/встроенный браузер), сделать скриншот: тёмная тема, сайдбар, доска с зелёными клетками и координатами, панель «Задачи» с чипами и сегментом сложности. Проверить: задача загрузилась, ориентация по цвету игрока, ход кликом и перетаскиванием (можно проверить через DOM-события или визуально), неверный ход → красная подсветка и сообщение, затем откат; верный ход → ответ соперника; полное решение → «Решено!» и SAN; «Показать решение»; смена приёма/сложности грузит новую задачу; счётчики меняются по правилам.
- [ ] **Step 3:** Написать `README.md` (RU): что это, структура, требования (Python 3.11, Node 24), установка, импорт базы (`python scripts/import_puzzles.py`), запуск backend и frontend, тесты (`pytest`, `npm test`, `npm run build`), источник данных и лицензия CC0, что дальше (этап 2).
- [ ] **Step 4:** Финальный прогон: `cd backend; ..\.venv\Scripts\python -m pytest -q` (все зелёные, включая `test_real_db.py`), `cd frontend; npm test; npm run build`. `git status` — чисто (кроме игнорируемых файлов и `шахматный тренер.txt`).
- [ ] **Step 5: Commit:** `git add README.md frontend backend; git commit -m "docs: README и запуск тренажёра"` (если были правки кода — отдельным коммитом до этого).

---

## Self-review

- Покрытие спеки: метаданные и здоровье (Task 1), импорт и БД (Task 2, 4), выборка и API (Task 3), логика ходов/ошибок/решения/альтернативного мата/превращения (Task 5), UI, тема, доска, панель, счётчики, localStorage, прокси (Task 6), ручная проверка и README (Task 7).
- Пропуск: в спеке упомянут `favicon` в «решает builder» — заменяем `vite.svg` на простой inline SVG-иконку или убираем ссылку из `index.html`; отдельной задачи не требует.
- Типы согласованы между задачами: `Puzzle` (TS) ↔ `PuzzleOut` (JSON camelCase), `SessionState`/`MoveResult` используются только в Task 5–6, `count_puzzles`/`pick_puzzle`/`build_puzzle` — в Task 3.
