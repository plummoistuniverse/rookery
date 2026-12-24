import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { makeBackup, readBackup, unpackGame } from '../lib/backup.js';
import { parsePgn } from '../lib/game.js';
import { loadOpenings } from '../lib/openings.js';
import { buildReview } from '../lib/review.js';
import { terminalEvaluation } from '../lib/engine.js';
import { clearGames, getPlayerBookmarks, getPractice, listGames, restoreGames, saveGame, savePracticeResult, saveReview, togglePlayerBookmark } from '../lib/store.js';

class MemoryLocalStorage {
  values = new Map();
  full = false;
  get length() { return this.values.size; }
  key(index) { return [...this.values.keys()][index] ?? null; }
  getItem(key) { return this.values.get(key) ?? null; }
  setItem(key, value) { if (this.full) throw new Error('QUOTA_BYTES quota exceeded'); this.values.set(String(key), String(value)); }
  removeItem(key) { this.values.delete(key); }
}

const MATE = '[White "Robin"]\n[Black "Kaya"]\n[Result "0-1"]\n\n1. f3 e5 2. g4 Qh4# 0-1';
const OPEN = '[White "Ivo"]\n[Black "Robin"]\n[Result "*"]\n\n1. d4 d5 2. c4 e6 *';

/** A small made-up review whose lines are all legal. */
function reviewFor(pgn, extra) {
  const game = parsePgn(pgn);
  const evaluations = game.positions.map((fen, index) => {
    const move = game.moves[index];
    if (!move) return terminalEvaluation(fen) || { cp: 20, mate: null, bestMove: null, pv: [], depth: 12, lines: [] };
    const uci = move.from + move.to, cp = index * 15;
    // Real searches sometimes end with a best move that differs from the saved line.
    const line = index === 0 ? 'a2a3' : uci;
    return { cp, mate: null, bestMove: uci, pv: [line], depth: 14, lines: [{ move: line, cp, mate: null, pv: [line] }] };
  });
  return buildReview(game, evaluations, extra);
}

async function library() {
  const first = await saveGame(parsePgn(MATE)), second = await saveGame(parsePgn(OPEN));
  await saveReview(first.id, reviewFor(MATE));
  await savePracticeResult(`${first.id}:3`, { box: 2, due: 123, tries: 3, solved: 2 });
  await togglePlayerBookmark({ key: 'robin', name: 'Robin' });
  return { first, second };
}

const backupText = async () => JSON.stringify(makeBackup({ records: await listGames(), practice: await getPractice(), bookmarks: await getPlayerBookmarks(), playerNames: ['Robin'] }));
async function restore(text) {
  const backup = readBackup(text), items = backup.games.map((entry) => unpackGame(entry));
  return { ...await restoreGames(items, backup), items };
}

await loadOpenings();
beforeEach(() => { globalThis.localStorage = new MemoryLocalStorage(); });

test('a backup brings back every game, review, plant and saved player exactly', async () => {
  await library();
  const before = await listGames(), text = await backupText();
  await clearGames();
  await togglePlayerBookmark({ key: 'robin', name: 'Robin' });
  const result = await restore(text);
  assert.deepEqual([result.added, result.reviewed, result.kept], [2, 0, 0]);
  const byId = (records) => Object.fromEntries(records.map(({ updatedAt, ...record }) => [record.id, record]));
  assert.deepEqual(byId(await listGames()), byId(before));
  assert.equal(Object.values((await getPractice()).cards)[0].box, 2);
  assert.deepEqual(await getPlayerBookmarks(), [{ key: 'robin', name: 'Robin' }]);
});

test('restoring never replaces what is already saved', async () => {
  const { first } = await library(), text = await backupText();
  await savePracticeResult(`${first.id}:3`, { box: 4, due: 999, tries: 8, solved: 7 });
  const before = JSON.stringify(await listGames());
  const result = await restore(text);
  assert.deepEqual([result.added, result.reviewed, result.kept], [0, 0, 2]);
  assert.equal(JSON.stringify(await listGames()), before);
  assert.equal((await getPractice()).cards[`${first.id}:3`].box, 4);
});

test('a game saved again under another id keeps its practice and gains its review', async () => {
  await library();
  const text = await backupText();
  await clearGames();
  const again = await saveGame(parsePgn(MATE));
  const result = await restore(text);
  assert.deepEqual([result.added, result.reviewed, result.kept], [1, 1, 0]);
  const saved = (await listGames()).find((record) => record.id === again.id);
  assert.equal(saved.review.moves.length, 4);
  assert.equal((await getPractice()).cards[`${again.id}:3`].box, 2);
});

test('an id that belongs to a different game is not overwritten', async () => {
  const { first } = await library(), backup = JSON.parse(await backupText());
  backup.games = [{ id: first.id, pgn: '1. e4 c5 2. Nf3 d6 *' }];
  const result = await restore(JSON.stringify(backup));
  assert.equal(result.added, 1);
  const records = await listGames();
  assert.equal(records.length, 3);
  assert.equal(records.find((record) => record.id === first.id).white, 'Robin');
});

test('when storage is full nothing is changed', async () => {
  await library();
  const text = await backupText();
  await clearGames();
  globalThis.localStorage.full = true;
  await assert.rejects(restore(text), /storage is full/);
  assert.equal((await listGames()).length, 0);
});

test('other files and newer backups are refused', () => {
  for (const text of ['', 'hello', '[]', '{}', '{"app":"Other","format":1,"games":[]}', '{"app":"Rookery","games":[]}']) assert.throws(() => readBackup(text), /not a Rookery backup/);
  assert.throws(() => readBackup('{"app":"Rookery","format":2,"games":[]}'), /newer Rookery/);
});

test('edited files cannot plant anything in the library', async () => {
  await library();
  const backup = JSON.parse(await backupText()), entry = backup.games.find((game) => game.review);
  const clean = unpackGame(structuredClone(entry));

  // Labels, scores and unknown fields are never taken from the file.
  const extra = structuredClone(entry);
  Object.assign(extra, { title: '<b>x</b>', review: { ...extra.review, summary: { white: { accuracy: 100 } }, moves: ['<img>'] } });
  extra.review.positions[0].note = '<script>';
  assert.deepEqual(unpackGame(extra).review, clean.review);
  assert.equal(unpackGame(extra).record.title, 'Robin vs Kaya');

  // Moves that are not legal in the position are cut off.
  const illegal = structuredClone(entry);
  illegal.review.positions[0].pv = ['f2f3', '<svg onload=1>'];
  illegal.review.positions[1].pv = ['a1a8'];
  illegal.review.positions[1].bestMove = 'a1a8';
  illegal.review.positions[1].lines = [];
  illegal.review.positions[2].bestMove = 'javascript';
  const cut = unpackGame(illegal).review.positions;
  assert.deepEqual(cut[0].pv, ['f2f3']);
  assert.equal(cut[1].bestMove, null);
  assert.equal(cut[2].bestMove, null);

  // Unusable numbers or a wrong length drop the review and keep the game.
  for (const spoil of [(review) => { review.positions[2].cp = 'high'; }, (review) => review.positions.pop(), (review) => { review.positions[0] = { terminal: true }; }]) {
    const spoiled = structuredClone(entry);
    spoil(spoiled.review);
    const result = unpackGame(spoiled);
    assert.equal(result.review, null);
    assert.equal(result.reviewLost, true);
    assert.equal(result.record.white, 'Robin');
  }
  assert.throws(() => unpackGame({ pgn: 'not chess' }));
  assert.throws(() => unpackGame({}));
});
