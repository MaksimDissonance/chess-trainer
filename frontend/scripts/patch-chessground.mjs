// Патч анимации chessground: плавный ход без резких старта и остановки.
//
// В chessground easing(t) вызывается от "оставшейся доли" t = 1 - progress:
// t = 1 в начале хода (смещение равно полному вектору, фигура ещё на исходном поле)
// и t = 0 в конце (смещение 0, фигура на целевом поле). Поэтому кривая должна
// удовлетворять easing(1) = 1 и easing(0) = 0.
// Здесь: easing(t) = (1 - cos(pi * t)) / 2, что даёт визуальный прогресс
// progress(x) = (1 - cos(pi * x)) / 2 — ease-in-out sine (плавный разгон и торможение).
// Длительность задаётся в Board.tsx (MOVE_ANIMATION_MS = 300).
//
// Запускается автоматически как postinstall; повторный запуск безопасен и
// обновляет ранее пропатченную строку.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const animPath = path.join(root, 'node_modules', 'chessground', 'dist', 'anim.js');

const PATCHED =
  'const easing = (t) => 0.5 * (1 - Math.cos(Math.PI * t)); // ease-in-out sine (patch: scripts/patch-chessground.mjs)';
const EASING_LINE = /^const easing = .*$/m;

if (!fs.existsSync(animPath)) {
  console.error(`[patch-chessground] не найден ${animPath}; запустите npm install`);
  process.exit(1);
}

const source = fs.readFileSync(animPath, 'utf8');
if (source.includes(PATCHED)) {
  console.log('[patch-chessground] уже пропатчено');
} else if (EASING_LINE.test(source)) {
  fs.writeFileSync(animPath, source.replace(EASING_LINE, PATCHED), 'utf8');
  console.log('[patch-chessground] анимация chessground: плавная ease-in-out sine (300 мс)');
} else {
  console.error(
    '[patch-chessground] не найдена строка easing в chessground/dist/anim.js — версия пакета изменилась, анимация останется стандартной',
  );
  process.exit(1);
}
