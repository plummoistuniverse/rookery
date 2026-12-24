import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { parsePgn } from '../lib/game.js';
import {
  clearGames,
  DEFAULT_SETTINGS,
  deleteGame,
  getDraft,
  getGame,
  getPlayerBookmarks,
  getPractice,
  getSettings,
  listGames,
  saveGame,
  savePracticeResult,
  saveReview,
  setDraft,
  setSettings,
  subscribe,
  togglePlayerBookmark,
} from '../lib/store.js';

const ALTERNATE_PGN = '[Event "Queen\'s Pawn"]\n[White "A"]\n[Black "B"]\n[Result "*"]\n\n1. d4 d5 2. c4 e6 *';

class MemoryLocalStorage {
  #values = new Map();
  get length() { return this.#values.size; }
  key(index) { return [...this.#values.keys()][index] ?? null; }
  getItem(key) { return this.#values.has(key) ? this.#values.get(key) : null; }
  setItem(key, value) { this.#values.set(String(key), String(value)); }
  removeItem(key) { this.#values.delete(key); }
  clear() { this.#values.clear(); }
}

function game(overrides = {}) {
  return {
    pgn: '[Event "Test"]\n[White "Ada"]\n[Black "Grace"]\n[Result "1-0"]\n\n1. e4 e5 2. Nf3 Nc6 1-0',
    title: 'Ada vs Grace',
    white: 'Ada',
    black: 'Grace',
    result: '1-0',
    ...overrides,
  };
}

function compatibleReview(pgn, fixture = '') {
  const parsed = parsePgn(pgn);
  return {
    version: 1,
    analysisVersion: 2,
    positions: parsed.positions.map(fen => ({ fen })),
    moves: parsed.moves.map(({ ply, color, san }) => ({ ply, color, san })),
    summary: { white: {}, black: {} },
    fixture,
  };
}

beforeEach(() => {
  delete globalThis.chrome;
  globalThis.localStorage = new MemoryLocalStorage();
});

afterEach(() => {
  delete globalThis.chrome;
  delete globalThis.localStorage;
});

test('settings use defaults and validate independent patches', async () => {
  assert.deepEqual(await getSettings(), DEFAULT_SETTINGS);
  const changed = await setSettings({ sound: true, musicVolume: 0.25, quality: 'deep', orientation: 'b', boardTheme: 'plum' });
  assert.deepEqual(changed, { ...DEFAULT_SETTINGS, sound: true, musicVolume: 0.25, quality: 'deep', orientation: 'b', boardTheme: 'plum' });
  assert.equal(DEFAULT_SETTINGS.musicVolume, 0.65);
  assert.equal((await setSettings({ musicVolume: 0 })).musicVolume, 0);
  assert.equal((await setSettings({ musicVolume: 1 })).musicVolume, 1);
  for (const invalid of [-0.01, 1.01, NaN, Infinity, 'loud']) await assert.rejects(() => setSettings({ musicVolume: invalid }), /Invalid value/);
  await assert.rejects(() => setSettings({ quality: 'magic' }), /Invalid value/);
  await assert.rejects(() => setSettings({ boardTheme: 'midnight' }), /Invalid value/);
  await assert.rejects(() => setSettings({ madeUp: true }), /Unknown setting/);
});

test('sound volume, soundtrack and player names are remembered and checked', async () => {
  const changed = await setSettings({ soundVolume: 0.4, soundtrack: 'study', playerNames: ['Ada'], askIdentity: false, focus: 'both' });
  assert.deepEqual([changed.soundVolume, changed.soundtrack, changed.playerNames, changed.askIdentity, changed.focus], [0.4, 'study', ['Ada'], false, 'both']);
  assert.deepEqual((await getSettings()).playerNames, ['Ada']);
  for (const invalid of [{ soundVolume: 2 }, { soundtrack: 'polka' }, { playerNames: 'Ada' }, { playerNames: Array(9).fill('A') }, { playerNames: ['x'.repeat(101)] }, { focus: 'everyone' }]) await assert.rejects(() => setSettings(invalid), /Invalid value/);
});

test('practice progress is saved per position and cleared with the library', async () => {
  await savePracticeResult('game-0001:4', { box: 2, due: 5, tries: 3, solved: 2 });
  assert.equal((await getPractice()).cards['game-0001:4'].box, 2);
  await clearGames();
  assert.deepEqual((await getPractice()).cards, {});
});

test('re-scoring an old review does not make the game look recently played', async () => {
  const saved = await saveGame(game()), review = compatibleReview(saved.pgn);
  await saveReview(saved.id, review);
  const before = (await getGame(saved.id)).updatedAt;
  await new Promise((resolve) => setTimeout(resolve, 5));
  await saveReview(saved.id, { ...review, fixture: 'rescored' }, { touch: false });
  assert.equal((await getGame(saved.id)).updatedAt, before);
  assert.equal((await getGame(saved.id)).review.fixture, 'rescored');
});

test('music is opt-in, independent of effects, and survives unrelated setting changes', async () => {
  assert.equal((await getSettings()).music, false);
  await setSettings({ sound: true });
  assert.equal((await getSettings()).music, false);
  await setSettings({ music: true });
  await setSettings({ sound: false, boardTheme: 'plum' });
  assert.equal((await getSettings()).music, true);
  assert.equal((await getSettings()).sound, false);
  await assert.rejects(() => setSettings({ music: 'on' }), /Invalid value/);
  await clearGames();
  assert.equal((await getSettings()).music, true);
});

test('parallel saves of different PGNs remain separate', async () => {
  const [first, second] = await Promise.all([
    saveGame(game({ title: 'First game' })),
    saveGame(game({ pgn: ALTERNATE_PGN, title: 'Second game', white: 'A', black: 'B', result: '*' })),
  ]);
  assert.notEqual(first.id, second.id);
  const records = await listGames();
  assert.equal(records.length, 2);
  assert.deepEqual(new Set(records.map(record => record.title)), new Set(['First game', 'Second game']));
});

test('parallel exact-PGN saves collapse to one record', async () => {
  const [first, second, third] = await Promise.all([
    saveGame(game({ title: 'First request' })),
    saveGame(game({ title: 'Second request', white: 'Changed', black: 'Metadata' })),
    saveGame(game({ title: 'Third request' })),
  ]);
  assert.equal(first.id, second.id);assert.equal(second.id, third.id);
  assert.equal((await listGames()).length, 1);
  assert.equal((await getGame(first.id)).title, 'First request');
});

test('an exact-PGN save reuses metadata, sample status and completed review without rewriting them', async () => {
  const saved = await saveGame(game({ title: 'Original title' }), { sample: true });
  const review = compatibleReview(game().pgn, 'complete review');
  await saveReview(saved.id, review);
  const duplicate = await saveGame(game({ title: 'Replacement title', white: 'Different', black: 'Names' }), { sample: false });
  assert.equal(duplicate.id, saved.id);assert.equal(duplicate.title, 'Original title');assert.equal(duplicate.white, 'Ada');assert.equal(duplicate.sample, true);assert.deepEqual(duplicate.review, review);
  assert.equal((await listGames()).length, 1);
});

test('PGN deduplication normalizes only BOM, outer whitespace and line endings', async () => {
  const base = game().pgn;
  const first = await saveGame(game({ pgn: `\uFEFF  ${base.replaceAll('\n', '\r\n')}  ` }));
  const normalized = await saveGame(game({ pgn: base }));
  const changedHeader = await saveGame(game({ pgn: base.replace('[Event "Test"]', '[Event "Different event"]') }));
  const changedResult = await saveGame(game({ pgn: base.replaceAll('1-0', '0-1'), result: '0-1' }));
  const changedMoves = await saveGame(game({ pgn: ALTERNATE_PGN, result: '*' }));
  assert.equal(first.id, normalized.id);
  assert.notEqual(changedHeader.id, first.id);assert.notEqual(changedResult.id, first.id);assert.notEqual(changedMoves.id, first.id);
  assert.equal((await listGames()).length, 4);
});

test('pre-existing duplicates remain untouched and only a structurally usable review earns preference', async () => {
  const pgn = game().pgn;
  const records = [
    { id: 'duplicate_old', title: 'Reviewed old', updatedAt: 20, createdAt: 10, sample: true },
    { id: 'duplicate_new', title: 'Reviewed new', updatedAt: 40, createdAt: 15, sample: false },
    { id: 'duplicate_latest', title: 'Unreviewed latest', updatedAt: 100, createdAt: 100, sample: false },
    { id: 'duplicate_badmove', title: 'Bad move identity', updatedAt: 150, createdAt: 150, sample: false },
    { id: 'duplicate_nosummary', title: 'Missing summary', updatedAt: 180, createdAt: 180, sample: false },
  ];
  for (const record of records) localStorage.setItem(`rookery.game.${record.id}`, JSON.stringify({ ...record, pgn, white: 'Ada', black: 'Grace', result: '1-0' }));
  localStorage.setItem('rookery.review.duplicate_old', JSON.stringify({ review: compatibleReview(pgn, 'old'), updatedAt: 30 }));
  localStorage.setItem('rookery.review.duplicate_new', JSON.stringify({ review: compatibleReview(pgn, 'new'), updatedAt: 50 }));
  localStorage.setItem('rookery.review.duplicate_latest', JSON.stringify({ review: { fixture: 'not a completed review' }, updatedAt: 200 }));
  const badMove = compatibleReview(pgn, 'wrong move');badMove.moves[0].san = 'a3';
  const missingSummary = compatibleReview(pgn, 'missing summary');delete missingSummary.summary;
  localStorage.setItem('rookery.review.duplicate_badmove', JSON.stringify({ review: badMove, updatedAt: 250 }));
  localStorage.setItem('rookery.review.duplicate_nosummary', JSON.stringify({ review: missingSummary, updatedAt: 300 }));
  const selected = await saveGame(game({ title: 'Do not write me' }));
  assert.equal(selected.id, 'duplicate_new');assert.equal(selected.title, 'Reviewed new');assert.equal(selected.review.fixture, 'new');
  assert.equal((await listGames()).length, 5);
});

test('reviews are stored separately and survive game metadata updates', async () => {
  const saved = await saveGame(game());
  const review = { version: 1, engine: 'Testfish', moves: [{ ply: 1, classification: 'best' }] };
  const reviewed = await saveReview(saved.id, review);
  assert.deepEqual(reviewed.review, review);

  const updated = await saveGame(game({ id: saved.id, title: 'Renamed game' }));
  assert.equal(updated.title, 'Renamed game');
  assert.deepEqual(updated.review, review);
  assert.equal(updated.createdAt, saved.createdAt);
});

test('delete removes game and review while clear preserves settings and draft', async () => {
  const first = await saveGame(game({ title: 'First' }));
  const second = await saveGame(game({ pgn: ALTERNATE_PGN, title: 'Second', result: '*' }));
  await saveReview(first.id, { version: 1, moves: [] });
  await deleteGame(first.id);
  assert.equal(await getGame(first.id), null);
  assert.ok(await getGame(second.id));

  await setSettings({ animations: false });
  await setDraft('1. d4 d5');
  await togglePlayerBookmark({ key: 'ada', name: 'Ada' });
  await clearGames();
  assert.deepEqual(await listGames(), []);
  assert.equal((await getSettings()).animations, false);
  assert.equal(await getDraft(), '1. d4 d5');
  assert.deepEqual(await getPlayerBookmarks(), [{ key: 'ada', name: 'Ada' }]);
});

test('player bookmarks normalize, toggle and persist through the browser fallback', async () => {
  assert.deepEqual(await getPlayerBookmarks(), []);
  assert.deepEqual(await togglePlayerBookmark({ key: '  ＣＡＲＬＳＥＮ\t ', name: '  Magnus   Carlsen  ' }), [{ key: 'carlsen', name: 'Magnus Carlsen' }]);
  assert.deepEqual(await getPlayerBookmarks(), [{ key: 'carlsen', name: 'Magnus Carlsen' }]);
  assert.deepEqual(await togglePlayerBookmark({ key: 'CARLSEN', name: 'A different display name' }), []);
  const [first, second] = await Promise.all([
    togglePlayerBookmark({ key: 'judit-polgar', name: 'Judit Polgár' }),
    togglePlayerBookmark({ key: 'hou-yifan', name: 'Hou Yifan' }),
  ]);
  assert.equal(first.length, 1);assert.equal(second.length, 2);
  assert.deepEqual(await getPlayerBookmarks(), [{ key: 'judit-polgar', name: 'Judit Polgár' }, { key: 'hou-yifan', name: 'Hou Yifan' }]);
});

test('player bookmarks validate fields, enforce the 50-player bound and report storage failures', async () => {
  for (const invalid of [null, {}, { key: '', name: 'Name' }, { key: 'key', name: '' }, { key: 4, name: 'Name' }, { key: 'x'.repeat(101), name: 'Name' }, { key: 'key', name: 'x'.repeat(101) }]) await assert.rejects(() => togglePlayerBookmark(invalid), /bookmark/i);
  for (let index = 0; index < 50; index += 1) await togglePlayerBookmark({ key: `player-${index}`, name: `Player ${index}` });
  await assert.rejects(() => togglePlayerBookmark({ key: 'player-50', name: 'Player 50' }), /50 player bookmarks/);
  assert.equal((await getPlayerBookmarks()).length, 50);
  await togglePlayerBookmark({ key: 'PLAYER-0', name: 'Ignored on removal' });assert.equal((await getPlayerBookmarks()).length, 49);
  globalThis.localStorage.setItem = () => { throw new Error('QUOTA_BYTES quota exceeded'); };
  await assert.rejects(() => togglePlayerBookmark({ key: 'replacement', name: 'Replacement' }), /local storage is full/);
});

test('draft validates size and empty text removes it', async () => {
  await setDraft('1. c4 e5');
  assert.equal(await getDraft(), '1. c4 e5');
  await setDraft('');
  assert.equal(await getDraft(), '');
  await assert.rejects(() => setDraft('x'.repeat(150 * 1024 + 1)), /150 KB/);
});

test('saving validates PGN and presents quota failures clearly', async () => {
  await assert.rejects(() => saveGame({ pgn: '' }), /PGN is required/);
  globalThis.localStorage.setItem = () => { throw new Error('QUOTA_BYTES quota exceeded'); };
  await assert.rejects(() => saveGame(game()), /local storage is full/);
});

test('Chrome storage adapter and subscription report only Rookery changes', async () => {
  const values = {};
  let listener;
  globalThis.chrome = {
    storage: {
      local: {
        async get(query) {
          if (query === null) return { ...values };
          const keys = Array.isArray(query) ? query : typeof query === 'string' ? [query] : Object.keys(query);
          return Object.fromEntries(keys.filter(key => key in values).map(key => [key, values[key]]));
        },
        async set(patch) { Object.assign(values, structuredClone(patch)); },
        async remove(keys) { for (const key of Array.isArray(keys) ? keys : [keys]) delete values[key]; },
      },
      onChanged: {
        addListener(fn) { listener = fn; },
        removeListener(fn) { if (listener === fn) listener = null; },
      },
    },
  };
  const saved = await saveGame(game());
  assert.equal((await getGame(saved.id)).white, 'Ada');
  assert.deepEqual(await togglePlayerBookmark({ key: '  CAPABLANCA ', name: 'José Capablanca' }), [{ key: 'capablanca', name: 'José Capablanca' }]);
  assert.deepEqual(await getPlayerBookmarks(), [{ key: 'capablanca', name: 'José Capablanca' }]);

  let calls = 0;
  const unsubscribe = subscribe(() => { calls += 1; });
  listener({ unrelated: { newValue: 1 } }, 'local');
  listener({ 'rookery.draft': { newValue: 'x' } }, 'sync');
  listener({ 'rookery.draft': { newValue: 'x' } }, 'local');
  assert.equal(calls, 1);
  unsubscribe();
  assert.equal(listener, null);
});

