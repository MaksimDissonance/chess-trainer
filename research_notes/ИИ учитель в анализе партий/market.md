# ИИ-учителя и объяснения ходов в шахматных продуктах и open-source: что взять для локального приложения

_Сбор: 26.12.2026. Звёзды на GitHub и цены — на дату сбора. Утверждения вендоров помечены как заявления вендоров._

## 1. Продукты и сервисы, которые объясняют ходы словами: что реально дают

### Takeaway
Массовый рынок даёт три разных типа «объяснений»: (1) размеченный движком обзор партии с шаблонными/скрытыми комментариями (Chess.com), (2) голый движок с оценками и линиями без слов (Lichess, Stockfish), (3) специализированный объяснятель (DecodeChess), который продаёт именно «почему» и не является LLM-чатом. Aimchess и Chessable — не про объяснение конкретного хода, а про агрегированную диагностику и запоминание.

### Cited Findings

**Chess.com Game Review / Coach (Move Explanations)**
- Game Review выдаёт точность (0–100, по текущей версии — алгоритм CAPS2), классификацию каждого хода (Brilliant … Blunder), график оценки и «ключевые моменты»; Coach ведёт по партии, даёт кнопки **Retry** (найти лучший ход самому) и **Show Moves** (показать 2–3 лучших хода движка) — [Chess.com Terms: Game Review](https://www.chess.com/terms/game-review), [Chess.com Help: How does Game Review work?](https://support.chess.com/en/articles/8584089-how-does-game-review-work), [Chess.com Help: How is accuracy determined?](https://support.chess.com/en/articles/8708970-how-is-accuracy-in-analysis-determined)
- Быстрый разбор в окне окончания партии считается на устройстве, полный Game Review — на серверах, и классификации могут отличаться после повторного, более глубокого анализа — [Chess.com Help: Why did my move classification change in Game Review?](https://support.chess.com/en/articles/11845102-why-did-my-move-classification-change-in-game-review)
- Chess.com **не раскрывает**, как именно генерируются письменные объяснения (шаблоны, ИИ или их смесь); комментарии к дебютным ходам писали мастера. Объяснения к каждому ходу входят в тариф Diamond, Platinum даёт неограниченные обзоры без неограниченных объяснений (по вторичному обзору: Platinum $10.99/мес, Diamond $16.99/мес, проверено 10.11.2026) — [Chessdock: Chess.com Move Explanations](https://chessdock.com/learn/chess-com-move-explanations), [Chess Triage: DecodeChess alternatives](https://chesstriage.com/blog/decodechess-alternatives/)
- Что реально звучит в комментариях: «That's an unfortunate error» без объяснения причины; «обучающие» фразы вроде «сыграйте конём с начальной клетки»; иногда фактически неверные описания («это тактика, выигрывающая ферзя», хотя ход не выигрывает ферзя) — [форум Chess.com, 16.12.2024](https://www.chess.com/forum/view/game-analysis/why-does-the-coach-occasionally-just-not-explain-why-a-move-was-evaluated-the-way-it-was), [блог Chess.com «How I roasted Game Reviews, Part 2», 25.06.2024](https://www.chess.com/blog/Elite-Reports/how-i-roasted-chess-coms-game-reviews-part-2)

**Lichess + Stockfish**
- Бесплатно: неограниченный анализ на доске со Stockfish 19 (в браузере), безлимитный облачный кэш оценок, «Learn from your mistakes», инсайты, дебютный эксплорер (6 млрд партий), 7-фигурные таблицы; глубокий серверный анализ — 40 партий в день — [Lichess features](https://lichess.org/features)
- Что даёт разбор: график оценки, метки неточностей/ошибок/зрячих ходов, точность и ACPL, лучший ход движка; локальный движок на доске позволяет «докрутить», но словесного объяснения «почему» нет — [Lichess FAQ](https://lichess.org/faq), [How to analyze your Lichess games](https://neochess.ai/articles/how-to-analyze-your-lichess-games), [Chess Triage (сводная таблица: «No written explanations»)](https://chesstriage.com/blog/decodechess-alternatives/)

**DecodeChess (ближайший по позиционированию конкурент)**
- Заявляет себя как «explainable AI» для шахмат: не LLM-генератор, а собственный алгоритм, который ищет «шахматные концепции» и проверяет каждую концепцию на релевантность позиции, опираясь на поиск Stockfish, а не на функцию оценки; аннотированные варианты (до 7 полуходов) — результат алгоритма, а не движка — [DecodeChess About](https://decodechess.com/about), [DecodeChess: Annotated Variations](https://decodechess.com/chess-analysis-spotlight-annotated-variations)
- Формат выдачи: вкладки **Threats** (угрозы до и после лучшего хода), **Good Moves** (лучшие ходы по убыванию), **Plans** (планы), **Functionality** (функция каждой фигуры), **Concepts**; фреймворк Idea–Problem–Solution; «объяснение вашего хода» (ошибка/зрячий ход/альтернатива), а не только рекомендованного — [DecodeChess features](https://decodechess.com/features), [DecodeChess FAQ](https://decodechess.com/faq), [New Feature: Explaining YOUR Moves, 03.12.2021](https://decodechess.com/new-feature-explaining-your-moves)
- Примеры «тьюторских» фраз (вендор): «(player) wants to win the (piece) but has to play (xx)s first in order to remove a supporter of (square)s», «Playing (xx) before (xx) solves the problem…», «Black can play (xx) and now White's plan fails» — [The First AI Chess Tutor](https://decodechess.com/first-ai-chess-tutor)
- Целевая аудитория по заявлению вендора — игроки ниже 1800 Elo; режим **Decode Game** (с конца 2019) объясняет всю партию за 15–30 с на меньшей глубине движка и в сложных позициях может давать менее оптимальные рекомендации; **Deep Decode** — до 70 с на позицию — [Decode Game vs Decode Position](https://decodechess.com/decode-game-vs-decode-position), [The First AI Chess Tutor](https://decodechess.com/first-ai-chess-tutor)
- Цена: бесплатно 1 партия/день (без глубоких разборов), Unlimited $8.25/мес или $84/год — [DecodeChess Pricing](https://decodechess.com/pricing). В вебе оплата и интерфейс англоязычные; в Android-приложении заявлены 10 языков, включая русский — [Google Play: DecodeChess](https://play.google.com/store/apps/details?hl=en&id=decodechess.chess.tactics.analysis.trainer.coach)

**Aimchess**
- Не объясняет отдельные ходы, а агрегирует партии пользователя по шести осям (тактика, эндшпиль, реализация преимущества, находчивость, тайм-менеджмент, дебют), сравнивает с игроками того же рейтинга и строит персональные уроки и тренировки; отдельная функция Annotate сама отбирает 10 ключевых моментов партии для оценки — [Aimchess](https://aimchess.com/), [Aimchess Annotate](https://aimchess.com/annotate)
- Вендор прямо противопоставляет себя движку: движок судит один ход, Aimchess анализирует партии «в совокупности» и даёт обобщаемые рекомендации — [Aimchess FAQ](https://aimchess.com/) (раздел FAQ на главной)

**Chessable**
- MoveTrainer — это интервальное повторение (интервалы 4 ч → 1 день → 3 дня → 1 неделя → 2 недели → 1 месяц → 3 месяца → 6 месяцев; у каждого хода в варианте свой таймер) и тексты, написанные титулованными авторами курсов; ИИ-объяснений ходов нет — [Chessable Help: spaced repetition](https://support.chessable.com/en/articles/9043598-how-does-the-spaced-repetition-scheduling-work), [About MoveTrainer](https://www.chessable.com/movetrainer/)

### Inferences
- «Объяснение хода» в успешных продуктах = оценка/метка + конкретная линия-опровержение + идея/план; «Retry» и «Show moves» — стандарт интерактивности, которого ждёт пользователь.
- DecodeChess — эталон UX и структуры объяснения (угрозы до/после, план, функция фигуры, объяснение именно сыгранного хода), но он проприетарный, серверный и англоязычный в вебе — нишу «локальный русскоязычный объяснятель» он не закрывает.
- Chess.com и Lichess показывают, что рынок массово приучен к меткам ходов и оценкам; отрыв локального приложения должен быть в качестве текста и интерактиве, а не в «ещё одном графике оценки».

### Gaps
- Нет независимых замеров точности объяснений ни у Chess.com, ни у DecodeChess: Chess.com не раскрывает метод генерации, DecodeChess не публикует метрик качества.
- Не проверялись по первоисточникам цены/тарифы Chess.com (только вторичный обзор) и полный набор русскоязычных продуктов (Dr. Wolf, Chessly, Noctie упомянуты лишь в сводках и в этом исследовании не разбирались).
- Насколько хорошо русскоязычные объяснения DecodeChess в Android-приложении соответствуют английским, не проверялось.

## 2. Готовые open-source решения «Stockfish + LLM» и MCP-серверы: зрелость, лицензии, пригодность

### Takeaway
Готовых проектов много, но почти все — свежие однопользовательские проекты 2025–2026 гг. с 1–70 звёздами; зрелых два-три (tintins-chess-analysis, Arrakis_Engine, отчасти amryounis/chesscoach). Архитектурно они сошлись к одному паттерну: Stockfish считает, детерминированный код извлекает факты и проверяет текст, LLM только формулирует. Для переиспользования наиболее удобны tintins (MIT) и Eclipseth3sun/ChessCoach (MIT); AGPL/GPL проекты (Arrakis, amryounis/chesscoach) — источник идей, но не код для закрытого продукта.

### Cited Findings

**Коуч-приложения (не только MCP)**
- **tintins-chess-analysis** (Chess-analysis-mcp): лицензия **MIT**, 69★, 21 форк, 132 коммита; один Python-процесс = MCP-сервер + веб-доска, общий пул Stockfish и сессия. Локально работают Stockfish и «rule-based notes» (готовые текстовые заметки к ходам), ИИ-коуч опционален: Claude Code по умолчанию, ChatGPT через Codex CLI, любой OpenAI-совместимый endpoint (Ollama/LM Studio/llama.cpp) или Anthropic API. Есть интерактивная доска (повтор ошибки, свои ходы, стрелки «лучшие/угроза/опровержение»), история партий, профиль ошибок по мотивам, пазлы из собственных злоречий, настройка глубины (по умолчанию 16) — [GitHub: tintins-chess-analysis](https://github.com/Chess-analysis-mcp/tintins-chess-analysis)
- **Arrakis_Engine**: лицензия **AGPL-3.0**, 10★, 256 коммитов, ~1061 тест (823 backend + 238 frontend); Stockfish + 8 LLM-провайдеров (Claude, OpenAI, Gemini, Grok, Mistral, DeepSeek, Qwen, Ollama), коучинг «языком, понятным 9-летнему», память о прошлых уроках, паттерны через партии, 12 детекторов тактических мотивов, Next.js-дашборд. Заявлено: Ollama-модель 8B на M3 Max — 30–60 с на партию; предлагаются deepseek-r1:14b/32b для качества — [GitHub: Arrakis_Engine](https://github.com/bleongcw/Arrakis_Engine)
- **amryounis/chesscoach**: лицензия **GPL-3.0-or-later** (из-за python-chess и chessground, оба GPL-3.0), 1★, 51 коммит; оффлайн-коуч «как аннотированная книга партий»: Stockfish находит ходы, «языковая модель только облекает факты в слова, и каждое утверждение о фигурах сначала проверяется на доске»; ложное предложение переписывается один раз или удаляется; мнения вроде «сильная атака» не проверяются, и приложение это признаёт. Есть **«Ask the coach» («Why not Nd2?»), «All moves» с вердиктом к каждому ходу, чтение вслух, экспорт аннотированного PGN**, тренировка своих ошибок; LLM — Ollama qwen3:14b (~9 ГБ, для GPU 12 ГБ) или онлайн-модель (например, бесплатный ключ Gemini) — [GitHub: amryounis/chesscoach](https://github.com/amryounis/chesscoach)
- **Eclipseth3sun/ChessCoach**: лицензия **MIT** для собственного кода (Stockfish GPLv3 вызывается отдельным процессом и не поставляется в комплекте), 3★, 6 коммитов; модель **не видит сырую доску** — ей передаются точный состав фигур и детерминированные последствия ходов, вычисленные по правилам, и запрещено заявлять об угрозах, которых нет в данных. Дефолт — Ollama `qwen2.5:14b` (~9 ГБ, GPU ≥10 ГБ), 1–3 мин на партию; опционально Claude API («несколько центов за партию», по утверждению автора); Windows-ориентировано — [GitHub: Eclipseth3sun/ChessCoach](https://github.com/Eclipseth3sun/ChessCoach)
- **qam4/chess-coach**: **Apache-2.0**; движок Blunder (UCI) + Qwen3 через Ollama, структурированный «coaching protocol» (оценка, угрозы, висящие фигуры, тактика), веб-UI, режим игры; без звёзд/дат в выдаче — [GitHub: qam4/chess-coach](https://github.com/qam4/chess-coach)
- **ai-chess-training/LLM-ChessCoach**: GPT-5-Nano + Stockfish, FastAPI + Redis, импорт партий; лицензия в выдаче не зафиксирована — [GitHub: LLM-ChessCoach](https://github.com/ai-chess-training/LLM-ChessCoach). Более ранний однофамилец на GPT-3 — [akmenon1996/LLM-ChessCoach](https://github.com/akmenon1996/LLM-ChessCoach)
- **Alvvays7/open-chess-coach**: браузерный обзор партий, Stockfish на устройстве, «принеси своего ИИ» (или без него), кнопки Retry / Show me / Why?, комментарии вида «It leaves your knight on f3 hanging. Black can play Bxf3»; лицензия в README не указана (есть файл LICENCE) — [GitHub: open-chess-coach](https://github.com/Alvvays7/open-chess-coach)
- **Iamsdt/chess (Chess King)**: Stockfish 18 в WASM в браузере + Gemini/GPT-4o, «объясняет, почему этот ход лучший», тренажёры; лицензия в выдаче не зафиксирована — [GitHub: Iamsdt/chess](https://github.com/Iamsdt/chess)

**MCP-серверы для шахмат**
- `slothingaway/stockfish-mcp` — **MIT**, один инструмент: FEN/PGN → лучший ход, оценка, линия в JSON — [GitHub](https://github.com/slothingaway/stockfish-mcp)
- `Azeajr/chess-mcp` — **MIT**, Stockfish WASM + локальный PWA, анализ позиций/партий/репертуара — [GitHub](https://github.com/Azeajr/chess-mcp)
- `alegerber/stockfish-lc0-mcp` — **MIT**, Stockfish + опционально Lc0, анализ партий с точностью, дебютная база, генерация пазлов — [GitHub](https://github.com/alegerber/stockfish-lc0-mcp)
- `sankalp0412/stockfish-mcp` — **MIT**, игра против Stockfish через MCP — [GitHub](https://github.com/sankalp0412/stockfish-mcp); `sonirico/mcp-stockfish` (Go, полный UCI, конкурентные сессии), `AnglerfishChess/chess-uci-mcp`, `wilson-urdaneta/chesspal-mcp-engine`, `stepbot/StockfishMcp` — только движок, без педагогики — [sonirico/mcp-stockfish](https://github.com/sonirico/mcp-stockfish), [chess-uci-mcp](https://github.com/AnglerfishChess/chess-uci-mcp), [chesspal-mcp-engine](https://github.com/wilson-urdaneta/chesspal-mcp-engine), [StockfishMcp](https://github.com/stepbot/StockfishMcp)
- `parkseokjune/chess-coach-mcp` — гибридный коуч-MCP: локальный Stockfish даёт оценки, классификацию, мотивы; модель-хост (например, Claude) переводит в текст; двуязычный EN/KO; лицензия в выдаче не указана — [GitHub](https://github.com/parkseokjune/chess-coach-mcp)

### Inferences
- Паттерн «движок знает что, модель объясняет почему» — отраслевой консенсус; самые аккуратные проекты (amryounis/chesscoach, Eclipseth3sun/ChessCoach, tintins) дополнительно **верифицируют каждое утверждение LLM по доске/данным**.
- Зрелость: только tintins и Arrakis выглядят как поддерживаемые продукты (большое число коммитов, тесты, автообновление/упаковка); остальные — прототипы. Звёзды <100 означают отсутствие широкой проверки сообществом.
- Лицензионная гигиена: MIT-проекты (tintins, Eclipseth3sun, qam4) можно брать за основу закрытого приложения; AGPL (Arrakis) требует раскрытия исходников при сетевом предоставлении, GPL (amryounis) — при распространении; Stockfish GPLv3 безопаснее вызывать отдельным бинарём, не модифицируя и не встраивая (именно так делают tintins и Eclipseth3sun).

### Gaps
- Лицензии не зафиксированы у open-chess-coach, LLM-ChessCoach, Iamsdt/chess, chess-coach-mcp — перед переиспользованием нужно проверять файлы LICENSE.
- Нет данных о реальном качестве русскоязычных объяснений ни в одном из проектов (все — EN, часть — EN/KO).
- Не измерялась производительность/качество локальных моделей на русском в этих пайплайнах; нет бенчмарков галлюцинаций у открытых проектов.

## 3. Что пользователи ценят и критикуют; рабочие форматы объяснения хода

### Takeaway
Ценят конкретику, проверяемую на доске: какой ход лучше, какая линия наказывает сыгранный ход, что грозит. Критикуют шаблонность, пустые или неверные комментарии, безапелляционный «единственно лучший ход» при равных альтернативах и скрытность методики. Сильнейшие форматы: «вердикт → идея лучшего хода → опровержение вашего хода (линия) → угроза/план» плюс интерактив «Retry / Why not X?» и повторение своих ошибок.

### Cited Findings
- **Переупрощение**: когда несколько ходов имеют практически одинаковую оценку Stockfish, подача одного как «лучшего» вводит в заблуждение; классификация ходов субъективна и зависит от уровня игрока; автор обзора считает объяснения Coach «совершенно ненадёжными» — [Chess.com blog: Game Review Common Confusion, 15.10.2024](https://www.chess.com/blog/Duckfest/game-review-common-confusion)
- **Шум в оценках**: «+6.1 против +6.0» не имеет человеческого смысла; разные настройки глубины меняют пограничные метки; комментарий коуча — «первый черновик истории, а не история» — [ChessGrader: Is Chess.com's Game Review accurate?](https://chessgrader.com/blog/is-chess-com-game-review-accurate)
- **Жалобы пользователей**: очевидные комментарии («сыграйте коня с начальной клетки»), фактически неверные описания тактики, комментарии-пустышки («That's an unfortunate error») без причины — [блог Chess.com, 25.06.2024](https://www.chess.com/blog/Elite-Reports/how-i-roasted-chess-coms-game-reviews-part-2), [форум Chess.com, 16.12.2024](https://www.chess.com/forum/view/game-analysis/why-does-the-coach-occasionally-just-not-explain-why-a-move-was-evaluated-the-way-it-was)
- **Что просят**: проверять вердикт на доске — «покажите продолжение/линию», а не доверять бейджу или проценту; смотреть, какую угрозу допустил ход и есть ли защита — [Chessdock](https://chessdock.com/learn/chess-com-move-explanations), [ChessGrader](https://chessgrader.com/blog/is-chess-com-game-review-accurate)
- **Реальные примеры хорошего объяснения**:
  - tintins: «4. c3! — конь отбрасывается и ему некуда идти (~+3.7). Вместо этого 4. Nf3 приглашало 4...Nxf3+ и вело к примерно равной позиции» — [tintins README](https://github.com/Chess-analysis-mcp/tintins-chess-analysis)
  - open-chess-coach: «Spot on», «It leaves your knight on f3 hanging. Black can play Bxf3», «Brilliant! You give up material, and it pays off» — [open-chess-coach](https://github.com/Alvvays7/open-chess-coach)
  - DecodeChess: «Белые хотят выиграть фигуру, но сначала должны сыграть X, чтобы убрать защитника поля Y»; «Чёрные могут сыграть X, и теперь план белых рушится»; «Если бы фигура всё ещё стояла на X, белые могли бы сыграть Y. Теперь белым приходится довольствоваться…» — [The First AI Chess Tutor](https://decodechess.com/first-ai-chess-tutor)
- **Интерактив, который уже есть у лидеров**: Retry (найти лучший ход самому) и Show Moves (Chess.com); «Ask the coach: Why not Nd2?», «All moves» с вердиктом к каждому ходу, чтение вслух, разбор своих ошибок как упражнений (amryounis/chesscoach); пазлы из собственных злоречий с интервальным повторением (tintins); «Explain why» с показом опровержения неверного хода до объяснения победной идеи (tintins) — [Chess.com Terms](https://www.chess.com/terms/game-review), [amryounis/chesscoach](https://github.com/amryounis/chesscoach), [tintins](https://github.com/Chess-analysis-mcp/tintins-chess-analysis)
- **Удержание знаний**: Chessable строит продукт вокруг интервального повторения и индивидуальных таймеров на каждый ход, а не вокруг разового объяснения — [Chessable](https://support.chessable.com/en/articles/9043598-how-does-the-spaced-repetition-scheduling-work)

### Inferences
- Шаблон объяснения хода, который стоит заложить: (1) вердикт и оценка в win%/пешках, без ложной точности; (2) идея лучшего хода одной фразой; (3) опровержение сыгранного хода конкретной линией «что последует» — это и есть ответ на «почему нельзя иначе»; (4) угроза/план/функция фигуры; (5) если альтернативы равны — честно сказать «несколько ходов ведут к одному», не выдавая один за единственный.
- Формулировки должны проверяться на доске (нет фигуры/угрозы — нет фразы); «оценочные» суждения («сильная атака») нужно либо подкреплять вариантом, либо помечать как оценку.
- Для новичка полезны короткие фразы с координатами и названиями фигур и кнопка «почему не мой ход?», а не поток вариантов; для удержания — превращать свои ошибки в упражнения с повторами.

### Gaps
- Нет исследований/опросов, которые количественно показывали бы, какой формат объяснения лучше усваивается новичками (только мнения блогеров и описания продуктов).
- Русскоязычная терминология (как называть «вилку», «связку», «висячую фигуру» единообразно) и качество её генерации локальными моделями не проверялись.

## 4. Практические ограничения: лицензии, приватность, стоимость API vs локальный запуск

### Takeaway
Юридически локальное личное приложение почти ничем не ограничено; ограничения возникают при распространнении (Stockfish GPLv3, python-chess/chessground GPLv3, AGPL у Arrakis) и при переупаковке весов (Llama/Gemma — свои условия, Qwen3/Mistral — чаще Apache 2.0). Локальный LLM через Ollama бесплатен и приватeн, но требует 9–12+ ГБ VRAM и 0.5–3 мин на партию; облачный API — центы за партию и быстрее, но отправляет позиции провайдеру и требует ключа/интернета.

### Cited Findings

**Лицензии движков и библиотек**
- Stockfish — **GPL v3**: при распространении бинарника обязательно предоставить исходники (или ссылку на них) и раскрывать свои изменения — [Stockfish: About the GPL](https://stockfishchess.org/about/)
- Практика проектов: Stockfish вызывается как отдельный бинарник, который скачивает пользователь/лаунчер (tintins, Eclipseth3sun); python-chess — GPL-3.0; chessground (доска Lichess) — GPL-3.0 — [tintins README](https://github.com/Chess-analysis-mcp/tintins-chess-analysis), [Eclipseth3sun README](https://github.com/Eclipseth3sun/ChessCoach), [amryounis README](https://github.com/amryounis/chesscoach)
- AGPL-3.0 у Arrakis: при предоставлении модифицированной версии как сетевого сервиса нужно раскрыть исходники; для проприетарного использования автор предлагает коммерческую лицензию — [Arrakis README](https://github.com/bleongcw/Arrakis_Engine)

**Лицензии моделей (по семействам)**
- **Qwen3-8B — Apache 2.0** (текст лицензии на карточке модели); по вторичному обзору Qwen3/Qwen3.5/Qwen3.6 тоже Apache 2.0, но у части новых моделей Qwen (Max, Flash-Next) появились собственные лицензии — проверять карточку конкретной модели — [HuggingFace: Qwen3-8B LICENSE](https://huggingface.co/Qwen/Qwen3-8B/blob/main/LICENSE), [Open-weight model licenses cheat sheet](https://thelatentdaily.com/guides/cheat-sheet-open-weight-model-licenses), [Open-weights AI model licenses compared](https://berges.ai/open-weights-licenses)
- **Gemma 1–3 — Gemma Terms of Use**: коммерческое использование разрешено, но при распространении нужно передать ограничения Prohibited Use Policy своим пользователям, приложить копию соглашения и Notice-файл, помечать изменённые файлы; по вторичному обзору Gemma 4 вышла под Apache 2.0 — [Gemma Terms of Use](https://ai.google.dev/gemma/terms), [Berges AI](https://berges.ai/open-weights-licenses)
- **Llama 3.x/4 — Llama Community License**: отдельная лицензия Meta с Acceptable Use Policy; порог 700 млн MAU требует разрешения Meta; при распространении — «Built with Llama», Notice-файл, имя производной модели с префикса «Llama» — [Llama FAQ](https://ai.meta.com/llama/faq), [Llama 2 Community License](https://ai.meta.com/llama/license), [The Latent Daily](https://thelatentdaily.com/guides/cheat-sheet-open-weight-model-licenses)
- **Mistral**: большинство открытых моделей — Apache 2.0; часть — модифицированная MIT с оговоркой для компаний с выручкой > $20 млн/мес — [Mistral Help Center](https://help.mistral.ai/en/articles/347393-under-which-license-are-mistral-s-open-models-available)
- Для пользователя-одиночки, который запускает модель локально и не распространяет её, все перечисленные лицензии разрешают использование; условия важны при упаковке весов в дистрибутив продукта.

**Приватность и локальность**
- tintins: анализ Stockfish и rule-based заметки — локально; онлайн-коучинг отправляет вопрос и данные позиции выбранному провайдеру; ключи хранятся в локальном `settings.json`; синхронизация партий с Chess.com/Lichess — сетевые запросы, каждую функцию можно отключить — [tintins](https://github.com/Chess-analysis-mcp/tintins-chess-analysis)
- Arrakis: «всё работает на вашем компьютере, данные остаются вашими»; Ollama не требует API-ключа; API-бэкенд по умолчанию слушает только loopback, без аутентификации — [Arrakis](https://github.com/bleongcw/Arrakis_Engine)
- amryounis/chesscoach: Ollama — «ничего не покидает компьютер», онлайн-модель — по своему ключу (есть бесплатный ключ Gemini) — [amryounis/chesscoach](https://github.com/amryounis/chesscoach)

**Стоимость и железо (данные из проектов)**
- Локально: 8B-модель на M3 Max — ~30–60 с на партию (Arrakis); 14B (`qwen2.5:14b`, ~9 ГБ) — GPU ≥10 ГБ VRAM, 1–3 мин на партию (Eclipseth3sun); `qwen3:14b` ~9 ГБ — для GPU 12 ГБ (amryounis); меньшие модели (llama3.1:8b, gemma2:9b) работают, но «менее глубоко» — [Arrakis](https://github.com/bleongcw/Arrakis_Engine), [Eclipseth3sun](https://github.com/Eclipseth3sun/ChessCoach), [amryounis](https://github.com/amryounis/chesscoach)
- Облако: Claude API по ключу тарифицируется за токены, «это не дешёвый путь», если уже нет подписки (tintins); по оценке автора Eclipseth3sun — «несколько центов за партию» при более высоком качестве; ChatGPT-подписка может использоваться через Codex CLI без отдельной оплаты токенов — [tintins](https://github.com/Chess-analysis-mcp/tintins-chess-analysis), [Eclipseth3sun](https://github.com/Eclipseth3sun/ChessCoach)
- Для сравнения: рыночные подписки — DecodeChess $8.25/мес, Chess.com Diamond ≈$16.99/мес — [DecodeChess Pricing](https://decodechess.com/pricing), [Chess Triage](https://chesstriage.com/blog/decodechess-alternatives/)

### Inferences
- Оптимальная стратегия для локального приложения: **по умолчанию Ollama + модель класса Qwen3 (Apache 2.0), опционально — облачный API по ключу пользователя**; это повторяет то, что уже сделали tintins, Arrakis и amryounis.
- Если приложение будет распространяться как закрытый продукт: Stockfish — только отдельным процессом/скачиванием, без модификаций; доску и парсинг PGN лучше брать под BSD/MIT (например, chess.js), чтобы не тянуть GPL-3.0 chessground/python-chess внутрь проприетарного дистрибутива; веса Qwen3/Mistral Apache 2.0 — самый простой путь.
- Без GPU локальный 14B может быть слишком медленным для интерактивного «спроси коуча»; разумно разделить быстрые шаблонные объяснения (rule-based, мгновенно, работают всегда) и «глубокий разбор» через LLM по кнопке.

### Gaps
- Не собраны актуальные цены API (Anthropic/OpenAI/Google/OpenRouter) за токены — в источниках только качественные оценки («центы за партию»), поэтому сравнение стоимости API vs локального запуска количественно не подтверждено.
- Требования к VRAM/скорости взяты из README проектов, а не из независимых замеров; на русскоязычных промптах скорость и качество могут отличаться.
- Лицензии моделей 2025–2026 гг. менялись от релиза к релизу (Gemma 4, новые Qwen) — перед упаковкой конкретных весов нужно сверяться с карточкой модели.
