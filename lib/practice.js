import { parsePgn } from './game.js';
import { normalizePlayerName } from './insights.js';
import { reviewIsUsable } from './review-compat.js';
import { expectedPoints } from './scoring.js';

const DAY = 86_400_000;
/** Days until a solved position comes back, by how often it has been solved. */
export const INTERVALS = Object.freeze([0, 1, 3, 7, 16, 35]);
const WANTED = new Set(['mistake', 'miss', 'blunder']);

export function cardKey(gameId, ply) { return `${gameId}:${ply}`; }

/** Which side of a game belongs to one of the player's saved names. */
export function playerColorIn(game, names = []) {
  const known = new Set(names.map(normalizePlayerName).filter(Boolean));
  const white = known.has(normalizePlayerName(game?.headers?.White)), black = known.has(normalizePlayerName(game?.headers?.Black));
  return white === black ? null : white ? 'w' : 'b';
}

/** Positions worth practising from one saved review. */
export function cardsForRecord(record, names = []) {
  if (!record?.review || record.sample) return [];
  let game;
  try { game = parsePgn(record.pgn); } catch { return []; }
  if (!reviewIsUsable(record.review, game)) return [];
  const mine = playerColorIn(game, names), cards = [];
  if (names.length && !mine) return [];
  for (const move of record.review.moves) {
    if (!WANTED.has(move.classification) || !move.bestMove || (mine && move.color !== mine)) continue;
    const before = record.review.positions[move.ply - 1], had = expectedPoints(before, move.color);
    // Positions that were already lost teach very little.
    if (had < 0.2) continue;
    cards.push({
      key: cardKey(record.id, move.ply), gameId: record.id, ply: move.ply, fen: game.positions[move.ply - 1], color: move.color, played: move.san, classification: move.classification,
      points: move.points ?? 0, had, bestMove: move.bestMove, bestSan: move.bestSan, phase: move.phase, mine: Boolean(mine), title: `${game.white} vs ${game.black}`,
    });
  }
  return cards;
}

/**
 * Turn mistakes from saved reviews into a deck of positions to solve. With a
 * known player only their own mistakes are used; otherwise both sides count.
 */
export function buildDeck(records, { names = [], progress = { cards: {} }, cache = new Map() } = {}) {
  const deck = [], owner = names.map(normalizePlayerName).join('|');
  for (const record of records || []) {
    const id = `${record.id}:${record.updatedAt}:${record.review?.analysisVersion}:${owner}`;
    if (!cache.has(id)) cache.set(id, cardsForRecord(record, names));
    for (const card of cache.get(id)) {
      const saved = progress.cards[card.key];
      deck.push({ ...card, box: saved?.box || 0, due: saved?.due || 0, tries: saved?.tries || 0, solved: saved?.solved || 0 });
    }
  }
  return deck.sort((a, b) => a.due - b.due || a.box - b.box || b.points - a.points || a.key.localeCompare(b.key));
}

export function dueCards(deck, now = Date.now()) { return deck.filter((card) => card.due <= now); }

/** Move a card forward when solved cleanly, back to the start when not. */
export function gradeCard(card, { clean }, now = Date.now()) {
  const box = clean ? Math.min(INTERVALS.length - 1, card.box + 1) : 0;
  return { box, due: now + (clean ? INTERVALS[box] * DAY : 10 * 60_000), tries: card.tries + 1, solved: card.solved + (clean ? 1 : 0) };
}
