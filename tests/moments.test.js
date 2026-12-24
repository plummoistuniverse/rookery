import test from 'node:test';
import assert from 'node:assert/strict';
import { parsePgn } from '../lib/game.js';
import { focusColors, keyMoments } from '../lib/moments.js';
import { buildDeck, dueCards, gradeCard, INTERVALS, playerColorIn } from '../lib/practice.js';
import { gameStory, lessonsFor, turningPoint } from '../lib/story.js';
import { annotatedPgn, reviewText } from '../lib/export.js';
import { buildReview } from '../lib/review.js';
import { loadOpenings } from '../lib/openings.js';

await loadOpenings();
// Black weakens the king on move 3, White gives the advantage straight back, then Black errs again.
const PGN = '[Event "Test {game}"]\n[White "Ada"]\n[Black "Grace \\"G\\" Hopper"]\n[WhiteElo "1200"]\n[BlackElo "1250"]\n[Result "1-0"]\n\n1. e4 {[%clk 0:05:00]} e5 {[%clk 0:05:00]} 2. Nf3 {[%clk 0:04:58]} Nc6 {[%clk 0:04:59]} 3. Bb5 {[%clk 0:04:50]} Ke7 {[%clk 0:04:58]} 4. a3 {[%clk 0:04:49]} Nd4 {[%clk 0:04:57]} 5. Nxd4 1-0';
const line = (move, cp) => ({ cp, mate: null, bestMove: move, pv: [move], depth: 14, lines: [{ move, cp, mate: null, pv: [move] }] });
const game = parsePgn(PGN);
const review = buildReview(game, [line('e2e4', 30), line('e7e5', 30), line('g1f3', 30), line('b8c6', 30), line('f1b5', 30), line('a7a6', 30), line('d2d4', 260), line('a7a6', 0), line('f3d4', 900), line('e5d4', 900)]);
const record = { id: 'one', pgn: PGN, updatedAt: 1, review };

test('key moments start where the opening ends and follow the chosen side', () => {
  const both = keyMoments(review), black = keyMoments(review, ['b']);
  assert.equal(both[0].kind, 'opening');
  assert.deepEqual(both.map((moment) => moment.ply), [...both.map((moment) => moment.ply)].sort((a, b) => a - b));
  assert.ok(black.filter((moment) => moment.kind === 'error').every((moment) => moment.color === 'b'));
  assert.ok(both.length > black.length);
  assert.deepEqual(focusColors({ playerColor: 'b' }), ['b']);
  assert.deepEqual(focusColors({ playerColor: 'b', focus: 'opponent' }), ['w']);
  assert.deepEqual(focusColors({ playerColor: null }), ['w', 'b']);
});

test('the story names the result, the more accurate side and the turning point', () => {
  assert.equal(turningPoint(game, review).ply, 8);
  assert.match(gameStory(game, review), /^White won\..*turned on 4… Nd4\./);
  assert.match(gameStory(game, review, 'b'), /^This one got away.*your move\.$/);
  const lessons = lessonsFor(game, review, ['b']);
  assert.ok(lessons.length >= 1);
  assert.ok(lessons.some((lesson) => lesson.theme === 'time'), 'two errors played in a second or so');
});

test('practice uses only your own mistakes and spaces them out', () => {
  assert.equal(playerColorIn(game, ['  ADA ']), 'w');
  assert.equal(playerColorIn(game, ['nobody']), null);
  const mine = buildDeck([record], { names: ['Ada'] }), everyone = buildDeck([record]);
  assert.ok(mine.length >= 1 && mine.every((card) => card.color === 'w'));
  assert.ok(everyone.length > mine.length);
  assert.deepEqual(buildDeck([{ ...record, sample: true }]), []);
  assert.deepEqual(buildDeck([{ id: 'plain', pgn: PGN }]), []);
  const now = Date.now(), once = gradeCard(mine[0], { clean: true }, now);
  assert.equal(once.due - now, 86_400_000);
  assert.equal(gradeCard({ ...mine[0], ...once, box: 5 }, { clean: true }, now).due - now, INTERVALS[5] * 86_400_000);
  assert.equal(gradeCard({ ...mine[0], ...once }, { clean: false }, now).box, 0);
  const later = buildDeck([record], { names: ['Ada'], progress: { cards: { [mine[0].key]: once } } });
  assert.equal(dueCards(later, now).length, mine.length - 1);
});

test('the exported PGN reads back with the same moves, notes and clocks', () => {
  const text = annotatedPgn(game, review), again = parsePgn(text);
  assert.deepEqual(again.moves.map((move) => move.san), game.moves.map((move) => move.san));
  assert.equal(again.headers.Black, game.headers.Black);
  assert.equal(again.result, '1-0');
  assert.match(text, /Nd4 \$4/);
  assert.match(text, /\[%eval 9\.00\]/);
  assert.match(text, /\[%clk 0:04:58\]/);
  assert.match(text, /\[Annotator "Rookery/);
  assert.ok(text.split('\n').every((row) => row.length < 200));
  assert.match(reviewText(game, review), /Ada: \d+\.\d% accuracy/);
  assert.match(reviewText(game, review), /not official ratings/);
});
