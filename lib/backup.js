import { Chess, parsePgn } from './game.js';
import { terminalEvaluation } from './engine.js';
import { buildReview } from './review.js';
import { canRescore, reviewIsUsable } from './review-compat.js';

/*
 * A backup is one JSON file holding everything that would be painful to lose:
 * games, the engine's evaluations, practice progress, player names and saved
 * players. Scores and labels are left out on purpose. They are worked out again
 * when the file is read, so a damaged or edited file cannot put anything into
 * the library that Rookery would not have written itself.
 */
export const BACKUP_FORMAT = 1;
export const MAX_BACKUP_BYTES = 30 * 1024 * 1024;
const MAX_GAMES = 5_000;
const UCI = /^[a-h][1-8][a-h][1-8][qrbn]?$/;
const ID = /^[a-zA-Z0-9_-]{8,80}$/;
const QUALITIES = new Set(['quick', 'standard', 'deep']);

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const list = (value) => (Array.isArray(value) ? value : []);

function plainScore(source) {
  const score = {};
  if (Number.isFinite(source.cp)) score.cp = source.cp;
  if (Number.isFinite(source.mate)) score.mate = source.mate;
  return score;
}

function packEvaluation(position) {
  if (position.terminal) return { terminal: true };
  const packed = { ...plainScore(position), depth: position.depth || 0, bestMove: position.bestMove || null, pv: position.pv || [] };
  packed.lines = list(position.lines).map((line) => ({ move: line.move, ...plainScore(line), pv: line.pv || [] }));
  return packed;
}

/** Collect saved records into one plain object, ready for JSON. */
export function makeBackup({ records = [], practice = { cards: {} }, bookmarks = [], playerNames = [] } = {}, now = new Date()) {
  return {
    app: 'Rookery',
    format: BACKUP_FORMAT,
    savedAt: now.toISOString(),
    games: records.map((record) => {
      const game = { id: record.id, pgn: record.pgn, createdAt: record.createdAt, updatedAt: record.updatedAt };
      if (record.sample) game.sample = true;
      if (canRescore(record.review)) {
        game.review = { quality: record.review.quality || 'standard', positions: record.review.positions.map(packEvaluation) };
        if (record.review.rescored) game.review.rescored = true;
      }
      return game;
    }),
    practice,
    bookmarks,
    playerNames,
  };
}

/** Check that a file is a Rookery backup, and return its parts. */
export function readBackup(text) {
  let data;
  try { data = JSON.parse(String(text).replace(/^\uFEFF/, '')); } catch { throw new Error('That file is not a Rookery backup, or it is damaged.'); }
  if (!isObject(data) || data.app !== 'Rookery' || !Array.isArray(data.games)) throw new Error('That file is not a Rookery backup.');
  if (!Number.isInteger(data.format) || data.format < 1) throw new Error('That file is not a Rookery backup.');
  if (data.format > BACKUP_FORMAT) throw new Error('This backup comes from a newer Rookery. Update the extension, then try again.');
  if (data.games.length > MAX_GAMES) throw new Error('This backup holds more games than Rookery can store.');
  return {
    games: data.games.filter(isObject),
    practice: isObject(data.practice) ? data.practice : { cards: {} },
    bookmarks: list(data.bookmarks),
    playerNames: list(data.playerNames),
  };
}

function legalMoves(fen, moves, most) {
  const chess = new Chess(fen), legal = [];
  for (const uci of list(moves).slice(0, most)) {
    if (typeof uci !== 'string' || !UCI.test(uci)) break;
    try { chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] || undefined }); } catch { break; }
    legal.push(uci);
  }
  return legal;
}

function cleanScore(source) {
  if (Number.isInteger(source?.mate) && source.mate !== 0 && Math.abs(source.mate) <= 500) return { cp: null, mate: source.mate };
  if (Number.isFinite(source?.cp) && Math.abs(source.cp) <= 100_000) return { cp: source.cp, mate: null };
  throw new Error('An evaluation in this backup is unreadable.');
}

function unpackEvaluation(fen, packed) {
  if (!isObject(packed)) throw new Error('An evaluation in this backup is unreadable.');
  if (packed.terminal) {
    const terminal = terminalEvaluation(fen);
    if (!terminal) throw new Error('A finished position in this backup is not finished.');
    return terminal;
  }
  const pv = legalMoves(fen, packed.pv, 12);
  // The engine can settle on another move than the one its last full line begins with.
  const [bestMove = null] = packed.bestMove === pv[0] ? pv : legalMoves(fen, [packed.bestMove], 1);
  const lines = list(packed.lines).slice(0, 5).map((line, index) => {
    const same = index === 0 && JSON.stringify(line?.pv) === JSON.stringify(packed.pv);
    const moves = same ? pv : legalMoves(fen, line?.pv?.length ? line.pv : [line?.move], index ? 8 : 12);
    return moves.length ? { move: moves[0], ...cleanScore(line), pv: moves } : null;
  }).filter(Boolean);
  const depth = Number.isInteger(packed.depth) && packed.depth >= 0 && packed.depth <= 245 ? packed.depth : 0;
  return { ...cleanScore(packed), bestMove, depth, pv, lines };
}

const cleanTime = (value, fallback) => (Number.isFinite(value) && value > 0 && value <= fallback ? value : fallback);

/**
 * Turn one entry of a backup into a record that can be stored. Throws if the
 * game itself cannot be read; an unreadable review is dropped and reported.
 */
export function unpackGame(entry, now = Date.now()) {
  const game = parsePgn(entry.pgn);
  const record = {
    id: ID.test(entry.id || '') ? entry.id : null,
    pgn: game.pgn, title: game.title, white: game.white, black: game.black, result: game.result,
    createdAt: cleanTime(entry.createdAt, now), updatedAt: cleanTime(entry.updatedAt, now), sample: entry.sample === true,
  };
  let review = null, reviewLost = false;
  if (entry.review) {
    try {
      const packed = list(entry.review.positions);
      if (packed.length !== game.positions.length) throw new Error('This backup is missing some evaluations.');
      const evaluations = game.positions.map((fen, index) => unpackEvaluation(fen, packed[index]));
      review = buildReview(game, evaluations, { quality: QUALITIES.has(entry.review.quality) ? entry.review.quality : 'standard', rescored: entry.review.rescored === true });
      if (!reviewIsUsable(review, game)) throw new Error('This review does not match its game.');
    } catch { review = null; reviewLost = true; }
  }
  return { record, review, reviewLost };
}
