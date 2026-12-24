import test from 'node:test';
import assert from 'node:assert/strict';
import { parsePgn } from '../lib/game.js';
import { ANALYSIS_VERSION, analyzeGame, buildReview, CLASSIFICATIONS, classifyMove, phaseForPosition, phasesForGame, refineClassification, scoreChangeFor, upgradeReview } from '../lib/review.js';
import { explainMove, plainText } from '../lib/coach.js';

/** Hand out prepared evaluations by position, whatever order they are asked for. */
function fakeEngine(game, evaluations, options = {}) {
  return {
    ...options,
    async newGame() {},
    async evaluate(fen) {
      const value = evaluations[game.positions.indexOf(fen)];
      if (!value) throw new Error('Missing fake evaluation.');
      return { cp: null, mate: null, bestMove: null, pv: [], lines: [], depth: 14, ...value };
    },
  };
}
const review = (pgn, evaluations) => { const game = parsePgn(pgn); return analyzeGame(game, { engine: fakeEngine(game, evaluations) }).then((result) => ({ game, result })); };
const best = (move, cp, others = []) => ({ cp, bestMove: move, pv: [move], lines: [{ move, cp, mate: null, pv: [move] }, ...others.map(([other, value]) => ({ move: other, cp: value, mate: null, pv: [other] }))] });

test('labels follow the published winning-chance thresholds', () => {
  const at = (points) => classifyMove({ points });
  assert.deepEqual([0, 0.019, 0.02, 0.049, 0.05, 0.099, 0.1, 0.199, 0.2, 0.9].map(at), ['excellent', 'excellent', 'good', 'good', 'inaccuracy', 'inaccuracy', 'mistake', 'mistake', 'blunder', 'blunder']);
  assert.equal(classifyMove({ points: 0.4, isBest: true }), 'best');
  assert.equal(classifyMove({ points: 0.4, forced: true }), 'forced');
  assert.equal(refineClassification({ base: 'best', brilliant: true, great: true }), 'brilliant');
  assert.equal(refineClassification({ base: 'blunder', miss: true }), 'miss');
  assert.equal(refineClassification({ base: 'blunder', miss: true, forced: true }), 'forced');
  assert.equal(new Set(CLASSIFICATIONS).size, 12);
});

test('the same pawn costs less once the game is already decided', async () => {
  const pgn = (note) => `[Event "${note}"]\n[Result "*"]\n\n1. a4 h5 2. a5 h4 *`;
  const level = await review(pgn('level'), [best('e2e4', 30), best('e7e5', 0), best('e2e4', 60), best('e7e5', -60), { cp: -60 }]);
  const won = await review(pgn('won'), [best('e2e4', 900), best('e7e5', 900), best('e2e4', 900), best('e7e5', 780), { cp: 780 }]);
  assert.equal(level.result.moves[2].loss, 120);
  assert.equal(won.result.moves[2].loss, 120);
  assert.equal(level.result.moves[2].classification, 'mistake');
  assert.ok(['excellent', 'good'].includes(won.result.moves[2].classification));
});

test('book moves come from the opening list and never hide a real mistake', async () => {
  const sound = await review('[Result "*"]\n\n1. e4 c5 2. Nf3 d6 *', [best('e2e4', 30), best('e7e5', 30), best('g1f3', 35), best('d7d6', 30), { cp: 32 }]);
  assert.deepEqual(sound.result.moves.map((move) => move.classification), ['book', 'book', 'book', 'book']);
  assert.match(sound.result.summary.opening.name, /^Sicilian Defense/);
  assert.equal(sound.result.summary.opening.bookPlies, 4);
  const bad = await review('[Result "*"]\n\n1. e4 e5 2. Qh5 Ke7 *', [best('e2e4', 30), best('e7e5', 30), best('g1f3', 30), best('b8c6', -30), { mate: 1 }]);
  assert.equal(bad.result.moves[3].classification, 'blunder');
  assert.equal(bad.result.moves[3].scoreChange.kind, 'allowed-mate');
});

test('a sound piece sacrifice is brilliant and an ordinary trade is not', async () => {
  // White gives up the bishop on h7 for a winning attack (the classic Greek gift).
  const greek = '[SetUp "1"]\n[FEN "rnbq1rk1/pppnbppp/4p3/3pP3/3P4/3B1N2/PPP2PPP/RNBQK2R w KQ - 0 1"]\n[Result "*"]\n\n1. Bxh7+ *';
  const gift = await review(greek, [best('d3h7', 260, [['e1g1', 40]]), { cp: 260, bestMove: 'g8h7', pv: ['g8h7', 'f3g5'] }]);
  assert.equal(gift.result.moves[0].classification, 'brilliant');
  assert.equal(gift.result.moves[0].sacrifice.piece, 'b');
  assert.match(plainText(explainMove(gift.game, gift.result, 1).parts), /bishop/i);
  const losing = await review(greek, [best('d3h7', -400, [['e1g1', -420]]), { cp: -400 }]);
  assert.notEqual(losing.result.moves[0].classification, 'brilliant');
  const trade = await review('[SetUp "1"]\n[FEN "3qk3/8/8/8/8/8/8/3QK3 w - - 0 1"]\n[Result "*"]\n\n1. Qxd8+ *', [best('d1d8', 0, [['d1d2', -10]]), { cp: 0 }]);
  assert.equal(trade.result.moves[0].classification, 'best');
});

test('great marks the only good move, and stays quiet when several are fine', async () => {
  const pgn = '[Event "Quiet"]\n[Result "*"]\n\n1. a4 h5 2. Nf3 *';
  const only = await review(pgn, [best('e2e4', 30), best('e7e5', 0), best('g1f3', 40, [['d2d4', -250]]), { cp: 40 }]);
  assert.equal(only.result.moves[2].classification, 'great');
  assert.equal(only.result.moves[2].greatReason, 'saved');
  const winning = await review(pgn, [best('e2e4', 30), best('e7e5', 0), best('g1f3', 400, [['d2d4', 40]]), { cp: 400 }]);
  assert.equal(winning.result.moves[2].greatReason, 'winning');
  const many = await review(pgn, [best('e2e4', 30), best('e7e5', 0), best('g1f3', 40, [['d2d4', 30]]), { cp: 40 }]);
  assert.equal(many.result.moves[2].classification, 'best');
});

test('handing an advantage straight back is a miss', async () => {
  const { result } = await review('[Event "Gift"]\n[Result "*"]\n\n1. a4 h5 2. a5 *', [best('e2e4', 20), best('e7e5', 0), best('e2e4', 450, [['d2d4', 440]]), { cp: 20 }]);
  assert.equal(result.moves[1].classification, 'blunder');
  assert.equal(result.moves[2].classification, 'miss');
});

test('a costly quiet move with nothing concrete against it is a mistake, not a blunder', async () => {
  const { result } = await review('[Event "Quiet"]\n[Result "*"]\n\n1. a4 h5 *', [best('e2e4', 20), best('e7e5', 0), { cp: 350 }]);
  assert.ok(result.moves[1].points >= 0.2 && result.moves[1].points < 0.3);
  assert.equal(result.moves[1].classification, 'mistake');
});

test('a mate that got away or was allowed never turns into a pawn count', async () => {
  const { game, result } = await review('[Result "0-1"]\n\n1. f3 e5 2. g4 Qh4# 0-1', [best('e2e4', 20), best('e7e5', -40), best('e2e4', -30), { mate: -1, bestMove: 'd8h4', pv: ['d8h4'], lines: [{ move: 'd8h4', mate: -1, cp: null, pv: ['d8h4'] }] }, { mate: 0, value: -100_000, terminal: 'checkmate' }]);
  assert.equal(result.moves[2].classification, 'blunder');
  assert.equal(result.moves[2].scoreChange.kind, 'allowed-mate');
  assert.equal(result.moves[3].loss, 0);
  const told = plainText(explainMove(game, result, 3).parts);
  assert.match(told, /checkmate/i);
  assert.doesNotMatch(told, /pawns?\b/i);
  assert.equal(scoreChangeFor('w', { mate: 2, value: 99_998 }, { cp: 50, value: 50 }).kind, 'missed-mate');
});

test('summaries count each move once, and ratings need a normal game', async () => {
  const { result } = await review('[SetUp "1"]\n[FEN "7k/8/8/8/8/8/8/K5r1 b - - 0 45"]\n[Result "*"]\n\n45... Rg2 *', [best('g1g8', 0), best('a1b1', 200)]);
  const black = result.summary.black;
  assert.equal(result.analysisVersion, ANALYSIS_VERSION);
  assert.equal(result.moves[0].moveNumber, 45);
  assert.equal(result.moves[0].phase, 'endgame');
  assert.equal(Object.values(black.counts).reduce((sum, count) => sum + count, 0), 1);
  assert.equal(black.phases.endgame.count, 1);
  assert.equal(black.performance.estimate, null);
  assert.equal(result.summary.white.accuracy, null);
});

test('phases follow the pieces on the board and never go backwards', () => {
  assert.equal(phaseForPosition('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'), 'opening');
  assert.equal(phaseForPosition('r4rk1/ppp2ppp/2n5/8/8/2N5/PPP2PPP/R4RK1 w - - 0 15'), 'endgame');
  assert.equal(phaseForPosition('r3r1k1/pppq1ppp/2nb1n2/8/8/2NB1N2/PPPQ1PPP/R3R1K1 w - - 0 11'), 'middlegame');
  const order = ['opening', 'middlegame', 'endgame'], phases = phasesForGame(parsePgn('[Result "*"]\n\n1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Bxc6 dxc6 5. O-O f6 6. d4 exd4 7. Qxd4 Qxd4 8. Nxd4 *'));
  for (let index = 1; index < phases.length; index += 1) assert.ok(order.indexOf(phases[index]) >= order.indexOf(phases[index - 1]));
});

test('reviews saved by an older Rookery are scored again without the engine', async () => {
  const { game, result } = await review('[WhiteElo "1200"]\n[BlackElo "1210"]\n[Result "*"]\n\n1. a4 h5 2. a5 *', [best('e2e4', 20), best('e7e5', 0), best('e2e4', 350), { cp: 20 }]);
  const old = { ...structuredClone(result), analysisVersion: 2 };
  for (const position of old.positions) delete position.lines;
  const fresh = upgradeReview(old, game);
  assert.equal(fresh.analysisVersion, ANALYSIS_VERSION);
  assert.equal(fresh.rescored, true);
  assert.equal(fresh.summary.black.accuracy, result.summary.black.accuracy);
  assert.deepEqual(fresh.positions.map((position) => position.cp), result.positions.map((position) => position.cp));
});

test('several workers give the same review as one, with progress to 100%', async () => {
  const game = parsePgn('[Result "*"]\n\n1. e4 c5 2. Nf3 d6 *'), evaluations = [best('e2e4', 30), best('c7c5', 28), best('b1c3', 35), best('d7d6', -120), { cp: -105 }];
  const progress = [];
  let closed = false;
  const one = await analyzeGame(game, { engine: fakeEngine(game, evaluations) });
  const four = await analyzeGame(game, { engine: fakeEngine(game, evaluations, { concurrency: 4, terminate() { closed = true; } }), onProgress: (event) => progress.push(event.percent) });
  assert.deepEqual(four, one);
  assert.equal(progress[0], 0);
  assert.equal(progress.at(-1), 100);
  assert.equal(closed, false, 'an engine lent to the review stays open');
});

test('bad input, failures and cancellation are reported, not swallowed', async () => {
  await assert.rejects(() => analyzeGame({}), /parsed game/i);
  const game = parsePgn('[Result "*"]\n\n1. e4 *'), controller = new AbortController();
  await assert.rejects(() => analyzeGame(game, { engine: { async newGame() {}, async evaluate() { throw new Error('worker stopped'); } } }), /worker stopped/);
  controller.abort();
  await assert.rejects(() => analyzeGame(game, { signal: controller.signal }), (error) => error?.name === 'AbortError');
  assert.throws(() => buildReview(game, []), /missing/i);
});
