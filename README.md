# Шахматный тренер

Локальный тренажёр тактики в тёмной теме в духе chess.com: доска с ходами кликом и
перетаскиванием, неограниченный поток задач из открытой базы Lichess, 10 базовых тактических
приёмов и три уровня сложности. Фундамент для будущего ИИ-тренера (рейтинг и адаптивная
выдача, персональные задачи из своих партий через Stockfish, анализ партий).

## Что умеет (этап 1)

- **Доска**: клик-клик и перетаскивание, выбор фигуры при превращении пешки, подсветка
  последнего хода и шаха, красная подсветка ошибочного хода с откатом, координаты внутри клеток.
- **Задачи Lichess**: позиция после первого хода соперника, проверка каждого хода игрока,
  автоответы соперника, «Неверно — попробуйте ещё», «Решено!», «Показать решение» с
  пошаговым проигрыванием.
- **10 тактических приёмов** (по убыванию числа решающих задач в базе):
  вилка, связка, вскрытое нападение, отвлечение, завлечение, незащищённая фигура,
  мат на последней горизонтали, сквозной удар, вскрытый шах, ловушка для фигуры.
  Плюс режим «Все приёмы».
- **Сложность**: Лёгкая (рейтинг задач 600–1299), Средняя (1300–1899), Сложная (1900–3299).
  Выбранные сложность и приём запоминаются в браузере.
- **Счётчики сессии**: решено, ошибок, серия (подряд решённые задачи без ошибок и без показа
  решения).
- **Альтернативный мат в «мате в 1»** засчитывается (как в Lichess).

## Структура

```
data/                      # не в git: lichess_db_puzzle.csv.zst, puzzles.sqlite (~0,5 ГБ)
docs/superpowers/          # дизайн этапа 1 и план реализации
scripts/import_puzzles.py  # потоковый импорт .zst → SQLite
backend/                   # FastAPI + SQLite (Python 3.11)
  app/{config,db,importer,puzzle_service,schemas,main}.py
  tests/                   # pytest: импортёр, API на мини-базе и на реальной базе
frontend/                  # React 19 + Vite + TypeScript
  src/components/{Board,Sidebar,PuzzlePanel}.tsx
  src/puzzle/session.ts    # чистая логика решения задачи (+ Vitest)
  src/api.ts, src/App.tsx, src/styles.css
  public/{board-green.svg,favicon.svg,pieces/*.svg}
  scripts/e2e-smoke.mjs    # сквозной тест в headless Edge/Chrome (playwright-core)
```

## Требования

- Windows 10/11, Python 3.11+, Node.js 20+ (проверено на Python 3.11.0 и Node 24.11).
- Для E2E-теста — установленные Microsoft Edge или Google Chrome (или переменная `E2E_BROWSER`).

## Быстрый старт

Из корня репозитория (PowerShell):

```powershell
# 1. Окружение Python и зависимости
python -m venv .venv
.\.venv\Scripts\python -m pip install -r backend\requirements.txt

# 2. Скачать базу задач Lichess (если ещё нет) и импортировать в SQLite (~30 с, ~0,5 ГБ)
#    https://database.lichess.org/lichess_db_puzzle.csv.zst -> data\lichess_db_puzzle.csv.zst
.\.venv\Scripts\python scripts\import_puzzles.py

# 3. Frontend-зависимости
cd frontend; npm install; cd ..
```

Запуск в двух терминалах:

```powershell
# Терминал 1 — backend (API на http://127.0.0.1:8000)
cd backend
..\.venv\Scripts\python -m uvicorn app.main:app --host 127.0.0.1 --port 8000

# Терминал 2 — frontend (http://127.0.0.1:5173, /api проксируется на backend)
cd frontend
npm run dev
```

Открыть <http://127.0.0.1:5173>.

## Данные

Источник — открытая база задач Lichess: <https://database.lichess.org/#puzzles> (лицензия CC0).
В `data/lichess_db_puzzle.csv.zst` — 6 217 718 задач. Импортёр оставляет только тренировочные:

- есть тема `advantage`, `crushing` или `mate` (выигранная позиция);
- `Popularity >= 80`, `NbPlays >= 20`;
- рейтинг в одном из трёх диапазонов сложности;
- есть хотя бы один из 10 приёмов.

Таких задач **1 852 483**. Для каждого приёма и для «Все приёмы» строится плотная нумерация
в таблице `training`, поэтому случайная задача выбирается за O(log n) без `ORDER BY RANDOM()`.
`exclude` (последние 20 показанных) соблюдается перебором соседних номеров.

## API

- `GET /api/health` → `{"status": "ok"}`.
- `GET /api/meta` → приёмы (id, название, описание), сложности (id, название, диапазон рейтинга),
  `anyMotif`.
- `GET /api/puzzles/next?motif=any|fork|pin|…&difficulty=easy|medium|hard&exclude=id1,id2`
  → `{id, fen, moves, rating, themes, motif, motifTitle, difficulty, sideToMove, gameUrl}`.
  `fen` — позиция после первого хода соперника; `moves` — решение в UCI, начиная с хода игрока.
  422 — неверные параметры, 404 — пустая выборка, 503 — нет файла базы.

## Проверка

```powershell
cd backend;  ..\.venv\Scripts\python -m pytest -q        # 111 тестов (включая реальную базу)
cd frontend; npm test                                     # 19 тестов логики задачи (Vitest)
cd frontend; npm run build                                # tsc + vite build
cd frontend; npm run lint                                 # oxlint
cd frontend; npm run e2e                                  # сквозной тест (нужны запущенные backend и frontend)
```

E2E-тест открывает приложение в headless Edge/Chrome (1600×1000), делает неверный ход,
решает задачу перетаскиванием и кликами, проверяет «Показать решение», смену фильтров,
превращение пешки (через мок ответа API) и альтернативный мат. Если нужно сохранить скриншот:
`$env:E2E_SCREENSHOT="C:\temp\shot.png"; npm run e2e`.

## Дальше (этап 2)

- Рейтинг игрока (Glicko) и адаптивная выдача вокруг него, история попыток.
- Импорт своих партий (PGN), поиск ошибок Stockfish и персональные задачи «найди лучший ход».
- Подсказки и разбор, игра с ботом, анализ партий.
