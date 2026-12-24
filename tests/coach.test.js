import test from 'node:test';
import assert from 'node:assert/strict';
import { Chess, parsePgn } from '../lib/game.js';
import { explainAttempt, moveFrom, plainText, purposeOf, standing, threatsAgainst } from '../lib/coach.js';
import { exchangeValue, forkFrom, lineOutcome, loosePieces, matePattern, mateInOne, passTurn, pinsBy, readBoard, sacrificeIn } from '../lib/tactics.js';
import { isBookPosition, loadOpenings, openingAtPosition, positionKey, traceOpening } from '../lib/openings.js';

const say = (fen, uci, phase) => plainText(purposeOf(moveFrom(fen, uci), phase)?.parts || []);

test('exchanges are counted to the end, not to the first capture', () => {
  const guarded = readBoard('4k3/3p4/4p3/3p4/8/3R4/8/4K3 w - - 0 1');
  assert.equal(exchangeValue(guarded, 'd5', 'w'), 0, 'a rook should not take a defended pawn');
  assert.equal(exchangeValue(readBoard('4k3/8/8/3p4/8/3R4/8/4K3 w - - 0 1'), 'd5', 'w'), 1);
  assert.deepEqual(loosePieces('4k3/8/8/3n4/8/3R4/8/4K3 w - - 0 1', 'b').map((item) => item.to), ['d5']);
  assert.equal(passTurn('4k3/8/8/8/8/8/4R3/4K3 b - - 0 1'), null, 'a king in check cannot pass');
});

test('forks, pins, mates and sacrifices are recognised on the board', () => {
  assert.deepEqual(forkFrom('r3k3/2N5/8/8/8/8/8/4K3 b - - 0 1', 'c7').targets.map((target) => target.square).sort(), ['a8', 'e8']);
  assert.equal(forkFrom('r2qk3/2N5/8/8/8/8/8/4K3 b - - 0 1', 'c7'), null, 'a forking piece that can be taken is no fork');
  assert.equal(pinsBy('4k3/4n3/8/8/8/8/8/4RK2 b - - 0 1', 'w')[0].pinned, 'e7');
  assert.equal(mateInOne('6k1/5ppp/8/8/8/8/8/R5K1 w - - 0 1').san, 'Ra8#');
  const back = moveFrom('6k1/5ppp/8/8/8/8/8/R5K1 w - - 0 1', 'a1a8');
  assert.equal(matePattern(back.after, back), 'back-rank mate');
  assert.equal(sacrificeIn(moveFrom('3qk3/8/8/8/8/8/8/3QK3 w - - 0 1', 'd1d8')), null);
});

test('a line is judged only once its captures have settled', () => {
  const start = '4k3/3p4/2n5/8/8/8/8/2R1K3 w - - 0 1';
  assert.equal(lineOutcome(start, ['c1c6', 'd7c6', 'e1e2'], 'w').material, -2);
  assert.equal(lineOutcome('4k3/8/2n5/8/8/8/8/2R1K3 w - - 0 1', ['c1c6', 'e8e7'], 'w').material, 3);
  assert.equal(lineOutcome('6k1/5ppp/8/8/8/8/8/R5K1 w - - 0 1', ['a1a8'], 'w').mate, 'w');
});

test('moves are described by what they really do', () => {
  assert.match(say('4k3/8/8/3n4/8/3R4/8/4K3 w - - 0 1', 'd3d5'), /wins the knight on d5, which was not defended/);
  assert.match(say('r3k3/8/8/1N6/8/8/8/4K3 w - - 0 1', 'b5c7'), /forks the king on e8 and the rook on a8/);
  assert.match(say('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', 'e2e4', 'opening'), /centre/);
  assert.match(say('rnbqk2r/pppp1ppp/5n2/2b1p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4', 'e1g1', 'opening'), /king/);
  assert.equal(purposeOf(moveFrom('4k3/8/8/8/8/8/P7/4K3 w - - 0 1', 'a2a3'), 'opening'), null, 'nothing is invented for a quiet move');
  assert.equal(moveFrom('4k3/8/8/8/8/8/P7/4K3 w - - 0 1', 'a2a5'), null);
});

test('positions and threats are put in plain words', () => {
  assert.equal(standing({ cp: 10, mate: null }), 'The position is about equal.');
  assert.equal(standing({ cp: -900, mate: null }), 'Black is winning.');
  assert.match(standing({ cp: null, mate: -4 }), /Black has a forced checkmate in 4/);
  assert.match(threatsAgainst('6k1/5ppp/8/8/8/8/8/R5K1 b - - 0 1').notes.join(), /checkmate with Ra8#/);
  assert.deepEqual(threatsAgainst('4k3/8/8/8/8/8/8/4K3 w - - 0 1').notes, []);
});

test('retry answers accept equal moves and explain the reply to weak ones', () => {
  const fen = '4k3/8/8/3n4/8/3R4/8/4K3 w - - 0 1', card = { fen, bestUci: 'd3d5', had: 0.95, phase: 'endgame' };
  assert.equal(explainAttempt({ ...card, uci: 'd3d5', evaluation: { cp: 900, mate: null, pv: [] } }).solved, true);
  assert.equal(explainAttempt({ ...card, uci: 'd3e3', evaluation: { cp: 850, mate: null, pv: [] } }).solved, true, 'an equally strong move also counts');
  const wrong = explainAttempt({ ...card, uci: 'd3d1', evaluation: { cp: 100, mate: null, pv: ['d5c3', 'd1d2'] } });
  assert.equal(wrong.solved, false);
  assert.match(plainText(wrong.parts), /Nc3/);
});

test('openings are found by position, also after a transposition', async () => {
  await loadOpenings();
  const direct = traceOpening(parsePgn('[Result "*"]\n\n1. d4 d5 2. c4 e6 *')), swapped = traceOpening(parsePgn('[Result "*"]\n\n1. c4 e6 2. d4 d5 *'));
  assert.equal(direct.name, swapped.name);
  assert.match(direct.name, /Queen's Gambit Declined/);
  assert.equal(direct.family, "Queen's Gambit Declined");
  assert.match(traceOpening(parsePgn('[Result "*"]\n\n1. e4 c5 2. Nf3 d6 3. d4 cxd4 4. Nxd4 Nf6 5. Nc3 a6 *')).name, /Najdorf/);
  assert.equal(traceOpening(parsePgn('[SetUp "1"]\n[FEN "4k3/8/8/8/8/8/P7/4K3 w - - 0 1"]\n[Result "*"]\n\n1. a4 *')).custom, true);
  const board = new Chess();
  assert.equal(openingAtPosition(board.fen()), null);
  board.move('e4');
  assert.ok(isBookPosition(board.fen()));
  assert.match(positionKey(board.fen()), /^[0-9a-z]{9}$/);
});
