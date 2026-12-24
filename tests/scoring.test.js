import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { accuracyForLosses, expectedPoints, gameAccuracy, phaseGrade, ratingEstimate, typicalAccuracy, winChance } from '../lib/scoring.js';

const { sides } = JSON.parse(fs.readFileSync(new URL('./fixtures/accuracy-sample.json', import.meta.url)));
const mean = (values) => values.reduce((sum, value) => sum + value, 0) / values.length;
const moves = (count, classification = 'best') => Array.from({ length: count }, () => ({ classification }));

test('win chances are symmetric, bounded and decided by a forced mate', () => {
  assert.equal(winChance({ cp: 0, mate: null }), 0.5);
  assert.ok(Math.abs(winChance({ cp: 100, mate: null }) - 0.591) < 0.001);
  assert.ok(Math.abs(winChance({ cp: 250, mate: null }) + winChance({ cp: -250, mate: null }) - 1) < 1e-12);
  assert.equal(winChance({ cp: 5_000, mate: null }), winChance({ cp: 1_000, mate: null }));
  assert.equal(winChance({ mate: 3 }), 1);
  assert.equal(winChance({ mate: -3 }), 0);
  assert.equal(winChance({ mate: 0, value: -100_000 }), 0);
  assert.equal(expectedPoints({ mate: -3 }, 'b'), 1);
});

test('accuracy is perfect without losses and falls steadily as they grow', () => {
  assert.equal(accuracyForLosses([]), null);
  assert.equal(accuracyForLosses([0, 0, 0]), 100);
  const falling = [10, 30, 60, 120, 300].map((loss) => accuracyForLosses([loss]));
  for (let index = 1; index < falling.length; index += 1) assert.ok(falling[index] < falling[index - 1]);
  // One disaster cannot count for more than the cap.
  assert.equal(accuracyForLosses([0, 463]), accuracyForLosses([0, 1_000]));
  assert.equal(gameAccuracy([{ color: 'w', loss: 0 }, { color: 'b', loss: 90 }], 'w'), 100);
});

test('accuracy stays close to what Chess.com reported for 264 real performances', () => {
  assert.equal(sides.length, 264);
  const errors = sides.map(([, reported, losses]) => accuracyForLosses(losses) - reported);
  assert.ok(Math.abs(mean(errors)) < 0.6, `average bias ${mean(errors).toFixed(2)}`);
  assert.ok(mean(errors.map(Math.abs)) < 3.6, `average difference ${mean(errors.map(Math.abs)).toFixed(2)}`);
  assert.ok(errors.map(Math.abs).sort((a, b) => a - b)[Math.floor(errors.length * 0.9)] < 8.5);
});

test('game ratings average out to the real ratings at every level', () => {
  const estimates = sides.map(([rating, , losses]) => ({ rating, estimate: ratingEstimate({ accuracy: accuracyForLosses(losses), moves: moves(losses.length), rating }).estimate })).filter((item) => item.estimate !== null);
  assert.ok(estimates.length > 230);
  for (const [low, high] of [[0, 1_000], [1_000, 1_600], [1_600, 2_200], [2_200, 4_000]]) {
    const band = estimates.filter((item) => item.rating >= low && item.rating < high);
    assert.ok(band.length > 30);
    const gap = mean(band.map((item) => item.estimate)) - mean(band.map((item) => item.rating));
    assert.ok(Math.abs(gap) < 60, `${low}-${high}: ${gap.toFixed(0)}`);
  }
});

test('ratings are not inflated for an ordinary game', () => {
  // Rookery 1.4 answered about 1,900 here.
  const guess = ratingEstimate({ accuracy: 76, moves: moves(35) });
  assert.ok(guess.estimate >= 1_300 && guess.estimate <= 1_700, String(guess.estimate));
  assert.equal(guess.anchor, 'none');
  assert.equal(guess.high - guess.low, 900);
  const typical = ratingEstimate({ accuracy: typicalAccuracy(1_200), moves: moves(35), rating: 1_200 });
  assert.equal(typical.estimate, 1_200);
  assert.ok(ratingEstimate({ accuracy: 95, moves: moves(35), rating: 1_200 }).estimate > 1_400);
  assert.ok(ratingEstimate({ accuracy: 50, moves: moves(35), rating: 1_200 }).estimate < 1_000);
  assert.equal(ratingEstimate({ accuracy: 80, moves: moves(35), opponent: 1_500 }).anchor, 'opponent');
});

test('short, forced and set-up games do not get a rating', () => {
  assert.equal(ratingEstimate({ accuracy: 100, moves: moves(7) }).estimate, null);
  assert.equal(ratingEstimate({ accuracy: 100, moves: moves(30, 'forced') }).estimate, null);
  assert.match(ratingEstimate({ accuracy: 100, moves: moves(30), custom: true }).note, /set-up position/);
  assert.equal(phaseGrade(null, 4), null);
  assert.equal(phaseGrade(96, 4), 'best');
  assert.equal(phaseGrade(40, 4), 'blunder');
});
