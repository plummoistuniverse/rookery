import test from 'node:test';
import assert from 'node:assert/strict';
import { Chess, parsePgn } from '../lib/game.js';
import { CLASSIC_GAMES, getClassic } from '../lib/classics.js';

const expected = new Map([
  ['opera-game-1858', { moves: 33, final: 'Rd8#' }],
  ['evergreen-game-1852', { moves: 47, final: 'Bxe7#' }],
  ['immortal-game-1851', { moves: 45, final: 'Be7#' }],
]);

test('bundled classics are immutable, unique, sourced and complete', () => {
  assert.equal(Object.isFrozen(CLASSIC_GAMES), true);
  assert.equal(CLASSIC_GAMES.length, 3);
  assert.equal(new Set(CLASSIC_GAMES.map((game) => game.id)).size, CLASSIC_GAMES.length);

  for (const classic of CLASSIC_GAMES) {
    assert.equal(Object.isFrozen(classic), true);
    assert.match(classic.sourceUrl, /^https:\/\//);
    assert.ok(classic.description.length >= 70);
    const game = parsePgn(classic.pgn);
    const facts = expected.get(classic.id);
    assert.ok(facts, classic.id);
    assert.equal(game.white, classic.white);
    assert.match(classic.black, new RegExp(game.black.split(' ')[0], 'i'));
    assert.equal(game.result, '1-0');
    assert.equal(game.moves.length, facts.moves);
    assert.equal(game.moves.at(-1).san, facts.final);
    assert.equal(new Chess(game.positions.at(-1)).isCheckmate(), true);
    assert.equal(Number.parseInt(game.headers.Date, 10), classic.year);
  }
});

test('getClassic is a pure catalogue lookup', () => {
  assert.equal(getClassic('opera-game-1858'), CLASSIC_GAMES[0]);
  assert.equal(getClassic('evergreen-game-1852'), CLASSIC_GAMES[1]);
  assert.equal(getClassic('missing-game'), null);
  assert.equal(CLASSIC_GAMES.length, 3);
});
