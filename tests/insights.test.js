import test from 'node:test';
import assert from 'node:assert/strict';
import { parsePgn } from '../lib/game.js';
import { accuracyForLosses } from '../lib/scoring.js';
import {
  assembleInsightsDataset,
  buildInsightsDataset,
  computePlayerInsights,
  normalizePlayerName,
  prepareInsightGame,
} from '../lib/insights.js';

const LINES = {
  king: '1. e4 e5 2. Nf3 Nc6 3. Bb5 a6',
  queen: '1. d4 d5 2. c4 e6 3. Nc3 Nf6',
  english: '1. c4 e5 2. Nc3 Nf6 3. g3 d5',
  reti: '1. Nf3 d5 2. d4 Nf6 3. c4 e6',
  castle: '1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. O-O Nf6',
};

function record(id, { white = 'Alice', black = 'Bob', result = '1-0', date = '2026.01.01', line = LINES.king, event = id, opening, createdAt = 1, review = null } = {}) {
  const tags = [`[Event "${event}"]`, `[White "${white}"]`, `[Black "${black}"]`, `[Result "${result}"]`, `[Date "${date}"]`];
  if (opening) tags.push(`[Opening "${opening}"]`);
  const pgn = `${tags.join('\n')}\n\n${line} ${result}`;
  return { id, pgn, title: event, white, black, result, createdAt, updatedAt: createdAt, review };
}

function reviewed(recordValue, { white = 90, black = 80, phases, classes, positions, opening } = {}) {
  const game = parsePgn(recordValue.pgn);
  const review = {
    version: 1,
    analysisVersion: 3,
    positions: game.positions.map((fen, index) => ({ fen, cp: positions?.[index] ?? 0, mate: null, pv: [] })),
    moves: game.moves.map((move, index) => ({
      ply: move.ply, color: move.color, san: move.san,
      accuracy: typeof (move.color === 'w' ? white : black) === 'function' ? (move.color === 'w' ? white : black)(index) : (move.color === 'w' ? white : black),
      loss: 100 - (typeof (move.color === 'w' ? white : black) === 'function' ? (move.color === 'w' ? white : black)(index) : (move.color === 'w' ? white : black)),
      classification: classes?.[index] || 'good',
      ...(phases === 'missing' ? {} : { phase: phases?.[index] || 'opening' }),
    })),
    summary: { white: {}, black: {}, opening: opening || { name: 'Test Opening', eco: 'T00' } },
  };
  return { ...recordValue, review };
}

test('player names normalize safely while missing placeholders never become players', () => {
  assert.equal(normalizePlayerName('  ＡＬＩＣＥ\u00a0Smith  '), 'alice smith');
  assert.equal(normalizePlayerName('?'), '');
  const missing = prepareInsightGame({ id: 'missing', pgn: '[Result "*"]\n\n1. e4 *' });
  assert.equal(missing.white, null);assert.equal(missing.black, null);
});

test('preparation recovers headers, dates and opening evidence without trusting incompatible reviews', () => {
  const base = record('prepared', { opening: 'Handwritten Opening', date: '2025.12.03' });
  const good = reviewed(base, { opening: { name: 'Reviewed Opening', eco: 'R01' } });
  const prepared = prepareInsightGame(good);
  assert.deepEqual(prepared.white, { key: 'alice', name: 'Alice' });
  assert.deepEqual(prepared.opening, { name: 'Reviewed Opening', eco: 'R01', source: 'review' });
  assert.equal(prepared.date, '2025-12-03');assert.equal(prepared.dateSource, 'pgn');assert.equal(prepared.reviewed, true);

  const incompatible = structuredClone(good);incompatible.review.positions[0].fen = 'broken';
  const fallback = prepareInsightGame(incompatible);
  assert.equal(fallback.review, null);assert.deepEqual(fallback.opening, { name: 'Handwritten Opening', eco: null, source: 'header' });
  assert.equal(prepareInsightGame({ pgn: 'not chess' }), null);
});

test('invalid and incomplete PGN dates fall back to the original saved date', () => {
  const savedAt = Date.parse('2024-06-15T12:00:00Z');
  for (const badDate of ['2026.??.??', '2026.02.31', '?']) {
    const prepared = prepareInsightGame(record(`date-${badDate}`, { date: badDate, createdAt: savedAt }));
    assert.equal(prepared.date, '2024-06-15');assert.equal(prepared.dateSource, 'saved');assert.equal(prepared.timestamp, savedAt);
  }
  const valid = prepareInsightGame(record('date-valid', { date: '2026.02.28', createdAt: savedAt }));
  assert.equal(valid.date, '2026-02-28');assert.equal(valid.dateSource, 'pgn');
});

test('dataset deduplicates exact normalized PGNs, prefers a usable review and combines name casing', () => {
  const original = record('old', { white: 'Alice Smith', createdAt: 1 });
  const duplicate = reviewed({ ...original, id: 'reviewed', pgn: `\uFEFF ${original.pgn.replaceAll('\n', '\r\n')} `, createdAt: 2, updatedAt: 2 });
  const casing = record('case', { white: 'ALICE SMITH', black: 'Carol', line: LINES.queen, event: 'case', createdAt: 3 });
  const ambiguous = record('ambiguous', { white: 'Alice Smith', black: '  ALICE   SMITH ', line: LINES.english, event: 'ambiguous' });
  const dataset = assembleInsightsDataset([prepareInsightGame(original), prepareInsightGame(duplicate), prepareInsightGame(casing), prepareInsightGame(ambiguous), null]);
  assert.equal(dataset.duplicateCount, 1);assert.equal(dataset.invalidCount, 1);assert.equal(dataset.ambiguousCount, 1);
  assert.equal(dataset.games.length, 3);assert.ok(dataset.games.some(game => game.id === 'reviewed' && game.reviewed));assert.ok(!dataset.games.some(game => game.id === 'old'));
  const alice = dataset.players.find(player => player.key === 'alice smith');
  assert.deepEqual(alice, { key: 'alice smith', name: 'Alice Smith', games: 2, reviewed: 1 });
});

test('a newer malformed review cannot displace a compatible reviewed duplicate', () => {
  const base = record('reviewed-old', { createdAt: 1 });
  const good = reviewed(base);
  const malformed = structuredClone({ ...base, id: 'broken-new', createdAt: 100, updatedAt: 100, review: good.review });
  malformed.review.positions[1].fen = 'not-the-game-position';
  const dataset = buildInsightsDataset([good, malformed]);
  assert.equal(dataset.duplicateCount, 1);assert.equal(dataset.games[0].id, 'reviewed-old');assert.equal(dataset.games[0].reviewed, true);
});

test('record outcomes are relative to the player color and rates use completed games only', () => {
  const records = [
    record('white-win', { result: '1-0', line: LINES.king, date: '2026.01.01' }),
    record('black-win', { white: 'Bob', black: 'alice', result: '0-1', line: LINES.queen, date: '2026.01.02' }),
    record('black-loss', { white: 'Carol', black: 'Alice', result: '1-0', line: LINES.english, date: '2026.01.03' }),
    record('draw', { black: 'Dana', result: '1/2-1/2', line: LINES.reti, date: '2026.01.04' }),
    record('open', { black: 'Eve', result: '*', line: '1. e4 e5', date: '2026.01.05' }),
  ];
  const insight = computePlayerInsights(buildInsightsDataset(records), ' ALICE ');
  assert.deepEqual(insight.record, { games: 5, completed: 4, wins: 2, draws: 1, losses: 1, unfinished: 1, winRate: 50, scoreRate: 62.5 });
  assert.equal(insight.colors.find(row => row.key === 'w').games, 3);
  assert.deepEqual(insight.games.map(game => game.outcome), ['unfinished', 'draw', 'loss', 'win', 'win']);
  assert.deepEqual(insight.trend.map(point => point.score), [1, 1, 0, .5, null]);
});

test('accuracy averages the reviewed games and leaves the others out', () => {
  // `reviewed` turns an accuracy of N into a loss of 100 - N centipawns.
  const short = reviewed(record('short', { line: '1. e4 e5', date: '2026.01.01' }), { white: 0, black: 70, classes: ['blunder', 'good'] });
  const long = reviewed(record('long', { line: LINES.queen, date: '2026.01.02' }), { white: 100, black: 80, phases: ['opening', 'opening', 'middlegame', 'middlegame', 'endgame', 'endgame'], classes: ['best', 'good', 'best', 'good', 'inaccuracy', 'good'] });
  const unreviewed = record('plain', { line: LINES.english, date: '2026.01.03' });
  const insight = computePlayerInsights(buildInsightsDataset([short, long, unreviewed]), 'alice');
  const expected = Math.round((accuracyForLosses([100]) + 100) / 2 * 10) / 10;
  assert.deepEqual(insight.quality, { score: expected, moves: 4, games: 2, averageLoss: 25, lossMoves: 4 });
  assert.deepEqual(insight.phases.map(({ key, score, moves, errors }) => ({ key, score, moves, errors })), [
    { key: 'opening', score: expected, moves: 2, errors: 1 },
    { key: 'middlegame', score: 100, moves: 1, errors: 0 },
    { key: 'endgame', score: 100, moves: 1, errors: 1 },
  ]);
  assert.equal(insight.coverage.reviewed, 2);assert.equal(insight.coverage.reviewedMoves, 4);
  assert.equal(insight.classifications.find(item => item.key === 'best').count, 2);
  assert.equal(insight.classifications.find(item => item.key === 'blunder').rate, 25);
});

test('comebacks and lost leads link to the position that proves them', () => {
  const comeback = reviewed(record('comeback', { result: '1-0', line: LINES.castle }), { positions: [0, -250, -350, -100, 50, 100, 200, 300, 400] });
  const slip = reviewed(record('slip', { result: '0-1', line: LINES.king, date: '2026.02.02' }), { positions: [0, 100, 250, 350, 100, -100, -300] });
  const insight = computePlayerInsights(buildInsightsDataset([comeback, slip]), 'alice');
  assert.equal(insight.phases.find(phase => phase.key === 'opening').moves, 7);
  const comebackPattern = insight.patterns.find(pattern => pattern.key === 'comebacks');
  const slipPattern = insight.patterns.find(pattern => pattern.key === 'lost-advantages');
  assert.equal(comebackPattern.value, '1');assert.deepEqual(comebackPattern.links[0], { gameId: 'comeback', ply: 2, label: 'vs Bob' });
  assert.equal(slipPattern.value, '1');assert.deepEqual(slipPattern.links[0], { gameId: 'slip', ply: 3, label: 'vs Bob' });
  assert.equal(insight.patterns.find(pattern => pattern.key === 'castling').value, '50%');
});

test('reviews saved by an older Rookery are compared on the new scale', () => {
  const old = reviewed(record('old-review'), { positions: [30, 30, 30, 30, 30, 30, 30] });
  old.review.analysisVersion = 2;
  for (const move of old.review.moves) Object.assign(move, { accuracy: 12, loss: 700, classification: 'blunder' });
  const insight = computePlayerInsights(buildInsightsDataset([old]), 'alice');
  assert.equal(insight.quality.score, 100, 'the old scores are replaced, using the saved evaluations');
  assert.equal(insight.classifications.find(item => item.key === 'blunder').count, 0);
});

test('damaged losses never enter the averages', () => {
  const damaged = reviewed(record('damaged'));
  const whiteMoves = damaged.review.moves.filter(move => move.color === 'w');
  Object.assign(whiteMoves[0], { loss: -5 });
  Object.assign(whiteMoves[1], { loss: 'lots' });
  Object.assign(whiteMoves[2], { loss: 50 });
  const insight = computePlayerInsights(buildInsightsDataset([damaged]), 'alice');
  assert.deepEqual(insight.quality, { score: accuracyForLosses([50]), moves: 1, games: 1, averageLoss: 50, lossMoves: 1 });
});

test('average loss counts only ordinary moves, not mates', () => {
  const mixed = reviewed(record('mixed-losses', { line: LINES.castle }));
  const whiteMoves = mixed.review.moves.filter(move => move.color === 'w');
  Object.assign(whiteMoves[0], { loss: 20, scoreChange: { kind: 'centipawn' } });
  Object.assign(whiteMoves[1], { loss: 40, scoreChange: { kind: 'centipawn' } });
  Object.assign(whiteMoves[2], { loss: 1_000, scoreChange: { kind: 'allowed-mate' } });
  Object.assign(whiteMoves[3], { loss: 900, scoreChange: { kind: 'mate-distance' } });
  const insight = computePlayerInsights(buildInsightsDataset([mixed]), 'alice');
  assert.equal(insight.quality.averageLoss, 30);assert.equal(insight.quality.lossMoves, 2);
  assert.equal(insight.quality.score, accuracyForLosses([20, 40, 1_000, 900]));
});

test('the same opening is grouped by family, whatever the variation', () => {
  const games = ['Closed', 'Najdorf Variation'].map((name, index) => reviewed(record(`sicilian-${index}`, { event: `Sicilian ${index}` }), { opening: { name: `Sicilian Defense: ${name}`, eco: `B${23 + index}` } }));
  const insight = computePlayerInsights(buildInsightsDataset(games), 'alice');
  assert.equal(insight.openings.length, 1);assert.equal(insight.openings[0].name, 'Sicilian Defense');assert.equal(insight.openings[0].games, 2);
});

test('color, opening and recency filters keep stable nullable metrics and game ordering', () => {
  const records = [];
  for (let index = 1; index <= 55; index += 1) records.push(record(`game-${index}`, {
    white: index % 2 ? 'Alice' : 'Other', black: index % 2 ? 'Other' : 'Alice',
    line: index % 3 ? LINES.king : LINES.queen, event: `Event ${index}`, date: `2026.${String(Math.ceil(index / 28)).padStart(2, '0')}.${String((index - 1) % 28 + 1).padStart(2, '0')}`,
  }));
  const dataset = buildInsightsDataset(records);
  const last20 = computePlayerInsights(dataset, 'alice', { limit: 20 });
  assert.equal(last20.games.length, 20);assert.equal(last20.games[0].id, 'game-55');assert.equal(last20.games.at(-1).id, 'game-36');
  const white = computePlayerInsights(dataset, 'alice', { color: 'w', limit: 'all' });assert.equal(white.record.games, 28);
  const openingKey = white.openings[0].key;
  const filtered = computePlayerInsights(dataset, 'alice', { color: 'w', opening: openingKey });
  assert.ok(filtered.games.length > 0);assert.ok(filtered.games.every(game => game.openingKey === openingKey));
  assert.equal(filtered.quality.score, null);assert.equal(filtered.phases[0].score, null);
});

test('empty and one-game datasets stay honest and tips state the sample limitation', () => {
  const empty = computePlayerInsights(buildInsightsDataset([]), 'nobody');
  assert.equal(empty.player, null);assert.equal(empty.record.winRate, null);assert.equal(empty.phases[0].score, null);
  const one = computePlayerInsights(buildInsightsDataset([record('one')]), 'alice');
  assert.match(one.coverage.notice, /Early look/);assert.ok(one.tips.some(tip => tip.key === 'sample'));assert.ok(one.tips.some(tip => tip.key === 'reviews'));
  assert.ok(one.games.every(game => game.reviewed === false && game.quality === null));
});

test('a saved game with an invalid review remains in record coverage but not engine coverage', () => {
  const base = reviewed(record('bad-review'));
  base.review.analysisVersion = 1;
  const insight = computePlayerInsights(buildInsightsDataset([base]), 'alice');
  assert.equal(insight.coverage.games, 1);assert.equal(insight.coverage.completed, 1);
  assert.equal(insight.coverage.reviewed, 0);assert.equal(insight.coverage.reviewedMoves, 0);
  assert.equal(insight.quality.score, null);assert.equal(insight.games[0].reviewed, false);
});
