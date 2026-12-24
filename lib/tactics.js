import { Chess } from './game.js';

/**
 * Small, checkable tactical facts. Every function here reports something that
 * can be verified on the board; nothing is inferred from an evaluation alone.
 */
export const VALUES = Object.freeze({ p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 });
export const NAMES = Object.freeze({ p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' });
const FILES = 'abcdefgh';
const DIAGONALS = [[1, 1], [1, -1], [-1, 1], [-1, -1]];
const STRAIGHTS = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const JUMPS = [[1, 2], [2, 1], [2, -1], [1, -2], [-1, -2], [-2, -1], [-2, 1], [-1, 2]];

export const other = (color) => (color === 'w' ? 'b' : 'w');
const at = (square) => [FILES.indexOf(square[0]), Number(square[1]) - 1];
const name = (file, rank) => `${FILES[file]}${rank + 1}`;
const inside = (file, rank) => file >= 0 && file < 8 && rank >= 0 && rank < 8;

/** Parse the piece placement of a FEN into a plain mutable map. */
export function readBoard(fen) {
  const board = new Map();
  String(fen).split(' ')[0].split('/').forEach((row, index) => {
    let file = 0;
    for (const token of row) {
      if (/\d/.test(token)) file += Number(token);
      else {
        board.set(name(file, 7 - index), { type: token.toLowerCase(), color: token === token.toLowerCase() ? 'b' : 'w' });
        file += 1;
      }
    }
  });
  return board;
}

function ray(board, square, [df, dr]) {
  let [file, rank] = at(square);
  const squares = [];
  while (inside(file += df, rank += dr)) {
    const next = name(file, rank);
    squares.push(next);
    if (board.has(next)) break;
  }
  return squares;
}

/** Squares a piece attacks, including squares holding its own side's pieces. */
export function attacksFrom(board, square) {
  const piece = board.get(square);
  if (!piece) return [];
  const [file, rank] = at(square);
  if (piece.type === 'p') {
    const step = piece.color === 'w' ? 1 : -1;
    return [[file - 1, rank + step], [file + 1, rank + step]].filter(([f, r]) => inside(f, r)).map(([f, r]) => name(f, r));
  }
  if (piece.type === 'n') return JUMPS.map(([f, r]) => [file + f, rank + r]).filter(([f, r]) => inside(f, r)).map(([f, r]) => name(f, r));
  if (piece.type === 'k') return [...DIAGONALS, ...STRAIGHTS].map(([f, r]) => [file + f, rank + r]).filter(([f, r]) => inside(f, r)).map(([f, r]) => name(f, r));
  const directions = piece.type === 'b' ? DIAGONALS : piece.type === 'r' ? STRAIGHTS : [...DIAGONALS, ...STRAIGHTS];
  return directions.flatMap((direction) => ray(board, square, direction));
}

export function attackersOf(board, square, color) {
  const found = [];
  for (const [from, piece] of board) {
    if (piece.color === color && from !== square && attacksFrom(board, from).includes(square)) found.push(from);
  }
  return found;
}

/**
 * Static exchange evaluation: the material the side to capture can expect from
 * a sequence of captures on one square, each side free to stop when it likes.
 */
export function exchangeValue(board, target, color) {
  const victim = board.get(target);
  if (!victim) return 0;
  const attackers = attackersOf(board, target, color).sort((a, b) => (VALUES[board.get(a).type] || 100) - (VALUES[board.get(b).type] || 100));
  const from = attackers[0];
  if (!from) return 0;
  const attacker = board.get(from);
  if (attacker.type === 'k' && attackersOf(board, target, other(color)).length) return 0;
  const next = new Map(board);
  next.delete(from);
  next.set(target, attacker);
  return Math.max(0, VALUES[victim.type] - exchangeValue(next, target, other(color)));
}

/** Value of one specific capture, letting the opponent recapture sensibly. */
export function captureValue(board, from, to) {
  const attacker = board.get(from), victim = board.get(to);
  if (!attacker || !victim) return 0;
  const next = new Map(board);
  next.delete(from);
  next.set(to, attacker);
  return VALUES[victim.type] - exchangeValue(next, to, other(attacker.color));
}

export function materialBalance(board, color = 'w') {
  let total = 0;
  for (const piece of board.values()) total += VALUES[piece.type] * (piece.color === color ? 1 : -1);
  return total;
}

function legalMoves(fen) {
  try { return new Chess(fen).moves({ verbose: true }); } catch { return []; }
}

/** The same position with the other side to move, or null if that is illegal. */
export function passTurn(fen) {
  const parts = String(fen).split(' ');
  parts[1] = other(parts[1]);
  parts[3] = '-';
  const flipped = parts.join(' ');
  try {
    const chess = new Chess(flipped);
    // If the side that just "passed" is in check, its opponent could capture a
    // king, which is not a real position.
    const king = [...readBoard(flipped)].find(([, piece]) => piece.type === 'k' && piece.color === other(parts[1]))?.[0];
    if (king && chess.isAttacked(king, parts[1])) return null;
    return flipped;
  } catch { return null; }
}

/** Legal captures that win material right now, best first. */
export function winningCaptures(fen, minimum = 1) {
  const board = readBoard(fen);
  const best = new Map();
  for (const move of legalMoves(fen)) {
    if (!move.captured || move.flags.includes('e')) continue;
    const gain = captureValue(board, move.from, move.to);
    if (gain < minimum) continue;
    const current = best.get(move.to);
    if (!current || gain > current.gain || (gain === current.gain && VALUES[move.piece] < VALUES[current.piece])) {
      best.set(move.to, { from: move.from, to: move.to, san: move.san, piece: move.piece, captured: move.captured, gain });
    }
  }
  return [...best.values()].sort((a, b) => b.gain - a.gain || VALUES[b.captured] - VALUES[a.captured]);
}

/** Pieces of `color` that the other side could win by simply taking them. */
export function loosePieces(fen, color, minimum = 1) {
  const attacker = other(color);
  const turn = String(fen).split(' ')[1];
  const view = turn === attacker ? fen : passTurn(fen);
  return view ? winningCaptures(view, minimum) : [];
}

export function mateInOne(fen) {
  const move = legalMoves(fen).find((candidate) => candidate.san.endsWith('#'));
  return move ? { from: move.from, to: move.to, san: move.san } : null;
}

/**
 * A fork: one piece attacks two or more targets that all matter (the king, a
 * more valuable piece, or something undefended), and cannot simply be taken.
 */
export function forkFrom(fen, square) {
  const board = readBoard(fen), piece = board.get(square);
  if (!piece) return null;
  if (exchangeValue(board, square, other(piece.color)) > 0) return null;
  const targets = [];
  for (const target of attacksFrom(board, square)) {
    const victim = board.get(target);
    if (!victim || victim.color === piece.color || (victim.type === 'p' && piece.type !== 'p')) continue;
    const matters = victim.type === 'k' || VALUES[victim.type] > VALUES[piece.type] || captureValue(board, square, target) >= 2;
    if (matters) targets.push({ square: target, type: victim.type });
  }
  if (targets.length < 2) return null;
  if (!targets.some((target) => target.type === 'k' || VALUES[target.type] >= 3)) return null;
  return { from: square, piece: piece.type, targets: targets.sort((a, b) => (b.type === 'k' ? 99 : VALUES[b.type]) - (a.type === 'k' ? 99 : VALUES[a.type])).slice(0, 3) };
}

/** Line pieces of `color` holding an enemy piece in front of something bigger. */
export function pinsBy(fen, color) {
  const board = readBoard(fen), found = [];
  for (const [square, piece] of board) {
    if (piece.color !== color || !['b', 'r', 'q'].includes(piece.type)) continue;
    const directions = piece.type === 'b' ? DIAGONALS : piece.type === 'r' ? STRAIGHTS : [...DIAGONALS, ...STRAIGHTS];
    for (const direction of directions) {
      const front = ray(board, square, direction).at(-1), pinned = front && board.get(front);
      if (!pinned || pinned.color === color || pinned.type === 'k') continue;
      const next = new Map(board);
      next.delete(front);
      const behind = ray(next, square, direction).at(-1), shielded = behind && next.get(behind);
      if (!shielded || shielded.color === color || behind === front) continue;
      if (shielded.type === 'k' || (shielded.type === 'q' && piece.type !== 'q')) {
        if (exchangeValue(board, square, other(color)) > 0) continue;
        found.push({ from: square, piece: piece.type, pinned: front, pinnedType: pinned.type, behind, behindType: shielded.type });
      }
    }
  }
  return found;
}

/** A line that opens onto a valuable piece because something moved off it. */
export function discoveredAttack(beforeFen, afterFen, moved) {
  const before = readBoard(beforeFen), after = readBoard(afterFen), color = after.get(moved.to)?.color;
  if (!color) return null;
  for (const [square, piece] of after) {
    if (piece.color !== color || square === moved.to || !['b', 'r', 'q'].includes(piece.type)) continue;
    const old = new Set(attacksFrom(before, square));
    for (const target of attacksFrom(after, square)) {
      const victim = after.get(target);
      if (old.has(target) || !victim || victim.color === color) continue;
      if (victim.type === 'k' || (VALUES[victim.type] >= 3 && (VALUES[victim.type] > VALUES[piece.type] || captureValue(after, square, target) >= 2))) {
        return { from: square, piece: piece.type, target, targetType: victim.type };
      }
    }
  }
  return null;
}

/** Describe the shape of a delivered checkmate, when it has a familiar name. */
export function matePattern(fen, move) {
  const board = readBoard(fen), loser = String(fen).split(' ')[1];
  const king = [...board].find(([, piece]) => piece.type === 'k' && piece.color === loser)?.[0];
  if (!king) return null;
  const [file, rank] = at(king), home = loser === 'w' ? 0 : 7, step = loser === 'w' ? 1 : -1;
  const attacker = board.get(move.to);
  const around = [...DIAGONALS, ...STRAIGHTS].map(([f, r]) => [file + f, rank + r]).filter(([f, r]) => inside(f, r)).map(([f, r]) => board.get(name(f, r)));
  if (attacker?.type === 'n' && around.every((piece) => piece?.color === loser)) return 'smothered mate';
  const shield = [-1, 0, 1].map((offset) => [file + offset, rank + step]).filter(([f, r]) => inside(f, r)).map(([f, r]) => board.get(name(f, r)));
  if (rank === home && ['r', 'q'].includes(attacker?.type) && Number(move.to[1]) - 1 === home && shield.filter((piece) => piece?.color === loser).length >= 2) return 'back-rank mate';
  return null;
}

/**
 * Follow an engine line and report what it wins for `color` once the captures
 * have settled. Lines are cut at a quiet point so a half-finished trade is not
 * reported as a win.
 */
export function lineOutcome(fen, uciMoves = [], color, maximum = 8) {
  const chess = new Chess(fen);
  const start = materialBalance(readBoard(fen), color);
  const steps = [];
  for (const uci of uciMoves.slice(0, maximum + 2)) {
    let move;
    try { move = chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] || 'q' }); } catch { break; }
    if (!move) break;
    steps.push({ san: move.san, uci, from: move.from, to: move.to, color: move.color, piece: move.piece, captured: move.captured || null, promotion: move.promotion || null, balance: materialBalance(readBoard(chess.fen()), color) - start, mate: chess.isCheckmate(), fen: chess.fen() });
    if (chess.isGameOver()) break;
  }
  const last = steps.at(-1);
  if (last?.mate) return { steps, material: last.balance, mate: last.color, settledAt: steps.length };
  let settled = 0;
  for (let index = 0; index < Math.min(steps.length, maximum); index += 1) {
    const next = steps[index + 1], step = steps[index];
    const forcing = /[+]$/.test(step.san);
    if (!next) {
      if (!step.captured && !step.promotion) settled = index + 1;
      else if (!exchangeValue(readBoard(step.fen), step.to, other(step.color))) settled = index + 1;
      break;
    }
    if (!next.captured && !next.promotion && !forcing) settled = index + 1;
  }
  return { steps, material: settled ? steps[settled - 1].balance : 0, mate: null, settledAt: settled };
}

/**
 * Did this move give up a real piece? Looks at what the opponent may legally
 * take next, after allowing for anything the move itself captured.
 */
export function sacrificeIn(move) {
  if (move.san.endsWith('#')) return null;
  const board = readBoard(move.after);
  const taken = move.captured ? VALUES[move.captured] : 0;
  const offers = winningCaptures(move.after, 1).filter((offer) => VALUES[offer.captured] >= 3);
  for (const offer of offers) {
    const cost = offer.gain - taken;
    if (cost < 2) continue;
    // The offered piece must belong to the player who just moved and must not
    // have been equally lost before the move with no better square available.
    if (board.get(offer.to)?.color !== move.color) continue;
    const before = loosePieces(move.before, move.color, 1).find((item) => item.to === offer.to);
    return { square: offer.to, piece: offer.captured, cost, takenBy: { from: offer.from, to: offer.to, san: offer.san }, moved: offer.to === move.to, alreadyLoose: Boolean(before && offer.to !== move.to) };
  }
  return null;
}

/** Mate in one that `color` would threaten if it were their turn again. */
export function mateThreat(fen) {
  const flipped = passTurn(fen);
  return flipped ? mateInOne(flipped) : null;
}

/**
 * The practical problem a move sets: a sacrifice, a fork, a mate threat or a
 * discovered attack. Retreats and plain trades do not count, and neither does
 * an idea the engine's own first choice already contained.
 */
export function tacticalThreat(move, bestUci) {
  const describe = (candidate) => {
    const sacrifice = sacrificeIn(candidate);
    if (sacrifice?.moved) return { kind: 'sacrifice', square: sacrifice.square };
    const fork = forkFrom(candidate.after, candidate.to);
    if (fork) return { kind: 'fork', square: candidate.to, targets: fork.targets.map((target) => target.square) };
    const mate = mateThreat(candidate.after);
    if (mate && !mateInOne(candidate.before)) return { kind: 'mate-threat', square: mate.to, from: mate.from, san: mate.san };
    const discovered = discoveredAttack(candidate.before, candidate.after, candidate);
    if (discovered) return { kind: 'discovered', square: discovered.target, from: discovered.from };
    return null;
  };
  const forward = (Number(move.to[1]) - Number(move.from[1])) * (move.color === 'w' ? 1 : -1);
  if (forward < 0 && !move.captured) return null;
  const idea = describe(move);
  if (!idea || !bestUci) return idea;
  try {
    const best = new Chess(move.before).move({ from: bestUci.slice(0, 2), to: bestUci.slice(2, 4), promotion: bestUci[4] || 'q' });
    if (describe(best)?.kind === idea.kind) return null;
  } catch { /* An unreadable best move cannot disqualify the idea. */ }
  return idea;
}
