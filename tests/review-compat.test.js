import test from 'node:test';
import assert from 'node:assert/strict';
import { parsePgn } from '../lib/game.js';
import { reviewIsUsable } from '../lib/review-compat.js';

function fixture() {
  const game = parsePgn('[White "Ada"]\n[Black "Grace"]\n[Result "1-0"]\n\n1. e4 e5 2. Nf3 1-0');
  const review = {
    version: 1,
    analysisVersion: 2,
    positions: game.positions.map(fen => ({ fen })),
    moves: game.moves.map(move => ({ ply: move.ply, color: move.color, san: move.san })),
    summary: { white: {}, black: {} },
  };
  return { game, review };
}

test('accepts a matching v2 review when optional derived metrics are absent', () => {
  const { game, review } = fixture();
  assert.equal(reviewIsUsable(review, game), true);
});

test('rejects reviews whose move identity does not match the parsed game', () => {
  const { game, review } = fixture();
  for (const [field, value] of [['ply', 99], ['color', 'b'], ['san', 'd4']]) {
    const changed = structuredClone(review);
    changed.moves[0][field] = value;
    assert.equal(reviewIsUsable(changed, game), false, field);
  }
});

test('rejects mismatched positions and missing or malformed side summaries', () => {
  const { game, review } = fixture();
  const wrongPosition = structuredClone(review);
  wrongPosition.positions[0].fen = 'not the game position';
  assert.equal(reviewIsUsable(wrongPosition, game), false);

  for (const summary of [{ black: {} }, { white: {}, black: [] }, { white: null, black: {} }]) {
    assert.equal(reviewIsUsable({ ...review, summary }, game), false);
  }
});

test('rejects unsupported schemas and incomplete game or review arrays', () => {
  const { game, review } = fixture();
  assert.equal(reviewIsUsable({ ...review, analysisVersion: 1 }, game), false);
  assert.equal(reviewIsUsable({ ...review, moves: review.moves.slice(1) }, game), false);
  assert.equal(reviewIsUsable({ ...review, positions: review.positions.slice(1) }, game), false);
  assert.equal(reviewIsUsable(review, { moves: game.moves }), false);
});
