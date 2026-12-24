/**
 * Turning engine evaluations into human-sized numbers.
 *
 * Win chances use the logistic curve Lichess publishes for its players. The
 * accuracy and rating constants below were fitted by Rookery against public
 * games whose accuracy was reported by Chess.com; see ENGINE.md for the sample,
 * the method and the measured error. They are estimates, not Chess.com's own
 * (unpublished) formulas.
 */
export const WIN_CURVE = 0.00368208;
const EVAL_CEILING = 1_000;

export const EXPECTED_POINTS = Object.freeze({
  excellent: 0.02,
  good: 0.05,
  inaccuracy: 0.10,
  mistake: 0.20,
});

export function clamp(value, low, high) { return Math.max(low, Math.min(high, value)); }

export function round(value, places = 1) {
  const power = 10 ** places;
  return Math.round(value * power) / power;
}

/** White's expected score, from 0 (lost) to 1 (won), for one evaluation. */
export function winChance(evaluation) {
  if (!evaluation) return 0.5;
  if (Number.isFinite(evaluation.mate)) {
    const winning = evaluation.mate === 0 ? (evaluation.value ?? 0) > 0 : evaluation.mate > 0;
    return winning ? 1 : 0;
  }
  const cp = clamp(Number(evaluation.cp) || 0, -EVAL_CEILING, EVAL_CEILING);
  return 1 / (1 + Math.exp(-WIN_CURVE * cp));
}

export function expectedPoints(evaluation, color) {
  const chance = winChance(evaluation);
  return color === 'w' ? chance : 1 - chance;
}

/** Fitted constants. Rebuild them with the method described in ENGINE.md. */
export const ACCURACY_MODEL = Object.freeze({ cap: 463, scale: 171.6, power: 1.081 });
export const RATING_MODEL = Object.freeze({
  // Accuracy that players of a given rating really averaged in the sample.
  baseAccuracy: 62.5, accuracyPerPoint: 0.0078,
  // Rating points per point of accuracy above or below that norm.
  sensitivity: 26, settle: 10,
  // Used only when the PGN carries no ratings at all.
  openBase: -116, openPerPoint: 22.2,
});
const MINIMUM_RATED_MOVES = 8;

function averageLoss(losses) {
  return losses.reduce((sum, loss) => sum + clamp(loss, 0, ACCURACY_MODEL.cap), 0) / losses.length;
}

/** Accuracy, 0 to 100, for a set of centipawn losses. */
export function accuracyForLosses(losses) {
  if (!losses.length) return null;
  const { scale, power } = ACCURACY_MODEL;
  return round(100 * Math.exp(-((averageLoss(losses) / scale) ** power)), 1);
}

export function gameAccuracy(moves, color) {
  return accuracyForLosses(moves.filter((move) => move.color === color).map((move) => move.loss));
}

/** Accuracy most often seen from players of this rating. */
export function typicalAccuracy(rating) {
  return RATING_MODEL.baseAccuracy + RATING_MODEL.accuracyPerPoint * clamp(rating, 200, 3_000);
}

function toNearest(value, step) { return Math.round(value / step) * step; }

/**
 * A one-game performance estimate. When the PGN carries a rating the estimate
 * starts there and moves with how this game compares with what that rating
 * usually produces, so over many games it averages out to the real rating.
 */
export function ratingEstimate({ accuracy, moves, rating = null, opponent = null, custom = false }) {
  const scored = moves.filter((move) => move.classification !== 'forced').length;
  const base = { estimate: null, low: null, high: null, eligibleMoves: scored, anchor: null };
  if (custom) return { ...base, note: 'Games that start from a set-up position do not get a game rating.' };
  if (scored < MINIMUM_RATED_MOVES || accuracy === null) return { ...base, note: `A game rating needs at least ${MINIMUM_RATED_MOVES} moves from each player.` };
  const anchor = rating ?? opponent;
  const trust = scored / (scored + RATING_MODEL.settle);
  let estimate, spread;
  if (anchor !== null) {
    estimate = anchor + RATING_MODEL.sensitivity * trust * (accuracy - typicalAccuracy(anchor));
    spread = rating !== null ? 200 : 300;
  } else {
    const middle = RATING_MODEL.openBase + RATING_MODEL.openPerPoint * 74;
    estimate = middle + trust / 0.75 * (RATING_MODEL.openBase + RATING_MODEL.openPerPoint * accuracy - middle);
    spread = 450;
  }
  estimate = clamp(toNearest(estimate, 50), 100, 3_200);
  return {
    estimate, low: clamp(estimate - spread, 100, 3_200), high: clamp(estimate + spread, 100, 3_200),
    eligibleMoves: scored, anchor: rating !== null ? 'rating' : opponent !== null ? 'opponent' : 'none',
    typical: rating !== null ? round(typicalAccuracy(rating), 0) : null,
    note: rating !== null
      ? `Starts from the ${rating} rating in the PGN, then moves with how this game compares with that level’s usual accuracy.`
      : opponent !== null
        ? 'Only the opponent’s rating was in the PGN, so this is a rougher guess.'
        : 'The PGN had no ratings, so this is a rough guess from accuracy alone.',
  };
}

const GRADES = [[95, 'best'], [87, 'excellent'], [76, 'good'], [64, 'inaccuracy'], [50, 'mistake'], [-1, 'blunder']];
export function phaseGrade(accuracy, count) {
  if (!count || !Number.isFinite(accuracy)) return null;
  return GRADES.find(([floor]) => accuracy >= floor)[1];
}
