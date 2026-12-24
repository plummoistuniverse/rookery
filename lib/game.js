import { Chess } from '../vendor/chess.js';

const MAX_PGN_BYTES = 150 * 1024;
const MAX_PLIES = 800;
const DEFAULT_FEN = new Chess().fen();
const SUPPORTED_VARIANTS = new Set(['', 'standard', 'chess', 'from position']);

export { Chess };

function cleanText(value) {
  if (typeof value !== 'string') throw new TypeError('Paste a PGN as text.');
  const text = value.replace(/^\uFEFF/, '').replace(/\0/g, '').trim();
  if (!text) throw new Error('Paste a PGN before starting the review.');
  if (new TextEncoder().encode(text).length > MAX_PGN_BYTES) {
    throw new Error('This PGN is larger than 150 KB. Import one ordinary game at a time.');
  }
  return text;
}

function rejectMultipleGames(text) {
  const eventTags = text.match(/^\s*\[Event\s+"/gim) || [];
  if (eventTags.length > 1) {
    throw new Error('This looks like more than one game. Import one PGN at a time.');
  }

  // A completed movetext followed by a fresh Seven Tag Roster header is the
  // most dependable signal when a second game omits its Event tag.
  const nextGame = /(?:^|\s)(?:1-0|0-1|1\/2-1\/2|\*)\s*(?:\r?\n){2,}\s*\[(?:Site|Date|Round|White|Black|Result)\s+"/im;
  if (nextGame.test(text)) {
    throw new Error('This looks like more than one game. Import one PGN at a time.');
  }
}

function safeLabel(value, fallback) {
  const label = String(value || '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
  return label || fallback;
}

function titleFor(headers, white, black) {
  const event = safeLabel(headers.Event, '');
  return event && event !== '?' ? `${white} vs ${black} · ${event}` : `${white} vs ${black}`;
}

/** The PGN standard allows \" inside a header, which chess.js cannot read. */
function plainHeaders(pgn) {
  return pgn.replace(/^(\s*\[\w+\s+")(.*)("\s*\])/gm, (line, open, value, close) => open + value.replace(/\\"/g, "'").replace(/\\\\/g, '\\') + close);
}

/** Seconds shown by a PGN clock comment such as [%clk 0:02:59.9]. */
function clockSeconds(comment) {
  const match = /\[%clk\s+(?:(\d+):)?(\d{1,2}):(\d{1,2}(?:\.\d+)?)\s*\]/.exec(comment || '');
  return match ? Number(match[1] || 0) * 3600 + Number(match[2]) * 60 + Number(match[3]) : null;
}

/** Read "300", "180+2" or "1/86400" style TimeControl headers. */
export function parseTimeControl(value) {
  const text = String(value || '').trim();
  const live = /^(\d+)(?:\+(\d+(?:\.\d+)?))?$/.exec(text);
  if (live) {
    const base = Number(live[1]), increment = Number(live[2] || 0), estimate = base + 40 * increment;
    return { base, increment, speed: estimate < 180 ? 'bullet' : estimate < 600 ? 'blitz' : estimate < 1_800 ? 'rapid' : 'classical' };
  }
  if (/^\d+\/\d+$/.test(text)) return { base: null, increment: 0, speed: 'daily' };
  return null;
}

/** Attach remaining time and time spent to each move, when the PGN has clocks. */
function readClocks(chess, moves, timeControl) {
  const comments = new Map(chess.getComments().map(({ fen, comment }) => [fen, comment]));
  const remaining = { w: timeControl?.base ?? null, b: timeControl?.base ?? null };
  let found = 0;
  for (const move of moves) {
    const clock = clockSeconds(comments.get(move.after));
    if (clock === null) { remaining[move.color] = null; continue; }
    found += 1;
    move.clock = clock;
    const previous = remaining[move.color];
    if (previous !== null) move.spent = Math.max(0, Math.round((previous - clock + (timeControl?.increment || 0)) * 10) / 10);
    remaining[move.color] = clock;
  }
  return found >= moves.length / 2;
}

/**
 * Validate and normalize one standard-chess PGN.
 *
 * chess.js deliberately follows only the main variation. Comments and side
 * variations are accepted in the PGN, while the review remains anchored to
 * the moves that were actually played.
 */
export function parsePgn(value) {
  const pgn = cleanText(value);
  rejectMultipleGames(pgn);

  const chess = new Chess();
  try {
    chess.loadPgn(plainHeaders(pgn), { strict: false });
  } catch (error) {
    const message = String(error?.message || error).replace(/^Error:\s*/i, '');
    throw new Error(`That PGN could not be read: ${message}`);
  }

  const headers = { ...chess.getHeaders() };
  const variant = String(headers.Variant || '').trim().toLowerCase();
  if (!SUPPORTED_VARIANTS.has(variant)) {
    throw new Error(`Rookery reviews standard chess only. “${safeLabel(headers.Variant, 'Unknown')}” is not supported.`);
  }

  const verbose = chess.history({ verbose: true });
  if (!verbose.length) throw new Error('The PGN does not contain any moves to review.');
  if (verbose.length > MAX_PLIES) throw new Error(`This game has more than ${MAX_PLIES} half-moves and is too long to review safely.`);

  const initialFen = verbose[0]?.before || headers.FEN || DEFAULT_FEN;
  // Re-parse the initial position so invalid, non-standard FENs fail before
  // any consumer tries to draw a board.
  try {
    new Chess(initialFen);
  } catch (error) {
    throw new Error(`The PGN starts from an invalid position: ${error?.message || error}`);
  }

  const positions = [initialFen];
  const moves = verbose.map((move, index) => {
    positions.push(move.after);
    return {
      ply: index + 1,
      san: move.san,
      color: move.color,
      piece: move.piece,
      from: move.from,
      to: move.to,
      captured: move.captured || null,
      promotion: move.promotion || null,
      before: move.before,
      after: move.after,
      flags: move.flags,
    };
  });

  const timeControl = parseTimeControl(headers.TimeControl);
  const hasClocks = timeControl?.speed === 'daily' ? false : readClocks(chess, moves, timeControl);

  const warnings = [];
  if (!headers.White || headers.White === '?') warnings.push('White player name is missing.');
  if (!headers.Black || headers.Black === '?') warnings.push('Black player name is missing.');
  if (!headers.Result) warnings.push('Game result is missing.');
  if (variant === 'from position' || headers.FEN) warnings.push('This game begins from a custom position.');

  const white = safeLabel(headers.White, 'White');
  const black = safeLabel(headers.Black, 'Black');
  const result = safeLabel(headers.Result, '*');

  return {
    pgn,
    headers,
    white,
    black,
    result,
    title: titleFor(headers, white, black),
    initialFen,
    positions,
    moves,
    timeControl,
    hasClocks,
    warnings,
  };
}

/** Convert a UCI principal variation into legal, readable SAN moves. */
export function lineToSan(fen, uciMoves = []) {
  if (!Array.isArray(uciMoves)) throw new TypeError('Engine line must be an array of UCI moves.');
  const chess = new Chess(fen);
  const line = [];

  for (const raw of uciMoves.slice(0, 24)) {
    const uci = String(raw || '').trim().toLowerCase();
    const match = /^([a-h][1-8])([a-h][1-8])([qrbn])?$/.exec(uci);
    if (!match) throw new Error(`The engine returned an invalid move: ${uci || 'empty move'}.`);
    const [, from, to, promotion] = match;
    let move;
    try {
      move = chess.move({ from, to, promotion: promotion || 'q' });
    } catch {
      throw new Error(`The engine line is illegal in this position: ${uci}.`);
    }
    if (!move) throw new Error(`The engine line is illegal in this position: ${uci}.`);
    line.push({ uci, san: move.san, fen: chess.fen(), from, to });
  }

  return line;
}
