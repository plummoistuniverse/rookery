const CURRENT = 3;
const READABLE = new Set([2, CURRENT]);

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function hasScore(position) {
  return Number.isFinite(position?.cp) || Number.isFinite(position?.mate) || Boolean(position?.terminal);
}

/**
 * Return whether a stored review belongs to the parsed game and holds enough to
 * be shown. Reviews from Rookery 1.x (analysis version 2) remain usable: their
 * engine evaluations are kept and only the scoring is refreshed.
 */
export function reviewIsUsable(review, game) {
  if (review?.version !== 1 || !READABLE.has(review.analysisVersion)) return false;
  if (!Array.isArray(game?.moves) || !Array.isArray(game?.positions)) return false;
  if (!Array.isArray(review.moves) || review.moves.length !== game.moves.length) return false;
  if (!Array.isArray(review.positions) || review.positions.length !== game.positions.length) return false;
  if (!review.positions.every((position, index) => position?.fen === game.positions[index])) return false;
  if (!review.moves.every((move, index) => {
    const original = game.moves[index];
    return move?.ply === original?.ply && move.color === original?.color && move.san === original?.san;
  })) return false;
  return isObject(review.summary?.white) && isObject(review.summary?.black);
}

export function reviewNeedsRescoring(review) {
  return review?.analysisVersion !== CURRENT;
}

/** Old reviews can be re-scored only if every position kept its evaluation. */
export function canRescore(review) {
  return Array.isArray(review?.positions) && review.positions.every(hasScore);
}
