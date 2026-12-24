/**
 * Offline opening names. A game is matched by position, not by move order, so
 * transpositions still find their name. The list is the CC0 Lichess set.
 */
const KEY_LENGTH = 9;
let names = null;
let book = null;
let loading = null;

/** A short stable key for a position: pieces, side to move, castling rights. */
export function positionKey(fen) {
  const text = String(fen).split(' ').slice(0, 3).join(' ');
  // Two independent 32-bit FNV-style hashes, trimmed to 46 bits in base 36.
  let a = 0x811c9dc5, b = 0x9e3779b9;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    a = Math.imul(a ^ code, 0x01000193) >>> 0;
    b = Math.imul(b ^ code, 0x5bd1e995) >>> 0;
    b = (b ^ (b >>> 15)) >>> 0;
  }
  const value = (a & 0x3fffff) * 0x1000000 + (b & 0xffffff);
  return value.toString(36).padStart(KEY_LENGTH, '0').slice(-KEY_LENGTH);
}

async function load() {
  const { OPENING_FAMILIES, NAMED_POSITIONS, BOOK_POSITIONS } = await import('./openings-data.js');
  names = new Map();
  book = new Set();
  for (const entry of NAMED_POSITIONS.split('|')) {
    const key = entry.slice(0, KEY_LENGTH);
    const family = OPENING_FAMILIES[Number.parseInt(entry.slice(KEY_LENGTH + 3, KEY_LENGTH + 5), 36)];
    const detail = entry.slice(KEY_LENGTH + 5);
    names.set(key, { eco: entry.slice(KEY_LENGTH, KEY_LENGTH + 3), family, name: detail ? `${family}: ${detail}` : family });
    book.add(key);
  }
  for (let index = 0; index < BOOK_POSITIONS.length; index += KEY_LENGTH) book.add(BOOK_POSITIONS.slice(index, index + KEY_LENGTH));
}

/** Load the bundled list once. Safe to call repeatedly. */
export function loadOpenings() {
  loading ||= load();
  return loading;
}

export function openingsReady() { return Boolean(names); }

export function openingAtPosition(fen) { return names?.get(positionKey(fen)) || null; }

export function isBookPosition(fen) { return Boolean(book?.has(positionKey(fen))); }

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq';

export function startsNormally(game) {
  return String(game?.initialFen).split(' ').slice(0, 3).join(' ') === START;
}

/**
 * Walk the game and report its opening: the last named position reached, and
 * how many plies stayed inside the known book without a gap.
 */
export function traceOpening(game) {
  if (!startsNormally(game)) return { name: 'Custom starting position', eco: null, family: null, bookPlies: 0, namedPly: 0, custom: true };
  if (!names) throw new Error('The opening list has not been loaded yet.');
  let bookPlies = 0, namedPly = 0, found = null, inside = true;
  for (let ply = 1; ply < game.positions.length && ply <= 60; ply += 1) {
    const known = isBookPosition(game.positions[ply]);
    if (inside && known) bookPlies = ply;
    else inside = false;
    const opening = known ? openingAtPosition(game.positions[ply]) : null;
    if (opening) { found = opening; namedPly = ply; }
  }
  return found
    ? { ...found, bookPlies, namedPly, custom: false }
    : { name: 'Unnamed opening', eco: null, family: null, bookPlies, namedPly, custom: false };
}
