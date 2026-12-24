// Патч анимации chessground под манеру chess.com:
// кривая ease-in-out-cubic заменяется на ease-out (быстрый старт, плавное торможение).
// Длительность задаётся в Board.tsx (MOVE_ANIMATION_MS = 150).
// Запускается автоматически как postinstall; повторный запуск безопасен.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const animPath = path.join(root, 'node_modules', 'chessground', 'dist', 'anim.js');

const ORIGINAL =
  'const easing = (t) => (t < 0.5 ? 4 * t * t * t : (t - 1) * (2 * t - 2) * (2 * t - 2) + 1);';
const PATCHED =
  'const easing = (t) => 1 - t * t; // ease-out (patch: scripts/patch-chessground.mjs)';

if (!fs.existsSync(animPath)) {
  console.error(`[patch-chessground] не найден ${animPath}; запустите npm install`);
  process.exit(1);
}

const source = fs.readFileSync(animPath, 'utf8');
if (source.includes(PATCHED)) {
  console.log('[patch-chessground] уже пропатчено');
} else if (source.includes(ORIGINAL)) {
  fs.writeFileSync(animPath, source.replace(ORIGINAL, PATCHED), 'utf8');
  console.log('[patch-chessground] анимация chessground: ease-out');
} else {
  console.error(
    '[patch-chessground] не найдена строка easing в chessground/dist/anim.js — версия пакета изменилась, анимация останется стандартной',
  );
  process.exit(1);
}
