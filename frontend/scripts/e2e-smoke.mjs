// E2E smoke-тест интерфейса тренажёра в headless Chromium (Edge/Chrome через playwright-core).
// Требует запущенных backend (порт 8000) и frontend dev-сервера (порт 5173).
// Запуск: cd frontend && npm run e2e

import fs from 'node:fs';
import { chromium } from 'playwright-core';
import { Chess } from 'chess.js';

const APP_URL = process.env.E2E_URL ?? 'http://127.0.0.1:5173/';
const SCREENSHOT_PATH = process.env.E2E_SCREENSHOT ?? '';

const browserCandidates = [
  process.env.E2E_BROWSER,
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
].filter(Boolean);
const executablePath = browserCandidates.find((candidate) => fs.existsSync(candidate));
if (!executablePath) {
  console.error('Не найден Edge/Chrome. Укажите путь в переменной E2E_BROWSER.');
  process.exit(2);
}

const log = (...args) => console.log('•', ...args);
const assert = (condition, message) => {
  if (!condition) throw new Error(`ASSERT: ${message}`);
};

const ROLE_LABELS = { q: 'Ферзь', r: 'Ладья', b: 'Слон', n: 'Конь' };

function wrongMoveFor(puzzle) {
  const board = new Chess(puzzle.fen);
  const expected = puzzle.moves[0];
  const candidates = [];
  for (const move of board.moves({ verbose: true })) {
    const uci = move.from + move.to + (move.promotion ?? '');
    if (uci === expected) continue;
    const copy = new Chess(puzzle.fen);
    copy.move({ from: move.from, to: move.to, promotion: move.promotion });
    if (copy.isCheckmate() && puzzle.themes.includes('mateIn1')) continue;
    candidates.push({ from: move.from, to: move.to, promotion: move.promotion });
  }
  assert(candidates.length > 0, 'не нашлось неверного легального хода');
  return candidates[0];
}

const browser = await chromium.launch({ executablePath, headless: true });
const context = await browser.newContext({ viewport: { width: 1600, height: 1000 }, locale: 'ru-RU' });
const page = await context.newPage();
const pageErrors = [];
page.on('pageerror', (error) => pageErrors.push(`pageerror: ${error.message}`));
page.on('console', (message) => {
  if (message.type() === 'error') pageErrors.push(`console: ${message.text()}`);
});

const boardLocator = page.locator('.board-host cg-board');
const statusText = () => page.locator('.status-text').innerText();
const statValues = async () =>
  (await page.locator('.stat__value').allInnerTexts()).map((value) => Number(value.trim()));

async function squarePoint(square) {
  const box = await boardLocator.boundingBox();
  const hostClass = await page.locator('.board-host').getAttribute('class');
  const orientation = hostClass?.includes('orientation-black') ? 'black' : 'white';
  const file = square.charCodeAt(0) - 97;
  const rank = Number(square[1]) - 1;
  const x = orientation === 'white' ? file : 7 - file;
  const y = orientation === 'white' ? 7 - rank : rank;
  const size = box.width / 8;
  return { x: box.x + (x + 0.5) * size, y: box.y + (y + 0.5) * size };
}

async function clickSquare(square) {
  const point = await squarePoint(square);
  await page.mouse.click(point.x, point.y);
}

async function dragSquare(from, to) {
  const a = await squarePoint(from);
  const b = await squarePoint(to);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 6 });
  await page.mouse.move(b.x, b.y, { steps: 6 });
  await sleep(80);
  await page.mouse.up();
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const isNextPuzzleResponse = (response) =>
  response.url().includes('/api/puzzles/next') && response.status() === 200;

try {
  // 1. Первая загрузка: метаданные + первая задача.
  const firstResponse = page.waitForResponse(isNextPuzzleResponse);
  await page.goto(APP_URL, { waitUntil: 'domcontentloaded' });
  const puzzle = await (await firstResponse).json();
  await page.locator('.status-card--player').waitFor({ timeout: 10000 });
  log(`задача ${puzzle.id}: рейтинг ${puzzle.rating}, приём «${puzzle.motifTitle}», ход ${puzzle.sideToMove}`);

  // 2. Подсказки ходов: при выборе фигуры появляются серые точки возможных ходов.
  const firstFrom = puzzle.moves[0].slice(0, 2);
  await clickSquare(firstFrom);
  await page.waitForFunction(() => document.querySelectorAll('.board-host square.move-dest').length > 0, null, { timeout: 3000 });
  assert((await page.locator('.board-host square.selected').count()) === 1, 'выбранная фигура не подсвечена');
  const destCount = await page.locator('.board-host square.move-dest').count();
  log(`подсказки ходов: ${destCount} точек у фигуры ${firstFrom}`);
  await clickSquare(firstFrom); // повторный клик по выбранной фигуре снимает выделение
  await page.waitForFunction(() => document.querySelectorAll('.board-host square.move-dest').length === 0, null, { timeout: 3000 });

  // 3. Неверный ход: сообщение, красная подсветка, откат, счётчик ошибок.
  const wrong = wrongMoveFor(puzzle);
  await clickSquare(wrong.from);
  await clickSquare(wrong.to);
  await page.locator('.status-card--wrong').waitFor({ timeout: 3000 });
  assert((await statusText()).includes('Неверно'), 'нет сообщения «Неверно — попробуйте ещё»');
  assert((await page.locator('.wrong-square').count()) === 2, 'нет красной подсветки двух клеток');
  let stats = await statValues();
  assert(stats[1] === 1, `счётчик ошибок должен стать 1, стал ${stats[1]}`);
  await page.locator('.status-card--player').waitFor({ timeout: 3000 });
  assert((await page.locator('.wrong-square').count()) === 0, 'подсветка ошибки не исчезла после отката');
  log(`неверный ход ${wrong.from}→${wrong.to}: подсветка, откат, ошибок = ${stats[1]}`);

  // 3. Решение: первый ход — перетаскиванием, остальные — кликами; превращение — через оверлей.
  const playerMoves = puzzle.moves.filter((_, index) => index % 2 === 0);
  for (let i = 0; i < playerMoves.length; i += 1) {
    const uci = playerMoves[i];
    const from = uci.slice(0, 2);
    const to = uci.slice(2, 4);
    const promotion = uci[4];
    log(`ход ${i + 1}/${playerMoves.length}: ${from}→${to}${promotion ? '=' + promotion : ''}${i === 0 ? ' (перетаскивание)' : ' (клики)'}`);
    if (i === 0) await dragSquare(from, to);
    else {
      await clickSquare(from);
      await clickSquare(to);
    }
    if (promotion) {
      await page.locator('.promotion-choice').first().waitFor({ timeout: 3000 });
      assert((await page.locator('.promotion-choice').count()) === 4, 'в оверлее превращения не 4 фигуры');
      await page.getByRole('button', { name: ROLE_LABELS[promotion], exact: true }).click();
    }
    if (i < playerMoves.length - 1) {
      // Сначала ждём «Соперник отвечает…», затем «Продолжайте комбинацию.»:
      // так не пропускаем смену состояния, даже если предыдущий статус был таким же.
      await page.locator('.status-card--loading').waitFor({ timeout: 3000 });
      await page.waitForFunction(
        () => (document.querySelector('.status-text')?.textContent ?? '').includes('Продолжайте'),
        null,
        { timeout: 5000 },
      );
    } else {
      await page.locator('.status-card--solved').waitFor({ timeout: 5000 });
    }
  }
  assert((await statusText()).includes('Решено'), 'нет сообщения «Решено!»');
  const solutionLine = (await page.locator('.solution-line').innerText()).trim();
  assert(solutionLine.length > 0, 'строка решения пуста');
  stats = await statValues();
  assert(
    stats[0] === 1 && stats[1] === 1 && stats[2] === 0,
    `решено/ошибок/серия должны быть 1/1/0 (решение после ошибки не продлевает серию), получили ${stats.join('/')}`,
  );
  log(`решение: ${solutionLine} | статистика ${stats.join('/')}`);

  // 4. «Следующая задача» — новая задача, не равная предыдущей.
  const secondResponse = page.waitForResponse(isNextPuzzleResponse);
  await page.getByRole('button', { name: 'Следующая задача' }).click();
  const secondPuzzle = await (await secondResponse).json();
  assert(secondPuzzle.id !== puzzle.id, 'новая задача совпала с предыдущей');
  await page.locator('.status-card--player').waitFor();
  log(`следующая задача ${secondPuzzle.id}`);

  // 5. «Показать решение»: анимация, финальный статус «Решение:», серия сбрасывается.
  await page.getByRole('button', { name: 'Показать решение' }).click();
  await page.waitForFunction(
    () => document.querySelector('.status-text')?.textContent === 'Решение:',
    null,
    { timeout: 20000 },
  );
  assert((await page.locator('.solution-line').innerText()).trim().length > 0, 'решение не показано');
  stats = await statValues();
  assert(stats[2] === 0, `серия должна сброситься в 0, стала ${stats[2]}`);
  log(`показано решение, статистика ${stats.join('/')}`);

  // 6. Пресеты сложности и произвольный диапазон рейтинга сразу грузят новую задачу.
  const isRangedPuzzle = (response) =>
    isNextPuzzleResponse(response) &&
    response.url().includes('min_rating=') &&
    response.url().includes('max_rating=');

  const easyResponse = page.waitForResponse(
    (response) =>
      isRangedPuzzle(response) &&
      response.url().includes('min_rating=600') &&
      response.url().includes('max_rating=1299'),
  );
  await page.getByRole('button', { name: 'Лёгкая', exact: true }).click();
  const easyPuzzle = await (await easyResponse).json();
  assert(easyPuzzle.difficulty === 'easy', 'вернулась задача не лёгкой сложности');
  assert(easyPuzzle.rating >= 600 && easyPuzzle.rating <= 1299, 'рейтинг задачи вне 600–1299');

  const forkResponse = page.waitForResponse(
    (response) => isNextPuzzleResponse(response) && response.url().includes('motif=fork'),
  );
  await page.getByRole('button', { name: 'Вилка', exact: true }).click();
  const forkPuzzle = await (await forkResponse).json();
  assert(forkPuzzle.motif === 'fork', 'вернулась задача не на вилку');
  await page.locator('.status-card--player').waitFor();
  assert((await page.locator('.badge--accent').innerText()).trim() === 'Вилка', 'бейдж приёма не обновился');
  log(`фильтры: easy=${easyPuzzle.id} (${easyPuzzle.rating}), fork=${forkPuzzle.id} (${forkPuzzle.rating}), бейдж «Вилка»`);

  // произвольный диапазон рейтинга через селекты «от» / «до»
  const widenResponse = page.waitForResponse(
    (response) =>
      isRangedPuzzle(response) &&
      response.url().includes('min_rating=600') &&
      response.url().includes('max_rating=1700'),
  );
  await page.getByLabel('Максимальный рейтинг задачи').selectOption('1700');
  const widenPuzzle = await (await widenResponse).json();
  assert(widenPuzzle.rating >= 600 && widenPuzzle.rating <= 1700, 'рейтинг вне 600–1700');

  const customResponse = page.waitForResponse(
    (response) =>
      isRangedPuzzle(response) &&
      response.url().includes('min_rating=1500') &&
      response.url().includes('max_rating=1700'),
  );
  await page.getByLabel('Минимальный рейтинг задачи').selectOption('1500');
  const customPuzzle = await (await customResponse).json();
  assert(customPuzzle.rating >= 1500 && customPuzzle.rating <= 1700, 'рейтинг вне 1500–1700');
  assert(customPuzzle.motif === 'fork', 'при смене рейтинга потерялся выбранный приём');
  await page.waitForFunction(
    () => document.querySelector('.rating-row__hint')?.textContent?.trim() === 'свой диапазон',
    null,
    { timeout: 3000 },
  );
  assert((await page.locator('.segmented__btn--active').count()) === 0, 'пресет не должен быть активен для своего диапазона');
  log(`свой рейтинг: ${customPuzzle.id} (${customPuzzle.rating}, диапазон 1500–1700)`);

  if (SCREENSHOT_PATH) {
    await page.screenshot({ path: SCREENSHOT_PATH, fullPage: false });
    log(`скриншот: ${SCREENSHOT_PATH}`);
  }

  // 7. Мок-задачи: превращение пешки с выбором фигуры и альтернативный мат в mateIn1.
  let mockPayload = {
    id: 'e2e-promo',
    fen: '7k/5KP1/8/8/8/8/8/8 w - - 0 1',
    moves: ['g7g8q'],
    rating: 900,
    themes: ['mate', 'mateIn1', 'promotion', 'short'],
    motif: 'hangingPiece',
    motifTitle: 'Незащищённая фигура',
    difficulty: 'easy',
    sideToMove: 'white',
    gameUrl: null,
  };
  await page.route('**/api/puzzles/next*', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(mockPayload) }),
  );

  await page.locator('.btn--primary').click();
  await page.waitForFunction(
    () => Array.from(document.querySelectorAll('.badge')).some((b) => b.textContent?.includes('Рейтинг задачи: 900')),
    null,
    { timeout: 5000 },
  );
  await page.locator('.status-card--player').waitFor();
  await clickSquare('g7');
  await clickSquare('g8');
  await page.locator('.promotion-choice').first().waitFor({ timeout: 3000 });
  assert((await page.locator('.promotion-choice').count()) === 4, 'оверлей превращения не показался');
  // Сначала неверная фигура — конь: должна быть ошибка, затем ферзь — мат.
  await page.getByRole('button', { name: 'Конь', exact: true }).click();
  await page.locator('.status-card--wrong').waitFor({ timeout: 3000 });
  await page.locator('.status-card--player').waitFor({ timeout: 3000 });
  await clickSquare('g7');
  await clickSquare('g8');
  await page.locator('.promotion-choice').first().waitFor({ timeout: 3000 });
  await page.getByRole('button', { name: 'Ферзь', exact: true }).click();
  await page.locator('.status-card--solved').waitFor({ timeout: 3000 });
  assert((await page.locator('.solution-line').innerText()).trim() === 'g8=Q#', 'решение превращения не g8=Q#');
  stats = await statValues();
  assert(stats[0] === 2 && stats[1] === 2 && stats[2] === 0, `статистика после превращения: ${stats.join('/')}`);
  log(`превращение: неверный конь → ошибка, ферзь → ${await page.locator('.solution-line').innerText()}, статистика ${stats.join('/')}`);

  mockPayload = {
    id: 'e2e-altmate',
    fen: '7k/6pp/8/8/8/8/6PP/RR4K1 w - - 0 1',
    moves: ['a1a8'],
    rating: 900,
    themes: ['mate', 'mateIn1', 'backRankMate', 'short'],
    motif: 'backRankMate',
    motifTitle: 'Мат на последней горизонтали',
    difficulty: 'easy',
    sideToMove: 'white',
    gameUrl: null,
  };
  await page.locator('.btn--primary').click();
  await page.waitForFunction(
    () => document.querySelector('.badge--accent')?.textContent?.trim() === 'Мат на последней горизонтали',
    null,
    { timeout: 5000 },
  );
  await page.locator('.status-card--player').waitFor();
  await clickSquare('b1');
  await clickSquare('b8');
  await page.locator('.status-card--solved').waitFor({ timeout: 3000 });
  assert((await page.locator('.solution-line').innerText()).trim() === 'Rb8#', 'альтернативный мат не засчитан как Rb8#');
  stats = await statValues();
  assert(stats[0] === 3 && stats[1] === 2 && stats[2] === 1, `статистика после альтернативного мата: ${stats.join('/')}`);
  log(`альтернативный мат: Rb8# засчитан, статистика ${stats.join('/')}`);

  // 8. Мок-позиция как в видео: выбор слона f1 даёт 5 точек и кольцо на своей пешке g2.
  mockPayload = {
    id: 'e2e-dots',
    fen: 'r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3',
    moves: ['f1b5', 'g8f6', 'b5c6', 'd7c6', 'e1g1'],
    rating: 950,
    themes: ['advantage', 'fork', 'short'],
    motif: 'fork',
    motifTitle: 'Вилка',
    difficulty: 'easy',
    sideToMove: 'white',
    gameUrl: null,
  };
  await page.locator('.btn--primary').click();
  await page.waitForFunction(
    () => Array.from(document.querySelectorAll('.badge')).some((b) => b.textContent?.includes('Рейтинг задачи: 950')),
    null,
    { timeout: 5000 },
  );
  await page.locator('.status-card--player').waitFor();
  await clickSquare('f1');
  await page.waitForFunction(() => document.querySelectorAll('.board-host square.move-dest').length > 0, null, { timeout: 3000 });
  assert((await page.locator('.board-host square.move-dest').count()) === 5, 'у слона f1 должно быть 5 точек возможных ходов');
  assert((await page.locator('.hint-ring').count()) === 1, 'на своей пешке g2 должно быть кольцо');
  await clickSquare('f1');
  await page.waitForFunction(() => document.querySelectorAll('.board-host square.move-dest').length === 0, null, { timeout: 3000 });
  log('подсказки как в видео: слон f1 — 5 точек, кольцо на g2');
  // Снимаем мок, чтобы дальнейшие шаги (сброс настроек) ходили в реальный backend.
  await page.unroute('**/api/puzzles/next*');

  // 9. Раздел «Дебюты»: теория, типовые ситуации, своя лента задач и статистика.
  const openingsMetaResponse = page.waitForResponse(
    (response) =>
      response.url().includes('/api/openings') &&
      !response.url().includes('/next') &&
      response.status() === 200,
  );
  const firstOpeningPuzzleResponse = page.waitForResponse(
    (response) => response.url().includes('/api/openings/next') && response.status() === 200,
  );
  await page.getByRole('button', { name: 'Дебюты', exact: true }).click();
  const openingsMeta = await (await openingsMetaResponse).json();
  const openingPuzzle = await (await firstOpeningPuzzleResponse).json();
  assert(
    openingsMeta.openings.map((o) => o.id).join(',') === 'french,london',
    'в /api/openings должны быть французская защита и лондонская система',
  );
  assert(
    openingPuzzle.openingId === 'french' && openingPuzzle.situationId === 'all',
    'первая дебютная задача не из французской защиты',
  );
  await page.locator('.panel--openings .status-card--player').waitFor({ timeout: 8000 });
  assert((await page.locator('.topbar__title').innerText()).trim() === 'Дебюты', 'заголовок не «Дебюты»');
  assert(
    (await page.locator('.situation').count()) === openingsMeta.openings[0].situations.length,
    'список ситуаций французской защиты не совпал',
  );
  log(
    `дебюты: ${openingsMeta.openings.length} дебюта, французская — ${openingsMeta.openings[0].situations.length} ситуаций, задача ${openingPuzzle.id}`,
  );

  // теория раскрывается и содержит варианты
  await page.locator('.theory__summary').click();
  await page.locator('.theory__list--lines li').first().waitFor({ state: 'visible', timeout: 3000 });
  assert((await page.locator('.theory__list--lines li').count()) >= 5, 'в теории мало основных вариантов');
  await page.locator('.theory__summary').click();

  // переключаемся на лондонскую систему
  const londonResponse = page.waitForResponse(
    (response) =>
      response.url().includes('/api/openings/next') &&
      response.url().includes('opening=london') &&
      response.status() === 200,
  );
  await page.getByRole('button', { name: /Лондонская система/ }).click();
  const londonPuzzle = await (await londonResponse).json();
  assert(londonPuzzle.openingId === 'london', 'вернулась задача не из лондонской системы');
  const londonOpening = openingsMeta.openings.find((o) => o.id === 'london');
  await page.waitForFunction(
    (count) =>
      document.querySelectorAll('.situation').length === count &&
      Array.from(document.querySelectorAll('.panel--openings .badge')).some(
        (b) => b.textContent?.trim() === 'Лондонская система',
      ) &&
      document.querySelector('.panel--openings .status-card--player') !== null,
    londonOpening.situations.length,
    { timeout: 8000 },
  );
  log(`лондонская система: ${londonOpening.situations.length} ситуаций, задача ${londonPuzzle.id}`);

  // ситуация «Атака на короля» и её решение
  const attackResponse = page.waitForResponse(
    (response) =>
      response.url().includes('/api/openings/next') &&
      response.url().includes('situation=attack') &&
      response.status() === 200,
  );
  await page.locator('.situation', { hasText: 'Атака на короля' }).click();
  const attackPuzzle = await (await attackResponse).json();
  assert(
    attackPuzzle.openingId === 'london' && attackPuzzle.situationId === 'attack',
    'не загрузилась ситуация «Атака на короля»',
  );
  await page.waitForFunction(
    () =>
      document.querySelector('.panel--openings .status-card--player') !== null &&
      Array.from(document.querySelectorAll('.panel--openings .badge')).some(
        (b) => b.textContent?.trim() === 'Атака на короля',
      ),
    null,
    { timeout: 8000 },
  );
  const openingPlayerMoves = attackPuzzle.moves.filter((_, index) => index % 2 === 0);
  for (let i = 0; i < openingPlayerMoves.length; i += 1) {
    const uci = openingPlayerMoves[i];
    const from = uci.slice(0, 2);
    const to = uci.slice(2, 4);
    const promotion = uci[4];
    await clickSquare(from);
    await clickSquare(to);
    if (promotion) {
      await page.locator('.promotion-choice').first().waitFor({ timeout: 3000 });
      await page.getByRole('button', { name: ROLE_LABELS[promotion], exact: true }).click();
    }
    if (i < openingPlayerMoves.length - 1) {
      await page.locator('.panel--openings .status-card--loading').waitFor({ timeout: 3000 });
      await page.waitForFunction(
        () =>
          (document.querySelector('.panel--openings .status-text')?.textContent ?? '').includes(
            'Продолжайте',
          ),
        null,
        { timeout: 5000 },
      );
    } else {
      await page.locator('.panel--openings .status-card--solved').waitFor({ timeout: 5000 });
    }
  }
  let openingStats = await statValues();
  assert(
    openingStats.join('/') === '1/0/1',
    `статистика дебютов после решения: ${openingStats.join('/')} (ожидалось 1/0/1)`,
  );
  log(`ситуация «Атака на короля»: задача ${attackPuzzle.id}, решение ${(await page.locator('.solution-line').innerText()).trim()}, статистика ${openingStats.join('/')}`);

  // возвращаемся в «Задачи» — тактическая лента и её статистика сохранились отдельно
  await page.getByRole('button', { name: 'Задачи', exact: true }).click();
  await page.waitForFunction(
    () => document.querySelector('.topbar__title')?.textContent?.trim() === 'Решать задачи',
    null,
    { timeout: 5000 },
  );
  assert((await page.locator('.badge--accent').innerText()).trim() === 'Вилка', 'тактическая лента потерялась при возврате');
  stats = await statValues();
  assert(stats.join('/') === '3/2/1', `статистика тактики изменилась после дебютов: ${stats.join('/')}`);
  log('возврат в «Задачи»: тактическая лента и статистика 3/2/1 на месте');

  // 10. Настройки: статистика обоих разделов, подтверждение и сброс; сброс предпочтений.
  await page.getByRole('button', { name: 'Настройки', exact: true }).click();
  await page.waitForFunction(
    () => document.querySelector('.topbar__title')?.textContent?.trim() === 'Настройки',
    null,
    { timeout: 3000 },
  );
  const settingsItems = await page.locator('.settings-stats__item').allInnerTexts();
  // text-transform: uppercase делает innerText заголовков ЗАДАЧИ/ДЕБЮТЫ — сравниваем без учёта регистра
  assert(
    /задачи[\s\S]*решено:\s*3[\s\S]*ошибок:\s*2[\s\S]*серия:\s*1/i.test(settingsItems[0]),
    `в настройках неверная статистика тактики: ${JSON.stringify(settingsItems[0])}`,
  );
  assert(
    /дебюты[\s\S]*решено:\s*1[\s\S]*ошибок:\s*0[\s\S]*серия:\s*1/i.test(settingsItems[1]),
    `в настройках неверная статистика дебютов: ${JSON.stringify(settingsItems[1])}`,
  );

  await page.getByRole('button', { name: 'Сбросить статистику', exact: true }).click();
  assert((await page.locator('.confirm-row__text').innerText()).includes('Обнулить'), 'нет подтверждения сброса статистики');
  await page.getByRole('button', { name: 'Отмена', exact: true }).click();
  assert(await page.getByRole('button', { name: 'Сбросить статистику', exact: true }).isVisible(), 'после отмены кнопка сброса пропала');
  await page.getByRole('button', { name: 'Сбросить статистику', exact: true }).click();
  await page.getByRole('button', { name: 'Да, сбросить', exact: true }).click();
  await page.waitForFunction(() => {
    const items = Array.from(document.querySelectorAll('.settings-stats__item'));
    return items.length === 2 && items.every((el) => /Решено:\s*0[\s\S]*Ошибок:\s*0[\s\S]*Серия:\s*0/.test(el.textContent ?? ''));
  }, null, { timeout: 3000 });
  log('настройки: статистика сброшена в обоих разделах (0/0/0)');

  await page.getByRole('button', { name: 'Задачи', exact: true }).click();
  await page.waitForFunction(
    () => document.querySelector('.topbar__title')?.textContent?.trim() === 'Решать задачи',
    null,
    { timeout: 3000 },
  );
  stats = await statValues();
  assert(stats.join('/') === '0/0/0', `после сброса статистика должна быть 0/0/0, получили ${stats.join('/')}`);
  log('после сброса: тактика 0/0/0');

  // сброс настроек возвращает среднюю сложность (1300–1899) и «Все приёмы»
  await page.getByRole('button', { name: 'Настройки', exact: true }).click();
  await page.getByRole('button', { name: 'Сбросить настройки', exact: true }).click();
  await page.getByRole('button', { name: 'Да, сбросить', exact: true }).click();
  await page.getByRole('button', { name: 'Задачи', exact: true }).click();
  await page.waitForFunction(
    () =>
      document.querySelector('.segmented__btn--active')?.textContent?.trim() === 'Средняя' &&
      document.querySelector('.chip--active')?.textContent?.trim() === 'Все приёмы',
    null,
    { timeout: 8000 },
  );
  assert((await page.getByLabel('Минимальный рейтинг задачи').inputValue()) === '1300', 'мин. рейтинг не сбросился к 1300');
  assert((await page.getByLabel('Максимальный рейтинг задачи').inputValue()) === '1899', 'макс. рейтинг не сбросился к 1899');
  log('сброс настроек: средняя сложность 1300–1899 и «Все приёмы» восстановлены');

  assert(pageErrors.length === 0, `ошибки в консоли страницы: ${pageErrors.join(' | ')}`);
  log('E2E SMOKE: OK');
} catch (error) {
  console.error('E2E SMOKE FAILED:', error.message);
  if (pageErrors.length > 0) console.error('Ошибки страницы:', pageErrors.join(' | '));
  try {
    await page.screenshot({ path: 'e2e-failure.png', fullPage: false });
    console.error('Скриншот падения: frontend/e2e-failure.png');
  } catch {
    // ignore
  }
  process.exitCode = 1;
} finally {
  await browser.close();
}
