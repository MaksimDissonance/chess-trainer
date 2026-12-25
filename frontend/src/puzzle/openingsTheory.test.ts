import { describe, expect, it } from 'vitest';
import { Chess } from 'chess.js';
import {
  parseOpeningTheoryLine,
  theoryPreviewAt,
  type TheoryMoveToken,
} from './openingsTheory';

function moveTokens(openingId: string, line: string): TheoryMoveToken[] {
  return parseOpeningTheoryLine(openingId, line).moves;
}

describe('theoryPreviewAt', () => {
  it('шаги варианта: 0 — позиция после подразумеваемого начала, далее после каждого хода', () => {
    const parsed = parseOpeningTheoryLine('french', '3.Nc3 Bb4 — вариант Вейнваля (C15)');
    const preview = theoryPreviewAt('french', 2, parsed, 0);
    expect(preview.title).toBe('вариант Вейнваля (C15)');
    expect(preview.steps).toHaveLength(3);
    expect(preview.steps[0]).toEqual({
      fen: parsed.baseFen,
      lastMove: ['d7', 'd5'],
      activeKey: null,
      san: null,
    });
    expect(preview.steps[1]).toEqual({
      fen: parsed.moves[0].fenAfter,
      lastMove: ['b1', 'c3'],
      activeKey: '2-0',
      san: 'Nc3',
    });
    expect(preview.steps[2].activeKey).toBe('2-1');
    expect(preview.steps[2].san).toBe('Bb4');
    // шаг прижимается к границам варианта
    expect(theoryPreviewAt('french', 2, parsed, 99).step).toBe(2);
    expect(theoryPreviewAt('french', 2, parsed, -5).step).toBe(0);
  });

  it('без примечания подпись — «вариант N», начало лондонской строки — начальная позиция', () => {
    const parsed = parseOpeningTheoryLine('london', '1.d4 d5 2.Nf3 Nf6');
    const preview = theoryPreviewAt('london', 4, parsed, 1);
    expect(preview.title).toBe('вариант 5');
    expect(preview.steps[0].fen).toBe(new Chess().fen());
    expect(preview.steps[0].lastMove).toBeNull();
    expect(preview.step).toBe(1);
    expect(preview.steps[1].san).toBe('d4');
  });
});

describe('parseOpeningTheoryLine', () => {
  it('разбирает строку французской защиты с подразумеваемым началом 1.e4 e6 2.d4 d5', () => {
    const parsed = parseOpeningTheoryLine('french', '3.Nc3 Bb4 — вариант Вейнваля (C15)');
    expect(parsed.moves.map((m) => m.san)).toEqual(['Nc3', 'Bb4']);
    expect(parsed.moves[0].moveNumber).toBe(3);
    expect(parsed.moves[0].lastMove).toEqual(['b1', 'c3']);
    // позиция после 1.e4 e6 2.d4 d5 3.Nc3
    const chess = new Chess();
    for (const san of ['e4', 'e6', 'd4', 'd5', 'Nc3']) chess.move(san);
    expect(parsed.moves[0].fenAfter).toBe(chess.fen());
    expect(parsed.moves[1].moveNumber).toBeNull();
    expect(parsed.moves[1].lastMove).toEqual(['f8', 'b4']);

    // примечание после тире вынесено в note и не попадает в ходы
    expect(parsed.note).toBe('вариант Вейнваля (C15)');
    expect(parsed.baseFen).not.toBe(new Chess().fen());
    expect(parsed.baseLastMove).toEqual(['d7', 'd5']);
    expect(parsed.tokens.some((t) => t.kind === 'text' && t.text.includes('Вейнваля'))).toBe(false);
  });

  it('разбирает длинную строку с шахом, взятием и рокировкой', () => {
    const tokens = moveTokens(
      'french',
      '3.Nc3 Bb4 4.e5 c5 5.a3 Bxc3+ 6.bxc3 Ne7 7.Qg4 Qc7 8.Qxg7 Rg8 9.Qxh7 — «отравленная пешка» (C18)',
    );
    expect(tokens.map((m) => m.san)).toEqual([
      'Nc3',
      'Bb4',
      'e5',
      'c5',
      'a3',
      'Bxc3+',
      'bxc3',
      'Ne7',
      'Qg4',
      'Qc7',
      'Qxg7',
      'Rg8',
      'Qxh7',
    ]);
    const chess = new Chess();
    for (const san of ['e4', 'e6', 'd4', 'd5', ...tokens.map((m) => m.san)]) chess.move(san);
    expect(tokens[tokens.length - 1].fenAfter).toBe(chess.fen());
  });

  it('разбирает лондонскую строку с рокировкой с 1-го хода', () => {
    const tokens = moveTokens(
      'london',
      '1.d4 d5 2.Nf3 Nf6 3.Bf4 e6 4.e3 c5 5.c3 Nc6 6.Nbd2 Bd6 7.Bg3 O-O 8.Bd3 — классическая лондонская (D02)',
    );
    expect(tokens.map((m) => m.san)).toEqual([
      'd4',
      'd5',
      'Nf3',
      'Nf6',
      'Bf4',
      'e6',
      'e3',
      'c5',
      'c3',
      'Nc6',
      'Nbd2',
      'Bd6',
      'Bg3',
      'O-O',
      'Bd3',
    ]);
    expect(tokens[tokens.length - 1].moveNumber).toBe(8);
    const chess = new Chess();
    for (const san of tokens.map((m) => m.san)) chess.move(san);
    expect(tokens[tokens.length - 1].fenAfter).toBe(chess.fen());
  });

  it('все строки из обоих дебютов (как в базе) разбираются без ошибок', () => {
    const lines: Record<string, string[]> = {
      french: [
        '3.Nc3 Bb4 — вариант Вейнваля (C15)',
        '3.Nc3 Nf6 4.Bg5 Be7 5.e5 Nfd7 6.Bxe7 Qxe7 — классическая система (C14)',
        '3.Nc3 Nf6 4.Bg5 dxe4 5.Nxe4 Be7 — классическая система, вариант Бёрна (C13)',
        '3.Nc3 Nf6 4.e5 Nfd7 5.f4 c5 6.Nf3 Nc6 — вариант Стейница / Болеславского (C11)',
        '3.Nd2 c5 4.exd5 exd5 5.Ngf3 Nc6 — система Тарраша, открытая система (C07–C09)',
        '3.e5 c5 4.c3 Nc6 5.Nf3 Qb6 6.a3 — атака, главная линия (C02)',
        '3.e5 c5 4.c3 Nc6 5.Nf3 Qb6 6.Bd3 cxd4 7.cxd4 Bd7 8.O-O — атака, гамбит Милнер-Барри (C02)',
        '3.exd5 exd5 4.Nf3 Nf6 5.Bd3 Bd6 6.O-O O-O — разменный вариант (C01)',
        '3.Nc3 dxe4 4.Nxe4 — вариант Рубинштейна (C10)',
      ],
      london: [
        '1.d4 d5 2.Nf3 Nf6 3.Bf4 e6 4.e3 c5 5.c3 Nc6 6.Nbd2 Bd6 7.Bg3 O-O 8.Bd3 — классическая лондонская (D02)',
        '1.d4 Nf6 2.Nf3 e6 3.Bf4 b6 4.e3 Bb7 5.Bd3 Be7 6.O-O O-O — лондонская против индийской защиты (A46)',
        '1.d4 Nf6 2.Nf3 g6 3.Bf4 Bg7 4.e3 d6 5.Be2 O-O 6.O-O — лондонская с Be2 (A48)',
        '1.d4 d5 2.Bf4 c5 3.e3 Nc6 4.Nf3 — ускоренная лондонская, контргамбит Стейнца (D00)',
        '1.d4 d5 2.Bf4 c5 3.dxc5 Nc6 4.e4 Nf6 5.e5 Ne4 — контргамбит Стейнца, принятый (D00)',
        '1.d4 Nf6 2.Bf4 c5 3.e3 Nc6 4.c3 — ускоренная лондонская против индийской защиты (A45)',
        '1.d4 Nf6 2.Nf3 d5 3.Bf4 c5 4.e3 Qb6 5.Nc3 — вариант отравленной пешки (D02)',
        '1.d4 Nf6 2.Nf3 e6 3.Bf4 — лондонская против индийской защиты (A46)',
      ],
    };
    for (const [openingId, openingLines] of Object.entries(lines)) {
      for (const line of openingLines) {
        const parsed = parseOpeningTheoryLine(openingId, line);
        expect(parsed.moves.length, line).toBeGreaterThan(0);
        // последний ход строки ведёт в корректную позицию (валидный FEN)
        expect(() => new Chess(parsed.moves[parsed.moves.length - 1].fenAfter)).not.toThrow();
      }
    }
  });
});
