import { Chess, lineToSan } from './game.js';
import { createEnginePool, ENGINE_NAME, ENGINE_VERSION, evaluationValue } from './engine.js';
import { loadOpenings, openingsReady, startsNormally, traceOpening } from './openings.js';
import {
  accuracyForLosses, clamp, EXPECTED_POINTS, expectedPoints, gameAccuracy, phaseGrade, ratingEstimate, round,
} from './scoring.js';
import { captureValue, lineOutcome, readBoard, sacrificeIn, tacticalThreat } from './tactics.js';

export const ANALYSIS_VERSION = 3;
export const CLASSIFICATIONS = Object.freeze([
  'brilliant', 'great', 'tricky', 'best', 'excellent', 'good', 'book', 'forced',
  'inaccuracy', 'mistake', 'miss', 'blunder',
]);
/** Expected points lost: 0.10 means ten percentage points of winning chance. */
export const CLASSIFICATION_THRESHOLDS = EXPECTED_POINTS;
export const ERROR_LABELS = Object.freeze(['inaccuracy', 'mistake', 'miss', 'blunder']);
const PHASES = ['opening', 'middlegame', 'endgame'];
const LOSS_CEILING = 1_000;

function abortError() {
  return new DOMException('Analysis cancelled.', 'AbortError');
}

function notify(callback, value) {
  try { callback?.(value); } catch { /* progress UI must not break analysis */ }
}

/** Label a move by how much winning chance it gave away. */
export function classifyMove({ points, isBest = false, forced = false }) {
  if (forced) return 'forced';
  if (isBest) return 'best';
  if (points < EXPECTED_POINTS.excellent) return 'excellent';
  if (points < EXPECTED_POINTS.good) return 'good';
  if (points < EXPECTED_POINTS.inaccuracy) return 'inaccuracy';
  if (points < EXPECTED_POINTS.mistake) return 'mistake';
  return 'blunder';
}

/** Priority for evidence-based labels layered over the loss-based API above. */
export function refineClassification({ base, forced = false, book = false, brilliant = false, great = false, tricky = false, miss = false }) {
  if (forced) return 'forced';
  if (book) return 'book';
  if (brilliant) return 'brilliant';
  if (great) return 'great';
  if (miss) return 'miss';
  if (tricky) return 'tricky';
  return CLASSIFICATIONS.includes(base) ? base : 'good';
}

function moverValue(evaluation, color) {
  return clamp(evaluationValue(evaluation), -LOSS_CEILING, LOSS_CEILING) * (color === 'w' ? 1 : -1);
}

/** Centipawn change plus what happened to any forced mate. */
export function scoreChangeFor(color, before, after) {
  const mover = color === 'w' ? 1 : -1;
  const beforeMate = Number.isFinite(before?.mate) ? before.mate : null;
  const afterMate = Number.isFinite(after?.mate) ? after.mate : null;
  const loss = Math.max(0, Math.round(moverValue(before, color) - moverValue(after, color)));
  if (beforeMate === null && afterMate === null) return { loss, kind: 'centipawn', beforeMate, afterMate };
  const had = beforeMate !== null && Math.sign(beforeMate) === mover, faced = beforeMate !== null && !had;
  const has = afterMate !== null && Math.sign(afterMate) === mover, faces = afterMate !== null && !has;
  let kind = 'mate-distance';
  if (had && !has) kind = 'missed-mate';
  else if (faces && !faced) kind = 'allowed-mate';
  else if (faced && !faces) kind = 'escaped-mate';
  else if (has && !had) kind = 'created-mate';
  return { loss, kind, beforeMate, afterMate };
}

function moveTags(move) {
  const tags = [];
  if (move.captured) tags.push('capture');
  if (move.promotion) tags.push('promotion');
  if (/[kq]/.test(move.flags || '')) tags.push('castle');
  if (move.san.endsWith('#')) tags.push('checkmate');
  else if (move.san.endsWith('+')) tags.push('check');
  return tags;
}

function headerRating(game, color) {
  const value = Number(game.headers?.[color === 'w' ? 'WhiteElo' : 'BlackElo']);
  return Number.isInteger(value) && value >= 100 && value <= 4_000 ? value : null;
}

/** Major and minor pieces, and how developed each side is, decide the phase. */
export function phaseForPosition(fen) {
  let pieces = 0, whiteHome = 0, blackHome = 0;
  for (const [square, piece] of readBoard(fen)) {
    if (piece.type !== 'p' && piece.type !== 'k') pieces += 1;
    if (piece.color === 'w' && square[1] === '1') whiteHome += 1;
    if (piece.color === 'b' && square[1] === '8') blackHome += 1;
  }
  if (pieces <= 6) return 'endgame';
  if (pieces <= 10 || whiteHome < 4 || blackHome < 4) return 'middlegame';
  return 'opening';
}

/** Phases only move forward: a game never returns to its opening. */
export function phasesForGame(game) {
  let reached = startsNormally(game) ? 0 : 1;
  return game.moves.map((move) => {
    reached = Math.max(reached, PHASES.indexOf(phaseForPosition(move.before)));
    return PHASES[reached];
  });
}

export function detectOpening(game) {
  if (!startsNormally(game)) return { name: 'Custom starting position', eco: null };
  if (!openingsReady()) return { name: 'Unclassified opening', eco: null };
  const { name, eco, family } = traceOpening(game);
  return { name, eco, family };
}

function uciOf(move) { return `${move.from}${move.to}${move.promotion || ''}`; }

/** The best alternative the engine found to the move that was played. */
function bestAlternative(evaluation, playedUci, color) {
  const chances = (evaluation.lines || []).filter((line) => line.move && line.move !== playedUci).map((line) => expectedPoints(line, color));
  return chances.length ? Math.max(...chances) : null;
}

function isRecapture(move, previous) {
  return Boolean(move.captured && previous?.captured && previous.to === move.to);
}

function reviewMove(game, evaluations, index, context) {
  const move = game.moves[index], previousMove = game.moves[index - 1], previous = context.reviewed[index - 1];
  const before = evaluations[index], after = evaluations[index + 1], { color } = move;
  const played = uciOf(move);
  const had = expectedPoints(before, color), has = expectedPoints(after, color);
  const matching = (before.lines || []).find((line) => line.move === played);
  const topTie = matching && before.lines[0] && expectedPoints(before.lines[0], color) - expectedPoints(matching, color) <= 0.003;
  const isBest = before.bestMove === played || Boolean(topTie) || move.san.endsWith('#');
  const points = isBest ? 0 : round(Math.max(0, had - has), 4);
  const legalCount = new Chess(move.before).moves().length;
  const forced = legalCount === 1;
  const change = scoreChangeFor(color, before, after);
  const book = move.ply <= context.opening.bookPlies && points < 0.15;
  const alternative = bestAlternative(before, played, color);
  const strong = isBest || points <= EXPECTED_POINTS.excellent;
  const recapture = isRecapture(move, previousMove);
  const rating = headerRating(game, color) || 1_500;

  let brilliant = null, greatReason = null, trickyIdea = null;
  if (!forced && !book && strong && has >= 0.5) {
    // Lower-rated players get slightly more credit for a sound sacrifice.
    const stillNeeded = alternative === null || alternative <= (rating < 1_500 ? 0.96 : 0.92);
    const offer = stillNeeded && !move.promotion ? sacrificeIn(move) : null;
    if (offer && (offer.moved || offer.cost >= 3)) brilliant = offer;
  }
  if (!forced && !book && !brilliant && strong && !recapture && alternative !== null) {
    const gap = Math.max(had, has) - alternative;
    const free = move.captured && captureValue(readBoard(move.before), move.from, move.to) >= 3;
    if (gap >= 0.18 && has >= 0.42 && !free) greatReason = alternative < 0.4 && has < 0.65 ? 'saved' : has >= 0.7 && alternative < 0.7 ? 'winning' : 'only-move';
  }

  const gift = previous && previous.points >= EXPECTED_POINTS.inaccuracy ? expectedPoints(evaluations[index - 1], color) : null;
  const threwBackGift = gift !== null && points >= EXPECTED_POINTS.inaccuracy && has >= gift - 0.05;
  const missedMate = change.kind === 'missed-mate' && has < 0.9 && has >= 0.35 && points >= EXPECTED_POINTS.inaccuracy;
  const miss = !forced && !isBest && (threwBackGift || missedMate);

  if (!forced && !book && !isBest && !miss && !recapture && points >= EXPECTED_POINTS.excellent && points < EXPECTED_POINTS.inaccuracy && has >= 0.35) {
    trickyIdea = tacticalThreat(move, before.bestMove);
  }

  let base = classifyMove({ points, isBest, forced });
  let concrete = null;
  if (base === 'blunder' && points < 0.3) {
    // A blunder should cost something you can point at: material or a mate.
    concrete = lineOutcome(move.after, after.pv, color === 'w' ? 'b' : 'w');
    const missed = lineOutcome(move.before, before.pv, color);
    if (concrete.material < 1 && !concrete.mate && missed.material < 2 && change.kind === 'centipawn') base = 'mistake';
  }

  const classification = refineClassification({
    base, forced, book, brilliant: Boolean(brilliant), great: Boolean(greatReason), tricky: Boolean(trickyIdea), miss,
  });
  let bestSan = null;
  if (before.bestMove) { try { bestSan = lineToSan(move.before, [before.bestMove])[0]?.san || null; } catch { bestSan = null; } }

  const reviewed = {
    ply: move.ply,
    moveNumber: Math.max(1, Number.parseInt(move.before.split(/\s+/)[5], 10) || Math.ceil(move.ply / 2)),
    color,
    san: move.san,
    classification,
    points,
    loss: isBest ? 0 : change.loss,
    accuracy: accuracyForLosses([isBest ? 0 : change.loss]),
    bestMove: before.bestMove || null,
    bestSan,
    phase: context.phases[index],
    scoreChange: change,
    tags: moveTags(move),
  };
  if (brilliant) reviewed.sacrifice = brilliant;
  if (greatReason) reviewed.greatReason = greatReason;
  if (trickyIdea) reviewed.tricky = trickyIdea;
  if (Number.isFinite(move.spent)) reviewed.spent = move.spent;
  if (Number.isFinite(move.clock)) reviewed.clock = move.clock;
  return reviewed;
}

function emptyCounts() {
  return Object.fromEntries(CLASSIFICATIONS.map((name) => [name, 0]));
}

function sideSummary(moves, color, game) {
  const selected = moves.filter((move) => move.color === color);
  const counts = emptyCounts();
  for (const move of selected) counts[move.classification] += 1;
  const accuracy = gameAccuracy(moves, color);
  const spent = selected.filter((move) => Number.isFinite(move.spent));
  const totalSpent = spent.reduce((sum, move) => sum + move.spent, 0);
  return {
    accuracy,
    counts,
    averageLoss: selected.length ? round(selected.reduce((sum, move) => sum + move.loss, 0) / selected.length, 1) : null,
    performance: ratingEstimate({
      accuracy,
      moves: selected,
      rating: headerRating(game, color),
      opponent: headerRating(game, color === 'w' ? 'b' : 'w'),
      custom: !startsNormally(game),
    }),
    phases: Object.fromEntries(PHASES.map((phase) => {
      const inPhase = moves.filter((move) => move.phase === phase);
      const count = inPhase.filter((move) => move.color === color).length;
      const score = count ? gameAccuracy(inPhase, color) : null;
      return [phase, { accuracy: score, count, classification: phaseGrade(score, count) }];
    })),
    time: spent.length ? { average: round(totalSpent / spent.length, 1), longest: spent.reduce((a, b) => (b.spent > a.spent ? b : a)).ply } : null,
  };
}

function compactEvaluation(fen, ply, evaluation) {
  const entry = {
    ply, fen, cp: evaluation.cp ?? null, mate: evaluation.mate ?? null, value: evaluationValue(evaluation),
    pv: (evaluation.pv || []).slice(0, 12), bestMove: evaluation.bestMove || null, depth: evaluation.depth || 0,
    lines: (evaluation.lines || []).map((line, index) => ({
      move: line.move || line.pv?.[0] || null, cp: line.cp ?? null, mate: line.mate ?? null, pv: (line.pv || []).slice(0, index ? 8 : 12),
    })).filter((line) => line.move),
  };
  if (evaluation.terminal) entry.terminal = evaluation.terminal;
  return entry;
}

/**
 * Turn finished evaluations into a review. Pure and repeatable, so a saved
 * review can be scored again whenever Rookery's scoring improves.
 */
export function buildReview(game, evaluations, { quality = 'standard', rescored = false } = {}) {
  if (evaluations.length !== game.positions.length) throw new Error('The review is missing some position evaluations.');
  const positions = game.positions.map((fen, ply) => compactEvaluation(fen, ply, evaluations[ply]));
  const opening = openingsReady() || !startsNormally(game)
    ? traceOpening(game)
    : { name: 'Unclassified opening', eco: null, family: null, bookPlies: 0, namedPly: 0, custom: false };
  const context = { opening, phases: phasesForGame(game), reviewed: [] };
  for (let index = 0; index < game.moves.length; index += 1) context.reviewed.push(reviewMove(game, positions, index, context));
  const moves = context.reviewed;
  return {
    version: 1,
    analysisVersion: ANALYSIS_VERSION,
    engine: { name: ENGINE_NAME, version: ENGINE_VERSION, local: true },
    quality,
    rescored,
    positions,
    moves,
    summary: {
      white: sideSummary(moves, 'w', game),
      black: sideSummary(moves, 'b', game),
      opening,
    },
  };
}

/** Re-score a review saved by an older Rookery without running the engine. */
export function upgradeReview(review, game) {
  return buildReview(game, review.positions, { quality: review.quality || 'standard', rescored: true });
}

/** Run a complete, local game review. */
export async function analyzeGame(game, { onProgress, signal, quality = 'standard', engine: suppliedEngine } = {}) {
  if (!game?.positions?.length || !game?.moves?.length) throw new TypeError('A parsed game is required for analysis.');
  if (game.positions.length !== game.moves.length + 1) throw new Error('The parsed game positions are incomplete.');
  if (signal?.aborted) throw abortError();

  const engine = suppliedEngine || createEnginePool();
  const total = game.positions.length, evaluations = new Array(total);
  let completed = 0, next = 0;
  notify(onProgress, { completed: 0, total, percent: 0 });

  // Stop every worker at once if the player cancels or one search fails.
  const inner = new AbortController();
  const forward = () => inner.abort();
  signal?.addEventListener('abort', forward, { once: true });
  try {
    await loadOpenings();
    await engine.newGame?.();
    const work = async () => {
      while (next < total) {
        if (inner.signal.aborted) throw abortError();
        const index = next;
        next += 1;
        evaluations[index] = { ...await engine.evaluate(game.positions[index], { quality, signal: inner.signal }) };
        completed += 1;
        notify(onProgress, { completed, total, percent: Math.round(completed / total * 100), index, evaluation: evaluations[index] });
      }
    };
    const workers = Array.from({ length: Math.max(1, engine.concurrency || 1) }, work);
    try {
      await Promise.all(workers);
    } catch (error) {
      inner.abort();
      await Promise.allSettled(workers);
      throw signal?.aborted ? abortError() : error;
    }
  } finally {
    signal?.removeEventListener('abort', forward);
    if (!suppliedEngine) engine.terminate?.();
  }
  if (signal?.aborted) throw abortError();
  return buildReview(game, evaluations, { quality });
}
