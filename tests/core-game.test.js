import test from 'node:test';
import assert from 'node:assert/strict';
import { parsePgn, lineToSan } from '../lib/game.js';

const ordinary = `[Event "Friendly Match"]
[Site "Local"]
[Date "2026.11.22"]
[Round "1"]
[White "Ada"]
[Black "Turing"]
[Result "1-0"]

1. e4 {A comment.} e5 (1... c5) 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 Nf6 5. O-O Be7 1-0`;

test('parsePgn returns stable metadata, legal moves and every position', () => {
  const game = parsePgn(ordinary);
  assert.equal(game.white, 'Ada');
  assert.equal(game.black, 'Turing');
  assert.equal(game.result, '1-0');
  assert.equal(game.title, 'Ada vs Turing · Friendly Match');
  assert.equal(game.positions.length, game.moves.length + 1);
  assert.equal(game.moves[0].san, 'e4');
  assert.equal(game.moves[8].san, 'O-O');
  assert.match(game.moves[8].flags, /k/);
  assert.equal(game.moves.at(-1).after, game.positions.at(-1));
});

test('parsePgn supports custom FEN, en passant and promotion', () => {
  const enPassant = parsePgn(`[SetUp "1"]
[FEN "8/8/8/3pP3/8/8/8/K6k w - d6 0 1"]
[White "White"]
[Black "Black"]
[Result "*"]

1. exd6 *`);
  assert.match(enPassant.moves[0].flags, /e/);
  assert.equal(enPassant.moves[0].captured, 'p');
  assert.ok(enPassant.warnings.includes('This game begins from a custom position.'));

  const promotion = parsePgn(`[SetUp "1"]
[FEN "7k/P7/8/8/8/8/8/K7 w - - 0 1"]
[White "White"]
[Black "Black"]
[Result "*"]

1. a8=Q+ *`);
  assert.equal(promotion.moves[0].promotion, 'q');
  assert.equal(promotion.moves[0].san, 'a8=Q+');
});

test('parsePgn rejects malformed, unsupported, empty, oversized and multi-game input', () => {
  assert.throws(() => parsePgn(''), /Paste a PGN/);
  assert.throws(() => parsePgn('[Event "Bad"]\n\n1. e4 e9 *'), /could not be read/i);
  assert.throws(() => parsePgn('[Variant "Chess960"]\n\n1. e4 *'), /standard chess only/i);
  assert.throws(() => parsePgn('[Event "Empty"]\n[Result "*"]\n\n*'), /does not contain any moves/i);
  assert.throws(() => parsePgn(`${ordinary}\n\n[Event "Again"]\n\n1. d4 *`), /one PGN at a time/i);
  assert.throws(() => parsePgn('x'.repeat(151 * 1024)), /larger than 150 KB/i);
});

test('lineToSan validates UCI and follows legal positions', () => {
  const game = parsePgn(ordinary);
  const line = lineToSan(game.initialFen, ['e2e4', 'e7e5', 'g1f3']);
  assert.deepEqual(line.map((move) => move.san), ['e4', 'e5', 'Nf3']);
  assert.equal(line[0].from, 'e2');
  assert.equal(line[2].to, 'f3');
  assert.throws(() => lineToSan(game.initialFen, ['e2e5']), /illegal/i);
  assert.throws(() => lineToSan(game.initialFen, ['nope']), /invalid move/i);
});
