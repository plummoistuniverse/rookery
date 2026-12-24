import { diagnose, SIDE, THEMES } from './coach.js';
import { expectedPoints } from './scoring.js';
import { moveLabel } from './board-data.js';

const SERIOUS = new Set(['mistake', 'miss', 'blunder']);

/** The single move after which the game was never the same. */
export function turningPoint(game, review) {
  let best = null;
  for (const move of review.moves) {
    if (!SERIOUS.has(move.classification)) continue;
    const had = expectedPoints(review.positions[move.ply - 1], move.color), has = expectedPoints(review.positions[move.ply], move.color);
    const crossed = had >= 0.45 && has < 0.45 ? 0.35 : 0;
    const weight = move.points + crossed;
    if (!best || weight > best.weight) best = { ply: move.ply, weight, color: move.color, classification: move.classification };
  }
  return best && best.weight >= 0.15 ? best : null;
}

const winnerOf = (result) => (result === '1-0' ? 'w' : result === '0-1' ? 'b' : null);

/** One or two sentences that sum up the game for the coach's opening line. */
export function gameStory(game, review, focus = null) {
  const winner = winnerOf(game.result), draw = game.result === '1/2-1/2', turn = turningPoint(game, review);
  const accuracy = { w: review.summary.white.accuracy, b: review.summary.black.accuracy };
  const parts = [];
  if (focus) {
    const own = accuracy[focus], rival = accuracy[focus === 'w' ? 'b' : 'w'];
    parts.push(winner === focus ? 'You won this one' : winner ? 'This one got away' : draw ? 'You drew this game' : 'The game was not finished');
    if (Number.isFinite(own) && Number.isFinite(rival)) parts.push(Math.abs(own - rival) < 2 ? ', and both sides played about equally well.' : own > rival ? `, and you were the more accurate player.` : ', and your opponent was the more accurate player.');
    else parts.push('.');
  } else {
    parts.push(winner ? `${SIDE[winner]} won` : draw ? 'The game was drawn' : 'The game was not finished');
    if (Number.isFinite(accuracy.w) && Number.isFinite(accuracy.b)) parts.push(Math.abs(accuracy.w - accuracy.b) < 2 ? ' after a very even game.' : `. ${SIDE[accuracy.w > accuracy.b ? 'w' : 'b']} was the more accurate player.`);
    else parts.push('.');
  }
  if (turn) {
    const move = game.moves[turn.ply - 1];
    parts.push(` The game turned on ${moveLabel(move)}${focus ? turn.color === focus ? ', your move' : ', their move' : ''}.`);
  } else parts.push(winner ? ' No single move decided it; the advantage grew step by step.' : ' Nobody made a decisive mistake.');
  return parts.join('');
}

/** What the errors of the chosen side had in common, most costly first. */
export function lessonsFor(game, review, colors) {
  const groups = new Map();
  for (const move of review.moves) {
    if (!SERIOUS.has(move.classification) || !colors.includes(move.color)) continue;
    const { theme } = diagnose(game, review, move.ply);
    const group = groups.get(theme) || { theme, ...THEMES[theme], plies: [], cost: 0 };
    group.plies.push(move.ply);
    group.cost += move.points;
    groups.set(theme, group);
  }
  const lessons = [...groups.values()].sort((a, b) => b.cost - a.cost).slice(0, 3);
  const rushed = review.moves.filter((move) => colors.includes(move.color) && SERIOUS.has(move.classification) && Number.isFinite(move.spent) && move.spent <= 3);
  if (rushed.length >= 2) lessons.push({ theme: 'time', label: 'Playing too fast', advice: `${rushed.length} serious errors were played in three seconds or less. Take one extra breath on forcing moves.`, plies: rushed.map((move) => move.ply), cost: 0 });
  return lessons;
}
