import type { Puzzle } from '../api';

const base: Puzzle = {
  id: 'test',
  fen: '8/8/8/8/8/8/8/K6k w - - 0 1',
  moves: [],
  rating: 1000,
  themes: [],
  motif: null,
  motifTitle: 'Тактика',
  difficulty: 'easy',
  sideToMove: 'white',
  gameUrl: null,
};

export function makePuzzle(partial: Partial<Puzzle>): Puzzle {
  return { ...base, ...partial };
}

// Реальная задача Lichess 00008: FEN после первого хода соперника f2g3 (Bxg3).
export const comboPuzzle: Puzzle = makePuzzle({
  id: '00008',
  fen: 'r6k/pp2r2p/4Rp1Q/3p4/8/1N1P2b1/PqP3PP/7K w - - 0 25',
  moves: ['e6e7', 'b2b1', 'b3c1', 'b1c1', 'h6c1'],
  rating: 1866,
  themes: ['crushing', 'hangingPiece', 'long', 'middlegame'],
  motif: 'hangingPiece',
  motifTitle: 'Незащищённая фигура',
  difficulty: 'medium',
  sideToMove: 'white',
  gameUrl: 'https://lichess.org/game/787zsVup/black#48',
});

// Мат в 1 с двумя решениями: a1a8 (в базе) и b1b8 (альтернативный).
export const altMatePuzzle: Puzzle = makePuzzle({
  id: 'alt-mate',
  fen: '7k/6pp/8/8/8/8/6PP/RR4K1 w - - 0 1',
  moves: ['a1a8'],
  rating: 900,
  themes: ['mate', 'mateIn1', 'backRankMate', 'short'],
  motif: 'backRankMate',
  motifTitle: 'Мат на последней горизонтали',
  difficulty: 'easy',
  sideToMove: 'white',
});

// Превращение пешки: g7g8q — мат, g7g8n — не мат.
export const promoPuzzle: Puzzle = makePuzzle({
  id: 'promo',
  fen: '7k/5KP1/8/8/8/8/8/8 w - - 0 1',
  moves: ['g7g8q'],
  rating: 900,
  themes: ['mate', 'mateIn1', 'promotion', 'short'],
  motif: 'hangingPiece',
  motifTitle: 'Незащищённая фигура',
  difficulty: 'easy',
  sideToMove: 'white',
});
