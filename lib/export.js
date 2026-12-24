import { Chess, lineToSan } from './game.js';
import { explainMove, plainText } from './coach.js';

const GLYPHS = { brilliant: '$3', great: '$1', tricky: '$5', inaccuracy: '$6', mistake: '$2', miss: '$2', blunder: '$4' };
const NAMES = { brilliant: 'Brilliant', great: 'Great', tricky: 'Tricky', best: 'Best', excellent: 'Excellent', good: 'Good', book: 'Book', forced: 'Forced', inaccuracy: 'Inaccuracy', mistake: 'Mistake', miss: 'Miss', blunder: 'Blunder' };

const quote = (value) => String(value).replace(/"/g, "'").replace(/[\r\n]+/g, ' ');
const safeComment = (value) => String(value).replace(/[{}]/g, '');

function evalTag(evaluation) {
  if (!evaluation || evaluation.terminal) return '';
  if (Number.isFinite(evaluation.mate)) return `[%eval #${evaluation.mate}] `;
  return Number.isFinite(evaluation.cp) ? `[%eval ${(evaluation.cp / 100).toFixed(2)}] ` : '';
}

function clockTag(move) {
  if (!Number.isFinite(move.clock)) return '';
  const whole = Math.floor(move.clock);
  return `[%clk ${Math.floor(whole / 3600)}:${String(Math.floor(whole % 3600 / 60)).padStart(2, '0')}:${String(whole % 60).padStart(2, '0')}] `;
}

function variation(fen, uci) {
  let line;
  try { line = lineToSan(fen, uci); } catch { return ''; }
  if (!line.length) return '';
  const parts = fen.split(' ');
  let number = Number(parts[5]) || 1, white = parts[1] === 'w';
  const text = line.slice(0, 6).map((step, index) => {
    const prefix = white ? `${number}. ` : index === 0 ? `${number}... ` : '';
    if (!white) number += 1;
    white = !white;
    return prefix + step.san;
  });
  return `(${text.join(' ')})`;
}

/** Export the reviewed game as a standard PGN other chess tools can read. */
export function annotatedPgn(game, review) {
  const headers = { ...game.headers, White: game.white, Black: game.black, Result: game.result, Annotator: 'Rookery (Stockfish 19 Lite)' };
  if (review.summary.opening?.eco) { headers.ECO = review.summary.opening.eco; headers.Opening = review.summary.opening.name; }
  const lines = Object.entries(headers).filter(([, value]) => value !== undefined && value !== null).map(([key, value]) => `[${key} "${quote(value)}"]`);
  const body = [];
  let interrupted = true;
  for (const move of game.moves) {
    const reviewed = review.moves[move.ply - 1], number = Number(move.before.split(' ')[5]);
    if (move.color === 'w') body.push(`${number}.`);
    else if (interrupted) body.push(`${number}...`);
    interrupted = false;
    body.push(move.san);
    if (GLYPHS[reviewed.classification]) body.push(GLYPHS[reviewed.classification]);
    const notes = [];
    if (['brilliant', 'great', 'tricky', 'inaccuracy', 'mistake', 'miss', 'blunder'].includes(reviewed.classification)) {
      const told = explainMove(game, review, move.ply);
      notes.push(`${NAMES[reviewed.classification]}. ${plainText(told.parts)}`);
    }
    const comment = safeComment(`${evalTag(review.positions[move.ply])}${clockTag(move)}${notes.join(' ')}`).trim();
    if (comment) { body.push(`{ ${comment} }`); interrupted = true; }
    if (['inaccuracy', 'mistake', 'miss', 'blunder'].includes(reviewed.classification)) {
      const line = variation(move.before, review.positions[move.ply - 1].pv);
      if (line) { body.push(line); interrupted = true; }
    }
  }
  body.push(['1-0', '0-1', '1/2-1/2'].includes(game.result) ? game.result : '*');
  const text = `${lines.join('\n')}\n\n${wrap(body.join(' '))}\n`;
  // Refuse to hand out a file that another program could not read back.
  new Chess().loadPgn(text, { strict: false });
  return text;
}

function wrap(text, width = 96) {
  const rows = [];
  let row = '';
  for (const word of text.split(' ')) {
    if (row && row.length + word.length + 1 > width) { rows.push(row); row = word; } else row = row ? `${row} ${word}` : word;
  }
  if (row) rows.push(row);
  return rows.join('\n');
}

/** A short plain-text summary for pasting into a chat or notes. */
export function reviewText(game, review) {
  const { white, black, opening } = review.summary;
  const row = (label, side) => `${label}: ${side.accuracy?.toFixed(1) ?? '–'}% accuracy${side.performance.estimate ? `, game rating about ${side.performance.estimate}` : ''}, ${side.counts.brilliant + side.counts.great} brilliant or great, ${side.counts.mistake + side.counts.miss + side.counts.blunder} serious errors`;
  return [`${game.white} vs ${game.black} (${game.result})`, opening?.eco ? `${opening.name} (${opening.eco})` : opening?.name, row(game.white, white), row(game.black, black), 'Reviewed on my device with Rookery. Estimates, not official ratings.'].filter(Boolean).join('\n');
}
