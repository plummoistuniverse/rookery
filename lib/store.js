import { parsePgn } from './game.js';
import { reviewIsUsable } from './review-compat.js';

const PREFIX = 'rookery.';
const GAME_PREFIX = `${PREFIX}game.`;
const REVIEW_PREFIX = `${PREFIX}review.`;
const SETTING_PREFIX = `${PREFIX}setting.`;
const DRAFT_KEY = `${PREFIX}draft`;
const BOOKMARKS_KEY = `${PREFIX}insights.bookmarks`;
const PRACTICE_KEY = `${PREFIX}practice`;
const MAX_PGN_BYTES = 150 * 1024;
const MAX_BOOKMARKS = 50;
const MAX_BOOKMARK_TEXT = 100;

export const DEFAULT_SETTINGS = Object.freeze({
  sound: false,
  music: false,
  musicVolume: 0.65,
  soundVolume: 0.8,
  soundtrack: 'courtyard',
  animations: true,
  boardTheme: 'sage',
  quality: 'standard',
  orientation: 'w',
  playerNames: Object.freeze([]),
  askIdentity: true,
  focus: 'you',
  arrows: 'both',
  boardLabels: true,
  autoplayDelay: 1_100,
  showClocks: true,
  voice: false,
});

const SETTING_VALIDATORS = Object.freeze({
  sound: value => typeof value === 'boolean',
  music: value => typeof value === 'boolean',
  musicVolume: value => Number.isFinite(value) && value >= 0 && value <= 1,
  animations: value => typeof value === 'boolean',
  soundVolume: value => Number.isFinite(value) && value >= 0 && value <= 1,
  soundtrack: value => ['courtyard', 'study'].includes(value),
  boardTheme: value => ['sage', 'walnut', 'plum', 'sky', 'coral'].includes(value),
  quality: value => ['quick', 'standard', 'deep'].includes(value),
  orientation: value => ['w', 'b'].includes(value),
  playerNames: value => Array.isArray(value) && value.length <= 8 && value.every(name => typeof name === 'string' && name.length > 0 && name.length <= 100 && name === name.trim()),
  askIdentity: value => typeof value === 'boolean',
  focus: value => ['you', 'opponent', 'both'].includes(value),
  arrows: value => ['best', 'coach', 'both', 'none'].includes(value),
  boardLabels: value => typeof value === 'boolean',
  autoplayDelay: value => [600, 1_100, 1_800, 3_000].includes(value),
  showClocks: value => typeof value === 'boolean',
  voice: value => typeof value === 'boolean',
});

const encoder = new TextEncoder();
let writeQueue = Promise.resolve();

function localAdapter() {
  if (!globalThis.localStorage) throw new Error('Local storage is unavailable in this browser.');
  return {
    async get(query = null) {
      const all = {};
      for (let index = 0; index < globalThis.localStorage.length; index += 1) {
        const key = globalThis.localStorage.key(index);
        if (!key?.startsWith(PREFIX)) continue;
        try { all[key] = JSON.parse(globalThis.localStorage.getItem(key)); }
        catch { /* Ignore damaged preview-only values. */ }
      }
      if (query === null) return all;
      const keys = Array.isArray(query) ? query : typeof query === 'string' ? [query] : Object.keys(query);
      return Object.fromEntries(keys.filter(key => key in all).map(key => [key, all[key]]));
    },
    async set(values) {
      for (const [key, value] of Object.entries(values)) {
        globalThis.localStorage.setItem(key, JSON.stringify(value));
      }
    },
    async remove(keys) {
      for (const key of Array.isArray(keys) ? keys : [keys]) globalThis.localStorage.removeItem(key);
    },
  };
}

function storageArea() {
  return globalThis.chrome?.storage?.local || localAdapter();
}

function friendlyError(error) {
  const message = error?.message || String(error || 'Unknown storage error');
  if (/quota|QUOTA_BYTES/i.test(message)) {
    return new Error('Rookery’s local storage is full. Save a backup in Preferences, then delete some older games and try again.', { cause: error });
  }
  return new Error(`Rookery could not save locally: ${message}`, { cause: error });
}

function enqueueWrite(operation) {
  // Chrome extension pages share an origin but not a JavaScript queue. A Web
  // Lock covers the entire read/modify/write operation across popup/dashboard
  // contexts, so a late review cannot survive another tab's delete or clear.
  const coordinated = () => {
    const locks = globalThis.navigator?.locks;
    if (locks?.request) return locks.request('rookery-local-storage-write', { mode: 'exclusive' }, operation);
    // Node tests and file-based previews have no Chrome extension context.
    // Fail closed if an installed extension unexpectedly lacks coordination.
    if (globalThis.chrome?.runtime?.id) throw new Error('This browser cannot coordinate local saves. Update Chrome and reopen Rookery.');
    return operation();
  };
  const result = writeQueue.then(coordinated, coordinated);
  writeQueue = result.catch(() => {});
  return result.catch(error => { throw friendlyError(error); });
}

function hasExplicitId(game) {
  return typeof game?.id === 'string' && /^[a-zA-Z0-9_-]{8,80}$/.test(game.id);
}

function idFor(game) {
  if (hasExplicitId(game)) return game.id;
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return `game_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

function safeText(value, fallback = '') {
  return typeof value === 'string' ? value.slice(0, 300) : fallback;
}

function validatePgn(pgn) {
  if (typeof pgn !== 'string' || !pgn.trim()) throw new TypeError('A PGN is required before this game can be saved.');
  if (encoder.encode(pgn).byteLength > MAX_PGN_BYTES) throw new RangeError('This PGN is larger than Rookery’s 150 KB limit.');
  return canonicalPgn(pgn);
}

function canonicalPgn(pgn) {
  return pgn.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim();
}

function gameKey(id) { return `${GAME_PREFIX}${id}`; }
function reviewKey(id) { return `${REVIEW_PREFIX}${id}`; }

function assertId(id) {
  if (typeof id !== 'string' || !/^[a-zA-Z0-9_-]{8,80}$/.test(id)) throw new TypeError('That saved game ID is invalid.');
  return id;
}

function combine(meta, reviewEntry) {
  if (!meta) return null;
  return {
    ...meta,
    updatedAt: Math.max(meta.updatedAt || 0, reviewEntry?.updatedAt || 0),
    review: reviewEntry?.review ?? null,
  };
}

function matchingGame(values, pgn) {
  const matches = [];
  for (const [key, meta] of Object.entries(values)) {
    if (!key.startsWith(GAME_PREFIX) || !meta?.id || typeof meta.pgn !== 'string' || canonicalPgn(meta.pgn) !== pgn) continue;
    const reviewEntry = values[reviewKey(meta.id)];
    matches.push({ meta, reviewEntry, reviewed: false, updatedAt: Math.max(meta.updatedAt || 0, reviewEntry?.updatedAt || 0) });
  }
  if (matches.length < 2) return matches[0] || null;
  let parsedGame = null;
  try { parsedGame = parsePgn(pgn); } catch { /* Stored callers historically accept nonempty PGN text; rank it by recency only. */ }
  if (parsedGame) {
    for (const match of matches) {
      try { match.reviewed = reviewIsUsable(match.reviewEntry?.review, parsedGame); }
      catch { match.reviewed = false; }
    }
  }
  matches.sort((a, b) => {
    const priority = Number(b.reviewed) - Number(a.reviewed) || b.updatedAt - a.updatedAt || (b.meta.createdAt || 0) - (a.meta.createdAt || 0);
    if (priority) return priority;
    const left = String(a.meta.id), right = String(b.meta.id);
    return left < right ? -1 : left > right ? 1 : 0;
  });
  return matches[0] || null;
}

function normalizeBookmarkField(value, field, { lower = false } = {}) {
  if (typeof value !== 'string') throw new TypeError(`Player bookmark ${field} must be text.`);
  const normalized = value.normalize('NFKC').trim().replace(/\s+/g, ' ');
  if (!normalized) throw new TypeError(`Player bookmark ${field} is required.`);
  const result = lower ? normalized.toLowerCase() : normalized;
  if (result.length > MAX_BOOKMARK_TEXT) throw new RangeError(`Player bookmark ${field} must be ${MAX_BOOKMARK_TEXT} characters or fewer.`);
  return result;
}

function normalizeBookmark(bookmark) {
  if (!bookmark || typeof bookmark !== 'object' || Array.isArray(bookmark)) throw new TypeError('A player bookmark must include a key and name.');
  return { key: normalizeBookmarkField(bookmark.key, 'key', { lower: true }), name: normalizeBookmarkField(bookmark.name, 'name') };
}

function storedBookmarks(value) {
  if (!Array.isArray(value)) return [];
  const result = [], seen = new Set();
  for (const candidate of value) {
    try {
      const bookmark = normalizeBookmark(candidate);
      if (seen.has(bookmark.key)) continue;
      seen.add(bookmark.key);result.push(bookmark);
      if (result.length === MAX_BOOKMARKS) break;
    } catch { /* Ignore damaged bookmark entries without rewriting storage. */ }
  }
  return result;
}

export async function listGames() {
  const values = await storageArea().get(null);
  const records = [];
  for (const [key, meta] of Object.entries(values)) {
    if (!key.startsWith(GAME_PREFIX) || !meta?.id) continue;
    records.push(combine(meta, values[reviewKey(meta.id)]));
  }
  return records.sort((a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0));
}

export async function getGame(id) {
  assertId(id);
  const values = await storageArea().get([gameKey(id), reviewKey(id)]);
  return combine(values[gameKey(id)], values[reviewKey(id)]);
}

export async function saveGame(game, { sample = false } = {}) {
  const pgn = validatePgn(game?.pgn);
  const explicitId = hasExplicitId(game);
  const id = idFor(game);
  const now = Date.now();
  const key = gameKey(id);
  return enqueueWrite(async () => {
    if (!explicitId) {
      const values = await storageArea().get(null);
      const match = matchingGame(values, pgn);
      if (match) return combine(match.meta, match.reviewEntry);
    }
    const existing = (await storageArea().get(key))[key];
    const record = {
      id,
      pgn,
      title: safeText(game?.title, 'Untitled game') || 'Untitled game',
      white: safeText(game?.white, 'White') || 'White',
      black: safeText(game?.black, 'Black') || 'Black',
      result: safeText(game?.result, '*') || '*',
      createdAt: existing?.createdAt || now,
      updatedAt: now,
      sample: Boolean(sample),
    };
    await storageArea().set({ [key]: record });
    const review = (await storageArea().get(reviewKey(id)))[reviewKey(id)];
    return combine(record, review);
  });
}

export async function saveReview(id, review, { touch = true } = {}) {
  assertId(id);
  if (!review || typeof review !== 'object') throw new TypeError('A completed review is required.');
  const key = reviewKey(id);
  return enqueueWrite(async () => {
    const meta = (await storageArea().get(gameKey(id)))[gameKey(id)];
    if (!meta) throw new Error('This saved game no longer exists.');
    // Refreshing the scores of an old review should not reorder the library.
    const previous = touch ? null : (await storageArea().get(key))[key];
    const entry = { review: structuredClone(review), updatedAt: previous?.updatedAt || Date.now() };
    await storageArea().set({ [key]: entry });
    return combine(meta, entry);
  });
}

/**
 * Add games from a backup in one write, so a full disk leaves the library as it
 * was. Nothing already saved is replaced: a game that is here keeps its review,
 * and only gains one if it had none.
 */
export async function restoreGames(items, { practice = null, bookmarks = [] } = {}) {
  const outcome = { added: 0, reviewed: 0, kept: 0 };
  await enqueueWrite(async () => {
    const values = await storageArea().get(null), writes = {}, renamed = new Map(), byPgn = new Map();
    for (const [key, meta] of Object.entries(values)) {
      if (key.startsWith(GAME_PREFIX) && meta?.id && typeof meta.pgn === 'string') byPgn.set(canonicalPgn(meta.pgn), meta.id);
    }
    for (const { record, review } of items) {
      const pgn = validatePgn(record.pgn), existing = byPgn.get(pgn);
      const taken = record.id && (values[gameKey(record.id)] || writes[gameKey(record.id)]);
      const id = existing || (record.id && !taken ? record.id : idFor({}));
      if (record.id) renamed.set(record.id, id);
      if (!existing) {
        writes[gameKey(id)] = {
          id, pgn, title: safeText(record.title, 'Untitled game') || 'Untitled game', white: safeText(record.white, 'White') || 'White', black: safeText(record.black, 'Black') || 'Black',
          result: safeText(record.result, '*') || '*', createdAt: record.createdAt, updatedAt: record.updatedAt, sample: Boolean(record.sample),
        };
        byPgn.set(pgn, id);
        outcome.added += 1;
      }
      if (review && !values[reviewKey(id)] && !writes[reviewKey(id)]) {
        writes[reviewKey(id)] = { review: structuredClone(review), updatedAt: record.updatedAt };
        if (existing) outcome.reviewed += 1;
      } else if (existing) outcome.kept += 1;
    }
    const cards = storedPractice(values[PRACTICE_KEY]).cards;
    let practised = false;
    for (const [key, card] of Object.entries(storedPractice(practice).cards)) {
      const [from, ply] = key.split(':'), id = renamed.get(from);
      if (!id || (cards[`${id}:${ply}`]?.tries || 0) >= card.tries) continue;
      cards[`${id}:${ply}`] = card;
      practised = true;
    }
    if (practised) writes[PRACTICE_KEY] = { cards };
    const known = storedBookmarks(values[BOOKMARKS_KEY]), all = storedBookmarks([...known, ...bookmarks]);
    if (all.length > known.length) writes[BOOKMARKS_KEY] = all;
    if (Object.keys(writes).length) await storageArea().set(writes);
  });
  return outcome;
}

export async function deleteGame(id) {
  assertId(id);
  return enqueueWrite(async () => {
    await storageArea().remove([gameKey(id), reviewKey(id)]);
  });
}

export async function clearGames() {
  return enqueueWrite(async () => {
    const values = await storageArea().get(null);
    const keys = Object.keys(values).filter(key => key.startsWith(GAME_PREFIX) || key.startsWith(REVIEW_PREFIX));
    if (values[PRACTICE_KEY]) keys.push(PRACTICE_KEY);
    if (keys.length) await storageArea().remove(keys);
  });
}

function storedPractice(value) {
  const cards = {};
  if (value && typeof value === 'object' && value.cards && typeof value.cards === 'object') {
    for (const [key, card] of Object.entries(value.cards)) {
      if (!/^[a-zA-Z0-9_-]{8,80}:\d{1,4}$/.test(key) || !card || typeof card !== 'object') continue;
      const box = Number(card.box), due = Number(card.due), tries = Number(card.tries), solved = Number(card.solved);
      if (![box, due, tries, solved].every(Number.isFinite)) continue;
      cards[key] = { box: Math.max(0, Math.min(5, Math.round(box))), due, tries: Math.max(0, tries), solved: Math.max(0, solved) };
    }
  }
  return { cards };
}

/** Practice progress for mistakes collected from saved reviews. */
export async function getPractice() {
  return storedPractice((await storageArea().get(PRACTICE_KEY))[PRACTICE_KEY]);
}

export async function savePracticeResult(key, card) {
  if (!/^[a-zA-Z0-9_-]{8,80}:\d{1,4}$/.test(key || '')) throw new TypeError('That practice position is invalid.');
  return enqueueWrite(async () => {
    const current = storedPractice((await storageArea().get(PRACTICE_KEY))[PRACTICE_KEY]);
    current.cards[key] = card;
    const clean = storedPractice(current);
    await storageArea().set({ [PRACTICE_KEY]: clean });
    return clean;
  });
}

export async function getSettings() {
  const keys = Object.keys(DEFAULT_SETTINGS).map(key => `${SETTING_PREFIX}${key}`);
  const values = await storageArea().get(keys);
  const settings = { ...DEFAULT_SETTINGS };
  for (const key of Object.keys(settings)) {
    const value = values[`${SETTING_PREFIX}${key}`];
    if (SETTING_VALIDATORS[key](value)) settings[key] = value;
  }
  return settings;
}

export async function setSettings(patch) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new TypeError('Settings must be an object.');
  const values = {};
  for (const [key, value] of Object.entries(patch)) {
    if (!SETTING_VALIDATORS[key]) throw new TypeError(`Unknown setting: ${key}`);
    if (!SETTING_VALIDATORS[key](value)) throw new TypeError(`Invalid value for setting: ${key}`);
    values[`${SETTING_PREFIX}${key}`] = value;
  }
  await enqueueWrite(() => storageArea().set(values));
  return getSettings();
}

export async function getDraft() {
  const value = (await storageArea().get(DRAFT_KEY))[DRAFT_KEY];
  return typeof value === 'string' ? value : '';
}

export async function setDraft(text) {
  if (typeof text !== 'string') throw new TypeError('The PGN draft must be text.');
  if (encoder.encode(text).byteLength > MAX_PGN_BYTES) throw new RangeError('This PGN is larger than Rookery’s 150 KB limit.');
  await enqueueWrite(() => text ? storageArea().set({ [DRAFT_KEY]: text }) : storageArea().remove(DRAFT_KEY));
}

export async function getPlayerBookmarks() {
  try {
    const value = (await storageArea().get(BOOKMARKS_KEY))[BOOKMARKS_KEY];
    return storedBookmarks(value);
  } catch (error) {
    throw friendlyError(error);
  }
}

export async function togglePlayerBookmark(bookmark) {
  const normalized = normalizeBookmark(bookmark);
  return enqueueWrite(async () => {
    const current = storedBookmarks((await storageArea().get(BOOKMARKS_KEY))[BOOKMARKS_KEY]);
    const index = current.findIndex(item => item.key === normalized.key);
    if (index >= 0) current.splice(index, 1);
    else {
      if (current.length >= MAX_BOOKMARKS) throw new RangeError(`Save up to ${MAX_BOOKMARKS} player bookmarks.`);
      current.push(normalized);
    }
    await storageArea().set({ [BOOKMARKS_KEY]: current });
    return structuredClone(current);
  });
}

export function subscribe(listener) {
  if (typeof listener !== 'function') throw new TypeError('A storage listener must be a function.');
  if (globalThis.chrome?.storage?.onChanged) {
    const wrapped = (changes, area) => {
      if (area === 'local' && Object.keys(changes).some(key => key.startsWith(PREFIX))) listener(changes);
    };
    globalThis.chrome.storage.onChanged.addListener(wrapped);
    return () => globalThis.chrome.storage.onChanged.removeListener(wrapped);
  }
  if (globalThis.addEventListener) {
    const wrapped = event => { if (event.key?.startsWith(PREFIX)) listener({ [event.key]: event.newValue }); };
    globalThis.addEventListener('storage', wrapped);
    return () => globalThis.removeEventListener('storage', wrapped);
  }
  return () => {};
}

