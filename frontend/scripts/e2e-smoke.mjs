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
const httpErrors = [];
page.on('pageerror', (error) => pageErrors.push(`pageerror: ${error.message}`));
page.on('console', (message) => {
  if (message.type() === 'error') pageErrors.push(`console: ${message.text()}`);
});
page.on('response', (response) => {
  if (response.status() >= 400) httpErrors.push(`${response.status()} ${response.request().method()} ${response.url()}`);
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

// Снимок расстановки фигур на доске (класс + позиция) для проверки навигации по решению.
const boardSnapshot = () =>
  page.evaluate(() =>
    Array.from(document.querySelectorAll('.board-host cg-board piece'))
      .map((el) => `${el.className}|${el.style.transform}`)
      .sort()
      .join(';'),
  );

// Проверка «Продолжить вариант» в задачах/дебютах/теории: запуск, лучший ход (если партия
// не завершена сразу), оценка хода, возврат к разбору.
async function checkContinuation(panelSelector, exitLabel) {
  const panel = page.locator(panelSelector);
  const startBtn = panel.getByRole('button', { name: 'Продолжить вариант', exact: true });
  await startBtn.waitFor({ state: 'visible', timeout: 5000 });
  await startBtn.click();
  await panel.locator('.game-continuation').waitFor({ state: 'visible', timeout: 5000 });
  const waitReady = () =>
    page.waitForFunction(
      (sel) => {
        const root = document.querySelector(sel);
        const status = root?.querySelector('.status-text')?.textContent ?? '';
        const hasBest = root?.querySelector('.game-best-move .move-link') !== null;
        return (
          status.includes('Мат!') ||
          status.includes('Мат —') ||
          status.includes('Ничья') ||
          hasBest ||
          status.includes('Не удалось продолжить')
        );
      },
      panelSelector,
      { timeout: 20000 },
    );
  await waitReady();
  const bestLink = panel.locator('.game-best-move .move-link');
  if ((await bestLink.count()) > 0) {
    const bestSan = (await bestLink.innerText()).trim();
    assert(bestSan.length > 0, 'лучший ход в продолжении не показан');
    await bestLink.click();
    await panel.locator('.game-grade--best').first().waitFor({ state: 'visible', timeout: 5000 });
    assert(
      (await panel.locator('.game-grade--best').first().innerText()).includes(bestSan),
      'ход в продолжении не отмечен как лучший',
    );
    await waitReady();
  }
  await panel.getByRole('button', { name: exitLabel, exact: true }).click();
  await panel.locator('.game-continuation').waitFor({ state: 'detached', timeout: 5000 });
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

// Полное прохождение линии в режиме «Теория → Линии»: наши ходы кликами по UCI из API,
// ответы соперника доигрываются автоматически; проверяем подсказку на каждом нашем ходе.
async function playTheoryLine(line) {
  for (let i = 0; i < line.moves.length; i += 1) {
    if (i % 2 !== 0) continue; // ходы соперника играются автоматически
    const uci = line.moves[i];
    await page.locator('.panel--theory .status-card--player').waitFor({ timeout: 8000 });
    await sleep(360); // даём доиграть анимации ходов перед кликами
    assert(
      (await page.locator('.panel--theory .theory-hint__san').innerText()).trim() === line.san[i],
      `подсказка линии на полуходе ${i} не ${line.san[i]}`,
    );
    await clickSquare(uci.slice(0, 2));
    await clickSquare(uci.slice(2, 4));
    // Даём React отрисовать наш ход (статус «Соперник отвечает по линии…»), затем
    // следующий шаг цикла дождётся возврата нашего хода после ответа соперника.
    await sleep(150);
  }
  await page.locator('.panel--theory .status-card--solved').waitFor({ timeout: 8000 });
}

const isNextPuzzleResponse = (response) =>
  response.url().includes('/api/puzzles/next') && response.status() === 200;

try {
  const API_BASE = process.env.E2E_BACKEND_URL ?? 'http://127.0.0.1:8000';
  const apiJson = async (path, options) => {
    const response = await fetch(`${API_BASE}${path}`, options);
    const body = await response.json().catch(() => null);
    return { status: response.status, body };
  };
  const profileCategoryOf = (profile, key) =>
    (profile?.categories ?? []).find((item) => item.key === key) ?? null;

  // 1. Первая загрузка: метаданные + первая задача (адаптивная выдача включена по умолчанию).
  const firstResponse = page.waitForResponse(isNextPuzzleResponse);
  await page.goto(APP_URL, { waitUntil: 'domcontentloaded' });
  const firstResponseEvent = await firstResponse;
  assert(
    firstResponseEvent.url().includes('adaptive=true'),
    `первый запрос задачи должен идти с адаптивной выдачей: ${firstResponseEvent.url()}`,
  );
  const puzzle = await firstResponseEvent.json();
  await page.locator('.status-card--player').waitFor({ timeout: 10000 });
  // Столбик оценки есть у доски в тактике и получает живую оценку Stockfish.
  await page.locator('.eval-bar').waitFor({ state: 'visible', timeout: 5000 });
  await page.locator('.eval-bar[data-eval="ready"]').waitFor({ timeout: 10000 });
  assert((await page.locator('.eval-bar').count()) === 1, 'у доски должен быть один столбик оценки');
  assert(
    /^\d+(\.\d+)?$/.test((await page.locator('.eval-bar').getAttribute('data-white-win')) ?? ''),
    'у готового столбика оценки нет доли белых data-white-win',
  );
  assert(
    /^([+−-]?\d|#|−#|1-0|0-1|0\.0)/.test((await page.locator('.eval-bar__score').innerText()).trim()),
    `в столбике оценки не видно числовой оценки: «${await page.locator('.eval-bar__score').innerText()}»`,
  );
  const evalLook = await page.locator('.eval-bar').evaluate((el) => {
    const score = el.querySelector('.eval-bar__score');
    return {
      win: Number(el.getAttribute('data-white-win')),
      orientation: el.getAttribute('data-orientation'),
      scoreClass: score?.className ?? '',
    };
  });
  const expectBottom = (evalLook.orientation === 'white') === (evalLook.win >= 50);
  assert(
    evalLook.scoreClass.includes(expectBottom ? 'eval-bar__score--bottom' : 'eval-bar__score--top'),
    `оценка должна быть у края ведущей стороны: ${JSON.stringify(evalLook)}`,
  );
  assert(
    evalLook.scoreClass.includes(evalLook.win >= 50 ? 'eval-bar__score--dark' : 'eval-bar__score--light'),
    `цвет оценки должен контрастировать с ведущей частью столбика: ${JSON.stringify(evalLook)}`,
  );
  log(`задача ${puzzle.id}: рейтинг ${puzzle.rating}, приём «${puzzle.motifTitle}», ход ${puzzle.sideToMove}`);
  const initialStatus = `${puzzle.sideToMove === 'black' ? 'Ход чёрных' : 'Ход белых'} — найдите лучшую комбинацию.`;
  assert((await statusText()).trim() === initialStatus, `в начале задачи ожидался текст «${initialStatus}», получили «${(await statusText()).trim()}»`);
  assert((await page.locator('.panel .motif-desc').count()) === 0, 'для «Все приёмы» не должно быть подписи «задачи всех приёмов вперемешку»');
  assert((await page.locator('.btn--restart').count()) === 0, 'кнопка перезапуска не должна показываться до ошибки');
  assert((await page.locator('.panel .review-nav').count()) === 0, 'без сделанных ходов стрелок навигации быть не должно');
  assert(
    await page.getByLabel('Скрывать тему', { exact: true }).isChecked(),
    'скрытие тактической темы до ответа должно быть включено по умолчанию',
  );
  assert(
    (await page.locator('.badge--accent').count()) === 0,
    'в смешанном режиме тема задачи не должна показываться до ответа',
  );
  // Адаптивная выдача включена по умолчанию: переключатель, рейтинг тренажёра, таймер.
  assert(
    await page.getByLabel('Адаптивная выдача').isChecked(),
    'адаптивная выдача должна быть включена по умолчанию',
  );
  await page.waitForFunction(
    () => {
      const badge = document.querySelector('.badge--rating');
      return Boolean(badge && /Рейтинг тренажёра:\s*\d+/.test(badge.textContent ?? ''));
    },
    null,
    { timeout: 5000 },
  );
  assert(
    (await page.locator('.rating-row').count()) === 0,
    'при адаптивной выдаче ручной диапазон рейтинга должен быть скрыт',
  );
  assert(
    (await page.locator('.adaptive-hint').count()) === 1,
    'при адаптивной выдаче нет пояснения о подборе задач',
  );
  const firstTimerText = (await page.locator('[data-testid="solve-timer"]').innerText()).trim();
  assert(
    /^⏱ \d+:\d{2}$/.test(firstTimerText),
    `бейдж таймера в неожиданном формате: «${firstTimerText}»`,
  );
  await page.waitForFunction(
    (initial) => {
      const el = document.querySelector('[data-testid="solve-timer"]');
      return Boolean(el && el.textContent?.trim() !== initial);
    },
    firstTimerText,
    { timeout: 4000 },
  );
  log(`адаптивная выдача включена: «${await page.locator('.badge--rating').innerText()}», таймер тикает`);

  // 2. Подсказки ходов: при выборе фигуры появляются серые точки возможных ходов.
  const firstFrom = puzzle.moves[0].slice(0, 2);
  await clickSquare(firstFrom);
  await page.waitForFunction(() => document.querySelectorAll('.board-host square.move-dest').length > 0, null, { timeout: 3000 });
  assert((await page.locator('.board-host square.selected').count()) === 1, 'выбранная фигура не подсвечена');
  const destCount = await page.locator('.board-host square.move-dest').count();
  log(`подсказки ходов: ${destCount} точек у фигуры ${firstFrom}`);
  await clickSquare(firstFrom); // повторный клик по выбранной фигуре снимает выделение
  await page.waitForFunction(() => document.querySelectorAll('.board-host square.move-dest').length === 0, null, { timeout: 3000 });

  // 3. Неверный ход: остаётся на доске (как на chess.com) — фигура на поле назначения,
  // два поля подсвечены, в углу крестик; кнопка перезапуска появляется вместо «Новая задача»,
  // а сразу после хода появляются стрелки истории «‹» / «›».
  const wrong = wrongMoveFor(puzzle);
  await clickSquare(wrong.from);
  await clickSquare(wrong.to);
  await page.locator('.status-card--wrong').waitFor({ timeout: 3000 });
  assert((await statusText()).includes('Неверно'), 'нет сообщения «Неверно»');
  await page.waitForFunction(
    () => document.querySelectorAll('.board-host square.wrong-move').length === 2,
    null,
    { timeout: 3000 },
  );
  assert((await page.locator('.board-host square.wrong-move').count()) === 2, 'нет красной подсветки двух клеток');
  assert((await page.locator('.wrong-mark').count()) === 1, 'нет крестика на поле ошибочного хода');
  assert((await page.locator('.wrong-mark').innerText()).trim() === '×', 'крестик ошибочного хода не «×»');
  let stats = await statValues();
  assert(stats[1] === 1, `счётчик ошибок должен стать 1, стал ${stats[1]}`);
  // Кнопка — значок «↻» и текст «Перезапустить задачу», вытянута на всю ширину и заменяет «Новая задача».
  const restartButton = page.getByRole('button', { name: 'Перезапустить задачу' });
  await page.locator('.btn--restart').waitFor({ state: 'visible', timeout: 3000 });
  assert((await restartButton.count()) === 1, 'кнопка «Перезапустить задачу» не появилась после ошибки');
  assert(
    (await restartButton.innerText()).replace(/\s+/g, ' ').trim() === '↻ Перезапустить задачу',
    `кнопка перезапуска должна содержать значок «↻» и текст «Перезапустить задачу», получили «${(await restartButton.innerText()).trim()}»`,
  );
  assert(
    (await page.locator('.panel__actions > .btn--restart').count()) === 1,
    'кнопка перезапуска должна быть первой в блоке действий (на месте «Новая задача»)',
  );
  assert(
    (await page.getByRole('button', { name: 'Новая задача', exact: true }).count()) === 0,
    'после ошибки «Новая задача» должна заменяться на «Перезапустить задачу»',
  );
  assert(
    await page.evaluate(() => {
      const btn = document.querySelector('.panel__actions > .btn--restart');
      const actions = document.querySelector('.panel__actions');
      if (!btn || !actions) return false;
      return Math.abs(btn.getBoundingClientRect().width - actions.getBoundingClientRect().width) < 1.5;
    }),
    'кнопка перезапуска должна быть вытянута на всю ширину блока действий',
  );
  const navPrev = page.getByRole('button', { name: 'Предыдущий ход', exact: true });
  const navNext = page.getByRole('button', { name: 'Следующий ход', exact: true });
  await page.locator('.panel .review-nav').waitFor({ state: 'visible', timeout: 3000 });
  assert(!(await navPrev.isDisabled()), 'после ошибки «Предыдущий ход» должен быть доступен');
  assert(await navNext.isDisabled(), 'на последнем ходу «Следующий ход» должен быть недоступен');
  // Фигура останавливается на поле ошибочного хода: через 0.8 с статус всё ещё «Неверно», отката нет.
  await sleep(800);
  assert((await page.locator('.status-card--wrong').count()) === 1, 'после ошибки не должно быть автоматического отката');
  assert((await page.locator('.board-host square.wrong-move').count()) === 2, 'подсветка ошибки исчезла без перезапуска');
  assert((await page.locator('.wrong-mark').count()) === 1, 'крестик ошибки исчез без перезапуска');
  stats = await statValues();
  assert(stats.join('/') === '0/1/0', `после ошибки статистика должна быть 0/1/0, получили ${stats.join('/')}`);
  // Стрелка «назад» показывает позицию до ошибочного хода, «вперёд» возвращает ошибочный ход.
  await navPrev.click();
  await page.waitForFunction(
    () =>
      document.querySelectorAll('.board-host square.wrong-move').length === 0 &&
      document.querySelector('.wrong-mark') === null,
    null,
    { timeout: 3000 },
  );
  assert((await statusText()).includes('Просмотр'), 'при просмотре прошлого хода статус должен сообщать о просмотре');
  assert((await page.locator('.panel__actions > .btn--restart').count()) === 1, 'кнопка перезапуска должна оставаться доступной при просмотре истории');
  assert(await navPrev.isDisabled(), 'в начале истории «Предыдущий ход» должен быть недоступен');
  assert(!(await navNext.isDisabled()), 'в начале истории «Следующий ход» должен быть доступен');
  await navNext.click();
  await page.locator('.status-card--wrong').waitFor({ timeout: 3000 });
  await page.waitForFunction(
    () => document.querySelectorAll('.board-host square.wrong-move').length === 2,
    null,
    { timeout: 3000 },
  );
  assert((await page.locator('.wrong-mark').count()) === 1, 'после возврата вперёд крестик ошибки не вернулся');
  assert(await navNext.isDisabled(), 'после возврата к последнему ходу «Следующий ход» недоступен');
  log(`неверный ход ${wrong.from}→${wrong.to}: фигура осталась на доске с крестиком, кнопка перезапуска заменила «Новая задача», стрелки ‹/› листают историю`);

  // 3a. Перезапуск задачи: та же позиция с начала, без нового запроса и без сброса статистики.
  let unexpectedNextPuzzle = 0;
  const countNextPuzzle = (response) => {
    if (isNextPuzzleResponse(response)) unexpectedNextPuzzle += 1;
  };
  page.on('response', countNextPuzzle);
  await restartButton.click();
  await page.locator('.btn--restart').waitFor({ state: 'detached', timeout: 3000 });
  page.off('response', countNextPuzzle);
  assert(unexpectedNextPuzzle === 0, 'перезапуск задачи не должен запрашивать новую задачу');
  assert((await statusText()).trim() === initialStatus, 'после перезапуска статус не вернулся к началу задачи');
  await page.waitForFunction(
    () => document.querySelectorAll('.board-host square.wrong-move').length === 0,
    null,
    { timeout: 3000 },
  );
  assert((await page.locator('.board-host square.wrong-move').count()) === 0, 'после перезапуска осталась подсветка ошибки');
  assert((await page.locator('.wrong-mark').count()) === 0, 'после перезапуска остался крестик ошибки');
  assert((await page.locator('.panel .review-nav').count()) === 0, 'после перезапуска стрелки должны исчезнуть');
  assert(await page.getByRole('button', { name: 'Новая задача', exact: true }).isVisible(), 'после перезапуска должна вернуться кнопка «Новая задача»');
  stats = await statValues();
  assert(stats.join('/') === '0/1/0', `перезапуск не должен менять статистику, получили ${stats.join('/')}`);
  log('перезапуск задачи: позиция в начале, кнопка скрылась, статистика 0/1/0');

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
    if (i === 0) {
      // Стрелки истории появляются сразу после сделанного хода.
      await page.locator('.panel .review-nav').waitFor({ state: 'visible', timeout: 3000 });
      assert(
        !(await page.getByRole('button', { name: 'Предыдущий ход', exact: true }).isDisabled()),
        'после первого хода стрелка «назад» должна быть активна',
      );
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
      // Даём доиграть анимации ответа соперника перед следующим ходом.
      await sleep(350);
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

  // Скрытая тема раскрывается после ответа: бейдж приёма и пояснение с описанием мотива.
  await page.locator('[data-testid="motif-reveal"]').waitFor({ state: 'visible', timeout: 3000 });
  const motifReveal = await page.locator('[data-testid="motif-reveal"]').innerText();
  assert(
    motifReveal.includes(puzzle.motifTitle),
    `после ответа не показан тактический приём «${puzzle.motifTitle}»: ${motifReveal}`,
  );
  assert(
    (await page.locator('.badge--accent').innerText()).trim() === puzzle.motifTitle,
    'после ответа в смешанном режиме должен появиться бейдж приёма',
  );
  const reviewAfterFail = await page.evaluate(() =>
    JSON.parse(localStorage.getItem('trainer.reviewQueue') ?? '[]'),
  );
  const failedReviewEntry = reviewAfterFail.find((item) => item.id === puzzle.id);
  assert(
    failedReviewEntry && failedReviewEntry.stage === 0 && failedReviewEntry.dueAt > Date.now(),
    'задача с ошибкой не попала в очередь повторения',
  );
  log(`скрытая тема раскрыта после ответа: «${motifReveal}»; ошибка добавлена в повторение (${failedReviewEntry.id})`);

  // Процессные метрики: свежие задачи отдельно от повторов, медиана времени по глубине, калибровка 75–85%.
  await page.locator('[data-testid="training-stats"]').waitFor({ state: 'visible', timeout: 5000 });
  const freshAccuracy = await page.locator('[data-testid="fresh-accuracy"]').innerText();
  assert(/Свежие: \d+\/\d+ · \d+%/.test(freshAccuracy), `нет точности по свежим задачам: «${freshAccuracy}»`);
  const calibrationHint = await page.locator('[data-testid="calibration-hint"]').innerText();
  assert(calibrationHint.includes('75–85'), `нет подсказки калибровки 75–85%: «${calibrationHint}»`);
  const depthMedians = (await page.locator('[data-testid="depth-medians"]').innerText())
    .replace(/\s+/g, ' ')
    .trim();
  assert(
    /Медиана времени: \d+ ход/.test(depthMedians),
    `нет медианы времени по глубине: «${depthMedians}»`,
  );
  log(`прогресс: ${freshAccuracy} | ${depthMedians} | ${calibrationHint}`);

  // Счётчик решённых задач в боковой панели: растёт после решения задачи.
  await page.waitForFunction(
    () => Number(document.querySelector('[data-testid="solved-total"] .sidebar__counter-value')?.textContent ?? '0') >= 1,
    null,
    { timeout: 5000 },
  );
  const solvedCounter = await page.locator('[data-testid="solved-total"]').innerText();
  assert(/решено задач/i.test(solvedCounter), `нет подписи счётчика решённых задач: «${solvedCounter}»`);
  log(`счётчик решённых задач: «${solvedCounter.replace(/\s+/g, ' ')}»`);

  // Продолжение варианта в задачах: кнопка после решения, лучший ход/итог и возврат к решению.
  await checkContinuation('.panel', 'Вернуться к задаче');
  assert((await statusText()).includes('Решено'), 'после продолжения варианта в задаче не вернулся статус «Решено!»');
  log('продолжение варианта в задачах: запуск, лучший ход или мат, возврат к решению');

  // 4. «Следующая задача» — новая задача, не равная предыдущей.
  const secondResponse = page.waitForResponse(isNextPuzzleResponse);
  await page.getByRole('button', { name: 'Следующая задача' }).click();
  const secondPuzzle = await (await secondResponse).json();
  assert(secondPuzzle.id !== puzzle.id, 'новая задача совпала с предыдущей');
  await page.locator('.status-card--player').waitFor();
  log(`следующая задача ${secondPuzzle.id}`);

  // 5. «Показать решение»: замедленная анимация, финальный статус «Решение:», серия
  // сбрасывается; ходы решения кликабельны, под кнопкой — стрелки «назад/вперёд».
  const revealStartedAt = Date.now();
  await page.getByRole('button', { name: 'Показать решение' }).click();
  await page.waitForFunction(
    () => document.querySelector('.status-text')?.textContent === 'Решение:',
    null,
    { timeout: 30000 },
  );
  const revealElapsed = Date.now() - revealStartedAt;
  const expectedRevealMs = secondPuzzle.moves.length * 850;
  assert(
    revealElapsed >= expectedRevealMs,
    `показ решения слишком быстрый: ${revealElapsed} мс при ${secondPuzzle.moves.length} ходах (ожидалось не меньше ${expectedRevealMs} мс)`,
  );
  assert((await page.locator('.solution-line').innerText()).trim().length > 0, 'решение не показано');
  stats = await statValues();
  assert(stats[2] === 0, `серия должна сброситься в 0, стала ${stats[2]}`);

  // каждый ход решения — отдельная кнопка с SAN
  const expectedSans = [];
  {
    const solver = new Chess(secondPuzzle.fen);
    for (const uci of secondPuzzle.moves) {
      const move = solver.move({
        from: uci.slice(0, 2),
        to: uci.slice(2, 4),
        ...(uci.length > 4 ? { promotion: uci[4] } : {}),
      });
      expectedSans.push(move.san);
    }
  }
  const solutionButtons = page.locator('.panel .solution-line .solution-move');
  assert((await solutionButtons.count()) === expectedSans.length, 'в строке решения не все ходы стали кнопками');
  assert(
    (await solutionButtons.allInnerTexts()).map((t) => t.trim()).join(' ') === expectedSans.join(' '),
    'SAN-ходы решения не совпали с ожидаемыми',
  );
  const prevMoveButton = page.getByRole('button', { name: 'Предыдущий ход', exact: true });
  const nextMoveButton = page.getByRole('button', { name: 'Следующий ход', exact: true });
  const activeMove = page.locator('.panel .solution-line .solution-move--active');
  const navPlacement = await page.evaluate(() => {
    const nav = document.querySelector('.panel .review-nav');
    const previous = nav?.previousElementSibling;
    return {
      exists: Boolean(nav),
      previousText: previous?.textContent?.trim() ?? '',
      previousDisabled: previous instanceof HTMLButtonElement ? previous.disabled : false,
    };
  });
  assert(
    navPlacement.exists &&
      navPlacement.previousText === 'Показать решение' &&
      navPlacement.previousDisabled,
    `кнопки-стрелки должны быть под неактивной «Показать решение», получили ${JSON.stringify(navPlacement)}`,
  );
  assert(await nextMoveButton.isDisabled(), 'в конце решения «Следующий ход» должен быть недоступен');
  assert(!(await prevMoveButton.isDisabled()), '«Предыдущий ход» должен быть доступен');
  await sleep(400); // даём доиграть анимации
  const finalSnapshot = await boardSnapshot();
  assert(
    (await activeMove.innerText()).trim() === expectedSans[expectedSans.length - 1],
    'в конце решения активным должен быть последний ход',
  );

  // стрелка «назад» откатывает доску на ход назад
  await prevMoveButton.click();
  await sleep(400);
  const prevSnapshot = await boardSnapshot();
  assert(prevSnapshot !== finalSnapshot, 'шаг назад по решению не изменил позицию на доске');
  if (expectedSans.length >= 2) {
    assert(
      (await activeMove.innerText()).trim() === expectedSans[expectedSans.length - 2],
      'после шага назад активный ход не сдвинулся',
    );
  } else {
    assert((await activeMove.count()) === 0, 'в начале решения не должно быть активного хода');
  }
  assert(!(await nextMoveButton.isDisabled()), 'после шага назад «Следующий ход» должен стать доступен');
  if (expectedSans.length === 1) {
    assert(await prevMoveButton.isDisabled(), 'в начале решения «Предыдущий ход» должен быть недоступен');
  }

  // клик по ходу в тексте решения показывает позицию после этого хода
  await solutionButtons.first().click();
  await sleep(400);
  assert((await activeMove.innerText()).trim() === expectedSans[0], 'клик по первому ходу решения не переключил позицию');
  assert(!(await prevMoveButton.isDisabled()), 'после первого хода «Предыдущий ход» должен быть доступен');
  // стрелка «вперёд» доводит до конца решения
  for (let i = 1; i < expectedSans.length; i += 1) await nextMoveButton.click();
  await sleep(150);
  assert(await nextMoveButton.isDisabled(), 'в конце решения «Следующий ход» должен быть недоступен');
  assert(
    (await activeMove.innerText()).trim() === expectedSans[expectedSans.length - 1],
    'после шагов вперёд активным должен быть последний ход',
  );
  // клик по последнему ходу возвращает конечную позицию
  await solutionButtons.last().click();
  await sleep(400);
  assert((await boardSnapshot()) === finalSnapshot, 'клик по последнему ходу не вернул конечную позицию');
  log(
    `показано решение за ${revealElapsed} мс (${expectedSans.length} ходов: ${expectedSans.join(' ')}), навигация по ходам работает, статистика ${stats.join('/')}`,
  );

  // Для проверок ручного диапазона выключаем адаптивную выдачу тем же переключателем.
  const manualSwitchResponse = page.waitForResponse(
    (response) =>
      isNextPuzzleResponse(response) &&
      response.url().includes('min_rating=') &&
      response.url().includes('max_rating=') &&
      !response.url().includes('adaptive=true'),
  );
  await page.getByLabel('Адаптивная выдача').uncheck();
  await manualSwitchResponse;
  await page.locator('.rating-row').waitFor({ state: 'visible', timeout: 5000 });
  assert(
    !(await page.getByLabel('Адаптивная выдача').isChecked()),
    'переключатель адаптивной выдачи не выключился',
  );
  assert((await page.locator('.adaptive-hint').count()) === 0, 'подсказка адаптивной выдачи осталась после выключения');
  log('адаптивная выдача выключена переключателем — вернулся ручной диапазон рейтинга');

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
  assert((await page.locator('.panel .motif-desc').innerText()).trim().length > 0, 'для выбранного приёма пропало его описание');
  log(`фильтры: easy=${easyPuzzle.id} (${easyPuzzle.rating}), fork=${forkPuzzle.id} (${forkPuzzle.rating}), бейдж «Вилка»`);

  // произвольный диапазон рейтинга через кастомные выпадающие списки «от» / «до»
  const maxButton = page.getByRole('button', { name: 'Максимальный рейтинг задачи', exact: true });
  const minButton = page.getByRole('button', { name: 'Минимальный рейтинг задачи', exact: true });
  const buttonText = async (locator) => (await locator.innerText()).replace(/\s+/g, ' ').trim();
  assert((await buttonText(maxButton)) === 'до 1299', 'на кнопке максимума не «до 1299» после пресета «Лёгкая»');
  const widenResponse = page.waitForResponse(
    (response) =>
      isRangedPuzzle(response) &&
      response.url().includes('min_rating=600') &&
      response.url().includes('max_rating=1700'),
  );
  await maxButton.click();
  const maxListbox = page.getByRole('listbox', { name: 'Максимальный рейтинг задачи' });
  await maxListbox.waitFor({ state: 'visible', timeout: 3000 });
  assert((await maxListbox.getByRole('option').count()) > 10, 'в списке максимума мало вариантов рейтинга');
  assert(
    (await maxListbox.locator('[role="option"][aria-selected="true"]').innerText()).includes('1299'),
    'в списке не отмечен текущий максимум 1299',
  );
  await maxListbox.getByRole('option', { name: '1700', exact: true }).click();
  await maxListbox.waitFor({ state: 'detached', timeout: 3000 });
  const widenPuzzle = await (await widenResponse).json();
  assert(widenPuzzle.rating >= 600 && widenPuzzle.rating <= 1700, 'рейтинг вне 600–1700');
  assert((await buttonText(maxButton)) === 'до 1700', 'на кнопке максимума не «до 1700»');
  // кастомный список: открывается с клавиатуры и закрывается по Escape
  await minButton.focus();
  await page.keyboard.press('ArrowDown');
  const minListbox = page.getByRole('listbox', { name: 'Минимальный рейтинг задачи' });
  await minListbox.waitFor({ state: 'visible', timeout: 3000 });
  await page.keyboard.press('Escape');
  await minListbox.waitFor({ state: 'detached', timeout: 3000 });

  const customResponse = page.waitForResponse(
    (response) =>
      isRangedPuzzle(response) &&
      response.url().includes('min_rating=1500') &&
      response.url().includes('max_rating=1700'),
  );
  await minButton.click();
  await page
    .getByRole('listbox', { name: 'Минимальный рейтинг задачи' })
    .getByRole('option', { name: '1500', exact: true })
    .click();
  const customPuzzle = await (await customResponse).json();
  assert(customPuzzle.rating >= 1500 && customPuzzle.rating <= 1700, 'рейтинг вне 1500–1700');
  assert(customPuzzle.motif === 'fork', 'при смене рейтинга потерялся выбранный приём');
  assert((await buttonText(minButton)) === 'от 1500', 'на кнопке минимума не «от 1500»');
  await page.waitForFunction(
    () => document.querySelector('.rating-row__hint')?.textContent?.trim() === 'свой диапазон',
    null,
    { timeout: 3000 },
  );
  assert((await page.locator('.segmented__btn--active').count()) === 0, 'пресет не должен быть активен для своего диапазона');
  log(`свой рейтинг: ${customPuzzle.id} (${customPuzzle.rating}, диапазон 1500–1700), кастомные списки «от»/«до»`);

  // Фильтр «Ходов в решении»: выбираем задачи ровно в 2 хода, затем возвращаем «Любое».
  await page.locator('.solve-options > summary').click();
  const movesGroup = page.getByRole('group', { name: 'Ходов в решении', exact: true });
  assert(
    (await movesGroup.getByRole('button').count()) === 6,
    'в фильтре «Ходов в решении» должно быть 6 вариантов (Любое, 1–5)',
  );
  const movesResponse = page.waitForResponse(
    (response) =>
      isNextPuzzleResponse(response) && response.url().includes('solution_moves=2'),
  );
  await movesGroup.getByRole('button', { name: '2', exact: true }).click();
  const movesPuzzle = await (await movesResponse).json();
  assert(
    (movesPuzzle.moves.length + 1) / 2 === 2,
    `фильтр ходов вернул задачу не в 2 хода: ${movesPuzzle.moves.length} полуходов`,
  );
  await page.locator('.status-card--player').waitFor({ timeout: 5000 });
  const movesAnyResponse = page.waitForResponse(
    (response) =>
      isNextPuzzleResponse(response) && !response.url().includes('solution_moves='),
  );
  await movesGroup.getByRole('button', { name: 'Любое', exact: true }).click();
  await movesAnyResponse;
  await page.locator('.solve-options > summary').click();
  log(`фильтр ходов: задача ${movesPuzzle.id} решается в 2 хода; «Любое» сбрасывает фильтр`);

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
  // Сначала неверная фигура — конь: ошибка с фигурой на доске и крестиком, затем перезапуск
  // левой стрелкой клавиатуры (как красной кнопкой) и ферзь — мат.
  await page.getByRole('button', { name: 'Конь', exact: true }).click();
  await page.locator('.status-card--wrong').waitFor({ timeout: 3000 });
  assert((await page.locator('.wrong-mark').count()) === 1, 'после неверного превращения нет крестика на поле g8');
  assert((await page.locator('.panel__actions > .btn--restart').count()) === 1, 'после ошибки нет красной кнопки перезапуска');
  await page.keyboard.press('ArrowLeft');
  await page.locator('.status-card--player').waitFor({ timeout: 3000 });
  assert((await page.locator('.wrong-mark').count()) === 0, 'после перезапуска стрелкой ← остался крестик ошибки');
  assert((await page.locator('.panel__actions > .btn--restart').count()) === 0, 'после перезапуска стрелкой ← осталась кнопка перезапуска');
  await clickSquare('g7');
  await clickSquare('g8');
  await page.locator('.promotion-choice').first().waitFor({ timeout: 3000 });
  await page.getByRole('button', { name: 'Ферзь', exact: true }).click();
  await page.locator('.status-card--solved').waitFor({ timeout: 3000 });
  assert((await page.locator('.solution-line').innerText()).trim() === 'g8=Q#', 'решение превращения не g8=Q#');
  stats = await statValues();
  assert(stats[0] === 2 && stats[1] === 2 && stats[2] === 0, `статистика после превращения: ${stats.join('/')}`);
  log(`превращение: неверный конь → ошибка, перезапуск стрелкой ←, ферзь → ${await page.locator('.solution-line').innerText()}, статистика ${stats.join('/')}`);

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
  // Регрессия: после хода и ответа соперника (когда тикает таймер и история пересчитывается)
  // выделение фигуры не должно сбрасываться, пока игрок выбирает следующий ход.
  await clickSquare('f1');
  await clickSquare('b5');
  await page.waitForFunction(
    () => (document.querySelector('.status-text')?.textContent ?? '').includes('Продолжайте'),
    null,
    { timeout: 5000 },
  );
  await sleep(500);
  await clickSquare('b1');
  await page.waitForFunction(() => document.querySelectorAll('.board-host square.move-dest').length > 0, null, { timeout: 3000 });
  await sleep(700);
  assert(
    (await page.locator('.board-host square.selected').count()) === 1,
    'выделение фигуры сбросилось после ответа соперника (таймер/рендер)',
  );
  assert(
    (await page.locator('.board-host square.move-dest').count()) > 0,
    'подсказки ходов пропали после ответа соперника',
  );
  await clickSquare('b1');
  await page.waitForFunction(() => document.querySelectorAll('.board-host square.move-dest').length === 0, null, { timeout: 3000 });
  log('после хода и ответа соперника выделение фигуры и подсказки не сбрасываются, пока идёт таймер');

  // Лимит времени на задачу: 15 секунд → «Время вышло», ходы заблокированы, можно показать решение.
  mockPayload = {
    id: 'e2e-timer',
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
  await page.locator('.solve-options > summary').click();
  const limitGroup = page.getByRole('group', { name: 'Лимит времени на задачу', exact: true });
  assert(
    (await limitGroup.getByRole('button').count()) === 6,
    'в фильтре «Лимит времени» должно быть 6 вариантов',
  );
  await limitGroup.getByRole('button', { name: '15 с', exact: true }).click();
  await page.locator('.solve-options > summary').click();
  const timerPuzzleResponse = page.waitForResponse(isNextPuzzleResponse);
  await page.getByRole('button', { name: 'Новая задача', exact: true }).click();
  await timerPuzzleResponse;
  await page.waitForFunction(
    () => {
      const timer = document.querySelector('[data-testid="solve-timer"]');
      return (
        document.querySelector('.status-card--player') !== null &&
        Boolean(timer && timer.textContent?.includes('/ 0:15'))
      );
    },
    null,
    { timeout: 5000 },
  );
  assert(
    (await page.locator('.status-card--timeout').count()) === 0,
    'до истечения лимита статус не должен быть «Время вышло»',
  );
  await page.locator('.status-card--timeout').waitFor({ state: 'visible', timeout: 20000 });
  const timeoutText = (await page.locator('.status-text').innerText()).toLowerCase();
  assert(timeoutText.includes('время вышло') && timeoutText.includes('0:15'), 'нет статуса «Время вышло» с лимитом');
  assert(
    (await page.getByRole('button', { name: 'Следующая задача', exact: true }).count()) === 1,
    'после таймаута главная кнопка должна быть «Следующая задача»',
  );
  assert(
    (await page.getByRole('button', { name: 'Продолжить вариант', exact: true }).count()) === 0,
    'после таймаута нельзя продолжать вариант',
  );
  await clickSquare('a1');
  await clickSquare('a8');
  assert(
    (await page.locator('.status-card--timeout').count()) === 1,
    'после таймаута доска должна быть заблокирована',
  );
  await page.getByRole('button', { name: 'Показать решение', exact: true }).click();
  await page.locator('.status-card--revealed').waitFor({ timeout: 10000 });
  assert((await page.locator('.solution-line').innerText()).trim().length > 0, 'после таймаута решение не показано');
  await page.locator('.solve-options > summary').click();
  await limitGroup.getByRole('button', { name: 'Без лимита', exact: true }).click();
  await page.locator('.solve-options > summary').click();
  await page.waitForFunction(
    () => {
      const timer = document.querySelector('[data-testid="solve-timer"]');
      return Boolean(timer && !timer.textContent?.includes('/'));
    },
    null,
    { timeout: 3000 },
  );
  log('лимит времени: 15 с → «Время вышло», доска заблокирована, «Показать решение» открывает ответ; «Без лимита» снимает лимит');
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

  // Раскрытие теории — всплывающая панель: заголовок, вкладки, доска и панель не сдвигаются.
  const measureLayout = () =>
    page.evaluate(() => {
      const rect = (sel) => {
        const el = document.querySelector(sel);
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return {
          top: Math.round(r.top + window.scrollY),
          left: Math.round(r.left),
          height: Math.round(r.height),
        };
      };
      return {
        topbar: rect('.topbar'),
        tabs: rect('.tabs'),
        board: rect('.board-column'),
        panel: rect('.panel--openings'),
        scrollH: document.documentElement.scrollHeight,
      };
    });
  const layoutBeforeTheory = await measureLayout();
  await sleep(500); // даём доиграть анимациям доски после загрузки задачи
  const boardSnapshotBeforeTheory = await boardSnapshot();
  await page.locator('.theory__summary').click();
  await page.locator('.theory__list--lines li').first().waitFor({ state: 'visible', timeout: 3000 });
  assert((await page.locator('.theory__list--lines li').count()) >= 5, 'в теории мало основных вариантов');
  const layoutAfterTheory = await measureLayout();
  assert(
    JSON.stringify(layoutAfterTheory) === JSON.stringify(layoutBeforeTheory),
    `раскрытие теории сдвинуло страницу: ${JSON.stringify(layoutBeforeTheory)} -> ${JSON.stringify(layoutAfterTheory)}`,
  );
  // Ходы в теории кликабельны, а вариант можно выбрать и листать стрелками ‹/› и ←/→.
  const theoryMoves = page.locator('.theory__list--lines .theory-move');
  assert((await theoryMoves.count()) >= 10, 'в теории нет кликабельных ходов');
  const waitBar = (text) =>
    page.waitForFunction(
      (needle) => (document.querySelector('.theory-preview-bar')?.textContent ?? '').includes(needle),
      text,
      { timeout: 3000 },
    );
  const navPrevTheory = page.getByRole('button', { name: 'Предыдущий ход', exact: true });
  const navNextTheory = page.getByRole('button', { name: 'Следующий ход', exact: true });
  const prevVariant = page.getByRole('button', { name: 'Предыдущий ход варианта', exact: true });
  const nextVariant = page.getByRole('button', { name: 'Следующий ход варианта', exact: true });

  // Клик по варианту «отравленная пешка» выбирает его целиком (исходная позиция варианта).
  const poisonedVariant = page
    .locator('.theory__list--lines li', { hasText: 'отравленная пешка' })
    .locator('.theory-variant-btn');
  await poisonedVariant.click();
  await waitBar('отравленная пешка');
  await waitBar('исходная позиция');
  assert((await statusText()).includes('отравленная пешка'), 'статус не сообщает выбранный вариант');
  assert((await statusText()).includes('исходная позиция'), 'статус не сообщает исходную позицию варианта');
  // Всплывающие стрелки прямо в панели теории и дублирующие их стрелки под «Показать решение».
  await page.locator('.theory-variant-nav').waitFor({ state: 'visible', timeout: 3000 });
  assert((await page.locator('.theory-variant-nav__label').innerText()).includes('0 / 13 · начало'), 'нет счётчика шагов варианта');
  assert(await navPrevTheory.isDisabled(), 'на исходной позиции варианта «Предыдущий ход» должен быть недоступен');
  assert(!(await navNextTheory.isDisabled()), 'на исходной позиции варианта «Следующий ход» должен быть доступен');
  assert(await prevVariant.isDisabled(), 'на исходной позиции варианта стрелка «‹» должна быть недоступна');
  assert(!(await nextVariant.isDisabled()), 'на исходной позиции варианта стрелка «›» должна быть доступна');
  await sleep(500);
  const variantStartSnapshot = await boardSnapshot();
  assert(variantStartSnapshot !== boardSnapshotBeforeTheory, 'выбор варианта не показал его исходную позицию');
  // «›» в панели варианта — ход 1 (Nc3), → с клавиатуры — ход 2 (Bb4), ← — снова ход 1, «‹» — к началу.
  await nextVariant.click();
  await waitBar('ход 1 из');
  assert((await page.locator('.theory-variant-nav__label').innerText()).includes('1 / 13 · Nc3'), 'счётчик не перешёл на ход 1 (Nc3)');
  assert((await page.locator('.theory-move--active').innerText()).trim() === 'Nc3', 'активным должен быть ход Nc3');
  await sleep(500);
  const firstMoveSnapshot = await boardSnapshot();
  assert(firstMoveSnapshot !== variantStartSnapshot, 'шаг вперёд по варианту не изменил позицию на доске');
  await page.keyboard.press('ArrowRight');
  await waitBar('ход 2 из');
  assert((await page.locator('.theory-variant-nav__label').innerText()).includes('2 / 13 · Bb4'), 'клавиша → должна перевести на ход Bb4');
  assert((await page.locator('.theory-move--active').innerText()).trim() === 'Bb4', 'активным должен стать ход Bb4');
  await page.keyboard.press('ArrowLeft');
  await waitBar('ход 1 из');
  assert((await page.locator('.theory-variant-nav__label').innerText()).includes('1 / 13 · Nc3'), 'клавиша ← должна вернуть на ход Nc3');
  assert((await page.locator('.theory-move--active').innerText()).trim() === 'Nc3', 'активным снова должен быть ход Nc3');
  await sleep(500);
  assert((await boardSnapshot()) === firstMoveSnapshot, 'возврат на ход 1 не совпал с первой позицией варианта');
  await prevVariant.click();
  await waitBar('исходная позиция');
  assert(await prevVariant.isDisabled(), 'в начале варианта стрелка «‹» должна остаться недоступной');
  assert(!(await nextVariant.isDisabled()), 'в начале варианта стрелка «›» должна быть доступна');
  await page.getByRole('button', { name: 'К задаче', exact: true }).click();
  await page.locator('.theory-preview-bar').waitFor({ state: 'detached', timeout: 3000 });
  await sleep(600);
  assert((await boardSnapshot()) === boardSnapshotBeforeTheory, 'после возврата к задаче позиция на доске не восстановилась');

  // Клик прямо по ходу (Bb4) открывает тот же вариант на нужном ходу; «Вернуться к задаче» работает и с плашки.
  await theoryMoves.nth(1).click();
  await waitBar('вариант Вейнваля');
  await waitBar('ход 2 из 2');
  assert((await page.locator('.theory-preview-bar').innerText()).includes('Вернуться к задаче'), 'нет кнопки возврата к задаче');
  assert((await statusText()).includes('Теория:'), 'статус не сообщает о просмотре теории');
  assert((await theoryMoves.nth(1).getAttribute('aria-pressed')) === 'true', 'активный ход теории не подсвечен');
  await sleep(400);
  assert((await boardSnapshot()) !== boardSnapshotBeforeTheory, 'клик по ходу теории не изменил позицию на доске');
  await page.locator('.theory__summary').click(); // закрываем всплывающую теорию, просмотр остаётся
  await page.getByRole('button', { name: 'Вернуться к задаче', exact: true }).click();
  await page.locator('.theory-preview-bar').waitFor({ state: 'detached', timeout: 3000 });
  await sleep(600);
  assert((await boardSnapshot()) === boardSnapshotBeforeTheory, 'после возврата к задаче позиция на доске не восстановилась');

  // Заголовок «Дебюты» и вкладки опущены к доске (как заголовок в «Задачах»), без огромных разрывов.
  const gaps = {
    titleTop: layoutBeforeTheory.topbar.top,
    titleToTabs: layoutBeforeTheory.tabs.top - (layoutBeforeTheory.topbar.top + layoutBeforeTheory.topbar.height),
    tabsToBoard: layoutBeforeTheory.board.top - (layoutBeforeTheory.tabs.top + layoutBeforeTheory.tabs.height),
  };
  assert(gaps.titleTop > 70, `заголовок «Дебюты» слишком высоко: ${gaps.titleTop}`);
  assert(gaps.titleToTabs <= 30, `слишком большой разрыв между заголовком и вкладками: ${gaps.titleToTabs}`);
  assert(gaps.tabsToBoard <= 40, `слишком большой разрыв между вкладками и доской: ${gaps.tabsToBoard}`);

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
    // Даём доиграть анимации ходов (300 мс), чтобы клики не попали в середину движения фигуры.
    await sleep(380);
    await clickSquare(from);
    await sleep(80);
    await clickSquare(to);
    if (promotion) {
      await page.locator('.promotion-choice').first().waitFor({ timeout: 3000 });
      await page.getByRole('button', { name: ROLE_LABELS[promotion], exact: true }).click();
    }
    // Даём React отрисовать ответ на ход (статус «Соперник отвечает…»), чтобы не
    // принять старую надпись «Продолжайте» за уже завершившийся ответ соперника.
    await sleep(150);
    if (i < openingPlayerMoves.length - 1) {
      // Ждём возвращения нашего хода после ответа соперника (по тексту, а не по
      // промежуточному статусу «Соперник отвечает…», который легко пропустить).
      try {
        await page.waitForFunction(
          () =>
            document.querySelector('.panel--openings .status-card--player') !== null &&
            (document.querySelector('.panel--openings .status-text')?.textContent ?? '').includes(
              'Продолжайте',
            ),
          null,
          { timeout: 8000 },
        );
      } catch (waitError) {
        const statusNow = await page.locator('.panel--openings .status-text').innerText();
        const statsNow = await statValues();
        throw new Error(
          `дебюты: ход ${i + 1}/${openingPlayerMoves.length} ${uci} не принят (задача ${attackPuzzle.id}, рейтинг ${attackPuzzle.rating}, ходы ${attackPuzzle.moves.join(' ')}); статус «${statusNow.trim()}», статистика ${statsNow.join('/')}: ${waitError.message}`,
        );
      }
    } else {
      try {
        await page.locator('.panel--openings .status-card--solved').waitFor({ timeout: 8000 });
      } catch (waitError) {
        const statusNow = await page.locator('.panel--openings .status-text').innerText();
        const statsNow = await statValues();
        throw new Error(
          `дебюты: финальный ход ${i + 1}/${openingPlayerMoves.length} ${uci} не принят (задача ${attackPuzzle.id}, рейтинг ${attackPuzzle.rating}, ходы ${attackPuzzle.moves.join(' ')}); статус «${statusNow.trim()}», статистика ${statsNow.join('/')}: ${waitError.message}`,
        );
      }
    }
  }
  let openingStats = await statValues();
  assert(
    openingStats.join('/') === '1/0/1',
    `статистика дебютов после решения: ${openingStats.join('/')} (ожидалось 1/0/1)`,
  );
  log(`ситуация «Атака на короля»: задача ${attackPuzzle.id}, решение ${(await page.locator('.solution-line').innerText()).trim()}, статистика ${openingStats.join('/')}`);

  // Продолжение варианта в дебютной задаче.
  await checkContinuation('.panel--openings', 'Вернуться к задаче');
  assert(
    (await page.locator('.panel--openings .status-text').innerText()).includes('Решено'),
    'после продолжения варианта в дебютной задаче не вернулся статус «Решено!»',
  );
  log('продолжение варианта в дебютной задаче: лучший ход и возврат к решению');

  // 9b. Тренажёр теории дебютов: вкладка «Теория» в разделе «Дебюты».
  const theoryInfoResponse = page.waitForResponse(
    (response) => response.url().endsWith('/api/theory') && response.status() === 200,
  );
  const theoryRootResponse = page.waitForResponse(
    (response) =>
      response.url().includes('/api/theory/node') &&
      response.url().includes('opening=french') &&
      response.url().endsWith('path=') &&
      response.status() === 200,
  );
  const layoutBeforeTheoryTab = await measureLayout();
  await page.getByRole('tab', { name: 'Теория', exact: true }).click();
  const theoryInfo = await (await theoryInfoResponse).json();
  const theoryRoot = await (await theoryRootResponse).json();
  assert(
    theoryInfo.openings.map((o) => o.id).join(',') === 'french,london',
    'в /api/theory должны быть французская защита и лондонская система',
  );
  assert(theoryRoot.ourTurn === true && theoryRoot.moves[0]?.uci === 'e7e6', 'корень французской защиты не тот');
  await page.locator('.panel--theory .status-card--player').waitFor({ timeout: 8000 });
  const layoutAfterTheoryTab = await measureLayout();
  for (const key of ['topbar', 'tabs', 'board']) {
    assert(
      JSON.stringify(layoutAfterTheoryTab[key]) === JSON.stringify(layoutBeforeTheoryTab[key]),
      `переключение на вкладку «Теория» сдвинуло ${key}: ${JSON.stringify(layoutBeforeTheoryTab[key])} -> ${JSON.stringify(layoutAfterTheoryTab[key])}`,
    );
  }
  assert((await page.locator('.board-host').getAttribute('class'))?.includes('orientation-black'), 'доска во французской защите не развёрнута за чёрных');
  await page.locator('.panel--theory .theory-hint__move--best').waitFor({ timeout: 3000 });
  assert((await page.locator('.panel--theory .theory-hint__move--best .theory-hint__san').innerText()).trim() === 'e6', 'подсказка не показывает главный ход e6');
  assert((await page.locator('.panel--theory .theory-hint__move--best .theory-hint__tag').innerText()).trim().toLowerCase() === 'лучший ход', 'главный ход не помечен «лучший ход»');
  let theoryStats = await statValues();
  assert(theoryStats.join('/') === '0/0/0', `стартовая статистика теории не 0/0/0: ${theoryStats.join('/')}`);
  log(`теория: загружена книга (${theoryInfo.openings.length} дебюта), французская защита, подсказка e6`);

  await sleep(500); // даём доиграть анимациям позиции
  const theoryRootSnapshot = await boardSnapshot();
  const theoryStatus = () => page.locator('.panel--theory .status-text').innerText();
  const theoryPreviewBar = page.locator('.panel--theory .theory-preview-bar');
  const theoryRestart = page.locator('.panel--theory .panel__actions > .btn--restart');
  const theoryNavPrev = page
    .locator('.panel--theory')
    .getByRole('button', { name: 'Предыдущий ход', exact: true });
  const theoryNavNext = page
    .locator('.panel--theory')
    .getByRole('button', { name: 'Следующий ход', exact: true });
  const theoryActionsButton = (name) =>
    page.locator('.panel--theory .panel__actions').getByRole('button', { name, exact: true });
  const waitTheoryBar = (needle) =>
    page.waitForFunction(
      (text) => (document.querySelector('.panel--theory .theory-preview-bar')?.textContent ?? '').includes(text),
      needle,
      { timeout: 3000 },
    );

  // Неверный ход в теории — та же механика, что в задачах: фигура остаётся на доске
  // с крестиком и подсветкой, ходы заблокированы, вместо «Начать заново» появляется
  // красная кнопка «Перезапустить задачу» (значок «↻» + текст), а стрелки листают попытку.
  await clickSquare('c7');
  await clickSquare('c5');
  await page.locator('.panel--theory .status-card--wrong').waitFor({ timeout: 3000 });
  assert(
    (await theoryStatus()).includes('Неверно — перезапустите задачу, чтобы попробовать ещё.'),
    'нет сообщения о необходимости перезапустить задачу в теории',
  );
  await page.waitForFunction(
    () => document.querySelectorAll('.board-host square.wrong-move').length === 2,
    null,
    { timeout: 3000 },
  );
  assert((await page.locator('.board-host square.wrong-move').count()) === 2, 'нет подсветки неверного хода в теории');
  assert((await page.locator('.wrong-mark').count()) === 1, 'нет крестика на поле ошибочного хода в теории');
  assert((await page.locator('.wrong-mark').innerText()).trim() === '×', 'крестик ошибки в теории не «×»');
  await theoryRestart.waitFor({ state: 'visible', timeout: 3000 });
  assert(
    (await page.locator('.panel--theory').getByRole('button', { name: 'Перезапустить задачу' }).count()) === 1,
    'в теории нет кнопки «Перезапустить задачу» после ошибки',
  );
  assert(
    (await theoryRestart.innerText()).replace(/\s+/g, ' ').trim() === '↻ Перезапустить задачу',
    `кнопка перезапуска в теории должна содержать значок «↻» и текст «Перезапустить задачу», получили «${(await theoryRestart.innerText()).trim()}»`,
  );
  assert((await theoryActionsButton('Начать заново').count()) === 0, 'в теории после ошибки «Начать заново» должна заменяться перезапуском');
  assert(
    await page.evaluate(() => {
      const btn = document.querySelector('.panel--theory .panel__actions > .btn--restart');
      const actions = document.querySelector('.panel--theory .panel__actions');
      if (!btn || !actions) return false;
      return Math.abs(btn.getBoundingClientRect().width - actions.getBoundingClientRect().width) < 1.5;
    }),
    'кнопка перезапуска в теории должна быть вытянута на всю ширину блока действий',
  );
  theoryStats = await statValues();
  assert(theoryStats.join('/') === '0/0/1', `после неверного хода в теории ожидалось 0/0/1, получили ${theoryStats.join('/')}`);
  await page.locator('.panel--theory .review-nav').waitFor({ state: 'visible', timeout: 3000 });
  assert(!(await theoryNavPrev.isDisabled()), 'после ошибки в теории стрелка «‹» должна быть доступна');
  assert(await theoryNavNext.isDisabled(), 'на последнем ходу попытки теории стрелка «›» должна быть недоступна');
  // Без автоматического отката: через 0.8 с ошибка всё ещё на доске.
  await sleep(800);
  assert((await page.locator('.panel--theory .status-card--wrong').count()) === 1, 'в теории после ошибки не должно быть автоматического отката');
  assert((await page.locator('.board-host square.wrong-move').count()) === 2, 'подсветка ошибки в теории не должна исчезать без перезапуска');
  assert((await page.locator('.wrong-mark').count()) === 1, 'крестик ошибки в теории не должен исчезать без перезапуска');
  await sleep(400);
  const theoryWrongSnapshot = await boardSnapshot();
  assert(theoryWrongSnapshot !== theoryRootSnapshot, 'ошибочный ход не изменил позицию на доске в теории');
  // Стрелки «‹» / «›» листают историю попытки прямо в тренажёре теории; → возвращает к ошибке.
  await theoryNavPrev.click();
  await page.waitForFunction(
    () =>
      (document.querySelector('.panel--theory .status-text')?.textContent ?? '').includes('Просмотр: ход 0 из 1') &&
      document.querySelector('.wrong-mark') === null,
    null,
    { timeout: 3000 },
  );
  assert(await theoryNavPrev.isDisabled(), 'в начале истории теории стрелка «‹» должна быть недоступна');
  assert(!(await theoryNavNext.isDisabled()), 'в начале истории теории стрелка «›» должна быть доступна');
  await sleep(400);
  assert((await boardSnapshot()) === theoryRootSnapshot, 'стрелка «‹» в теории не показала позицию до ошибки');
  await page.keyboard.press('ArrowRight');
  await page.locator('.panel--theory .status-card--wrong').waitFor({ timeout: 3000 });
  await page.waitForFunction(
    () => document.querySelector('.wrong-mark') !== null && document.querySelectorAll('.board-host square.wrong-move').length === 2,
    null,
    { timeout: 3000 },
  );
  // Перезапуск: позиция в начале, крестик и кнопка исчезают, история пуста, статистика сохраняется.
  await theoryRestart.click();
  await theoryRestart.waitFor({ state: 'detached', timeout: 3000 });
  await page.locator('.panel--theory .status-card--player').waitFor({ timeout: 8000 });
  assert((await theoryStatus()).includes('Ваш ход — сыграйте по теории.'), 'после перезапуска теории статус не вернулся к началу');
  assert((await page.locator('.wrong-mark').count()) === 0, 'после перезапуска теории остался крестик ошибки');
  assert((await page.locator('.board-host square.wrong-move').count()) === 0, 'после перезапуска теории осталась подсветка ошибки');
  assert(await theoryActionsButton('Начать заново').isVisible(), 'после перезапуска теории не вернулась кнопка «Начать заново»');
  assert((await page.locator('.panel--theory .review-nav').count()) === 0, 'после перезапуска теории стрелки должны исчезнуть');
  await sleep(500);
  assert((await boardSnapshot()) === theoryRootSnapshot, 'после перезапуска теории позиция не вернулась к началу');
  theoryStats = await statValues();
  assert(theoryStats.join('/') === '0/0/1', `перезапуск теории не должен менять статистику, получили ${theoryStats.join('/')}`);
  log('неверный ход в теории: крестик и подсветка без отката, кнопка «↻ Перезапустить задачу» на всю ширину, стрелки листают историю');

  // Клик по названию хода в подсказке показывает позицию после него; стрелки листают просмотр.
  const hintBestLink = page.locator('.panel--theory .theory-hint__move--best .theory-hint__san .move-link');
  assert((await hintBestLink.innerText()).trim() === 'e6', 'название хода e6 в подсказке не кликабельно');
  await hintBestLink.click();
  await theoryPreviewBar.waitFor({ state: 'visible', timeout: 3000 });
  await waitTheoryBar('Ход по теории');
  await waitTheoryBar('ход 1 из 1 (e6)');
  assert((await theoryStatus()).includes('Просмотр: Ход по теории'), 'статус не сообщает о просмотре хода из подсказки');
  assert((await hintBestLink.getAttribute('aria-pressed')) === 'true', 'клик по ходу e6 в подсказке не подсветил его');
  await sleep(500);
  const afterHintE6Snapshot = await boardSnapshot();
  assert(afterHintE6Snapshot !== theoryRootSnapshot, 'клик по ходу e6 в подсказке не показал позицию после него');
  assert(!(await theoryNavPrev.isDisabled()) && (await theoryNavNext.isDisabled()), 'на шаге 1 из 1 стрелки просмотра должны быть в краевых состояниях');
  await theoryNavPrev.click();
  await waitTheoryBar('позиция до первого хода');
  assert((await hintBestLink.getAttribute('aria-pressed')) === 'false', 'на шаге до хода подсветка e6 должна сниматься');
  await sleep(400);
  assert((await boardSnapshot()) === theoryRootSnapshot, 'стрелка «‹» в просмотре хода из подсказки не вернула исходную позицию');
  await page.keyboard.press('ArrowRight');
  await waitTheoryBar('ход 1 из 1 (e6)');
  await sleep(400);
  assert((await boardSnapshot()) === afterHintE6Snapshot, 'клавиша → не вернула позицию после хода e6');
  await page.keyboard.press('ArrowLeft');
  await waitTheoryBar('позиция до первого хода');
  await page.locator('.panel--theory').getByRole('button', { name: 'Вернуться к теории', exact: true }).click();
  await theoryPreviewBar.waitFor({ state: 'detached', timeout: 3000 });
  await page.locator('.panel--theory .status-card--player').waitFor({ timeout: 3000 });
  assert((await hintBestLink.getAttribute('aria-pressed')) === 'false', 'после возврата из просмотра подсветка хода в подсказке осталась');
  await sleep(500);
  assert((await boardSnapshot()) === theoryRootSnapshot, 'после возврата из просмотра хода позиция на доске не восстановилась');
  theoryStats = await statValues();
  assert(theoryStats.join('/') === '0/0/1', 'просмотр хода из подсказки не должен менять статистику теории');
  log('подсказка теории: клик по e6 показывает позицию после хода, стрелки ‹/› и ←/→ листают просмотр');

  // верный ход e6: соперник отвечает по книге, возвращается наш ход
  await clickSquare('e7');
  await clickSquare('e6');
  await sleep(150);
  await page.waitForFunction(
    () =>
      document.querySelector('.panel--theory .status-card--player') !== null &&
      (document.querySelector('.panel--theory .status-text')?.textContent ?? '').includes('Ваш ход'),
    null,
    { timeout: 10000 },
  );
  theoryStats = await statValues();
  assert(theoryStats.join('/') === '0/1/1', `после хода e6 ожидалось 0/1/1, получили ${theoryStats.join('/')}`);
  assert((await page.locator('.panel--theory .theory-hint__move--best').count()) === 1, 'после ответа соперника нет подсказки с главным ходом');
  // История попытки теории: стрелки «‹» / «›» и клавиши ←/→ доступны после первого хода.
  await page.locator('.panel--theory .review-nav').waitFor({ state: 'visible', timeout: 5000 });
  await sleep(500);
  const liveAfterE6Snapshot = await boardSnapshot();
  assert(!(await theoryNavPrev.isDisabled()), 'после ходов в теории стрелка «‹» должна быть доступна');
  assert(await theoryNavNext.isDisabled(), 'в текущей позиции теории стрелка «›» должна быть недоступна');
  await theoryNavPrev.click();
  await page.waitForFunction(
    () => (document.querySelector('.panel--theory .status-text')?.textContent ?? '').includes('Просмотр: ход 1 из 2'),
    null,
    { timeout: 3000 },
  );
  await sleep(400);
  const afterOurE6Snapshot = await boardSnapshot();
  assert(afterOurE6Snapshot !== liveAfterE6Snapshot, 'стрелка «‹» в теории не показала позицию после нашего хода e6');
  await page.keyboard.press('ArrowLeft');
  await page.waitForFunction(
    () => (document.querySelector('.panel--theory .status-text')?.textContent ?? '').includes('Просмотр: ход 0 из 2'),
    null,
    { timeout: 3000 },
  );
  assert(await theoryNavPrev.isDisabled(), 'в корне истории теории стрелка «‹» должна быть недоступна');
  assert(!(await theoryNavNext.isDisabled()), 'в корне истории теории стрелка «›» должна быть доступна');
  await sleep(400);
  assert((await boardSnapshot()) === theoryRootSnapshot, 'клавиша ← в теории не довела до корня дебюта');
  await page.keyboard.press('ArrowRight');
  await page.waitForFunction(
    () => (document.querySelector('.panel--theory .status-text')?.textContent ?? '').includes('Просмотр: ход 1 из 2'),
    null,
    { timeout: 3000 },
  );
  await sleep(400);
  assert((await boardSnapshot()) === afterOurE6Snapshot, 'клавиша → в теории не вернула позицию после хода e6');
  await theoryNavNext.click();
  await page.locator('.panel--theory .status-card--player').waitFor({ timeout: 3000 });
  await sleep(500);
  assert((await boardSnapshot()) === liveAfterE6Snapshot, 'стрелка «›» в теории не вернула к текущей позиции');
  log(`французская защита: e6 принят, соперник ответил, стрелки ‹/› и ←/→ листают историю, статистика теории ${theoryStats.join('/')}`);

  // лондонская система: на 1-м ходу два книжных хода, неглавный Nf3 тоже засчитывается
  const londonRootResponse = page.waitForResponse(
    (response) =>
      response.url().includes('/api/theory/node') &&
      response.url().includes('opening=london') &&
      response.url().endsWith('path=') &&
      response.status() === 200,
  );
  await page.locator('.panel--theory .opening-card', { hasText: 'Лондонская система' }).click();
  const londonTheoryRoot = await (await londonRootResponse).json();
  assert(londonTheoryRoot.moves.map((m) => m.uci).join(',') === 'd2d4,g1f3', 'в книге Лондона на 1-м ходу не d4 и Nf3');
  await page.locator('.panel--theory .status-card--player').waitFor({ timeout: 8000 });
  await sleep(500);
  const londonRootSnapshot = await boardSnapshot();
  assert((await page.locator('.board-host').getAttribute('class'))?.includes('orientation-white'), 'доска в лондонской системе не развёрнута за белых');
  assert((await page.locator('.panel--theory .badge--accent').innerText()).trim() === 'Лондонская система', 'бейдж дебюта не обновился');
  assert((await page.locator('.panel--theory .theory-hint__move').count()) === 2, 'в подсказке Лондона не два книжных хода');
  assert((await page.locator('.panel--theory .theory-hint__move--best .theory-hint__san').innerText()).trim() === 'd4', 'главный ход Лондона не d4');
  await clickSquare('g1');
  await clickSquare('f3');
  await sleep(150);
  await page.waitForFunction(
    () =>
      document.querySelector('.panel--theory .status-card--player') !== null &&
      (document.querySelector('.panel--theory .status-text')?.textContent ?? '').includes('Ваш ход'),
    null,
    { timeout: 10000 },
  );
  theoryStats = await statValues();
  assert(theoryStats.join('/') === '0/2/1', `после неглавного Nf3 ожидалось 0/2/1, получили ${theoryStats.join('/')}`);
  assert(
    (await page.locator('.panel--theory .theory-notice').innerText()).includes('Ход по теории, но главный — d4'),
    'нет пояснения, что ход книжный, но главный — d4',
  );
  // Название главного хода d4 в пояснении кликабельно: показывает позицию после d4,
  // стрелки листают просмотр, «Вернуться к теории» возвращает к текущей позиции.
  await sleep(500);
  const londonLiveSnapshot = await boardSnapshot();
  const noticeMoveLink = page.locator('.panel--theory .theory-notice .move-link');
  assert((await noticeMoveLink.innerText()).trim() === 'd4', 'название главного хода d4 в пояснении не кликабельно');
  await noticeMoveLink.click();
  await theoryPreviewBar.waitFor({ state: 'visible', timeout: 3000 });
  await waitTheoryBar('Главный ход');
  await waitTheoryBar('ход 1 из 1 (d4)');
  assert((await theoryStatus()).includes('Просмотр: Главный ход'), 'статус не сообщает о просмотре главного хода');
  assert((await page.locator('.panel--theory .theory-notice').count()) === 0, 'на время просмотра главного хода пояснение должно скрываться');
  await sleep(500);
  const londonAfterD4Snapshot = await boardSnapshot();
  assert(londonAfterD4Snapshot !== londonLiveSnapshot, 'клик по d4 в пояснении не показал позицию после главного хода');
  await theoryNavPrev.click();
  await waitTheoryBar('позиция до первого хода');
  await sleep(400);
  assert((await boardSnapshot()) === londonRootSnapshot, 'шаг назад от главного хода d4 не показал корневую позицию');
  await page.keyboard.press('ArrowRight');
  await waitTheoryBar('ход 1 из 1 (d4)');
  await sleep(400);
  assert((await boardSnapshot()) === londonAfterD4Snapshot, 'клавиша → не вернула позицию после d4');
  await page.locator('.panel--theory').getByRole('button', { name: 'Вернуться к теории', exact: true }).click();
  await theoryPreviewBar.waitFor({ state: 'detached', timeout: 3000 });
  await page.locator('.panel--theory .status-card--player').waitFor({ timeout: 3000 });
  await sleep(500);
  assert((await boardSnapshot()) === londonLiveSnapshot, 'после возврата из просмотра главного хода позиция не восстановилась');
  assert((await page.locator('.panel--theory .theory-notice').innerText()).includes('главный — d4'), 'после возврата пояснение про главный ход не вернулось');
  theoryStats = await statValues();
  assert(theoryStats.join('/') === '0/2/1', 'просмотр главного хода не должен менять статистику теории');
  log(`лондонская система: Nf3 засчитан с кликабельным пояснением «главный — d4», статистика ${theoryStats.join('/')}`);

  // режим «Линии»: проходим главную линию лондонской системы целиком
  const londonMain = theoryInfo.openings
    .find((o) => o.id === 'london')
    .lines.find((l) => l.id === 'main');
  await page.locator('.panel--theory .segmented__btn', { hasText: 'Линии' }).click();
  await page.locator('.panel--theory .status-card--player').waitFor({ timeout: 5000 });
  assert((await page.locator('.panel--theory .line-option').count()) === theoryInfo.openings[1].lines.length, 'список линий Лондона не совпал');
  assert((await page.locator('.panel--theory .line-option--active').getAttribute('title')) === londonMain.san.join(' '), 'активна не главная линия');
  assert((await page.locator('.panel--theory .theory-hint__san').innerText()).trim() === londonMain.san[0], 'подсказка линии не показывает первый ход');

  // неверный ход в линии — та же механика ошибки, что в задачах: крестик, подсветка, перезапуск
  await sleep(500);
  const lineRootSnapshot = await boardSnapshot();
  await clickSquare('e2');
  await clickSquare('e4');
  await page.locator('.panel--theory .status-card--wrong').waitFor({ timeout: 3000 });
  assert(
    (await theoryStatus()).includes('Неверно — перезапустите задачу, чтобы попробовать ещё.'),
    'в линии нет сообщения о перезапуске после ошибки',
  );
  await page.waitForFunction(
    () => document.querySelectorAll('.board-host square.wrong-move').length === 2,
    null,
    { timeout: 3000 },
  );
  assert((await page.locator('.wrong-mark').count()) === 1, 'в линии нет крестика на поле ошибочного хода');
  await theoryRestart.waitFor({ state: 'visible', timeout: 3000 });
  assert((await theoryActionsButton('Начать заново').count()) === 0, 'в линии после ошибки «Начать заново» должна заменяться перезапуском');
  await sleep(800);
  assert((await page.locator('.panel--theory .status-card--wrong').count()) === 1, 'в линии после ошибки не должно быть автоматического отката');
  assert((await page.locator('.wrong-mark').count()) === 1, 'крестик ошибки в линии исчез без перезапуска');
  theoryStats = await statValues();
  assert(theoryStats.join('/') === '0/2/2', `после ошибки в линии ожидалось 0/2/2, получили ${theoryStats.join('/')}`);
  await theoryRestart.click();
  await theoryRestart.waitFor({ state: 'detached', timeout: 3000 });
  await page.locator('.panel--theory .status-card--player').waitFor({ timeout: 3000 });
  assert((await page.locator('.wrong-mark').count()) === 0, 'после перезапуска линии остался крестик ошибки');
  assert((await page.locator('.panel--theory .theory-hint__san').innerText()).trim() === londonMain.san[0], 'после перезапуска линии подсказка не показывает первый ход');
  await sleep(400);
  assert((await boardSnapshot()) === lineRootSnapshot, 'перезапуск линии не вернул корневую позицию');
  theoryStats = await statValues();
  assert(theoryStats.join('/') === '0/2/2', 'перезапуск линии не должен менять статистику теории');
  log('неверный ход в линии: крестик на доске, кнопка «↻ Перезапустить задачу», без отката; перезапуск возвращает линию к началу');

  await playTheoryLine(londonMain);
  assert((await page.locator('.panel--theory .status-text').innerText()).includes('Линия пройдена'), 'нет сообщения «Линия пройдена»');
  const theoryTimerText = (await page.locator('.panel--theory [data-testid="solve-timer"]').innerText()).trim();
  assert(/^⏱ \d+:\d{2}$/.test(theoryTimerText), `таймер теории в неожиданном формате: «${theoryTimerText}»`);
  const londonSolutionButtons = page.locator('.panel--theory .solution-line .solution-move');
  assert((await londonSolutionButtons.count()) === londonMain.san.length, 'SAN пройденной линии не все стали кнопками');
  assert(
    (await londonSolutionButtons.allInnerTexts()).map((t) => t.trim()).join(' ') === londonMain.san.join(' '),
    'SAN пройденной линии не совпал',
  );
  theoryStats = await statValues();
  const afterLondonLine = [1, 2 + londonMain.moves.length / 2, 2];
  assert(
    theoryStats.join('/') === afterLondonLine.join('/'),
    `после прохождения линии Лондона ожидалось ${afterLondonLine.join('/')}, получили ${theoryStats.join('/')}`,
  );
  // В пройденной линии ходы в итоговой строке кликабельны: показывают позицию, стрелки листают её.
  await sleep(500);
  const londonFinalSnapshot = await boardSnapshot();
  await londonSolutionButtons.nth(0).click();
  await theoryPreviewBar.waitFor({ state: 'visible', timeout: 3000 });
  await waitTheoryBar('Пройденная линия');
  await waitTheoryBar(`ход 1 из ${londonMain.san.length} (${londonMain.san[0]})`);
  assert((await theoryStatus()).includes('Просмотр: Пройденная линия'), 'статус не сообщает о просмотре пройденной линии');
  assert((await londonSolutionButtons.nth(0).getAttribute('aria-current')) === 'true', 'клик по ходу пройденной линии не подсветил его');
  await sleep(500);
  assert((await boardSnapshot()) !== londonFinalSnapshot, 'клик по ходу пройденной линии не изменил позицию на доске');
  await page.keyboard.press('ArrowRight');
  await waitTheoryBar(`ход 2 из ${londonMain.san.length} (${londonMain.san[1]})`);
  assert((await londonSolutionButtons.nth(1).getAttribute('aria-current')) === 'true', 'стрелка → не перевела подсветку на второй ход линии');
  await page.locator('.panel--theory').getByRole('button', { name: 'Вернуться к теории', exact: true }).click();
  await theoryPreviewBar.waitFor({ state: 'detached', timeout: 3000 });
  await page.locator('.panel--theory .status-card--solved').waitFor({ timeout: 3000 });
  await sleep(500);
  assert((await boardSnapshot()) === londonFinalSnapshot, 'после возврата из просмотра пройденной линии позиция не восстановилась');
  theoryStats = await statValues();
  assert(theoryStats.join('/') === afterLondonLine.join('/'), 'просмотр пройденной линии не должен менять статистику теории');
  log(`линия Лондона пройдена: ${londonMain.san.join(' ')}, ходы в итоге кликабельны, статистика теории ${theoryStats.join('/')}`);

  // «Следующая линия» переключает на следующую линию
  await page.getByRole('button', { name: 'Следующая линия', exact: true }).click();
  await page.locator('.panel--theory .status-card--player').waitFor({ timeout: 3000 });
  assert((await page.locator('.panel--theory .badge').allInnerTexts()).some((t) => t.includes('Линия 2 из')), 'следующая линия не выбралась');
  log('следующая линия: переключение работает');

  // Главная линия французской защиты: в ней есть рокировка O-O — проверяем, что она
  // проигрывается из книги (UCI рокировки стандартный, e1g1), а не падает с ошибкой.
  const frenchMain = theoryInfo.openings
    .find((o) => o.id === 'french')
    .lines.find((l) => l.id === 'main');
  assert(frenchMain.san.includes('O-O'), 'во французской главной линии нет рокировки для проверки');
  await page.locator('.panel--theory .opening-card', { hasText: 'Французская защита' }).click();
  await page.locator('.panel--theory .status-card--player').waitFor({ timeout: 5000 });
  assert((await page.locator('.panel--theory .opening-card--active').innerText()).includes('Французская защита'), 'в режиме линий не переключился дебют');
  await page.locator('.panel--theory .line-option').first().click();
  await page.waitForFunction(
    (expected) =>
      document.querySelector('.panel--theory .line-option--active')?.getAttribute('title') === expected &&
      document.querySelector('.panel--theory .status-card--player') !== null,
    frenchMain.san.join(' '),
    { timeout: 5000 },
  );
  await playTheoryLine(frenchMain);
  assert((await page.locator('.panel--theory .status-text').innerText()).includes('Линия пройдена'), 'французская линия не завершилась');
  const frenchSolutionButtons = page.locator('.panel--theory .solution-line .solution-move');
  assert(
    (await frenchSolutionButtons.allInnerTexts()).map((t) => t.trim()).join(' ') === frenchMain.san.join(' '),
    'SAN французской линии не совпал',
  );
  theoryStats = await statValues();
  const afterFrenchLine = [2, 2 + londonMain.moves.length / 2 + frenchMain.moves.length / 2, 2];
  assert(
    theoryStats.join('/') === afterFrenchLine.join('/'),
    `после французской линии ожидалось ${afterFrenchLine.join('/')}, получили ${theoryStats.join('/')}`,
  );
  // «Главная линия и источник»: ходы главной линии кликабельны и показывают позицию после хода;
  // стрелки ←/→ листают её шаги, «Вернуться к теории» возвращает итог линии.
  await sleep(500);
  const frenchFinalSnapshot = await boardSnapshot();
  const frenchMainLineSan = theoryInfo.openings
    .find((o) => o.id === 'french')
    .mainLineSan.trim()
    .split(/\s+/)
    .filter(Boolean);
  await page.locator('.panel--theory .theory__summary').click();
  const mainLineLinks = page.locator('.panel--theory .theory__text--line .move-link');
  await mainLineLinks.first().waitFor({ state: 'visible', timeout: 3000 });
  assert((await mainLineLinks.count()) === frenchMainLineSan.length, 'не все ходы главной линии стали кликабельными');
  await mainLineLinks.nth(0).click();
  await theoryPreviewBar.waitFor({ state: 'visible', timeout: 3000 });
  await waitTheoryBar('Главная линия');
  await waitTheoryBar(`ход 1 из ${frenchMainLineSan.length} (${frenchMainLineSan[0]})`);
  assert((await theoryStatus()).includes('Просмотр: Главная линия'), 'статус не сообщает о просмотре главной линии');
  assert((await mainLineLinks.nth(0).getAttribute('aria-pressed')) === 'true', 'клик по ходу главной линии не подсветил его');
  await sleep(500);
  assert((await boardSnapshot()) !== frenchFinalSnapshot, 'клик по ходу главной линии не изменил позицию на доске');
  await page.keyboard.press('ArrowRight');
  await waitTheoryBar(`ход 2 из ${frenchMainLineSan.length} (${frenchMainLineSan[1]})`);
  assert((await mainLineLinks.nth(1).getAttribute('aria-pressed')) === 'true', 'клавиша → не перевела главную линию на второй ход');
  await page.locator('.panel--theory').getByRole('button', { name: 'Вернуться к теории', exact: true }).click();
  await theoryPreviewBar.waitFor({ state: 'detached', timeout: 3000 });
  await page.locator('.panel--theory .status-card--solved').waitFor({ timeout: 3000 });
  await page.locator('.panel--theory .theory__summary').click(); // закрываем детали
  await sleep(500);
  assert((await boardSnapshot()) === frenchFinalSnapshot, 'после возврата из просмотра главной линии позиция не восстановилась');
  theoryStats = await statValues();
  assert(theoryStats.join('/') === afterFrenchLine.join('/'), 'просмотр главной линии не должен менять статистику теории');
  log(`главная линия французской защиты с рокировкой пройдена (${frenchMain.san.length} полуходов), ходы главной линии кликабельны, статистика теории ${theoryStats.join('/')}`);

  // Продолжение варианта в теории после пройденной линии.
  await checkContinuation('.panel--theory', 'Вернуться к разбору');
  assert(
    (await page.locator('.panel--theory .status-text').innerText()).includes('Линия пройдена'),
    'после продолжения варианта в теории не вернулся статус «Линия пройдена!»',
  );
  log('продолжение варианта в теории: лучший ход и возврат к разбору');

  // возвращаемся в «Задачи» — тактическая лента и её статистика сохранились отдельно
  await page.getByRole('button', { name: 'Задачи', exact: true }).click();
  await page.waitForFunction(
    () => document.querySelector('.topbar__title')?.textContent?.trim() === 'Решать задачи',
    null,
    { timeout: 5000 },
  );
  assert(
    (await page.locator('.badge--accent').innerText()).trim() === 'Мат на последней горизонтали',
    'тактическая лента потерялась при возврате',
  );
  stats = await statValues();
  // Таймаут задачи (лимит 15 с) сбросил серию, поэтому после дебютов статистика 3/2/0.
  assert(stats.join('/') === '3/2/0', `статистика тактики изменилась после дебютов: ${stats.join('/')}`);
  log('возврат в «Задачи»: тактическая лента и статистика 3/2/0 (серия сброшена таймаутом) на месте');

  // 10. Настройки: статистика обоих разделов, подтверждение и сброс; сброс предпочтений.
  await page.getByRole('button', { name: 'Настройки', exact: true }).click();
  await page.waitForFunction(
    () => document.querySelector('.topbar__title')?.textContent?.trim() === 'Настройки',
    null,
    { timeout: 3000 },
  );
  const settingsItems = await page.locator('.settings-stats__item').allInnerTexts();
  assert(settingsItems.length === 3, `в настройках должно быть 3 блока статистики, а не ${settingsItems.length}`);
  // text-transform: uppercase делает innerText заголовков ЗАДАЧИ/ДЕБЮТЫ — сравниваем без учёта регистра
  assert(
    /задачи[\s\S]*решено:\s*3[\s\S]*ошибок:\s*2[\s\S]*серия:\s*0/i.test(settingsItems[0]),
    `в настройках неверная статистика тактики: ${JSON.stringify(settingsItems[0])}`,
  );
  assert(
    /дебюты[\s\S]*решено:\s*1[\s\S]*ошибок:\s*0[\s\S]*серия:\s*1/i.test(settingsItems[1]),
    `в настройках неверная статистика дебютов: ${JSON.stringify(settingsItems[1])}`,
  );
  const expectedTheory = [2, 2 + londonMain.moves.length / 2 + frenchMain.moves.length / 2, 2];
  assert(
    new RegExp(
      `теория дебютов[\\s\\S]*пройдено:\\s*${expectedTheory[0]}[\\s\\S]*верных ходов:\\s*${expectedTheory[1]}[\\s\\S]*ошибок:\\s*${expectedTheory[2]}`,
      'i',
    ).test(settingsItems[2]),
    `в настройках неверная статистика теории (ожидалось ${expectedTheory.join('/')}): ${JSON.stringify(settingsItems[2])}`,
  );
  // Профиль на сервере: тактика, дебютные задачи и теория записали попытки и время.
  await sleep(300);
  const profileBeforeReset = (await apiJson('/api/profile')).body;
  assert(
    (profileCategoryOf(profileBeforeReset, 'tactics')?.attempts ?? 0) >= 3,
    `в профиле нет попыток тактики: ${JSON.stringify(profileBeforeReset)}`,
  );
  assert(
    (profileCategoryOf(profileBeforeReset, 'openings')?.attempts ?? 0) >= 1,
    `в профиле нет попыток дебютных задач: ${JSON.stringify(profileBeforeReset)}`,
  );
  assert(
    (profileCategoryOf(profileBeforeReset, 'theory')?.attempts ?? 0) >= 1,
    `в профиле нет попыток теории: ${JSON.stringify(profileBeforeReset)}`,
  );
  assert(
    (profileCategoryOf(profileBeforeReset, 'theory')?.avgTimeMs ?? 0) > 0,
    'в профиле не записано время теории',
  );
  await page.locator('.profile-table').waitFor({ state: 'visible', timeout: 5000 });
  const profileTableText = await page.locator('.profile-table').innerText();
  assert(
    profileTableText.includes('Тактика') && profileTableText.includes('Теория дебютов'),
    'в настройках нет таблицы рейтинга и времени',
  );

  await page.getByRole('button', { name: 'Сбросить статистику', exact: true }).click();
  assert((await page.locator('.confirm-row__text').innerText()).includes('Обнулить'), 'нет подтверждения сброса статистики');
  await page.getByRole('button', { name: 'Отмена', exact: true }).click();
  assert(await page.getByRole('button', { name: 'Сбросить статистику', exact: true }).isVisible(), 'после отмены кнопка сброса пропала');
  await page.getByRole('button', { name: 'Сбросить статистику', exact: true }).click();
  await page.getByRole('button', { name: 'Да, сбросить', exact: true }).click();
  await page.waitForFunction(
    () => {
      const items = Array.from(document.querySelectorAll('.settings-stats__item'));
      return (
        items.length === 3 &&
        items
          .slice(0, 2)
          .every((el) => /Решено:\s*0[\s\S]*Ошибок:\s*0[\s\S]*Серия:\s*0/.test(el.textContent ?? '')) &&
        /Пройдено:\s*0[\s\S]*Верных ходов:\s*0[\s\S]*Ошибок:\s*0/.test(items[2]?.textContent ?? '')
      );
    },
    null,
    { timeout: 3000 },
  );
  await page.waitForFunction(
    () => document.querySelector('[data-testid="solved-total"] .sidebar__counter-value')?.textContent?.trim() === '0',
    null,
    { timeout: 5000 },
  );
  log('настройки: статистика сброшена во всех трёх разделах (0/0), счётчик решённых задач обнулён');

  await page.getByRole('button', { name: 'Задачи', exact: true }).click();
  await page.waitForFunction(
    () => document.querySelector('.topbar__title')?.textContent?.trim() === 'Решать задачи',
    null,
    { timeout: 3000 },
  );
  stats = await statValues();
  assert(stats.join('/') === '0/0/0', `после сброса статистика должна быть 0/0/0, получили ${stats.join('/')}`);
  log('после сброса: тактика 0/0/0');

  // сброс настроек возвращает среднюю сложность (1300–1899), «Все приёмы» и адаптивную выдачу
  await page.getByRole('button', { name: 'Настройки', exact: true }).click();
  await page.getByRole('button', { name: 'Сбросить настройки', exact: true }).click();
  await page.getByRole('button', { name: 'Да, сбросить', exact: true }).click();
  await page.getByRole('button', { name: 'Задачи', exact: true }).click();
  await page.waitForFunction(
    () =>
      document.querySelector('.toggle input')?.checked === true &&
      document.querySelector('.chip--active')?.textContent?.trim() === 'Все приёмы',
    null,
    { timeout: 8000 },
  );
  assert(
    (await page.locator('.adaptive-hint').count()) === 1,
    'после сброса настроек адаптивная выдача не включилась',
  );
  // Выключаем адаптив, чтобы проверить восстановленный ручной диапазон.
  const restoredManualResponse = page.waitForResponse(
    (response) =>
      isNextPuzzleResponse(response) &&
      response.url().includes('min_rating=1300') &&
      response.url().includes('max_rating=1899'),
  );
  await page.getByLabel('Адаптивная выдача').uncheck();
  await restoredManualResponse;
  await page.waitForFunction(
    () => document.querySelector('.segmented__btn--active')?.textContent?.trim() === 'Средняя',
    null,
    { timeout: 8000 },
  );
  assert((await buttonText(page.getByRole('button', { name: 'Минимальный рейтинг задачи', exact: true }))) === 'от 1300', 'мин. рейтинг не сбросился к 1300');
  assert((await buttonText(page.getByRole('button', { name: 'Максимальный рейтинг задачи', exact: true }))) === 'до 1899', 'макс. рейтинг не сбросился к 1899');
  log('сброс настроек: адаптивная выдача, средняя сложность 1300–1899 и «Все приёмы» восстановлены');

  // сброс настроек вернул тренажёр теории к французской защите в режиме «Соперник»
  await page.getByRole('button', { name: 'Дебюты', exact: true }).click();
  await page.locator('.panel--theory .status-card--player').waitFor({ timeout: 8000 });
  assert((await page.locator('.panel--theory .opening-card--active').innerText()).includes('Французская защита'), 'в теории не сбросился дебют');
  assert((await page.locator('.panel--theory .segmented__btn--active').innerText()).trim() === 'Соперник', 'в теории не сбросился режим');
  assert((await page.locator('.panel--theory .theory-hint__move--best .theory-hint__san').innerText()).trim() === 'e6', 'после сброса настроек подсказка теории не e6');
  theoryStats = await statValues();
  assert(theoryStats.join('/') === '0/0/0', `сброс настроек не должен менять статистику теории: ${theoryStats.join('/')}`);
  await page.locator('.eval-bar[data-eval="ready"]').waitFor({ timeout: 10000 });
  assert((await page.locator('.eval-bar').count()) === 1, 'в тренажёре теории нет столбика оценки');
  log('сброс настроек: теория снова открывает французскую защиту в режиме «Соперник», статистика 0/0/0');

  // 11. «Анализ партий»: импорт PGN с chess.com, Stockfish NNUE, тренировка ошибок и столбик оценки.
  // Чистим только партии прошлых запусков E2E (Event «E2E …»), не трогая партии пользователя.
  const staleGames = await apiJson('/api/games');
  for (const stale of staleGames.body?.games ?? []) {
    if ((stale.event ?? '').startsWith('E2E ')) {
      await apiJson(`/api/games/${stale.id}`, { method: 'DELETE' });
    }
  }
  const remainingGames = (await apiJson('/api/games')).body?.games ?? [];
  const preexistingCount = remainingGames.length;
  const engineInfo = await apiJson('/api/games/engine');
  assert(engineInfo.body?.available === true, `Stockfish не найден для E2E: ${engineInfo.body?.error ?? 'нет данных'}`);

  await page.getByRole('button', { name: 'Анализ партий', exact: true }).click();
  await page.locator('.panel--games').waitFor({ timeout: 5000 });
  assert((await page.locator('.topbar__title').innerText()).trim() === 'Анализ партий', 'заголовок не «Анализ партий»');
  assert((await page.getByRole('tab', { name: 'Партии', exact: true }).count()) === 1, 'нет вкладки «Партии»');
  assert((await page.getByRole('tab', { name: 'Тренировка ошибок', exact: true }).count()) === 1, 'нет вкладки «Тренировка ошибок»');
  await page.locator('.eval-bar').waitFor({ state: 'visible', timeout: 5000 });

  // Пороги и время анализа — системные константы, в интерфейсе их нет.
  assert((await page.locator('.game-thresholds').count()) === 0, 'блок порогов/времени анализа не должен показываться');
  assert((await page.getByLabel('Время на позицию, мс').count()) === 0, 'поле времени анализа не должно показываться');
  assert((await page.getByLabel('Неточность, %').count()) === 0, 'поле порога неточности не должно показываться');
  assert((await page.getByLabel('Ошибка, %').count()) === 0, 'поле порога ошибки не должно показываться');
  assert((await page.getByLabel('Зевок, %').count()) === 0, 'поле порога зевка не должно показываться');
  // Ник «alice» должен подсветить сторону Alice в обеих партиях (за белых и за чёрных).
  await page.getByLabel('Мой ник на chess.com').fill('alice');
  const stamp = Date.now();
  const gamesPgn = `[Event "E2E ${stamp} A"]
[Site "https://www.chess.com/game/live/1"]
[Date "2026.12.25"]
[White "Alice"]
[Black "Bob"]
[Result "0-1"]
[WhiteElo "1500"]
[BlackElo "1520"]

1. f3 e5 2. g4 Qh4# 0-1

[Event "E2E ${stamp} B"]
[Site "https://www.chess.com/game/live/2"]
[Date "2026.12.25"]
[White "Carol"]
[Black "Alice"]
[Result "1-0"]
[WhiteElo "1600"]
[BlackElo "1550"]

1. e4 e5 2. Qh5 Nc6 3. Bc4 Nf6 4. Qxf7# 1-0
`;
  await page.getByLabel('PGN для импорта').fill(gamesPgn);
  await page.getByRole('button', { name: 'Импортировать', exact: true }).click();
  const testCards = page.locator('.game-card').filter({ hasText: `E2E ${stamp}` });
  await page.waitForFunction(
    (prefix) =>
      Array.from(document.querySelectorAll('.game-card')).filter((c) => (c.textContent ?? '').includes(prefix)).length === 2,
    `E2E ${stamp}`,
    { timeout: 5000 },
  );
  assert((await page.locator('.panel--games .game-import__result').innerText()).includes('Импортировано: 2'), 'результат импорта не 2 партии');
  assert((await testCards.locator('.game-you').count()) === 2, 'ник «вы» не подсвечен у обеих партий (белые и чёрные)');
  const cardTexts = await testCards.allInnerTexts();
  assert(cardTexts.some((t) => t.includes('Alice') && t.includes('вы') && t.includes('Bob')), 'нет карточки Alice (белые) с «вы»');
  assert(cardTexts.some((t) => t.includes('Carol') && t.includes('Alice') && t.includes('вы')), 'нет карточки Alice (чёрные) с «вы»');

  // Повторный импорт того же PGN — дубли не создаются.
  await page.getByLabel('PGN для импорта').fill(gamesPgn);
  await page.getByRole('button', { name: 'Импортировать', exact: true }).click();
  await page.waitForFunction(() => (document.querySelector('.panel--games .game-import__result')?.textContent ?? '').includes('дублей: 2'), null, { timeout: 5000 });
  assert((await testCards.count()) === 2, 'дубли PGN создали лишние карточки');
  log('анализ партий: импорт PGN (2 партии, «вы» у белых и чёрных), дубли не импортируются; партии пользователя не тронуты');

  // Запускаем анализ обеих партий и ждём завершения.
  const analyzeButtons = testCards.getByRole('button', { name: 'Анализировать', exact: true });
  assert((await analyzeButtons.count()) === 2, 'у двух партий нет кнопок «Анализировать»');
  await analyzeButtons.nth(0).click();
  await analyzeButtons.nth(1).click();
  await page.waitForFunction(
    (prefix) => {
      const cards = Array.from(document.querySelectorAll('.game-card')).filter((c) =>
        (c.textContent ?? '').includes(prefix),
      );
      return cards.length === 2 && cards.every((c) => c.querySelector('.game-status-line--done') !== null);
    },
    `E2E ${stamp}`,
    { timeout: 60000 },
  );
  assert((await testCards.getByRole('button', { name: 'Переанализировать', exact: true }).count()) === 2, 'после анализа нет кнопок «Переанализировать»');
  const gamesAfter = (await apiJson('/api/games')).body.games;
  const testGames = gamesAfter.filter((g) => (g.event ?? '').startsWith(`E2E ${stamp}`));
  assert(testGames.length === 2, 'в базе не 2 партии E2E после импорта');
  const expectedTasks = [];
  for (const game of testGames) {
    const mistakesBody = (await apiJson(`/api/games/${game.id}/mistakes`)).body;
    for (const item of mistakesBody.mistakes) {
      if (item.classification === 'mistake' || item.classification === 'blunder') expectedTasks.push(item);
    }
  }
  assert(expectedTasks.length === 2, `ожидались 2 задачи (ошибка/зевок), нашли ${expectedTasks.length}`);
  assert(
    expectedTasks.some((t) => t.color === 'white') && expectedTasks.some((t) => t.color === 'black'),
    'при анализе обеих сторон задачи должны быть и за белых, и за чёрных',
  );
  log(`анализ партий: Stockfish проанализировал 2 партии, задач ${expectedTasks.length} (белые и чёрные)`);

  const task = expectedTasks.find((t) => t.color === 'white'); // партия Alice — Bob
  const task2 = expectedTasks.find((t) => t.color === 'black'); // партия Carol — Alice
  assert(task && task2, 'не нашлись задачи за белых и за чёрных в тестовых партиях');
  assert(task.gameId !== task2.gameId, 'задачи за белых и чёрных должны быть из разных тестовых партий');

  // «Тренировать ошибки» из карточки партии Alice — Bob: фильтр на одну партию
  // (глобальная лента не используется, чтобы не зависеть от партий пользователя).
  const aliceWhiteCard = testCards.filter({ hasText: 'Bob' }).filter({ hasText: 'Alice' });
  await aliceWhiteCard.getByRole('button', { name: 'Тренировать ошибки', exact: true }).click();
  await page.locator('.panel--games .status-card').waitFor({ timeout: 5000 });
  await page.waitForFunction(
    () => Array.from(document.querySelectorAll('.panel--games .badge')).some((b) => b.textContent?.includes('Ошибка 1 из 1')),
    null,
    { timeout: 5000 },
  );
  assert((await page.locator('.panel--games .game-trainer-head').innerText()).includes('Alice — Bob'), 'фильтр тренировки не на партии Alice — Bob');
  const taskSideText = task.color === 'black' ? 'Ход чёрных — найдите лучший ход.' : 'Ход белых — найдите лучший ход.';
  await page.waitForFunction((text) => (document.querySelector('.panel--games .status-text')?.textContent ?? '') === text, taskSideText, { timeout: 5000 });
  assert((await page.locator('.eval-bar').getAttribute('data-orientation')) === task.color, 'доска не развёрнута за сторону ошибки');
  await page.locator('.eval-bar[data-eval="ready"]').waitFor({ timeout: 5000 });
  assert((await page.locator('.coach-panel').count()) === 0, 'учитель не должен показываться до ответа на задачу');

  // Неверный ход: крестик, подсветка, без отката, кнопка «↻ Перезапустить задачу», стрелки истории.
  const wrongMove = new Chess(task.fen).moves({ verbose: true }).find((m) => {
    const uci = m.from + m.to + (m.promotion ?? '');
    return !m.promotion && !task.acceptedUcis.includes(uci);
  });
  assert(wrongMove, 'не найден легальный неверный ход для тренировки');
  const wrongUci = wrongMove.from + wrongMove.to;
  await clickSquare(wrongUci.slice(0, 2));
  await clickSquare(wrongUci.slice(2, 4));
  await page.locator('.panel--games .status-card--wrong').waitFor({ timeout: 3000 });
  assert((await page.locator('.panel--games .status-text').innerText()).includes('Неверно — перезапустите задачу'), 'нет статуса ошибки в тренировке');
  assert((await page.locator('.wrong-mark').count()) === 1, 'нет крестика ошибки в тренировке');
  const gameRestart = page.locator('.panel--games .panel__actions > .btn--restart');
  await gameRestart.waitFor({ state: 'visible', timeout: 3000 });
  assert((await gameRestart.innerText()).replace(/\s+/g, ' ').trim() === '↻ Перезапустить задачу', 'кнопка перезапуска в тренировке без текста');
  await sleep(800);
  assert((await page.locator('.panel--games .status-card--wrong').count()) === 1, 'в тренировке ошибка откатилась сама');
  assert((await page.locator('.wrong-mark').count()) === 1, 'крестик ошибки в тренировке исчез без перезапуска');
  const gameNavPrev = page.locator('.panel--games').getByRole('button', { name: 'Предыдущий ход', exact: true });
  const gameNavNext = page.locator('.panel--games').getByRole('button', { name: 'Следующий ход', exact: true });
  await page.locator('.panel--games .review-nav').waitFor({ state: 'visible', timeout: 3000 });
  assert(!(await gameNavPrev.isDisabled()) && (await gameNavNext.isDisabled()), 'стрелки истории в тренировке не в краевых состояниях');
  await gameNavPrev.click();
  await page.waitForFunction(() => (document.querySelector('.panel--games .status-text')?.textContent ?? '').includes('Просмотр: ход 0 из 1'), null, { timeout: 3000 });
  assert((await page.locator('.wrong-mark').count()) === 0, 'на шаге 0 истории остался крестик');
  await page.keyboard.press('ArrowRight');
  await page.locator('.panel--games .status-card--wrong').waitFor({ timeout: 3000 });
  assert((await page.locator('.wrong-mark').count()) === 1, 'клавиша → не вернула ошибочный ход');
  await gameRestart.click();
  await page.locator('.panel--games .status-card--player').waitFor({ timeout: 3000 });
  assert((await page.locator('.wrong-mark').count()) === 0, 'после перезапуска тренировки остался крестик');
  assert((await page.locator('.panel--games .review-nav').count()) === 0, 'после перезапуска тренировки остались стрелки истории');

  // Подсказка-идея (без готового хода), затем верный ход.
  await page.locator('.panel--games').getByRole('button', { name: 'Подсказка', exact: true }).click();
  const hintText = await page.locator('.game-hint__text').innerText();
  assert(hintText.length > 3, 'подсказка пустая');
  assert(!hintText.includes(task.bestSan) && !hintText.includes(task.bestUci), 'подсказка раскрывает готовый ход');
  await page.locator('.panel--games').getByRole('button', { name: 'Скрыть подсказку', exact: true }).click();
  await clickSquare(task.bestUci.slice(0, 2));
  await clickSquare(task.bestUci.slice(2, 4));
  await page.waitForFunction(() => (document.querySelector('.panel--games .status-text')?.textContent ?? '').includes('Верно!'), null, { timeout: 5000 });
  await page.locator('.game-analysis').waitFor({ state: 'visible', timeout: 3000 });
  const analysisText = await page.locator('.game-analysis').innerText();
  assert(analysisText.includes(task.bestSan) && analysisText.includes(task.playedSan), 'в разборе нет лучшего или сыгранного хода');
  assert(analysisText.includes('Оценка (за белых)') && analysisText.includes('потеря'), 'в разборе нет оценки/потери');

  // Клик по ходу варианта Stockfish: плашка, просмотр, стрелки ←/→, возврат; столбик оценки обновляется.
  const pvButtons = page.locator('.panel--games .game-analysis .solution-line .solution-move');
  assert((await pvButtons.count()) > 0, 'в разборе нет кликабельных ходов варианта');
  await pvButtons.first().click();
  await page.locator('.game-preview-bar').waitFor({ state: 'visible', timeout: 3000 });
  assert((await page.locator('.game-preview-bar').innerText()).includes('вариант Stockfish'), 'плашка просмотра варианта без подписи');
  assert((await page.locator('.game-preview-bar').innerText()).includes(`ход 1 из`), 'плашка не показывает шаг варианта');
  assert((await page.locator('.panel--games .status-text').innerText()).includes('Просмотр: вариант Stockfish'), 'статус не сообщает о просмотре варианта');
  if ((await pvButtons.count()) > 1) {
    await page.keyboard.press('ArrowRight');
    await page.waitForFunction(() => (document.querySelector('.game-preview-bar')?.textContent ?? '').includes('ход 2 из'), null, { timeout: 3000 });
    await page.keyboard.press('ArrowLeft');
    await page.waitForFunction(() => (document.querySelector('.game-preview-bar')?.textContent ?? '').includes('ход 1 из'), null, { timeout: 3000 });
  }
  await page.locator('.eval-bar[data-eval="ready"]').waitFor({ state: 'visible', timeout: 8000 });
  assert(
    /^\d+(\.\d+)?$/.test((await page.locator('.eval-bar').getAttribute('data-white-win')) ?? ''),
    'столбик оценки не показывает долю белых после просмотра варианта',
  );
  await page.locator('.panel--games').getByRole('button', { name: 'Вернуться к задаче', exact: true }).click();
  await page.locator('.game-preview-bar').waitFor({ state: 'detached', timeout: 3000 });
  assert((await page.locator('.panel--games .status-text').innerText()).includes('Верно!'), 'после возврата из варианта статус не вернулся');

  // Продолжение варианта: Stockfish отвечает, игрок продолжает выигрывать, стрелки листают историю.
  await page.locator('.panel--games').getByRole('button', { name: 'Продолжить вариант', exact: true }).click();
  await page.locator('.game-continuation').waitFor({ state: 'visible', timeout: 5000 });
  await page.waitForFunction(() => {
    const status = document.querySelector('.panel--games .status-text')?.textContent ?? '';
    const moves = document.querySelectorAll('.game-continuation .solution-move').length;
    return (
      (!status.includes('отвечает')) &&
      moves >= 1 &&
      (status.includes('Продолжение варианта — ваш ход') ||
        status.includes('Мат') ||
        status.includes('Ничья'))
    );
  }, null, { timeout: 15000 });
  const contMoves = (await page.locator('.game-continuation .solution-move').allInnerTexts()).map((t) => t.trim());
  assert(contMoves.length >= 1, 'Stockfish не сделал ответный ход в продолжении варианта');
  assert((await page.locator('.panel--games .status-text').innerText()).includes('Продолжение варианта'), 'нет статуса продолжения варианта');
  const contStatusBefore = await page.locator('.panel--games .status-text').innerText();
  if (!contStatusBefore.includes('Мат') && !contStatusBefore.includes('Ничья')) {
    // Лучший ход для нашего хода показан и кликабелен.
    const bestLink = page.locator('.game-best-move .move-link');
    await bestLink.waitFor({ state: 'visible', timeout: 10000 });
    const bestSan = (await bestLink.innerText()).trim();
    assert(bestSan.length > 0, 'лучший ход в продолжении не показан');
    assert(
      (await page.locator('.game-best-move').innerText()).includes('Лучший ход'),
      'нет подписи «Лучший ход» в продолжении',
    );
    await bestLink.click();
    await page.waitForFunction((n) => document.querySelectorAll('.game-continuation .solution-move').length >= n + 1, contMoves.length, { timeout: 5000 });
    await page.locator('.game-grade--best').first().waitFor({ state: 'visible', timeout: 5000 });
    const gradeText = await page.locator('.game-grade--best').first().innerText();
    assert(gradeText.includes(bestSan) && gradeText.includes('лучший ход'), `ход не отмечен как лучший: «${gradeText}»`);
    // Дожидаемся ответа Stockfish (или завершения партии).
    await page.waitForFunction((n) => {
      const moves = document.querySelectorAll('.game-continuation .solution-move').length;
      const status = document.querySelector('.panel--games .status-text')?.textContent ?? '';
      return moves >= n + 2 || status.includes('Мат') || status.includes('Ничья');
    }, contMoves.length, { timeout: 15000 });
    await page.waitForFunction(() => !((document.querySelector('.panel--games .status-text')?.textContent ?? '').includes('отвечает')), null, { timeout: 10000 });
    const statusAfterReply = await page.locator('.panel--games .status-text').innerText();
    if (!statusAfterReply.includes('Мат') && !statusAfterReply.includes('Ничья')) {
      await page.locator('.game-best-move .move-link').waitFor({ state: 'visible', timeout: 10000 });
    }
    await page.keyboard.press('ArrowLeft');
    await page.waitForFunction(() => (document.querySelector('.panel--games .status-text')?.textContent ?? '').includes('Просмотр: ход'), null, { timeout: 3000 });
    const contNavNext = page.locator('.panel--games').getByRole('button', { name: 'Следующий ход', exact: true });
    assert(!(await contNavNext.isDisabled()), 'в просмотре истории продолжения стрелка «›» должна быть доступна');
    await contNavNext.click();
    await page.waitForFunction(() => !((document.querySelector('.panel--games .status-text')?.textContent ?? '').includes('Просмотр: ход')), null, { timeout: 3000 });
  }
  await page.locator('.panel--games').getByRole('button', { name: 'Вернуться к разбору', exact: true }).click();
  await page.locator('.game-analysis').waitFor({ state: 'visible', timeout: 3000 });
  assert((await page.locator('.panel--games .status-text').innerText()).includes('Верно!'), 'после выхода из продолжения варианта не вернулся разбор');
  assert((await page.locator('.eval-bar__score').innerText()).trim().length > 0, 'в продолжении пропала числовая оценка');
  log('продолжение варианта: Stockfish ответил, лучший ход показан и сыгран, ход отмечен «лучший ход», стрелки истории, возврат к разбору');

  // ИИ-учитель по фактам Stockfish: вопросы, разбор хода, кликабельные линии, кандидат, кэш.
  await page.locator('.coach-panel').waitFor({ state: 'visible', timeout: 5000 });
  const whyBestResponse = page.waitForResponse(
    (response) => response.url().includes('/api/coach/ask') && response.status() === 200,
  );
  await page.locator('.coach-panel').getByRole('button', { name: 'Почему лучший ход?', exact: true }).click();
  const whyBestAnswer = await (await whyBestResponse).json();
  await page.locator('.coach-answer').waitFor({ state: 'visible', timeout: 5000 });
  assert(
    (await page.locator('.coach-answer__title').innerText()).includes(`Лучший ход — ${task.bestSan}`),
    `учитель не объяснил лучший ход ${task.bestSan}`,
  );
  assert(whyBestAnswer.best.san === task.bestSan, 'ответ учителя не совпал с лучшим ходом задачи');
  const coachFacts = await page.locator('.coach-fact').allInnerTexts();
  assert(
    coachFacts.some((text) => text.includes('Лучший ход:') && text.includes(task.bestSan)),
    `в фактах учителя нет лучшего хода: ${JSON.stringify(coachFacts)}`,
  );
  assert(
    (await page.locator('.coach-answer__text').first().innerText()).includes(task.bestSan),
    'в тексте учителя нет лучшего хода',
  );
  const coachLineButtons = page.locator('.coach-panel .coach-line .solution-move');
  assert((await coachLineButtons.count()) > 0, 'в ответе учителя нет кликабельной линии Stockfish');
  await coachLineButtons.first().click();
  await page.locator('.game-preview-bar').waitFor({ state: 'visible', timeout: 3000 });
  assert(
    (await page.locator('.game-preview-bar').innerText()).includes('вариант Stockfish'),
    'клик по линии учителя не открыл просмотр варианта',
  );
  await page.locator('.panel--games').getByRole('button', { name: 'Вернуться к задаче', exact: true }).click();
  await page.locator('.game-preview-bar').waitFor({ state: 'detached', timeout: 3000 });

  const whyPlayedResponse = page.waitForResponse(
    (response) => response.url().includes('/api/coach/ask') && response.status() === 200,
  );
  await page
    .locator('.coach-panel')
    .getByRole('button', { name: `Почему ${task.playedSan} — ошибка?`, exact: true })
    .click();
  const whyPlayedAnswer = await (await whyPlayedResponse).json();
  await page.waitForFunction(
    (san) => (document.querySelector('.coach-answer__title')?.textContent ?? '').includes(san),
    task.playedSan,
    { timeout: 5000 },
  );
  assert(whyPlayedAnswer.target && whyPlayedAnswer.target.san === task.playedSan, 'учитель разобрал не сыгранный ход');
  assert(
    whyPlayedAnswer.refutation && whyPlayedAnswer.refutation.pvSan.length > 0,
    'учитель не показал линию опровержения',
  );
  const coachText = (await page.locator('.coach-panel').innerText()).toLowerCase();
  assert(coachText.includes('опровержение:'), 'в панели учителя нет линии опровержения');
  assert(coachText.includes('потеря:'), 'в панели учителя нет потери шансов');

  // Названия ходов в тексте учителя кликабельны и показывают позицию на доске.
  assert(
    (await page.locator('.coach-answer__title .coach-move-link').count()) > 0,
    'название хода в заголовке учителя не кликабельно',
  );
  const inlineMoveLinks = page.locator('.coach-answer__text .coach-move-link');
  assert((await inlineMoveLinks.count()) > 0, 'в тексте учителя нет кликабельных названий ходов');
  await inlineMoveLinks.first().click();
  await page.locator('.game-preview-bar').waitFor({ state: 'visible', timeout: 3000 });
  assert(
    (await page.locator('.game-preview-bar').innerText()).includes('вариант Stockfish'),
    'клик по названию хода в тексте учителя не открыл просмотр варианта',
  );
  await page.locator('.panel--games').getByRole('button', { name: 'Вернуться к задаче', exact: true }).click();
  await page.locator('.game-preview-bar').waitFor({ state: 'detached', timeout: 3000 });

  // Проверка произвольного хода через поле ввода (лучший ход → вердикт «лучший»).
  const customCoachResponse = page.waitForResponse(
    (response) => response.url().includes('/api/coach/ask') && response.status() === 200,
  );
  await page.getByLabel('Другой ход для проверки').fill(task.bestSan);
  await page.locator('.coach-panel').getByRole('button', { name: 'Проверить ход', exact: true }).click();
  const customCoachAnswer = await (await customCoachResponse).json();
  assert(customCoachAnswer.target && customCoachAnswer.target.verdict === 'best', 'учитель не распознал лучший ход в поле кандидата');
  await page.waitForFunction(
    (san) => (document.querySelector('.coach-answer__title')?.textContent ?? '').includes(`Ход ${san} — лучший`),
    task.bestSan,
    { timeout: 5000 },
  );
  assert(
    (await page.locator('.coach-chip').count()) >= 2,
    'в ответе учителя нет чипов ходов для быстрой проверки',
  );

  // Повторный вопрос берётся из кэша и помечается бейджем.
  const cachedCoachResponse = page.waitForResponse(
    (response) => response.url().includes('/api/coach/ask') && response.status() === 200,
  );
  await page.locator('.coach-panel').getByRole('button', { name: 'Почему лучший ход?', exact: true }).click();
  const cachedPayload = await (await cachedCoachResponse).json();
  assert(cachedPayload.meta.cached === true, 'повторный вопрос учителю не взят из кэша');
  await page.locator('.coach-badge--cached').waitFor({ state: 'visible', timeout: 5000 });
  log('ИИ-учитель: лучший ход, разбор сыгранного хода с опровержением, кандидат из поля, кликабельные линии и кэш');

  // Последняя (единственная в фильтре) задача: «Следующая ошибка» → «Все ошибки пройдены» → «Начать заново».
  await page.locator('.panel--games').getByRole('button', { name: 'Следующая ошибка', exact: true }).click();
  await page.locator('.panel--games .game-done-note').waitFor({ state: 'visible', timeout: 5000 });
  assert((await page.locator('.panel--games .status-text').innerText()).includes('Все ошибки пройдены'), 'нет экрана «Все ошибки пройдены»');
  await page.locator('.panel--games').getByRole('button', { name: 'Начать заново', exact: true }).click();
  await page.waitForFunction(
    () => Array.from(document.querySelectorAll('.panel--games .badge')).some((b) => b.textContent?.includes('Ошибка 1 из 1')),
    null,
    { timeout: 5000 },
  );
  log('тренировка ошибок (фильтр по партии): неверный ход и перезапуск, подсказка, верный ход, разбор, вариант Stockfish, продолжение, «Все ошибки пройдены», «Начать заново»');

  // Вторая тестовая партия (Carol — Alice): «Показать ответ» в фильтре по другой партии.
  await page.getByRole('tab', { name: 'Партии', exact: true }).click();
  await testCards.first().waitFor({ state: 'visible', timeout: 5000 });
  const aliceBlackCard = testCards.filter({ hasText: 'Carol' }).filter({ hasText: 'Alice' });
  await aliceBlackCard.getByRole('button', { name: 'Тренировать ошибки', exact: true }).click();
  await page.locator('.panel--games .status-card').waitFor({ timeout: 5000 });
  await page.waitForFunction(
    () => Array.from(document.querySelectorAll('.panel--games .badge')).some((b) => b.textContent?.includes('Ошибка 1 из 1')),
    null,
    { timeout: 5000 },
  );
  assert((await page.locator('.panel--games .game-trainer-head').innerText()).includes('Carol — Alice'), 'фильтр тренировки не на партии Carol — Alice');
  const task2SideText = task2.color === 'black' ? 'Ход чёрных — найдите лучший ход.' : 'Ход белых — найдите лучший ход.';
  await page.waitForFunction((text) => (document.querySelector('.panel--games .status-text')?.textContent ?? '') === text, task2SideText, { timeout: 5000 });
  await page.locator('.panel--games').getByRole('button', { name: 'Показать ответ', exact: true }).click();
  await page.waitForFunction((san) => (document.querySelector('.panel--games .status-text')?.textContent ?? '').includes(`Ответ: лучший ход — ${san}`), task2.bestSan, { timeout: 5000 });
  assert((await page.locator('.game-analysis').innerText()).includes(task2.bestSan), 'после показа ответа нет разбора лучшего хода');
  await page.locator('.panel--games').getByRole('button', { name: 'Следующая ошибка', exact: true }).click();
  await page.locator('.panel--games .game-done-note').waitFor({ state: 'visible', timeout: 5000 });
  assert((await page.locator('.panel--games .status-text').innerText()).includes('Все ошибки пройдены'), 'нет экрана «Все ошибки пройдены» после показа ответа');
  log('вторая партия (Carol — Alice): «Показать ответ» и завершение фильтра');

  // Удаление партий через интерфейс (только тестовых; партии пользователя остаются).
  await page.getByRole('tab', { name: 'Партии', exact: true }).click();
  await testCards.first().waitFor({ state: 'visible', timeout: 5000 });
  const totalBeforeDelete = await page.locator('.game-card').count();
  assert(totalBeforeDelete === preexistingCount + 2, 'перед удалением должно быть 2 тестовые партии и партии пользователя');
  for (let i = 0; i < 2; i += 1) {
    await testCards.first().locator('.game-card__delete').click();
    await page.waitForFunction(
      (expected) => document.querySelectorAll('.game-card').length === expected,
      totalBeforeDelete - i - 1,
      { timeout: 5000 },
    );
  }
  assert((await testCards.count()) === 0, 'после удаления остались тестовые карточки');
  assert((await page.locator('.game-card').count()) === preexistingCount, 'удаление тестовых партий затронуло партии пользователя');
  if (preexistingCount === 0) {
    assert((await page.locator('.panel--games').innerText()).includes('Партий пока нет'), 'после удаления нет пустого состояния');
  } else {
    assert((await page.locator('.game-card').count()) > 0, 'партии пользователя пропали после удаления тестовых');
  }
  log('анализ партий: удаление тестовых партий работает, партии пользователя сохраняются; столбик оценки обновляется по позиции');

  // 12. Адаптивная выдача, рейтинг тренажёра и время: настройки, рост/падение рейтинга, таблица.
  const profileStart = (await apiJson('/api/profile')).body;
  const tacticsStart = profileCategoryOf(profileStart, 'tactics');
  assert(tacticsStart && tacticsStart.rated === true, 'в профиле нет рейтинговой категории тактики');
  assert(
    (profileCategoryOf(profileStart, 'game_mistakes')?.attempts ?? 0) >= 1,
    `в профиле нет попыток тренировки ошибок: ${JSON.stringify(profileStart)}`,
  );
  assert(
    (profileCategoryOf(profileStart, 'game_mistakes')?.avgTimeMs ?? 0) > 0,
    'в профиле не записано время тренировки ошибок',
  );

  // Настройки: поле рейтинга chess.com сохраняется, таблица показывает рейтинг и среднее время.
  await page.getByRole('button', { name: 'Настройки', exact: true }).click();
  await page.locator('.profile-table').waitFor({ state: 'visible', timeout: 5000 });
  const chessRatingInput = page.getByLabel('Рейтинг на chess.com');
  assert((await chessRatingInput.inputValue()).length > 0, 'не показан рейтинг chess.com');
  const chessSaveResponse = page.waitForResponse(
    (response) =>
      response.url().endsWith('/api/profile') &&
      response.request().method() === 'PUT' &&
      response.status() === 200,
  );
  await chessRatingInput.fill('1750');
  await page.getByRole('button', { name: 'Сохранить рейтинг', exact: true }).click();
  await chessSaveResponse;
  await page.waitForFunction(
    () => document.querySelector('#chess-com-rating')?.value === '1750',
    null,
    { timeout: 3000 },
  );
  const profileSaved = (await apiJson('/api/profile')).body;
  assert(
    profileSaved.chessComRating === 1750,
    `рейтинг chess.com не сохранился: ${profileSaved.chessComRating}`,
  );
  assert(
    (await page.locator('.profile-table tr[data-profile-category="game_mistakes"]').innerText()).includes('/'),
    'в таблице профиля нет строки тренировки ошибок',
  );
  log('настройки: рейтинг chess.com сохранён, таблица рейтинга и времени заполнена');

  // Задачи: включаем адаптивную выдачу и проверяем, что рейтинг тренажёра вернулся к 1750
  // (после сброса статистики попыток тактики нет).
  await page.getByRole('button', { name: 'Задачи', exact: true }).click();
  await page.waitForFunction(
    () => document.querySelector('.topbar__title')?.textContent?.trim() === 'Решать задачи',
    null,
    { timeout: 3000 },
  );
  const adaptiveOnResponse = page.waitForResponse(
    (response) => isNextPuzzleResponse(response) && response.url().includes('adaptive=true'),
  );
  await page.getByLabel('Адаптивная выдача').check();
  const adaptiveOnPuzzle = await (await adaptiveOnResponse).json();
  assert(
    Boolean(adaptiveOnPuzzle.id) && Number.isFinite(adaptiveOnPuzzle.rating),
    'адаптивная выдача не вернула задачу',
  );
  await page.waitForFunction(
    () => document.querySelector('.badge--rating')?.textContent?.includes('Рейтинг тренажёра: 1750'),
    null,
    { timeout: 5000 },
  );
  log(`адаптивная выдача: рейтинг 1750, задача ${adaptiveOnPuzzle.id} (${adaptiveOnPuzzle.rating})`);

  // Мок-задачи: таймер тикает; решение без ошибок повышает рейтинг, открытый ответ на лёгкую — понижает.
  const adaptiveBaseline = profileCategoryOf((await apiJson('/api/profile')).body, 'tactics');
  let ratingMock = {
    id: 'e2e-adaptive-high',
    fen: '7k/6pp/8/8/8/8/6PP/RR4K1 w - - 0 1',
    moves: ['a1a8'],
    rating: 3000,
    themes: ['mate', 'mateIn1', 'backRankMate', 'short'],
    motif: 'backRankMate',
    motifTitle: 'Мат на последней горизонтали',
    difficulty: 'custom',
    sideToMove: 'white',
    gameUrl: null,
  };
  await page.route('**/api/puzzles/next*', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(ratingMock) }),
  );
  const nextHighResponse = page.waitForResponse(isNextPuzzleResponse);
  await page.getByRole('button', { name: 'Новая задача', exact: true }).click();
  await nextHighResponse;
  await page.waitForFunction(
    () => Array.from(document.querySelectorAll('.badge')).some((b) => b.textContent?.includes('Рейтинг задачи: 3000')),
    null,
    { timeout: 5000 },
  );
  await page.locator('.status-card--player').waitFor();
  const timerBefore = (await page.locator('[data-testid="solve-timer"]').innerText()).trim();
  await sleep(1200);
  const timerAfter = (await page.locator('[data-testid="solve-timer"]').innerText()).trim();
  assert(timerAfter !== timerBefore, `таймер не тикает: «${timerBefore}» → «${timerAfter}»`);
  const firstAttemptResponse = page.waitForResponse(
    (response) => response.url().includes('/api/profile/attempt') && response.status() === 200,
  );
  await clickSquare('a1');
  await clickSquare('a8');
  await page.locator('.status-card--solved').waitFor({ timeout: 5000 });
  await firstAttemptResponse;
  await page.waitForFunction(
    (before) => {
      const badge = document.querySelector('.badge--rating');
      return Boolean(badge) && Number(badge.getAttribute('data-trainer-rating')) > before;
    },
    adaptiveBaseline.rating,
    { timeout: 5000 },
  );
  const afterHigh = profileCategoryOf((await apiJson('/api/profile')).body, 'tactics');
  assert(
    afterHigh.rating > adaptiveBaseline.rating,
    `рейтинг не вырос за верную сложную задачу: ${adaptiveBaseline.rating} → ${afterHigh.rating}`,
  );
  assert(
    afterHigh.attempts === adaptiveBaseline.attempts + 1,
    `попытка решения не записалась: ${afterHigh.attempts}`,
  );
  assert(afterHigh.avgTimeMs !== null, 'в профиле не записано время решения');
  log(`рейтинг вырос: ${adaptiveBaseline.rating} → ${afterHigh.rating} (задача 3000 решена, таймер ${timerAfter})`);

  // Вторая попытка: открытый ответ на лёгкую задачу понижает рейтинг.
  ratingMock = { ...ratingMock, id: 'e2e-adaptive-low', rating: 600 };
  const nextLowResponse = page.waitForResponse(isNextPuzzleResponse);
  await page.getByRole('button', { name: 'Следующая задача', exact: true }).click();
  await nextLowResponse;
  await page.waitForFunction(
    () => Array.from(document.querySelectorAll('.badge')).some((b) => b.textContent?.includes('Рейтинг задачи: 600')),
    null,
    { timeout: 5000 },
  );
  await page.locator('.status-card--player').waitFor();
  const revealAttemptResponse = page.waitForResponse(
    (response) => response.url().includes('/api/profile/attempt') && response.status() === 200,
  );
  await page.getByRole('button', { name: 'Показать решение', exact: true }).click();
  await revealAttemptResponse;
  await page.waitForFunction(
    () => document.querySelector('.status-text')?.textContent === 'Решение:',
    null,
    { timeout: 10000 },
  );
  const afterLow = profileCategoryOf((await apiJson('/api/profile')).body, 'tactics');
  assert(
    afterLow.rating < afterHigh.rating,
    `рейтинг не понизился за открытый ответ: ${afterHigh.rating} → ${afterLow.rating}`,
  );
  assert(
    afterLow.attempts === afterHigh.attempts + 1,
    'попытка открытого ответа не записалась',
  );
  log(`рейтинг понизился: ${afterHigh.rating} → ${afterLow.rating} (открыт ответ на задачу 600)`);
  await page.unroute('**/api/puzzles/next*');

  // В «Настройках» таблица показывает новое значение рейтинга и время.
  await page.getByRole('button', { name: 'Настройки', exact: true }).click();
  await page.locator('.profile-table').waitFor({ state: 'visible', timeout: 5000 });
  const tacticsRow = (await page.locator('.profile-table tr[data-profile-category="tactics"]').innerText()).replace(/\s+/g, ' ');
  assert(
    tacticsRow.includes(String(afterLow.rating)),
    `в таблице нет нового рейтинга тактики: «${tacticsRow}»`,
  );
  assert(
    tacticsRow.includes(`${afterLow.solved} / ${afterLow.attempts}`),
    `в таблице неверные попытки тактики: «${tacticsRow}»`,
  );
  log(`таблица профиля: ${tacticsRow}`);

  // Повторение ошибок: просроченная задача из очереди загружается по id и открывается в режиме повторения.
  await page.evaluate(
    (puzzleId) => {
      localStorage.setItem('trainer.mode', 'tactics');
      localStorage.setItem(
        'trainer.reviewQueue',
        JSON.stringify([
          {
            id: puzzleId,
            motif: 'fork',
            addedAt: Date.now() - 3 * 86400000,
            dueAt: Date.now() - 86400000,
            stage: 0,
            lapses: 1,
            lastResult: 'mistake',
            playedAt: Date.now() - 3 * 86400000,
          },
        ]),
      );
    },
    puzzle.id,
  );
  const reloadPuzzleResponse = page.waitForResponse(isNextPuzzleResponse);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await reloadPuzzleResponse;
  await page.locator('.status-card--player').waitFor({ timeout: 10000 });
  await page.waitForFunction(
    () => document.querySelector('[data-testid="review-due"]')?.textContent?.includes('На сегодня: 1'),
    null,
    { timeout: 5000 },
  );
  const reviewPuzzleResponse = page.waitForResponse(
    (response) =>
      response.url().includes(`/api/puzzles/${puzzle.id}`) && response.status() === 200,
  );
  await page.getByRole('button', { name: 'Повторить ошибки', exact: true }).click();
  const reviewPuzzlePayload = await (await reviewPuzzleResponse).json();
  assert(reviewPuzzlePayload.id === puzzle.id, 'режим повторения загрузил не ту задачу');
  await page.locator('.review-banner').waitFor({ state: 'visible', timeout: 5000 });
  await page.locator('.status-card--player').waitFor({ timeout: 5000 });
  assert(
    (await page.locator('.badge--accent').count()) === 0,
    'в повторении ошибок тема задачи тоже должна быть скрыта до ответа',
  );
  const normalAfterReviewResponse = page.waitForResponse(isNextPuzzleResponse);
  await page.getByRole('button', { name: 'Выйти из повторения', exact: true }).click();
  await page.locator('.review-banner').waitFor({ state: 'detached', timeout: 3000 });
  await normalAfterReviewResponse;
  await page.locator('.status-card--player').waitFor({ timeout: 5000 });
  log('повторение ошибок: просроченная задача загружена по id, тема скрыта, выход возвращает к обычным задачам');

  assert(pageErrors.length === 0, `ошибки в консоли страницы: ${pageErrors.join(' | ')} (HTTP: ${httpErrors.join(' | ')})`);
  log('E2E SMOKE: OK');
} catch (error) {
  console.error('E2E SMOKE FAILED:', error.message);
  if (pageErrors.length > 0) console.error('Ошибки страницы:', pageErrors.join(' | '), 'HTTP:', httpErrors.join(' | '));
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
