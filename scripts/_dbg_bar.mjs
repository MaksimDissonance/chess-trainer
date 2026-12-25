import fs from 'node:fs';
import { chromium } from 'playwright-core';
const executablePath = ['C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', 'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'].find((p) => fs.existsSync(p));
const browser = await chromium.launch({ executablePath, headless: true });
const page = await (await browser.newContext({ viewport: { width: 1600, height: 1000 } })).newPage();
try {
  await page.goto('http://127.0.0.1:5173/', { waitUntil: 'domcontentloaded' });
  await page.locator('.status-card--player').waitFor({ timeout: 15000 });
  await page.locator('.eval-bar[data-eval="ready"]').waitFor({ timeout: 10000 });
  await page.waitForTimeout(400);
  console.log('score:', await page.locator('.eval-bar__score').innerText(), 'win:', await page.locator('.eval-bar').getAttribute('data-white-win'));
  const box = await page.locator('.eval-bar').boundingBox();
  const label = await page.locator('.eval-bar__score').boundingBox();
  const board = await page.locator('.board-wrap').boundingBox();
  console.log('bar', JSON.stringify(box), 'label', JSON.stringify(label), 'board', JSON.stringify(board));
  await page.screenshot({ path: 'C:\\Users\\maksi\\AppData\\Local\\Temp\\evalbar_new.png' });
  await page.screenshot({ path: 'C:\\Users\\maksi\\AppData\\Local\\Temp\\evalbar_new_crop.png', clip: { x: 230, y: 110, width: 800, height: 840 } });
} finally { await browser.close(); }
