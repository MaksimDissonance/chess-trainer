# Архитектура MVP «ИИ-учитель» в разделе «Анализ партий»

## 1. Что уже есть в БД/API и чего не хватает для вопросов и объяснений

### Takeaway
В приложении уже есть надёжный конвейер фактов Stockfish, но он сохраняет только ошибки (неточность/ошибка/зевок) и только главную линию лучшего хода. Для «учителя» нужно добавить: доступ ко всем ходам партии, оценку произвольного хода-кандидата с опровержением, метаданные поиска и кэш объяснений. Новых зависимостей для детерминированного учителя не требуется — всё строится на `python-chess`, существующем `StockfishRunner` и SQLite.

### Cited Findings
- Полный список ходов партии хранится в `games.moves_json` как `[{"uci": ..., "san": ...}]`; там же лежат `start_fen` и метаданные PGN — [backend/app/pgn_service.py:88-100](../../backend/app/pgn_service.py), [backend/app/game_db.py:8-24](../../backend/app/game_db.py). Наружу полный список ходов не отдаётся: `GET /api/games` возвращает только `GameSummary` (`moves_count`, счётчики ошибок), а `GET /api/games/{id}/mistakes` — только ошибки — [backend/app/game_service.py:25-63](../../backend/app/game_service.py), [backend/app/main.py:480-488](../../backend/app/main.py), [backend/app/main.py:568-580](../../backend/app/main.py).
- `game_analyses` хранит статус, прогресс, `side`, пороги (`inaccuracy=10`, `mistake=20`, `blunder=30`) и `movetime_ms=500` (по умолчанию) — [backend/app/game_db.py:26-38](../../backend/app/game_db.py), [backend/app/evaluation.py:8-15](../../backend/app/evaluation.py). Повторный анализ перезаписывает настройки и удаляет старые `game_mistakes` — [backend/app/game_service.py:175-201](../../backend/app/game_service.py).
- `analyze_game()` строит позиции для всех полуходов и для каждой нетерминальной позиции вызывает `runner.analyse(position.fen(), settings.movetime_ms, multipv=3)`; результаты всех позиций складываются в `lines_by_position` и `scores` — [backend/app/game_analysis.py:158-176](../../backend/app/game_analysis.py). Но затем в базу попадают только ходы, где `played_uci != best_uci`, потеря win% дошла до порога неточности и сторона проходит фильтр `settings.side` — [backend/app/game_analysis.py:188-204](../../backend/app/game_analysis.py). Лучшие ходы и ходы с малой потерей исчезают, а линии 2–3 из MultiPV и линии позиций после сыгранного хода никуда не сохраняются.
- Запись `game_mistakes` содержит: `ply`, `move_number`, `color`, `played_uci/san`, `best_uci/san`, `accepted_json`, `fen` (позиция ДО хода), `eval_before/after` (cp/mate в белой перспективе), `win_before/after` (win% стороны, делавшей ход), `loss`, `classification`, `pv_json` (SAN главной линии лучшего хода ДО хода, до 10 полуходов) и `hint_text` — [backend/app/game_analysis.py:215-236](../../backend/app/game_analysis.py), [backend/app/schemas.py:226-247](../../backend/app/schemas.py). После-ходовый FEN не хранится, но выводится из `fen + played_uci`; `pv_json` — это вариант после лучшего хода, а не наказание за сыгранный ход.
- `accepted_json` — это UCI первых ходов линий MultiPV, у которых `best_win - line_win < inaccuracy`, плюс лучший ход; оценки и PV этих линий не сохраняются — [backend/app/game_analysis.py:65-84](../../backend/app/game_analysis.py), [backend/app/game_analysis.py:211-214](../../backend/app/game_analysis.py). `MultiPV` жёстко равен 3, поэтому ход вне топ-3 в сохранить нечем.
- `eval_after` в ошибке — это оценка позиции ПОСЛЕ сыгранного хода (ход соперника), полученная тем же поиском `MultiPV=3` при 500 мс; в `lines_by_position[index+1]` уже лежит лучший ответ соперника и PV опровержения, но в БД он не попадает — [backend/app/game_analysis.py:163-200](../../backend/app/game_analysis.py), [backend/app/game_analysis.py:228-235](../../backend/app/game_analysis.py).
- `StockfishRunner.analyse()` использует ограничение по времени (`movetime_ms`, минимум 0.01 с) и `multipv`, а `EngineLine` хранит только `score` и `pv_uci` — [backend/app/stockfish_engine.py:31-35](../../backend/app/stockfish_engine.py), [backend/app/stockfish_engine.py:122-153](../../backend/app/stockfish_engine.py). `depth`, `seldepth`, `nodes`, `nps`, `multipv`-номер линии и имя/версия движка не сохраняются. Для терминальных позиций возвращается `[]` — [backend/app/stockfish_engine.py:127-128](../../backend/app/stockfish_engine.py).
- `LiveEvaluator` — отдельный движок с `threading.RLock`, `movetime=200` мс и LRU-кэшем на 2000 FEN; кэшируется только `EvalScore`, `best_move()` (300 мс по умолчанию) идёт мимо кэша и под тем же локом — [backend/app/stockfish_engine.py:168-238](../../backend/app/stockfish_engine.py), [backend/app/stockfish_engine.py:240-272](../../backend/app/stockfish_engine.py). `/api/eval` отдаёт только `{fen, cp, mate, win}`, `/api/engine/move` — `{best_uci, best_san, fen_after}` — [backend/app/main.py:582-610](../../backend/app/main.py), [backend/app/schemas.py:148-158](../../backend/app/schemas.py).
- На фронте в тренировке ошибок загружаются только `mistake` и `blunder` из уже проанализированных партий — [frontend/src/puzzle/useGamesTrainer.ts:268-303](../../frontend/src/puzzle/useGamesTrainer.ts). После ответа `AnalysisCard` показывает сыгранный и лучший ход, `SolutionLine` с PV Stockfish, оценку до/после, шансы и потерю — [frontend/src/components/GamesPanel.tsx:94-148](../../frontend/src/components/GamesPanel.tsx). Доска в тренировке доступна для хода только в фазе `player` или в продолжении варианта — [frontend/src/puzzle/useGamesTrainer.ts:662-669](../../frontend/src/puzzle/useGamesTrainer.ts); чата/панели вопросов и просмотра всех ходов партии нет.
- Комментарии и часы из PGN игнорируются при импорте — [README.md:148-150](../../README.md). Ник пользователя и сторона анализа хранятся на фронте/в настройках, а не как «мой цвет» в БД — [frontend/src/puzzle/useGamesTrainer.ts:39-41](../../frontend/src/puzzle/useGamesTrainer.ts), [frontend/src/puzzle/useGamesTrainer.ts:179-180](../../frontend/src/puzzle/useGamesTrainer.ts).
- Локальный замер (2026-12-26, эта машина, `data/stockfish/stockfish.exe`): запуск `StockfishRunner` ≈ 0,19 с; один вызов `analyse(fen, 500 мс, multipv=1/3/5)` ≈ 0,50–0,52 с; повторный поиск после хода при 500 мс ≈ 0,50 с. То есть одна позиция baseline + один кандидат — около 1 с после прогрева. Это замер автора заметок, а не SLA; на другой машине может отличаться.

### Inferences

#### 1.1 Инвентаризация: что нужно учителю и чего нет

| Потребность | Что уже есть | Чего не хватает | Где взять |
|---|---|---|---|
| Позиция любого хода | `games.start_fen` + `moves_json`, `fen` в ошибках | API/UI для произвольного `ply` | Сервер пересобирает `chess.Board` по `moves_json` (как `_build_positions`) |
| Оценка каждого хода | Оценки всех позиций уже считаются в `analyze_game()` | Сохраняются только ошибки; для не-ошибок данных нет | Новый отчёт по всем полуходам из уже посчитанных `lines_by_position` или on-demand поиск |
| Альтернативы | `accepted_ucis` (только UCI, до 3 линий) | Оценки/потери/PV/ранги альтернатив; ходы вне топ-3 | Расширить `EngineLine`, хранить линии; любого кандидата считать через `fen_after` |
| «Почему нельзя так» | `eval_after` и `loss` для ошибки | PV опровержения после сыгранного/пробного хода | `lines_by_position[index+1]` при анализе или поиск из `fen_after` |
| «Почему лучший» | `best_san`, `pv_san` (10 полуходов) | Сравнение с альтернативами по win%, метаданные глубины | PV лучшего хода + альтернативы + `win%` |
| Метаданные честности | `movetime_ms` анализа | `depth`, `seldepth`, `nodes`, версия движка | `info` из `python-chess` в `StockfishRunner.analyse` |
| Кэш объяснений | LRU ошибок на фронте и `EvalScore` в `LiveEvaluator` (в памяти) | Персистентный кэш фактов/текста ответов | Таблица `coach_explanations` в `games.sqlite` |
| Свободный текст | — | NLU/генерация | Только опциональный локальный LLM (вариант B) |
| Просмотр всей партии | Список партий и тренировка ошибок | Вкладка/экран «Разбор партии» со списком ходов и доской | Phase 2: `GET /api/games/{id}/moves` + `GameReviewView` |

#### 1.2 Ключевой вывод по данным
- Для объяснения текущей ошибки почти всё уже есть в `game_mistakes`: сводка, потеря, лучший ход и его PV можно показать мгновенно без движка. Живой движок нужен для опровержения (PV после сыгранного хода) и для произвольных кандидатов.
- «Объяснять каждый ход» дёшево сделать на этапе анализа: `analyze_game()` уже платит 500 мс за каждую позицию и держит в памяти `lines_by_position`. Нужно лишь не выбрасывать эти линии, а записать производный отчёт по всем полуходам. Для старых анализов (как единственная партия в текущей `data/games.sqlite`) остаётся on-demand пересчёт с кэшем или предложение переанализировать.
- Пробел «почему нельзя» принципиально закрывается не рассуждениями LLM, а парой фактов: (1) насколько падает win% после кандидата при лучшем ответе соперника; (2) конкретная линия опровержения из позиции после кандидата.

### Gaps
- Нет замера скорости и качества локальных LLM на железе пользователя (Ollama/модель не проверялись в проекте); неизвестно, есть ли GPU/VRAM и сколько секунд займёт ответ на CPU. Это главный аргумент не делать LLM обязательным слоем сейчас.
- Нет пользовательских требований к глубине «человеческого» объяснения (тактика/стратегия/план) и к тому, можно ли спрашивать учителя до решения задачи — иначе он превращается в подсказку с лучшим ходом.
- В PGN не сохраняются часы/комментарии, поэтому нельзя учитывать цейтнот и авторские комментарии к ходам — [README.md:148-150](../../README.md).
- Нет данных о том, насколько стабильны оценки при 500 мс на реальных партиях пользователя (шум оценки на малой глубине может менять вердикт «лучший/неточность»).

## 2. Как получать факты «почему нельзя иначе» и варианты реализации

### Takeaway
Факты для учителя — это детерминированная функция от `(позиция до хода, кандидат, настройки поиска)`: baseline MultiPV даёт лучший ход, допустимые альтернативы и их win%; кандидат проверяется постановкой на доску и поиском из получившейся позиции, а его потеря считается как `win_before(сторона) − win_after(сторона)`; первая линия ответа соперника и есть «почему нельзя». Для немедленной итерации рекомендую вариант A (детерминированный учитель) с API, спроектированным под последующее включение B (гибрид с локальной LLM); вариант C (LLM как основа/дообучение) сейчас не оправдан.

### Cited Findings
- В проекте уже реализованы нужные формулы: `win_for_color`, `move_loss` (потеря win% стороны, делавшей ход), `accepted_moves_from_lines`, `pv_to_san` — [backend/app/game_analysis.py:53-101](../../backend/app/game_analysis.py); `win_percent_from_cp` по логистике Lichess (`K = 0.00368208`) и `classify_loss` с включёнными порогами (`loss >= threshold`) — [backend/app/evaluation.py:26-27](../../backend/app/evaluation.py), [backend/app/evaluation.py:48-80](../../backend/app/evaluation.py). Терминальные позиции (мат/пат/недостаточный материал) обрабатываются без движка — [backend/app/evaluation.py:61-69](../../backend/app/evaluation.py).
- Для оценки кандидата не нужен новый движок: `StockfishRunner.analyse(fen, movetime_ms, multipv)` принимает время и число линий — [backend/app/stockfish_engine.py:122-153](../../backend/app/stockfish_engine.py). `python-chess` уже используется в проекте (`chess.Board`, `Move`, `push`, `san`, проверка легальности) — [backend/app/game_analysis.py:10-16](../../backend/app/game_analysis.py), [backend/app/game_analysis.py:125-145](../../backend/app/game_analysis.py).
- Ollama предоставляет локальный HTTP API `POST http://localhost:11434/api/chat` с `model` и `messages`; по умолчанию `stream=true`, можно `stream=false`; `format` принимает `json` или JSON Schema; события стрима приходят как NDJSON — [Ollama API: Generate a chat message](https://docs.ollama.com/api/chat). Это проверяемая точка интеграции для варианта B; выбор конкретной модели и её скорость в заметках не измерялись.

### Inferences

#### 2.1 Модель фактов для одного хода

Предлагаю единый канонический объект `MoveFacts` (на сервере — dataclass/Pydantic, в кэше — JSON):

- `position`: `fenBefore`, `fenAfter` (после сыгранного/проверяемого хода), `ply` (0-based полуход, как в `game_mistakes.ply`), `moveNumber`, `mover` (`white`/`black`), `sideToMove`.
- `search`: `movetimeMs`, `multipv`, `engineName`, `depth`/`seldepth`/`nodes` (если удалось получить), `thresholds {inaccuracy, mistake, blunder}`.
- `baseline`: до 3 (или 5 для режима учителя) линий из позиции до хода: `rank`, `uci`, `san`, `score` (cp/mate в белой перспективе), `winForMover`, `lossVsBest`, `accepted` (по порогу неточности), `pvSan`, `pvUci`.
- `played`: `uci`, `san`, `loss`, `winBefore/winAfter` для стороны, делавшей ход, `verdict`, `inTopLines`/`rank` (если ход попал в baseline).
- `refutation`: для сыгранного/пробного хода — лучший ответ соперника из `fenAfter`: `uci`, `san`, `scoreAfter` (в белой перспективе), `winForMoverAfter`, `pvSan` (SAN-линия стартует из `fenAfter`; полная линия = `[ход] + pvSan`). Для лучшего хода `refutation` не нужен — показывается его `baseline[0].pvSan`.
- `verdict`: `best` (совпал с лучшим), `acceptable` (потеря < порога неточности; фактически входит в `accepted`), `inaccuracy`, `mistake`, `blunder`. Для уже сохранённой ошибки берём `classification`/`loss` из БД, чтобы не расходиться с тренировкой.

Правила вывода вердикта:
1. `target.uci == best.uci` → `best`, потеря 0.
2. Иначе `loss = max(0, bestWinForMover − targetWinAfter)`; `loss < inaccuracy` → `acceptable`; далее `classify_loss(loss, inaccuracy, mistake, blunder)`.
3. Важно: `eval_after` — оценка после лучшего ответа соперника, поэтому потерю нельзя считать по «статичной» оценке сразу после хода. Для кандидата из baseline можно взять его root-оценку из MultiPV; для кандидата вне топ-3 — искать позицию после хода.

#### 2.2 Алгоритм «а что, если...» для произвольного кандидата

Вход: `fenBefore` (позиция до хода), `candidate` (UCI или SAN), `movetimeMs`, пороги. Шаги:

1. Канонизировать FEN и ход: `Move.from_uci` или `board.parse_san`; проверить `move in board.legal_moves`, иначе 422 с понятным текстом. Терминальную позицию до хода отклонять (409/422: «ходов больше нет»).
2. Один раз получить baseline: `lines = runner.analyse(fenBefore, T, multipv=3)`; `win_best = win_for_color(lines[0].score, mover)` (уже в белой перспективе). Лучший ход = `lines[0].pv_uci[0]`, его SAN и PV (до 6–10 полуходов) — через `pv_to_san`.
3. Если `candidate` уже есть среди первых ходов `lines`, взять его `score`, `win`, `pv` прямо оттуда (экономия одного поиска и сопоставимая глубина). Иначе:
   - `after = board.copy(); after.push(candidate)`;
   - если `terminal_eval(after)` не `None` — оценка терминальная (мат/пат/ничья), PV пустой;
   - иначе `afterLines = runner.analyse(after.fen(), T, multipv=1)`; `candidate_win = win_for_color(afterLines[0].score, mover)`; `refutation_pv = pv_to_san(after, afterLines[0].pv_uci, limit=6)`.
4. `loss = max(0, win_best − candidate_win)`; вердикт по правилам выше; `accepted = candidate.uci in accepted_ucis_from_lines(lines, mover, inaccuracy)`.
5. Текст «почему нельзя»: факт потери + полная линия `[SAN кандидата] + refutation_pv` из `fenBefore` (её можно показывать кликабельными ходами и на доске). Дополнительные утверждения — только проверяемые: `scoreAfter.mate` → «мат в N»; первый ход PV — взятие/шах (через `board.is_capture`/`is_check`); иначе просто «соперник отвечает …».
6. Для «почему лучший»: показать `best.san`, `baseline[0].pvSan`, выигрыш в win% относительно сыгранного/кандидата (`loss` цели) и список `accepted` как «также допустимо». Не писать «единственно верный ход», если `accepted` содержит больше одного хода.

Ограничения честности:
- Все сравнения — в одной перспективе (win% стороны, делавшей ход), все оценки — «по версии Stockfish при T мс». При 500 мс возможен шум; для кандидата вне топ-3 глубина после-позиции может отличаться от root-линий, поэтому не стоит подавать разницу в 1–2 п.п. как строгий приговор.
- Для матовых оценок `win%` равен 100/0, поэтому потеря может выглядеть нулевой даже при разной длине мата; длину мата показывать отдельно (`#N`), а не только проценты.
- Если в партии было несколько лучших/равных ходов, «лучший ход» — это выбор движка №1; альтернативы из `accepted` тоже допустимы. Формулировка «главный ход Stockfish» точнее, чем «единственный правильный».

#### 2.3 Вариант A — «детерминированный учитель» без LLM

Суть: слой фактов (2.1–2.2) + шаблоны на русском по интенту и вердикту + интерактивные вопросы. Свободного текста нет: пользователь нажимает кнопки-вопросы и выбирает/вводит ход-кандидат.

Примеры шаблонов (плейсхолдеры, не выдуманные факты):
- Сводка: «Ход `<played>` — <зевок/ошибка/неточность>: шансы стороны, делавшей ход, упали с `<winBefore>%` до `<winAfter>%` (потеря `<loss>` п.п. по Stockfish, `<movetime>` мс). Лучший ход — `<best>`.»
- «Почему нельзя `<candidate>`?»: «После `<candidate>` шансы стороны, делавшей ход, составляют `<winAfter>%` против `<winBefore>%` до хода (потеря `<loss>` п.п.). Соперник отвечает `<refutation.san>`; вариант: `<candidate> <refutation.pvSan…>`.»
- «Почему `<best>` лучше?»: «Stockfish выбирает `<best>`: оценка `<...>`, шансы `<winBest>%`. Главная линия: `<pvSan…>`. Также в пределах порога: `<accepted sans>` (или «других равноценных ходов среди проверенных нет»).»
- «Что грозит?»: только факты из refutation/лучшей линии: мат в N, шах, взятие фигуры, конкретная последовательность SAN.
- «Как играть дальше?»: «Главная линия Stockfish: …; оценка …» — без спекуляций о планах.
- Итог партии (опционально): количество неточностей/ошибок/зевков по `game_mistakes` + 3 самые дорогие ошибки по `loss`.

Плюсы: полностью локально и офлайн; нет новых зависимостей и моделей; детерминированно и тестируемо; быстро (0 мс, если факты уже в БД; ~0,5–1 с на кандидата); не галлюцинирует ходы и цифры; легко расширять шаблоны и проверять тестами; одинаково работает на CPU.
Минусы: ограниченный «человеческий» язык, повторы; не отвечает на произвольный текст и не рассуждает о стратегии сверх линии Stockfish; требует кнопок/полей в UI; новые типы вопросов — это код и шаблоны; пользователь может воспринимать как «не ИИ», поэтому нужна честная подача («Учитель по фактам Stockfish»).
Сложность: средне-низкая; MVP-1 — примерно 6–8 логических шагов, ~12–14 файлов, ~900–1300 строк с тестами (оценка).

#### 2.4 Вариант B — гибрид: факты Stockfish + локальная открытая LLM

Суть: A остаётся источником истины и рендерером по умолчанию; локальная LLM — опциональный «переводчик фактов на человеческий язык» и обработчик свободных вопросов. LLM не считает оценку и не выбирает ходы.

Архитектура:
1. Отдельный локальный сервис (Ollama на `127.0.0.1:11434`, либо LM Studio/llama.cpp с OpenAI-совместимым API — их API в этой заметке не проверялись). Модель и сервер пользователь ставит сам; приложение не тянет модель и не требует интернет.
2. Backend-адаптер `LlmClient` (например, `coach_llm.py`): HTTP-вызов `POST /api/chat` с `model`, `messages`, `stream:false` (для MVP гибрида), `format` — JSON Schema, `options: {temperature: 0.2, num_predict: 400}`; таймаут чтения 20–30 с (первая загрузка модели может быть долгой), connect 1–2 с; один-два повторных запроса только на сетевые ошибки. Вызов не блокирует event loop и очередь фактов; флаг `CHESS_COACH_LLM_ENABLED` по умолчанию `false`.
3. Пайплайн запроса: (а) классифицировать интент; для `what_if` найти ход в тексте (SAN/UCI) через `python-chess` и проверить легальность; если не найден — детерминированный ответ просит выбрать ход; (б) собрать факты A и детерминированный ответ; (в) вернуть факты сразу, а если LLM доступна — запросить JSON `{summary, why_best, why_not, caution}` строго по фактам; (г) провалидировать; (д) при успехе добавить `llmComment`, при ошибке/таймауте оставить только A (HTTP 200, `source: deterministic`).
4. Промпт (эскиз): system — «Ты шахматный тренер. Пиши по-русски, кратко (3–6 предложений). Используй ТОЛЬКО переданные факты. Не придумывай ходы, варианты, оценки, тактические мотивы и планы, которых нет в фактах. Любой ход упоминай только из списка разрешённых SAN. Если данных для ответа нет — скажи об этом. Не называй ход единственно верным, если есть допустимые альтернативы». user — компактный JSON фактов + вопрос + (опционально) последние 2–3 реплики диалога. В промпт не отправлять весь PGN без необходимости.
5. Валидация (см. раздел 3): JSON-схема, SAN/UCI только из белого списка фактов, числа только из фактов (с округлением), запрет «мат», если мата нет в фактах; иначе откат к A. UX: карточка фактов A показывается сразу, LLM-текст появляется ниже с пометкой «формулировка локальной модели по фактам Stockfish»; это скрывает задержку и оставляет полезный ответ даже без модели.
6. Стриминг: в первой версии B не нужен. Позже — SSE/`StreamingResponse` только для поля `llmComment` после того, как факты уже зафиксированы; валидировать SAN в потоке сложнее, поэтому либо скрывать до финальной проверки, либо явно помечать как непроверяемый черновик (не рекомендую).
7. Кэш: ключ = хэш канонических фактов + нормализованный вопрос + имя/версия модели + `prompt_version`; кэшировать только прошедший валидацию текст. Детерминированные ответы кэшируются отдельно и от LLM не зависят.

Плюсы: свободный текст и живой диалог; более человеческие объяснения; при выключенной/упавшей LLM приложение работает как A; всё локально.
Минусы: пользователю нужно ставить Ollama/модель (гигабайты, отдельный процесс); на CPU ответ может быть медленным и непредсказуемым (не измерено); риск шахматных галлюцинаций в формулировках остаётся даже при валидации SAN; растёт объём кода и тестов (промпты, валидатор, таймауты, health-check); лицензия модели — отдельный вопрос.
Сложность: средняя/средне-высокая; поверх A — ещё 3–5 шагов и 3–5 файлов + внешняя установка модели (оценка).

#### 2.5 Вариант C — LLM как основа или дообученная модель

Суть: LLM сама «играет тренера» по PGN/FEN (без движка или с редкими вызовами), либо дообучается на размеченных русскоязычных разборах ходов.
Почему не сейчас: без движка она будет выдумывать ходы и оценки; с движком это уже B, только с большей задержкой и риском; для дообучения нужен большой качественный датасет «позиция → объяснение», методика оценки шахматной корректности и GPU; локальный Windows-ноутбук/ПК пользователя и офлайн-поставка усложняются. Имеет смысл только как далёкая эволюция B: дообучение/дистилляция стиля на парах «факты → проверенный текст», но истина всё равно из Stockfish. Сложность высокая, отдача неопределённая — не рекомендуется для MVP.

#### 2.6 Сравнение

| Критерий | A. Детерминированный учитель | B. Гибрид с локальной LLM | C. LLM как основа/дообучение |
|---|---|---|---|
| Корректность ходов/цифр | Гарантирована фактами | Факты гарантированы, формулировки — с риском и валидацией | Высокий риск без движка; с движком — как B |
| Свободный вопрос | Нет (кнопки + ход) | Да | Да |
| Скорость на CPU | Мгновенно из БД / ~0,5–1 с на кандидата | + секунды–десятки секунд (не измерено) | Ещё медленнее/нужен GPU |
| Новые зависимости | Нет | Ollama/модель (опционально) | + обучение/инференс |
| Офлайн/приватность | Полностью | Полностью, если только loopback | Полностью, но сложнее |
| Сложность | Средне-низкая | Средне-высокая | Высокая |
| Роль в продукте | **MVP сейчас** | **Следующий шаг после A** | Не планировать |

### Gaps
- Нет замера задержки и качества русских шахматных объяснений конкретных локальных моделей на машине пользователя; до такого замера вариант B нельзя обещать как «быстрый».
- Нет данных, насколько часто ход-кандидат вне топ-3 MultiPV требует больше 500 мс для стабильной оценки; возможно, для учителя понадобится отдельный бюджет 800–1000 мс и пометка «уточнённая оценка».
- Нет готового детектора тактических мотивов (вилка, связка и т.п.) для текста; без него детерминированный учитель должен ограничиваться фактами оценки, PV, шаха/мата/взятия, чтобы не ошибаться.
- Не проверялись LM Studio/llama.cpp API и лицензии конкретных моделей; в заметках зафиксирован только Ollama HTTP API.

## 3. Интеграция, риски и рекомендация для MVP

### Takeaway
Делать сейчас: детерминированный учитель (A) в тренировке ошибок после ответа + единый `POST /api/coach/ask`, работающий для любого `ply` (и для произвольной позиции по FEN), с отдельным движком и SQLite-кэшем; ответы — структурированные факты + короткий текст, кандидаты — кнопками и полем SAN/UCI. Следом (MVP-2) — сохранять отчёт по всем полуходам в ходе анализа и добавить вкладку «Разбор партии»; LLM (B) и выбор хода мышкой на доске — после проверки MVP-1 на реальных партиях.

### Cited Findings
- `create_app()` уже принимает инъекции `game_manager` и `live_evaluator`, хранит их в `application.state` и объявляет эндпоинты локальными функциями — [backend/app/main.py:150-170](../../backend/app/main.py). Модели API наследуют `ApiModel` с `alias_generator=to_camel` — [backend/app/schemas.py:5-6](../../backend/app/schemas.py), поэтому JSON с фронта/на фронт — camelCase (`gameId`, `candidateUci`, `pvSan`), как в типах `api.ts` — [frontend/src/api.ts:311-333](../../frontend/src/api.ts).
- Схема БД применяется на каждом `connect_games()` через `executescript(SCHEMA)` с `CREATE TABLE IF NOT EXISTS`; WAL и `busy_timeout=5000` уже включены — [backend/app/game_db.py:75-89](../../backend/app/game_db.py). Значит, новые таблицы можно добавить без миграции существующих колонок; менять старые таблицы `ALTER`-ом не нужно.
- Завершение анализа: `analyze_game()` → `complete_analysis(con, game_id, mistakes, total)` → `insert_mistakes()` (удаляет и вставляет ошибки, затем коммит) — [backend/app/game_analysis.py:351-354](../../backend/app/game_analysis.py), [backend/app/game_service.py:221-233](../../backend/app/game_service.py), [backend/app/game_service.py:254-291](../../backend/app/game_service.py). Очередь анализа однопоточная (`GameAnalysisManager`, один воркер) — [backend/app/game_analysis.py:249-268](../../backend/app/game_analysis.py), [backend/app/game_analysis.py:320-364](../../backend/app/game_analysis.py); класть интерактивные вопросы учителя в эту очередь нельзя — длинный переанализ заблокирует ответы.
- `LiveEvaluator` держит один движок под `RLock`; `/api/eval` и `/api/engine/move` используют его совместно — [backend/app/stockfish_engine.py:205-272](../../backend/app/stockfish_engine.py). Использовать его для 2–4 поисков учителя нельзя: столбик оценки и продолжение варианта начнут ждать ответа учителя.
- В `useGamesTrainer` есть паттерн защиты от устаревших ответов (`refreshRunRef`, сравнение `runId`) и сброса состояния при смене активной задачи (`activeTaskId`) — [frontend/src/puzzle/useGamesTrainer.ts:211-224](../../frontend/src/puzzle/useGamesTrainer.ts), [frontend/src/puzzle/useGamesTrainer.ts:330-344](../../frontend/src/puzzle/useGamesTrainer.ts). В `useEngineContinuation` — аналогичный `runRef` и последовательные запросы к движку — [frontend/src/puzzle/useEngineContinuation.ts:47-78](../../frontend/src/puzzle/useEngineContinuation.ts).
- В `GamesPanel` карточка разбора рендерится внутри `status-card` при `showAnalysis = attempt.phase === 'solved' || attempt.phase === 'revealed'` — [frontend/src/components/GamesPanel.tsx:578-640](../../frontend/src/components/GamesPanel.tsx). Доска получает `fen`, `orientation`, `movableColor`, `lastMove`, `onMove` из `App.tsx` — [frontend/src/App.tsx:758-767](../../frontend/src/App.tsx).
- Тесты: бэкенд — `pytest` (есть `backend/tests/test_game_analysis.py` с фейковым раннером, фиксирующим вызовы `analyse`), фронтенд — `vitest`, `oxlint`, `e2e-smoke.mjs` — [backend/tests/test_game_analysis.py:30-40](../../backend/tests/test_game_analysis.py), [frontend/package.json:6-14](../../frontend/package.json).

### Inferences

#### 3.1 API: единый `POST /api/coach/ask`

Почему единый: один контракт обслуживает и тренировку, и будущий «Разбор партии», и произвольную позицию, и позже чат с LLM. Альтернатива в стиле REST (`POST /api/games/{id}/explain`) завязана только на партию и хуже переиспользуется.

Запрос (`CoachAskIn`, camelCase на проводе):
```json
{
  "gameId": 23,
  "ply": 54,
  "question": "auto",
  "candidate": "Rd2",
  "text": null
}
```
- `gameId` + `ply` — позиция ПЕРЕД ходом с индексом `ply` (0-based, как в `game_mistakes.ply`). Вместо пары можно передать `"fen": "..."` — тогда `ply` не нужен; ровно одно из двух.
- `question`: `auto` | `why_played` | `why_best` | `what_if` | `threat` | `plan` | `free`. В MVP `free` возвращает 422 с подсказкой использовать кнопки (или обрабатывается LLM, если B включён). `auto`: есть `candidate` → `what_if`; иначе `why_played`.
- `candidate` (опционально): SAN или UCI (`"h4"`, `"h2h4"`, `"O-O"`); сервер канонизирует в UCI. Для `what_if` без кандидата — 422 «укажите ход».
- `text` (опционально, только для B/free): свободный вопрос; `history` (опционально, только B) — последние 2–3 реплики. В MVP не используется.
- Пороги и `movetimeMs` в запрос не передаются: для партии берутся из `game_analyses` (или дефолты 10/20/30 для FEN), для режима учителя можно зафиксировать `movetimeMs = clamp(analysis.movetime_ms, 300, 1000)`.

Ответ (`CoachAnswerOut`):
```json
{
  "meta": {
    "source": "deterministic",
    "model": "rules-v1",
    "cached": false,
    "engine": "Stockfish ...",
    "movetimeMs": 500,
    "multipv": 3,
    "depth": 14
  },
  "position": {
    "fenBefore": "...",
    "fenAfter": "...",
    "ply": 54,
    "moveNumber": 28,
    "mover": "white",
    "played": { "uci": "d2d4", "san": "d4" }
  },
  "question": "what_if",
  "target": {
    "uci": "d1d2", "san": "Rd2",
    "verdict": "blunder",
    "classification": "blunder",
    "loss": 31.2,
    "winForMoverBefore": 62.3,
    "winForMoverAfter": 31.1
  },
  "best": {
    "uci": "h2h4", "san": "h4", "rank": 1,
    "winForMover": 62.3, "lossVsBest": 0.0,
    "pvSan": ["h4", "..."]
  },
  "refutation": {
    "uci": "g8g3", "san": "R8xg3",
    "scoreAfter": { "cp": -350, "mate": null, "winWhite": 31.1 },
    "winForMoverAfter": 31.1,
    "pvSan": ["R8xg3", "..."]
  },
  "alternatives": [
    { "uci": "h2h3", "san": "h3", "rank": 2, "loss": 2.1, "winForMover": 60.2,
      "accepted": true, "pvSan": ["h3", "..."] }
  ],
  "answer": {
    "title": "Ход Rd2 — зевок по Stockfish",
    "paragraphs": ["..."],
    "facts": [
      { "label": "Шансы до/после", "value": "62% → 31%" },
      { "label": "Потеря", "value": "31.2 п.п." }
    ]
  },
  "llmComment": null,
  "suggestedQuestions": [
    { "intent": "why_best", "label": "Почему именно h4?" },
    { "intent": "threat", "label": "Что грозит?" }
  ]
}
```
- В примере числа/ходы — иллюстрация формы, а не факты конкретной партии; реальные значения всегда приходят из Stockfish/БД.
- `refutation` заполняется для сыгранного хода и для `what_if`-кандидата (если ход не лучший); для лучшего хода он `null`, а линия берётся из `best.pvSan`. `target.winForMoverBefore` — шансы стороны, делавшей ход, до хода; `target.winForMoverAfter` — после проверяемого хода при лучшем ответе соперника. Для `question=why_best` в `target` можно вернуть лучший ход (`verdict=best`).
- `llmComment` в MVP всегда `null`; в B — `{ "text": "...", "model": "...", "validated": true }`, а `answer` (детерминированная версия) и `facts` остаются неизменными.
- `alternatives` — линии baseline MultiPV, отсортированные по рангу; если кандидат вне топ-3, он добавляется в `target` (и при желании в `alternatives` с пометкой `rank=null`).
- Ошибки: 404 — партия/ply не найдены; 422 — нелегальный/непонятный ход, плохой вопрос, терминальная позиция; 409 — для запроса к `gameId`, если анализ ещё идёт и данных нет; 503 — Stockfish недоступен (для B при недоступной LLM — не ошибка, а откат к A, 200).

Дополнительные эндпоинты:
- `GET /api/coach/status` → `{ "llmEnabled": false, "llmAvailable": false, "model": null, "mode": "deterministic" }` — нужен фронту, чтобы решить, показывать ли поле свободного вопроса. В MVP можно не делать и захардкодить `false` на фронте, но эндпоинт дешёвый и сразу готовит B.
- `GET /api/games/{id}/moves` (MVP-2) → `{ gameId, needsReanalysis: bool, moves: MoveFacts[] }`: все полуходы с `san/uci/ply/moveNumber/color`, `loss`, `verdict`, `bestSan`, `refutationPvSan`, `pvSan`. Если у старого анализа отчёта нет — `needsReanalysis: true` и кнопка «Переанализировать» (не запускать тяжёлый пересчёт внутри GET).

#### 3.2 Хранение и кэш

Новые таблицы в `game_db.SCHEMA` (без изменения старых колонок):
```sql
CREATE TABLE IF NOT EXISTS coach_explanations (
    cache_key TEXT PRIMARY KEY,          -- sha256 канонического JSON
    game_id INTEGER REFERENCES games(id) ON DELETE CASCADE,
    ply INTEGER,
    kind TEXT NOT NULL,                  -- facts | answer | llm
    payload_json TEXT NOT NULL,
    created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_coach_explanations_game ON coach_explanations(game_id, ply);
```
- Ключ фактов: `schema_version + fen_before + candidate_uci + movetime_ms + multipv + thresholds + engine_id/version`. Для «сыгранного хода» в ключ входит `played_uci` (либо `fen_after`), чтобы один и тот же FEN с разными сыгранными ходами не смешивался; для позиции без цели — только `fen` и настройки поиска. Позиционные факты можно переиспользовать между партиями (по FEN), не привязывая ключ к `gameId`.
- Ключ текста A: ключ фактов + `template_version` + `lang=ru`. Ключ LLM: ключ фактов + нормализованный вопрос + `model` + `prompt_version`; кэшировать только `validated: true`.
- Инвалидация: `DELETE FROM coach_explanations WHERE game_id = ?` в `mark_analysis_queued()` (при переанализе) и каскад при удалении партии. При смене настроек поиска ключ фактов меняется сам; старые записи можно чистить по `game_id`.
- Если в MVP не хочется трогать анализ, `coach_explanations` — единственная новая таблица; всё остальное считается on-demand из `games` + `game_mistakes`.

Для MVP-2 — таблица отчёта по всем ходам:
```sql
CREATE TABLE IF NOT EXISTS game_move_reports (
    game_id INTEGER NOT NULL REFERENCES games(id) ON DELETE CASCADE,
    ply INTEGER NOT NULL,
    payload_json TEXT NOT NULL,
    PRIMARY KEY (game_id, ply)
);
```
Заполняется в том же проходе `analyze_game()` из уже имеющихся `lines_by_position`/`scores` (без дополнительных вызовов Stockfish); в `complete_analysis()` вставляется в той же транзакции, что и ошибки. `analyze_game()` лучше не ломать по сигнатуре (на неё опираются тесты): добавить `analyze_game_with_report()` или флаг `include_reports=False`, а менеджер переключить на новую функцию.

#### 3.3 Движок и параллельность

- Новый `CoachService` (или `CoachEngine`) в `application.state`, создаётся в `create_app()` и принимает инъекцию для тестов (как `live_evaluator`). Внутри — собственный `StockfishRunner(threads=1, hash_mb=64–128)` и `threading.Lock`; движок стартует лениво при первом запросе (замеренный старт ≈0,19 с) и переиспользуется; `close()` на завершении приложения.
- Почему отдельный движок: (1) `LiveEvaluator` занят столбиком оценки и продолжением варианта; (2) `GameAnalysisManager` — фоновая очередь, где идёт длинный переанализ; (3) один дополнительный процесс Stockfish с 64 МБ hash — приемлемая цена за отзывчивость. Запросы учителя сериализуются его локом; на время поиска (0,5–1,5 с) синхронный эндпоинт FastAPI выполняется в threadpool и не блокирует event loop.
- В MVP использовать сохранённые факты ошибки (сводка, loss, best, pvSan) без поиска; для «почему нельзя» — один поиск из `fen_after` (PV опровержения) или, если в `game_mistakes` уже есть `pv_json` лучшего хода, показывать его сразу, а опровержение догружать по кнопке/запросу. Для `what_if`: baseline MultiPV (если ещё не в кэше) + поиск после кандидата, если кандидата нет в baseline. Итого 0–2 поиска, ~0–1 с.
- Для MVP-2 отчёт по всем ходам уже содержит baseline и refutation PV для каждого хода (из `lines_by_position[index]` и `lines_by_position[index+1]`), так что объяснение любого хода в большинстве случаев не требует нового поиска; on-demand нужен только для кандидата вне топ-3.
- `StockfishRunner.analyse()` расширить: `EngineLine` дополнить `rank: int = 1`, `depth: int | None = None`, `nodes: int | None = None`, `time_ms: int | None = None` (значения по умолчанию, чтобы старые тестовые фейки не ломались), брать `info.get("multipv")`, `info.get("depth")`, `info.get("nodes")`, `info.get("time")`; сохранить `engine.id` после `popen_uci` для метаданных и ключа кэша. Для `root_moves`-поиска менять интерфейс не обязательно: алгоритм 2.2 работает через `push` + `analyse`.

#### 3.4 Фронтенд: точки интеграции

MVP-1 (тренировка ошибок):
- `frontend/src/api.ts`: типы `CoachAskInput`, `CoachAnswer`, `CoachTarget`, `CoachAlternative`, `CoachRefutation`, `CoachLlmComment`; функция `askCoach(input, signal?)` → `POST /api/coach/ask`, ошибки через существующий `errorFrom`; `fetchCoachStatus()` при готовности B.
- `frontend/src/puzzle/useGameCoach.ts` (новый хук, по образцу `useEngineContinuation`): состояние `{ messages, pending, error, lastAnswer, candidate }`, методы `ask(question, candidate?)`, `reset()`, `retry()`; `runId`/`AbortController` для устаревших ответов; сброс при смене `activeTaskId`; локальная история диалога живёт в React-состоянии (на сервере не хранится). При запросе передавать `gameId = task.gameId`, `ply = task.ply`, `candidate`, `question`.
- `frontend/src/puzzle/useGamesTrainer.ts`: создать `useGameCoach()` и вернуть поле `coach` (или пробросить контекст); в эффекте смены `activeTaskId` вызывать `coach.reset()`; при смене вкладки/фильтра — тоже. Так как задачник уже знает `activeTask`, `CoachPanel` не нужно вычислять позицию самому.
- `frontend/src/components/CoachPanel.tsx` (новый): внутри `AnalysisCard` (показывать при `showAnalysis`; до ответа не показывать, чтобы не выдавать лучший ход). Содержит:
  - строку-сводку из `answer.title` и `answer.facts` (бейджи «потеря», «шансы до/после», «вердикт»);
  - абзацы `answer.paragraphs` (обычный текст, без `dangerouslySetInnerHTML`);
  - кликабельные линии `best.pvSan` и `refutation.pvSan` — переиспользовать `SolutionLine` и существующий механизм `preview`/`buildPvPreview` (нужно построить `GamePvPreview` от `position.fenBefore` с полной линией `[target.san, ...refutation.pvSan]`; для этого можно добавить в `games.ts` чистую функцию `buildLinePreview(fen, sanLine, leafCounter)`);
  - кнопки-вопросы из `suggestedQuestions` («Почему лучший ход?», «Почему нельзя …?», «Что грозит?», «Как играть дальше?»);
  - список кандидатов: сыгранный ход, лучший ход, `accepted`-альтернативы (до 3–4 кнопок «А если …?»); плюс поле «Другой ход (SAN или UCI)» с кнопкой «Проверить» — сервер сам проверит легальность; для нелегального хода показать текст 422;
  - индикатор загрузки и ошибку с кнопкой «Повторить»; при `answer.meta.cached` — необязательная пометка «из кэша».
- `frontend/src/puzzle/coach.ts` + `coach.test.ts`: чистые функции форматирования (например, `formatLoss`, `buildCandidateChips`, `buildLinePreview`), чтобы покрыть логику `vitest` без библиотеки компонентных тестов (в `package.json` нет `@testing-library/react`).
- `frontend/src/styles.css`: стили карточки учителя в тёмной теме, адаптивность в пределах панели; новых npm-зависимостей и CDN не требуется.
- `frontend/src/components/GamesPanel.tsx`: `<CoachPanel coach={trainer.coach} task={task} />` внутри `AnalysisCard`; `AnalysisCard` уже получает `trainer` и `task`, так что проводка минимальна.
- Выбор хода мышкой на доске в MVP-1 не делать: это отдельный режим (нужно разрешать `movableColor` после ответа через `useGamesTrainer.ts:662-669`, менять `handleBoardMove`, не портить `attempt`/`GameAttemptState`, возвращать доску в исходную позицию). Поле SAN/UCI и кнопки закрывают сценарий «а если» дешевле. В MVP-2 можно добавить кнопку «Указать ход на доске»: при активном режиме `movableColor = task.color`, `handleBoardMove` вызывает `coach.ask('what_if', uci)` вместо `applyGameMove`, `attempt` не меняется; результат показывается в панели, а позиция-кандидат при желании — через существующий `preview`.

MVP-2 (полный «Разбор партии»):
- `GamesTab` расширить до `'games' | 'training' | 'review'`; в `App.tsx` — третья вкладка (например, «Разбор партии» / «Учитель»), в `GamesPanel` — новый `GameReviewView` и кнопка «Разбор» у проанализированной партии (рядом с «Тренировать ошибки»).
- `GameReviewView`: список ходов по номерам (`1. e4 e5 2. Nf3 ...`) с бейджами качества (`!?`, `?`, `??`, `✓`), клик по ходу выбирает `ply`; под списком — `CoachPanel`. Доска в режиме разбора показывает позицию ПОСЛЕ выбранного хода (или до — зафиксировать в UI-тексте), `movableColor = undefined`.
- В `useGamesTrainer` добавить состояние `review: { gameId, moves, selectedPly, loading, error }`, ветку `boardFen/boardLastMove` для режима review (приоритет выше `activeTask`, ниже `preview` при клике по линии) и методы `openReview(gameId)`, `selectReviewPly(ply)`; сброс при смене вкладки. `App.tsx` уже отдаёт `games.boardFen/boardLastMove` в `Board` — менять пропсы доски не нужно.
- Бэкенд: `GET /api/games/{id}/moves` + сохранение `game_move_reports` в `analyze_game`/`complete_analysis` (см. 3.2). Для старых анализов без отчёта — `needsReanalysis: true` и кнопка переанализа.

#### 3.5 Риски и как их снимать

| Риск | Проявление | Меры |
|---|---|---|
| Галлюцинации LLM | Выдуманный ход, неверная оценка, «мат», которого нет, нелегальный SAN | Факты и цифры всегда из Stockfish; LLM только перефразирует; JSON Schema + белый список SAN/UCI + сверка чисел; при любом несоответствии — откат к A; `llmComment` показывается отдельно от фактов и с пометкой |
| Шахматная некорректность из-за малой глубины | 500 мс не видит тактику; вердикт «лучший» шумный; `accepted` неполон (MultiPV=3) | Писать «по Stockfish, T мс», не «единственно верный»; сравнивать кандидата и базу при одинаковом T; показывать PV и `mate` отдельно от win%; опция «углубить» (1000–1500 мс) как отдельный запрос с пометкой |
| Скорость на CPU | 2 поиска ≈1 с; LLM на CPU — секунды/десятки секунд | MVP без LLM; кэш в SQLite; переиспользование фактов из ошибок/отчёта; ограничение T (300–1000 мс) и числа поисков; таймауты LLM (20–30 с) и fallback на A; показывать карточку A сразу, LLM-текст догружать |
| Блокировка live-оценки/анализа | Столбик оценки замирает, вопросы ждут окончания переанализа | Отдельный `CoachService` с собственным движком и локом; не использовать `LiveEvaluator` и очередь `GameAnalysisManager`; синхронные эндпоинты в threadpool; ограничить очередь/одновременность |
| Приватность и локальность | PGN/позиции уходят во внешний сервис; LLM-сервер слушает сеть | Только `127.0.0.1` для Ollama/Stockfish; внешние API запрещены; LLM выключена по умолчанию; не логировать текст промптов с PGN; проверить, что выбранная модель локальная и её лицензия подходит |
| Размер зависимостей | Модель на несколько ГБ, отдельный установщик | Не включать модель в поставку и не скачивать автоматически; A не добавляет зависимостей; B — опциональный модуль с инструкцией пользователю |
| Рассогласование с тренировкой | Переанализ сменил ошибки/настройки, а кэш показывает старый разбор; ID ошибки изменился | Ключ кэша включает FEN/ход/T/пороги/версию; `DELETE` кэша партии при `mark_analysis_queued`; на фронте сброс по `activeTaskId`, запросы по `ply`, а не по `mistakeId` |
| Педагогический вред | Учитель доступен до ответа и подсказывает лучший ход | В MVP показывать `CoachPanel` только при `showAnalysis` (после решения/показа ответа); после неверной попытки — отдельное решение позже; в «Разборе партии» ограничений нет |
| Устаревшие ответы/гонки | Пользователь переключил задачу, пришёл старый ответ | `AbortController` + `runId` в `useGameCoach`, сброс при смене задачи/вкладки (как в `useGamesTrainer`/`useEngineContinuation`) |

Валидация LLM (вариант B) — конкретно:
1. Запрос только в `format: <JSON Schema>`; схема требует `summary`, `why_best`, `why_not`, `caution` (строки) и, если нужно, структурированные `moves` с `enum` из SAN фактов. Ответ не по схеме → откат.
2. Дополнительно прогнать регуляркой SAN-подобные токены (`Nf3`, `R8xg3`, `O-O`, `exd5`, `e8=Q` и т.п.) и UCI-токены по тексту: каждый ход должен быть в белом списке, построенном из `facts` (`played`, `best`, `target`, `alternatives`, `pvSan`, `refutation.pvSan`). Неизвестный токен → откат (лучше потерять красивое предложение, чем показать неверный ход).
3. Числа с `%`, «п.п.» и оценки: каждое значение должно совпадать с округлённым фактом (допуск ±0,5 п.п.); слова «мат/мат в N» допустимы только при наличии `mate` в фактах.
4. Даже прошедший проверку текст — «формулировка ИИ по фактам», а не источник истины: карточка фактов A остаётся основной, `llmComment` вторичен; позиционные рассуждения, не выводимые из фактов, запрещены промптом и не считаются проверенными.

#### 3.6 Что делать прямо сейчас (MVP-1) и что отложить

Рекомендуемый MVP-1 — **вариант A в тренировке ошибок + API для любого `ply`/FEN** (без LLM, без вкладки разбора, без выбора хода мышкой):
1. Зафиксировать контракт `POST /api/coach/ask` и Pydantic-модели (`schemas.py`) + типы TS (`api.ts`), включая форму `facts`/`answer` и коды ошибок.
2. `backend/app/coach_facts.py`: сбор `MoveFacts` из `game_mistakes`/`games`, baseline MultiPV, оценка кандидата (SAN/UCI → UCI → `fen_after` → поиск), вердикт, refutation PV, форматирование чисел; переиспользовать `win_for_color`, `move_loss`, `accepted_moves_from_lines`, `pv_to_san`, `classify_loss`, `terminal_eval`. Юнит-тесты на фейковом раннере (легальность, пороги, мат, терминальная позиция, кандидат из топ-3 и вне топ-3).
3. `backend/app/game_db.py`: таблица `coach_explanations`; `backend/app/coach_service.py`: `CoachService` (свой `StockfishRunner` + lock, ленивый старт, кэш, интенты A и шаблоны); `main.py`: создание сервиса в `create_app()`, `POST /api/coach/ask` (+ при желании `GET /api/coach/status`), маппинг 404/422/409/503. Тесты API с фейковым раннером (`test_coach_api.py`), опциональный реальный тест со Stockfish.
4. `frontend/src/api.ts` + `frontend/src/puzzle/useGameCoach.ts` + `frontend/src/components/CoachPanel.tsx`: карточка учителя в `AnalysisCard` после ответа, кнопки вопросов, кандидаты (сыгранный, лучший, `accepted`, топ-3), поле SAN/UCI, кликабельные PV через `preview`; сброс при смене задачи; `styles.css`.
5. Проверка: `pytest` (backend), `npm test` / `npm run lint` / `npm run build` (frontend), ручной/e2e-сценарий на реальной партии из `data/games.sqlite` (сейчас там 1 партия, 8 ошибок — можно проверить на них); убедиться, что столбик оценки и продолжение варианта не подвисают во время запроса учителя.

Ориентир по MVP-1: ~6–8 логических шагов; новые файлы — `coach_facts.py`, `coach_service.py`, `useGameCoach.ts`, `CoachPanel.tsx`, `frontend/src/puzzle/coach.ts` (+ тесты); правки — `game_db.py`, `schemas.py`, `main.py`, `api.ts`, `useGamesTrainer.ts`, `GamesPanel.tsx`, `styles.css`, `stockfish_engine.py` (метаданные `EngineLine`). Всего ~13–15 файлов, ~900–1300 строк с тестами (оценка, не гарантия).

MVP-2 (сразу после приёмки MVP-1, если нужен «каждый ход» в UI):
6. Расширить `analyze_game()` так, чтобы он возвращал отчёт по всем полуходам из уже посчитанных `lines_by_position`; добавить таблицу `game_move_reports`; в `complete_analysis()` сохранять отчёт и ошибки одной транзакцией; в `mark_analysis_queued()` — очищать отчёт и кэш; `GET /api/games/{id}/moves`.
7. Третья вкладка «Разбор партии»: `GameReviewView`, состояние review в `useGamesTrainer`, ветка `boardFen` для review, кнопка «Разбор» у партии; переиспользовать `CoachPanel` для любого `ply`. Добавить режим «указать ход на доске» для `what_if` (через `movableColor`/`handleBoardMove`).
Ориентир по MVP-2: ~5–7 шагов, ~8–10 файлов, ~600–900 строк с тестами; дополнительных вызовов Stockfish при анализе не требуется.

Отложить:
- Вариант B (Ollama/локальная LLM), свободный текст, стриминг, многоходовый диалог — только после MVP-1 и замера latency/качества на машине пользователя; включать флагом, с fallback на A и валидатором.
- Вариант C (LLM как основа/дообучение), RAG по книгам, экспорт объяснений в PDF — не в эту итерацию.
- Серверное хранение истории диалога, несколько одновременных пользователей, облачные LLM — не нужны для локального однопользовательского приложения.

### Gaps
- Не согласованы с пользователем UX-детали: показывать ли учителя после неверной попытки (до «Показать ответ»), нужен ли отдельный режим «Разбор партии» как третья вкладка или достаточно кнопки у карточки партии; не определены целевые задержки ответа.
- Не выбраны конкретная локальная модель/квантование и способ поставки (отдельная инструкция по установке Ollama), не проверены их скорость и качество русского текста на этом компьютере.
- Не проверено, как поведёт себя ключ кэша при смене версии Stockfish без перезапуска приложения; для надёжности нужно сохранять `engine.id` при старте раннера.
- Оценки объёма/сроков — экспертные, не основаны на замерах трудоёмкости; реальный объём фронтенд-части зависит от того, насколько плотно `CoachPanel` впишется в существующую высоту/скролл панели `GamesPanel`.
