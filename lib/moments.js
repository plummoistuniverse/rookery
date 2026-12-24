import { EXPECTED_POINTS, expectedPoints } from './scoring.js';

const ERRORS = new Set(['mistake', 'miss', 'blunder']);
const MAX_MOMENTS = 8;

/** Which colours the coach should follow, given who the player is. */
export function focusColors({ playerColor, focus = 'you' }) {
  if (!playerColor || focus === 'both') return ['w', 'b'];
  return [focus === 'you' ? playerColor : playerColor === 'w' ? 'b' : 'w'];
}

function weigh(move, positions) {
  const had = expectedPoints(positions[move.ply - 1], move.color), has = expectedPoints(positions[move.ply], move.color);
  if (ERRORS.has(move.classification)) {
    const flipped = had >= 0.6 && has <= 0.4 ? 15 : 0;
    return { kind: 'error', weight: 30 + move.points * 100 + flipped };
  }
  if (move.classification === 'brilliant') return { kind: 'highlight', weight: 70 };
  if (move.classification === 'great') return { kind: 'highlight', weight: 48 };
  if (move.classification === 'tricky') return { kind: 'highlight', weight: 26 };
  if (move.classification === 'inaccuracy') return { kind: 'minor', weight: move.points * 100 };
  return null;
}

/**
 * The moments worth stopping at, in game order: where the opening ended, the
 * most important decisions for the chosen side, and how the game finished.
 */
export function keyMoments(review, colors = ['w', 'b'], limit = MAX_MOMENTS) {
  const { moves, positions, summary } = review, wanted = new Set(colors);
  const chosen = [];
  const candidates = moves.filter((move) => wanted.has(move.color)).map((move) => ({ move, score: weigh(move, positions) })).filter((item) => item.score);
  const major = candidates.filter((item) => item.score.kind !== 'minor').sort((a, b) => b.score.weight - a.score.weight || a.move.ply - b.move.ply);
  chosen.push(...major.slice(0, limit));
  if (chosen.length < 3) {
    const minor = candidates.filter((item) => item.score.kind === 'minor' && item.move.points >= EXPECTED_POINTS.good).sort((a, b) => b.score.weight - a.score.weight);
    chosen.push(...minor.slice(0, 3 - chosen.length));
  }
  const moments = chosen.map(({ move, score }) => ({ ply: move.ply, kind: score.kind, color: move.color, classification: move.classification, weight: score.weight }));
  const bookPly = summary?.opening?.bookPlies || 0;
  if (bookPly >= 2 && !moments.some((moment) => moment.ply === bookPly)) moments.push({ ply: bookPly, kind: 'opening', color: moves[bookPly - 1]?.color, classification: 'book', weight: 0 });
  const last = moves.at(-1);
  if (last?.tags?.includes('checkmate') && !moments.some((moment) => moment.ply === last.ply)) moments.push({ ply: last.ply, kind: 'finish', color: last.color, classification: last.classification, weight: 0 });
  return moments.sort((a, b) => a.ply - b.ply);
}
