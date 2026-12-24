import { Chess } from './game.js';
import { openingAtPosition, openingsReady } from './openings.js';
import { expectedPoints } from './scoring.js';
import {
  attackersOf, captureValue, discoveredAttack, exchangeValue, forkFrom, lineOutcome, loosePieces, matePattern,
  mateInOne, mateThreat, NAMES, other, pinsBy, readBoard, VALUES, winningCaptures,
} from './tactics.js';

/**
 * Rookery's coach. Each sentence is built from a fact that can be checked on
 * the board or in the engine's line. Words that point at something carry marks
 * so the board can draw them.
 */
export const SIDE = Object.freeze({ w: 'White', b: 'Black' });

const square = (at, tone = 'info') => ({ type: 'square', square: at, tone });
const arrow = (from, to, tone = 'info') => ({ type: 'arrow', from, to, tone });
const link = (text, ...marks) => ({ text, marks: marks.flat() });

function joinNames(items) {
  if (items.length < 2) return items.join('');
  return `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;
}

function points(value) { return `${value} point${value === 1 ? '' : 's'} of material`; }

export function moveFrom(fen, uci) {
  if (!/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(uci || '')) return null;
  try { return new Chess(fen).move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] || 'q' }); } catch { return null; }
}

/** Describe a position in words, from White's point of view. */
export function standing(evaluation) {
  if (!evaluation) return 'The position has not been evaluated.';
  if (evaluation.terminal === 'checkmate') return `${evaluation.mate > 0 ? 'White' : 'Black'} has delivered checkmate.`;
  if (evaluation.terminal === 'draw') return 'The game is drawn.';
  if (Number.isFinite(evaluation.mate)) return `${evaluation.mate > 0 ? 'White' : 'Black'} has a forced checkmate in ${Math.abs(evaluation.mate)}.`;
  const white = expectedPoints(evaluation, 'w'), better = white >= 0.5 ? 'White' : 'Black', chance = Math.max(white, 1 - white);
  if (chance < 0.54) return 'The position is about equal.';
  if (chance < 0.63) return `${better} is slightly better.`;
  if (chance < 0.78) return `${better} is better.`;
  if (chance < 0.92) return `${better} is much better.`;
  return `${better} is winning.`;
}

function passedPawn(board, at, color) {
  const file = at.charCodeAt(0), rank = Number(at[1]), step = color === 'w' ? 1 : -1;
  for (const [where, piece] of board) {
    if (piece.type !== 'p' || piece.color === color) continue;
    if (Math.abs(where.charCodeAt(0) - file) <= 1 && (Number(where[1]) - rank) * step > 0) return false;
  }
  return true;
}

function openFile(board, file, color) {
  let own = false, enemy = false;
  for (const [where, piece] of board) if (where[0] === file && piece.type === 'p') { if (piece.color === color) own = true; else enemy = true; }
  return own ? null : enemy ? 'half-open' : 'open';
}

/**
 * What a move does, as a short verb phrase with board marks. Returns null when
 * nothing concrete can be said, so the caller can stay quiet rather than guess.
 */
export function purposeOf(move, phase = 'middlegame') {
  const { color, after, before, to, from, piece } = move, enemy = other(color);
  const board = readBoard(after), old = readBoard(before);
  if (move.san.endsWith('#')) {
    const pattern = matePattern(after, move);
    return { key: 'mate', parts: [link('delivers checkmate', arrow(from, to, 'good')), pattern ? `, a ${pattern}` : ''] };
  }
  if (move.promotion) return { key: 'promotion', parts: [link(`promotes to a ${NAMES[move.promotion]}`, square(to, 'good'))] };

  const fork = forkFrom(after, to);
  if (fork) return { key: 'fork', parts: ['forks ', link(joinNames(fork.targets.map((target) => `the ${NAMES[target.type]} on ${target.square}`)), fork.targets.map((target) => arrow(to, target.square, 'good')))] };

  if (move.captured) {
    const gain = captureValue(old, from, to), taken = `the ${NAMES[move.captured]} on ${to}`;
    if (gain >= VALUES[move.captured]) return { key: 'free-capture', parts: ['wins ', link(taken, arrow(from, to, 'good')), ', which was not defended'] };
    if (gain > 0) return { key: 'winning-capture', parts: ['takes ', link(taken, arrow(from, to, 'good')), ` and comes out ahead in the exchange`] };
    if (gain === 0) return { key: 'trade', parts: [VALUES[piece] === VALUES[move.captured] ? `trades ${NAMES[piece]}s on ` : 'exchanges on ', link(to, arrow(from, to))] };
    return { key: 'capture', parts: ['takes ', link(taken, arrow(from, to))] };
  }

  const mate = mateThreat(after);
  if (mate && !mateInOne(before)) return { key: 'mate-threat', parts: ['threatens ', link(`checkmate with ${mate.san}`, arrow(mate.from, mate.to, 'good'))] };

  if (/^O-O/.test(move.san)) return { key: 'castle', parts: [link('tucks the king away', square(to, 'good')), ' and brings the rook into play'] };

  const wasLoose = loosePieces(before, color, 1), nowLoose = loosePieces(after, color, 1);
  const rescued = wasLoose.find((item) => item.to === from);
  if (rescued && !nowLoose.some((item) => item.to === to)) return { key: 'escape', parts: ['moves ', link(`the ${NAMES[piece]}`, square(to, 'good')), ' out of danger'] };

  const opened = discoveredAttack(before, after, move);
  if (opened) return { key: 'discovered', parts: ['uncovers an attack on ', link(`the ${NAMES[opened.targetType]} on ${opened.target}`, arrow(opened.from, opened.target, 'good'))] };

  const pins = pinsBy(after, color).filter((pin) => pin.from === to && !pinsBy(before, color).some((earlier) => earlier.from === from && earlier.pinned === pin.pinned));
  if (pins.length) return { key: 'pin', parts: ['pins ', link(`the ${NAMES[pins[0].pinnedType]} on ${pins[0].pinned}`, arrow(to, pins[0].behind, 'good')), ` to the ${NAMES[pins[0].behindType]}`] };

  const saved = wasLoose.find((item) => item.to !== from && !nowLoose.some((other_) => other_.to === item.to));
  if (saved) return { key: 'defend', parts: ['protects ', link(`the ${NAMES[saved.captured]} on ${saved.to}`, square(saved.to, 'good'))] };

  const already = new Set(loosePieces(before, enemy, 1).map((item) => item.to));
  const target = loosePieces(after, enemy, 1).find((item) => !already.has(item.to));
  if (target && !move.san.endsWith('+')) return { key: 'threat', parts: ['threatens ', link(`the ${NAMES[target.captured]} on ${target.to}`, arrow(target.from, target.to, 'good'))] };

  if (move.san.endsWith('+')) return { key: 'check', parts: ['gives ', link('check', arrow(from, to)), ' and forces a reply'] };
  if (piece === 'p' && passedPawn(board, to, color) && phase !== 'opening') return { key: 'passed-pawn', parts: ['pushes ', link('a passed pawn', square(to, 'good')), ' closer to promotion'] };
  if (piece === 'r') {
    const file = openFile(board, to[0], color);
    if (file && from[0] !== to[0]) return { key: 'open-file', parts: [`puts the rook on `, link(`the ${file} ${to[0]}-file`, arrow(to, `${to[0]}${color === 'w' ? 8 : 1}`))] };
  }
  const home = color === 'w' ? '1' : '8';
  if (['n', 'b'].includes(piece) && from[1] === home && to[1] !== home && phase === 'opening') return { key: 'develop', parts: [link(`develops the ${NAMES[piece]}`, arrow(from, to))] };
  if (piece === 'p' && ['d4', 'e4', 'd5', 'e5', 'c4', 'c5'].includes(to) && phase === 'opening') return { key: 'centre', parts: [link('fights for the centre', square(to))] };
  if (piece === 'k' && phase === 'endgame') {
    const distance = (at) => Math.max(Math.abs(at.charCodeAt(0) - 100.5), Math.abs(Number(at[1]) - 4.5));
    if (distance(to) < distance(from)) return { key: 'active-king', parts: ['brings ', link('the king', square(to)), ' toward the action'] };
  }
  return null;
}

function purposeParts(move, phase, intro) {
  const purpose = move && purposeOf(move, phase);
  return purpose ? [intro, ...purpose.parts, '.'] : null;
}

/** Work out what actually went wrong after an error, and how to show it. */
export function diagnose(game, review, ply) {
  const move = game.moves[ply - 1], reviewed = review.moves[ply - 1];
  const before = review.positions[ply - 1], after = review.positions[ply], enemy = other(move.color);
  const reply = lineOutcome(move.after, after.pv, enemy), missed = lineOutcome(move.before, before.pv, move.color);
  const answer = reply.steps[0], kind = reviewed.scoreChange?.kind;
  // A capture that is simply taken back is a trade. Count what this move won
  // before deciding that the reply costs something.
  const banked = (move.captured ? VALUES[move.captured] : 0) + (move.promotion ? VALUES[move.promotion] - 1 : 0);
  reply.material -= banked;
  if (kind === 'allowed-mate') return { theme: 'allowed-mate', reply, missed, answer };
  if (kind === 'missed-mate') return { theme: 'missed-mate', reply, missed, answer };
  if (answer && (reply.material >= 1 || reply.mate === enemy)) {
    const loose = answer.captured && winningCaptures(move.after, 1).find((item) => item.to === answer.to);
    if (loose && VALUES[loose.captured] >= 1) return { theme: VALUES[loose.captured] >= 3 ? 'hanging-piece' : 'hanging-pawn', reply, missed, answer, loose };
    const fork = forkFrom(answer.fen, answer.to);
    if (fork) return { theme: 'fork', reply, missed, answer, fork };
    return { theme: 'tactic', reply, missed, answer };
  }
  if (missed.material >= 2 || missed.mate === move.color) return { theme: 'missed-tactic', reply, missed, answer };
  return { theme: reviewed.phase === 'opening' ? 'opening-play' : reviewed.phase === 'endgame' ? 'endgame-play' : 'positional', reply, missed, answer };
}

export const THEMES = Object.freeze({
  'allowed-mate': { label: 'King safety', advice: 'Before each move, look for every check your opponent would have next.' },
  'missed-mate': { label: 'Missed checkmates', advice: 'When the enemy king is exposed, try every check before anything else.' },
  'hanging-piece': { label: 'Loose pieces', advice: 'Before letting go of a piece, ask: what can they capture now?' },
  'hanging-pawn': { label: 'Loose pawns', advice: 'Count attackers and defenders on each pawn before moving a piece away.' },
  fork: { label: 'Forks', advice: 'Watch for squares where one enemy piece could hit two of yours.' },
  tactic: { label: 'Opponent tactics', advice: 'Look at checks, captures and threats for the other side first.' },
  'missed-tactic': { label: 'Missed tactics', advice: 'When your opponent slips, stop and look for a way to win something.' },
  'opening-play': { label: 'Opening play', advice: 'Develop, castle, and keep an eye on the centre before attacking.' },
  'endgame-play': { label: 'Endgame play', advice: 'Bring the king forward and make every pawn move count.' },
  positional: { label: 'Quiet decisions', advice: 'When nothing is forced, improve your least active piece.' },
});

function costWords(outcome, color) {
  if (outcome.mate === color) return 'and it ends in checkmate';
  return `and ${SIDE[color]} comes out ahead by ${points(outcome.material)}`;
}

function mateCount(evaluation) { return Math.abs(evaluation?.mate || 0); }

function explainError(game, review, ply) {
  const move = game.moves[ply - 1], reviewed = review.moves[ply - 1], before = review.positions[ply - 1], after = review.positions[ply];
  const side = SIDE[move.color], enemy = other(move.color), foe = SIDE[enemy];
  const found = diagnose(game, review, ply), { answer, reply, missed } = found;
  const best = moveFrom(move.before, before.bestMove), parts = [], shows = [];
  const replyArrow = answer ? arrow(answer.from, answer.to, 'bad') : null;
  const showWhy = (label) => { if (reply.steps.length) shows.push({ id: 'why', label, base: 'after', line: reply.steps.map((step) => step.uci), upTo: Math.max(1, reply.mate ? reply.steps.length : reply.settledAt) }); };
  let title = 'A better move was there';

  if (found.theme === 'allowed-mate') {
    title = 'This allows checkmate';
    parts.push(`${foe} can now force checkmate in ${mateCount(after)}`, answer ? ', starting with ' : '', answer ? link(answer.san, replyArrow) : '', '.');
    showWhy('Show checkmate');
  } else if (found.theme === 'missed-mate') {
    title = 'A checkmate got away';
    parts.push(`${side} had a forced checkmate in ${mateCount(before)}`, best ? ', starting with ' : '', best ? link(best.san, arrow(best.from, best.to, 'good')) : '', '.');
    if (reply.material >= 1 && answer) { parts.push(' Now ', link(answer.san, replyArrow), ` even wins something back for ${foe}.`); showWhy('Show the reply'); }
  } else if (found.theme === 'hanging-piece' || found.theme === 'hanging-pawn') {
    const { loose } = found, name = NAMES[loose.captured], undefended = !attackersOf(readBoard(move.after), loose.to, move.color).length;
    const wasSafe = !loosePieces(move.before, move.color, 1).some((item) => item.to === loose.to);
    title = loose.to === move.to ? `The ${name} can be taken here` : wasSafe ? `This leaves the ${name} loose` : `The ${name} was already in danger`;
    if (loose.to === move.to) parts.push(`On ${loose.to} `, link(`the ${name}`, square(loose.to, 'bad')), undefended ? ' has no defender. ' : ' is attacked more than it is protected. ');
    else if (wasSafe) parts.push('This takes protection away from ', link(`the ${name} on ${loose.to}`, square(loose.to, 'bad')), '. ');
    else parts.push(link(`The ${name} on ${loose.to}`, square(loose.to, 'bad')), ' was under attack and still is. ');
    parts.push(`${foe} can play `, link(answer.san, replyArrow), reply.material > 0 ? ` ${costWords(reply, enemy)}.` : '.');
    showWhy(VALUES[loose.captured] >= 3 ? 'Show lost piece' : 'Show lost pawn');
  } else if (found.theme === 'fork') {
    title = 'This walks into a fork';
    parts.push(link(answer.san, replyArrow), ' hits ', link(joinNames(found.fork.targets.map((target) => `the ${NAMES[target.type]} on ${target.square}`)), found.fork.targets.map((target) => arrow(answer.to, target.square, 'bad'))), ` at the same time, ${costWords(reply, enemy)}.`);
    showWhy('Show fork');
  } else if (found.theme === 'tactic') {
    title = `${foe} has a strong reply`;
    const follow = purposeOf({ ...answer, before: move.after, after: answer.fen }, reviewed.phase);
    parts.push(`After `, link(answer.san, replyArrow), follow && follow.key !== 'capture' && follow.key !== 'trade' ? `, which ` : ', ', ...(follow && follow.key !== 'capture' && follow.key !== 'trade' ? [...follow.parts, ', '] : []), `${side} cannot hold everything: the line costs ${points(reply.material)}.`);
    showWhy('Show the tactic');
  } else if (found.theme === 'missed-tactic') {
    title = 'There was something to win';
    if (best) parts.push(link(best.san, arrow(best.from, best.to, 'good')), missed.mate === move.color ? ' leads to checkmate.' : ` wins ${points(missed.material)}.`);
  } else {
    const share = Math.max(1, Math.round(reviewed.points * 100));
    title = { inaccuracy: 'A small slip', mistake: 'This gives ground', miss: 'A chance slipped by', blunder: 'The game turns here' }[reviewed.classification] || 'A better move was there';
    parts.push(reviewed.points < 0.1
      ? `Nothing is lost outright, but ${side}’s winning chances drop by about ${share} percentage point${share === 1 ? '' : 's'}.`
      : `${side}’s winning chances drop by about ${share} percentage points.`);
    if (answer) { parts.push(' ', `${foe}’s best answer is `, link(answer.san, replyArrow), '.'); showWhy('Show the reply'); }
  }
  if (reviewed.classification === 'miss' && ply > 1 && !['missed-mate', 'missed-tactic'].includes(found.theme)) {
    const gift = review.moves[ply - 2];
    if (gift?.points >= 0.05) parts.unshift(`${foe}’s ${gift.san} had just given ${side} a chance. `);
  }
  let better = null;
  if (best && best.san !== move.san) {
    better = purposeParts(best, reviewed.phase, ` ${best.san} `);
    if (found.theme === 'missed-tactic' || found.theme === 'missed-mate') {
      const purpose = purposeOf(best, reviewed.phase);
      if (purpose && !['mate', 'check'].includes(purpose.key)) parts.push(' It ', ...purpose.parts, '.');
    } else if (better) parts.push(' Instead,', link(` ${best.san}`, arrow(best.from, best.to, 'good')), ' ', ...better.slice(1));
    else parts.push(' The engine preferred ', link(best.san, arrow(best.from, best.to, 'good')), '.');
  }
  return { title, parts, shows, theme: found.theme };
}

function explainBrilliant(game, review, ply) {
  const move = game.moves[ply - 1], reviewed = review.moves[ply - 1], after = review.positions[ply], offer = reviewed.sacrifice;
  const line = lineOutcome(move.after, [offer.takenBy.from + offer.takenBy.to], other(move.color)), taken = line.steps[0];
  const parts = [offer.moved ? 'This offers ' : 'This leaves ', link(`the ${NAMES[offer.piece]} on ${offer.square}`, square(offer.square, 'good')), offer.moved ? '' : ' to be taken', ', and it works. '];
  const accepts = after.pv[0]?.slice(0, 4) === offer.takenBy.from + offer.takenBy.to, next = accepts && lineOutcome(move.after, after.pv, move.color).steps[1];
  if (Number.isFinite(after.mate)) parts.push(`${SIDE[move.color]} has a forced checkmate in ${mateCount(after)}`, next ? [` after `, link(taken.san, arrow(taken.from, taken.to, 'bad')), ' ', link(next.san, arrow(next.from, next.to, 'good'))] : '', '.');
  else if (next) parts.push('If ', link(taken.san, arrow(taken.from, taken.to, 'bad')), ', then ', link(next.san, arrow(next.from, next.to, 'good')), ` follows. ${standing(after)}`);
  else parts.push(`Taking with `, link(offer.takenBy.san, arrow(offer.takenBy.from, offer.takenBy.to, 'bad')), ` does not solve ${SIDE[other(move.color)]}’s problems. ${standing(after)}`);
  return { title: 'A sound sacrifice', parts: parts.flat(), shows: after.pv.length ? [{ id: 'why', label: 'Show the idea', base: 'after', line: after.pv, upTo: Math.min(after.pv.length, 6) }] : [], theme: null };
}

function explainGreat(game, review, ply) {
  const move = game.moves[ply - 1], reviewed = review.moves[ply - 1], after = review.positions[ply], side = SIDE[move.color];
  const text = {
    saved: `This is the move that keeps ${side} in the game. Every other try the engine compared leaves ${side} clearly worse.`,
    winning: `This is the move that turns the position in ${side}’s favour. The engine’s other candidates let the chance go.`,
    'only-move': `The one good move here. The engine’s next choice is noticeably weaker.`,
  }[reviewed.greatReason] || 'An important move, and the right one.';
  const purpose = purposeParts(move, reviewed.phase, ` ${move.san} `);
  return { title: { saved: 'The saving move', winning: 'The winning move' }[reviewed.greatReason] || 'The only good move', parts: [text, ...(purpose || []), ` ${standing(after)}`], shows: after.pv.length ? [{ id: 'why', label: 'Show the idea', base: 'after', line: after.pv, upTo: Math.min(after.pv.length, 5) }] : [], theme: null };
}

function explainTricky(game, review, ply) {
  const move = game.moves[ply - 1], reviewed = review.moves[ply - 1], idea = reviewed.tricky, foe = SIDE[other(move.color)];
  const kinds = {
    sacrifice: ['It offers ', link('a piece', square(idea.square, 'info')), ` and asks ${foe} a hard question.`],
    fork: ['It sets up ', link('a fork', (idea.targets || []).map((target) => arrow(idea.square, target, 'info'))), ` that ${foe} has to answer.`],
    'mate-threat': ['It threatens ', link(`checkmate with ${idea.san}`, idea.from ? arrow(idea.from, idea.square, 'info') : square(idea.square)), '.'],
    discovered: ['It opens a line toward ', link(idea.square, idea.from ? arrow(idea.from, idea.square, 'info') : square(idea.square)), '.'],
  }[idea.kind] || ['It sets a practical problem.'];
  const best = moveFrom(move.before, reviewed.bestMove);
  return { title: 'Awkward to meet', parts: [...kinds, best ? ' The engine slightly prefers ' : '', best ? link(best.san, arrow(best.from, best.to, 'good')) : '', best ? ', but this is harder to face at the board.' : ''], shows: [], theme: null };
}

/** Everything the coach has to say about one move of a finished review. */
export function explainMove(game, review, ply) {
  const move = game.moves[ply - 1], reviewed = review?.moves?.[ply - 1];
  if (!move || !reviewed) return null;
  const before = review.positions[ply - 1], after = review.positions[ply], label = reviewed.classification;
  const shows = [];
  let result;
  if (label === 'brilliant' && reviewed.sacrifice) result = explainBrilliant(game, review, ply);
  else if (label === 'great') result = explainGreat(game, review, ply);
  else if (label === 'tricky' && reviewed.tricky) result = explainTricky(game, review, ply);
  else if (['inaccuracy', 'mistake', 'miss', 'blunder'].includes(label)) result = explainError(game, review, ply);
  else if (label === 'forced') result = { title: 'No choice here', parts: [`${move.san} was the only legal move. ${standing(after)}`], shows, theme: null };
  else if (label === 'book') {
    const opening = openingsReady() ? openingAtPosition(move.after) : null, purpose = purposeParts(move, 'opening', `${move.san} `);
    result = { title: opening ? opening.name : 'A known opening move', parts: [...(purpose || [`${move.san} is a well-known move here.`]), opening ? ` This is the ${opening.name} (${opening.eco}).` : ''], shows, theme: null };
  } else {
    const purpose = purposeParts(move, reviewed.phase, `${move.san} `), best = label !== 'best' && moveFrom(move.before, before.bestMove);
    const parts = purpose || [{ best: before.bestMove === `${move.from}${move.to}${move.promotion || ''}` ? `${move.san} is the engine’s first choice.` : `${move.san} is just as good as the engine’s first choice.`, excellent: `${move.san} is almost as strong as the engine’s first choice.` }[label] || `${move.san} is a reasonable move.`];
    if (best && best.san !== move.san && label === 'good') {
      const better = purposeOf(best, reviewed.phase);
      parts.push(' ', link(best.san, arrow(best.from, best.to, 'good')), ...(better ? [', which ', ...better.parts, ','] : []), ' was a touch more precise.');
    }
    parts.push(` ${standing(after)}`);
    result = { title: { best: 'The best move', excellent: 'Nearly perfect', good: 'A solid move' }[label] || 'Reviewed', parts, shows, theme: null };
  }
  const best = moveFrom(move.before, before.bestMove);
  if (best && best.san !== move.san && before.pv.length && !['book', 'best', 'brilliant'].includes(label)) {
    result.shows.push({ id: 'best', label: 'Show best', base: 'before', line: before.pv, upTo: 1 });
  }
  return { ...result, parts: result.parts.filter((part) => part !== '' && part !== null && part !== undefined), label };
}

export function plainText(parts) {
  return parts.map((part) => (typeof part === 'string' ? part : part.text)).join('').replace(/\s+/g, ' ').trim();
}

/** Respond to a move tried in Retry or Practice mode. */
export function explainAttempt({ fen, uci, evaluation, bestUci, had, phase }) {
  const move = moveFrom(fen, uci);
  if (!move) return null;
  const has = expectedPoints(evaluation, move.color), lost = Math.max(0, had - has), solved = uci === bestUci || lost <= 0.02;
  if (solved) return { solved, close: false, lost, parts: [...(purposeParts(move, phase, `${move.san} `) || [`${move.san} is right on target.`]), ` ${standing(evaluation)}`] };
  const enemy = other(move.color), reply = lineOutcome(move.after, evaluation.pv, enemy), answer = reply.steps[0];
  const parts = [];
  if (Number.isFinite(evaluation.mate) && Math.sign(evaluation.mate) === (enemy === 'w' ? 1 : -1)) parts.push(`Careful: ${SIDE[enemy]} would have a forced checkmate, starting with `, link(answer?.san || 'a check', answer ? arrow(answer.from, answer.to, 'bad') : []), '.');
  else if (answer && reply.material >= 1) parts.push(`${SIDE[enemy]} answers `, link(answer.san, arrow(answer.from, answer.to, 'bad')), ` ${costWords(reply, enemy)}.`);
  else parts.push(lost <= 0.05 ? 'That is playable, but there is something stronger.' : `That gives up about ${Math.round(lost * 100)} percentage points of winning chance.`, answer ? ' Watch out for ' : '', answer ? link(answer.san, arrow(answer.from, answer.to, 'bad')) : '', answer ? '.' : '');
  return { solved, close: lost <= 0.05, lost, parts: parts.filter(Boolean) };
}

/** Threats the side not to move is holding: what happens if you do nothing. */
export function threatsAgainst(fen) {
  const color = String(fen).split(' ')[1], mate = mateThreat(fen);
  const marks = [], notes = [];
  if (mate) { marks.push(arrow(mate.from, mate.to, 'bad')); notes.push(`checkmate with ${mate.san}`); }
  for (const loose of loosePieces(fen, color, 1).slice(0, 3)) { marks.push(arrow(loose.from, loose.to, 'bad')); notes.push(`${loose.san}, winning the ${NAMES[loose.captured]}`); }
  return { marks, notes };
}

export { exchangeValue };
