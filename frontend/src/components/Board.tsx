import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Chessground } from 'chessground';
import type { Api } from 'chessground/api';
import type { Color, Key } from 'chessground/types';
import { Chess } from 'chess.js';
import { computeBlockerSquares } from '../puzzle/boardHints';
import { EvalBar } from './EvalBar';

export type BoardColor = 'white' | 'black';
export type PromoRole = 'q' | 'r' | 'b' | 'n';

interface BoardProps {
  fen: string;
  orientation: BoardColor;
  /** Цвет, которым может ходить игрок; undefined — ввод заблокирован. */
  movableColor?: BoardColor;
  lastMove: [string, string] | null;
  wrongSquares?: [string, string] | null;
  /** Рисовать ли крестик на поле назначения (в задачах ошибочный ход остаётся на доске). */
  showWrongMark?: boolean;
  onMove: (from: string, to: string, promotion?: PromoRole) => void;
}

interface PromoState {
  from: string;
  to: string;
  color: BoardColor;
}

const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
const PROMO_ROLES: { role: PromoRole; pieceClass: string; label: string }[] = [
  { role: 'q', pieceClass: 'queen', label: 'Ферзь' },
  { role: 'r', pieceClass: 'rook', label: 'Ладья' },
  { role: 'b', pieceClass: 'bishop', label: 'Слон' },
  { role: 'n', pieceClass: 'knight', label: 'Конь' },
];

// Плавный ход без резких старта и остановки: 300 мс, кривая ease-in-out sine
// (патчится в chessground скриптом scripts/patch-chessground.mjs).
const MOVE_ANIMATION_MS = 300;

function squareToXY(square: string, orientation: BoardColor): { x: number; y: number } {
  const file = square.charCodeAt(0) - 97;
  const rank = Number(square[1]) - 1;
  return orientation === 'white' ? { x: file, y: 7 - rank } : { x: 7 - file, y: rank };
}

function isLightSquare(square: string): boolean {
  const file = square.charCodeAt(0) - 97;
  const rank = Number(square[1]) - 1;
  return (file + rank) % 2 === 1;
}

function toKeys(squares: [string, string] | null): Key[] | undefined {
  return squares ? [squares[0] as Key, squares[1] as Key] : undefined;
}

// chessground не знает правил: допустимые ходы для каждой фигуры нужно передавать явно.
function computeDests(chess: Chess): Map<Key, Key[]> {
  const dests = new Map<Key, Key[]>();
  for (const move of chess.moves({ verbose: true })) {
    const from = move.from as Key;
    const to = move.to as Key;
    const list = dests.get(from);
    if (list) {
      if (!list.includes(to)) list.push(to);
    } else {
      dests.set(from, [to]);
    }
  }
  return dests;
}

export function Board({ fen, orientation, movableColor, lastMove, wrongSquares, showWrongMark = true, onMove }: BoardProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const groundRef = useRef<Api | null>(null);
  const onMoveRef = useRef(onMove);
  const [promo, setPromo] = useState<PromoState | null>(null);
  const [selected, setSelected] = useState<string | null>(null);

  useEffect(() => {
    onMoveRef.current = onMove;
  }, [onMove]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    const initial = new Chess(fen);
    const initialTurn: Color = initial.turn() === 'w' ? 'white' : 'black';

    const ground = Chessground(host, {
      fen,
      orientation,
      turnColor: initialTurn,
      check: initial.inCheck() ? initialTurn : false,
      lastMove: toKeys(lastMove),
      movable: {
        free: false,
        color: movableColor,
        dests: computeDests(initial),
        showDests: true,
        events: {
          after: (orig: Key, dest: Key) => {
            const piece = ground.state.pieces.get(dest);
            if (!piece) return;
            const color: BoardColor = piece.color === 'black' ? 'black' : 'white';
            const lastRank = color === 'white' ? '8' : '1';
            if (piece.role === 'pawn' && dest[1] === lastRank) {
              setPromo({ from: orig, to: dest, color });
              return;
            }
            onMoveRef.current(orig, dest);
          },
        },
      },
      draggable: { enabled: true, showGhost: true },
      selectable: { enabled: true },
      highlight: { lastMove: true, check: true },
      animation: { enabled: true, duration: MOVE_ANIMATION_MS },
      coordinates: false,
    });
    groundRef.current = ground;

    // Chessground кеширует bounding rect доски и сбрасывает его только при resize/scroll.
    // Если доска сдвинулась из-за перестройки вёрстки (например, появились вкладки
    // раздела), клик до первого scroll попал бы в старые координаты. Сбрасываем кеш
    // в capture-фазе до того, как chessground обработает нажатие.
    const clearBoardBounds = () => ground.state.dom.bounds.clear();
    host.addEventListener('mousedown', clearBoardBounds, true);
    host.addEventListener('touchstart', clearBoardBounds, true);

    // Выбранная фигура хранится внутри chessground; зеркалим её в React-состояние,
    // чтобы рисовать кольца на своих фигурах, в которые упирается слон/ладья/ферзь.
    const syncSelected = () => {
      queueMicrotask(() => {
        const current = (ground.state.selected ?? null) as string | null;
        setSelected((prev) => (prev === current ? prev : current));
      });
    };
    host.addEventListener('mousedown', syncSelected);
    host.addEventListener('touchstart', syncSelected);
    document.addEventListener('mouseup', syncSelected);
    document.addEventListener('touchend', syncSelected);

    return () => {
      host.removeEventListener('mousedown', clearBoardBounds, true);
      host.removeEventListener('touchstart', clearBoardBounds, true);
      host.removeEventListener('mousedown', syncSelected);
      host.removeEventListener('touchstart', syncSelected);
      document.removeEventListener('mouseup', syncSelected);
      document.removeEventListener('touchend', syncSelected);
      ground.destroy();
      groundRef.current = null;
    };
    // Доска создаётся один раз; актуальные props применяет эффект синхронизации ниже.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Зависимости эффекта — примитивы, а не массивы lastMove/wrongSquares: родитель
  // (например, historyPosition) может создавать новый кортеж на каждый рендер, а рендеры
  // идут на каждом тике таймера. С массивами эффект запускался каждые 200 мс, сбрасывал
  // выделение фигуры (selectSquare(null)) и клик по фигуре «не фиксировался».
  const lastFrom = lastMove?.[0] ?? '';
  const lastTo = lastMove?.[1] ?? '';
  const wrongFrom = wrongSquares?.[0] ?? '';
  const wrongTo = wrongSquares?.[1] ?? '';

  // useLayoutEffect: позиция и допустимые ходы применяются до отрисовки кадра,
  // чтобы клик сразу после ответа соперника не попал в устаревшую позицию.
  useLayoutEffect(() => {
    const ground = groundRef.current;
    if (!ground) return;

    const chess = new Chess(fen);
    const turn: Color = chess.turn() === 'w' ? 'white' : 'black';

    if (ground.state.selected) ground.selectSquare(null);
    setSelected(null);
    setPromo(null);
    ground.set({
      fen,
      orientation,
      turnColor: turn,
      check: chess.inCheck() ? turn : false,
      lastMove: lastFrom && lastTo ? toKeys([lastFrom, lastTo]) : undefined,
      // Подсветка полей ошибочного хода рисуется фоном клеток (под фигурой), как на chess.com.
      highlight: {
        lastMove: true,
        check: true,
        custom:
          wrongFrom && wrongTo
            ? new Map<Key, string>([
                [wrongFrom as Key, 'wrong-move'],
                [wrongTo as Key, 'wrong-move'],
              ])
            : undefined,
      },
      movable: {
        free: false,
        color: movableColor,
        dests: computeDests(chess),
        showDests: true,
      },
    });
  }, [fen, orientation, movableColor, lastFrom, lastTo, wrongFrom, wrongTo]);

  function choosePromotion(role: PromoRole) {
    if (!promo) return;
    const current = promo;
    setPromo(null);
    onMoveRef.current(current.from, current.to, role);
  }

  const promoXY = promo ? squareToXY(promo.to, orientation) : null;
  const promoTop = promoXY ? (promoXY.y >= 4 ? promoXY.y - 3 : promoXY.y) : 0;
  const blockerRings =
    selected && movableColor ? computeBlockerSquares(fen, selected) : [];
  // Крестик на поле назначения ошибочного хода (как на chess.com).
  const wrongMark = wrongSquares && showWrongMark ? squareToXY(wrongSquares[1], orientation) : null;

  return (
    <>
      <EvalBar fen={fen} orientation={orientation} />
      <div className="board-wrap">
        <div className="board-host" ref={hostRef} />

        <div className="board-overlay" aria-hidden="true">
        {FILES.map((_, x) => {
          const square = orientation === 'white' ? `${FILES[x]}1` : `${FILES[7 - x]}8`;
          return (
            <span
              key={`file-${x}`}
              className={`coord coord--file ${isLightSquare(square) ? 'coord--on-light' : 'coord--on-dark'}`}
              style={{ left: `${x * 12.5}%`, top: '87.5%' }}
            >
              {square[0]}
            </span>
          );
        })}
        {Array.from({ length: 8 }, (_, y) => {
          const square = orientation === 'white' ? `a${8 - y}` : `h${y + 1}`;
          return (
            <span
              key={`rank-${y}`}
              className={`coord coord--rank ${isLightSquare(square) ? 'coord--on-light' : 'coord--on-dark'}`}
              style={{ left: 0, top: `${y * 12.5}%` }}
            >
              {square[1]}
            </span>
          );
        })}
      </div>

      {blockerRings.length > 0 && (
        <div className="board-overlay" aria-hidden="true">
          {blockerRings.map((square) => {
            const { x, y } = squareToXY(square, orientation);
            return (
              <div
                key={`ring-${square}`}
                className="hint-ring"
                style={{ left: `${x * 12.5}%`, top: `${y * 12.5}%` }}
              />
            );
          })}
        </div>
      )}

      {wrongMark && (
        <div className="board-overlay" aria-hidden="true">
          <div
            className="wrong-mark"
            style={{
              left: `${(wrongMark.x + 0.84) * 12.5}%`,
              top: `${(wrongMark.y + 0.08) * 12.5}%`,
            }}
          >
            ×
          </div>
        </div>
      )}

      {promo && promoXY && (
        <div className="board-overlay promotion" role="dialog" aria-label="Выберите фигуру для превращения">
          {PROMO_ROLES.map((item, index) => (
            <button
              key={item.role}
              type="button"
              className="promotion-choice"
              title={item.label}
              aria-label={item.label}
              style={{ left: `${promoXY.x * 12.5}%`, top: `${(promoTop + index) * 12.5}%` }}
              onClick={() => choosePromotion(item.role)}
            >
              <span className={`promo-piece ${item.pieceClass} ${promo.color}`} aria-hidden="true" />
            </button>
          ))}
        </div>
      )}
      </div>
    </>
  );
}
