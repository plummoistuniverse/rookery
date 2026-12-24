import { Chess } from './game.js';

export const ENGINE_NAME = 'Stockfish 19 Lite';
export const ENGINE_VERSION = '19.0.0';

/**
 * Searches are limited by positions examined ("nodes"), not by the clock, so a
 * review means the same thing on a fast desktop and a tired laptop. `movetime`
 * is only a safety cap for very slow machines.
 */
export const QUALITY_PRESETS = Object.freeze({
  quick: Object.freeze({ nodes: 60_000, depth: 16, multipv: 2, movetime: 1_500 }),
  standard: Object.freeze({ nodes: 200_000, depth: 20, multipv: 3, movetime: 4_000 }),
  deep: Object.freeze({ nodes: 800_000, depth: 26, multipv: 3, movetime: 12_000 }),
});

const ENGINE_URL = new URL('../vendor/stockfish-19-lite-single.js', import.meta.url);
const START_TIMEOUT = 20_000;
const SEARCH_GRACE = 20_000;
const MATE_VALUE = 100_000;
const MAX_WORKERS = 4;

function abortError() {
  return new DOMException('Analysis cancelled.', 'AbortError');
}

function sideFromFen(fen) {
  return String(fen).split(/\s+/)[1] === 'b' ? 'b' : 'w';
}

export function evaluationValue(evaluation) {
  if (Number.isFinite(evaluation?.mate)) {
    return Math.sign(evaluation.mate || 1) * (MATE_VALUE - Math.min(999, Math.abs(evaluation.mate)) * 10);
  }
  return Number.isFinite(evaluation?.cp) ? evaluation.cp : 0;
}

/** Parse one UCI `info` line and normalize its score to White's perspective. */
export function parseInfoLine(line, fen) {
  if (!/^info\s/.test(line)) return null;
  const scoreMatch = /\bscore\s+(cp|mate)\s+(-?\d+)(?:\s+(lowerbound|upperbound))?/.exec(line);
  if (!scoreMatch) return null;
  const depthMatch = /\bdepth\s+(\d+)/.exec(line);
  const rankMatch = /\bmultipv\s+(\d+)/.exec(line);
  const pvMatch = /\bpv\s+(.+)$/.exec(line);
  const multiplier = sideFromFen(fen) === 'w' ? 1 : -1;
  const raw = Number(scoreMatch[2]) * multiplier;
  const isMate = scoreMatch[1] === 'mate';
  const pv = pvMatch ? pvMatch[1].trim().split(/\s+/).filter(Boolean) : [];
  const evaluation = {
    cp: isMate ? null : raw,
    mate: isMate ? raw : null,
    pv,
    bestMove: pv[0] || null,
    depth: Number(depthMatch?.[1] || 0),
    rank: Number(rankMatch?.[1] || 1),
    // A bound is a provisional guess from an unfinished search window. It must
    // never be stored as though it were the engine's verdict.
    bound: scoreMatch[3] || null,
  };
  evaluation.value = evaluationValue(evaluation);
  return evaluation;
}

export function terminalEvaluation(fen) {
  const chess = new Chess(fen);
  if (!chess.isGameOver()) return null;
  let mate = null;
  if (chess.isCheckmate()) mate = chess.turn() === 'w' ? -1 : 1;
  const evaluation = {
    cp: mate === null ? 0 : null,
    mate,
    pv: [],
    bestMove: null,
    depth: 0,
    lines: [],
    terminal: chess.isCheckmate() ? 'checkmate' : 'draw',
  };
  evaluation.value = evaluationValue(evaluation);
  return evaluation;
}

/** Turn the info lines of one finished search into a compact evaluation. */
export function collectEvaluation(infos, bestMove) {
  const ranks = new Map();
  for (const info of infos) {
    if (!info || info.bound || !info.pv.length) continue;
    const current = ranks.get(info.rank);
    if (!current || info.depth >= current.depth) ranks.set(info.rank, info);
  }
  if (!ranks.size) {
    // Only provisional scores arrived (an extremely short search). Use the
    // last one rather than failing the whole review.
    const fallback = [...infos].reverse().find((info) => info?.pv.length);
    if (!fallback) return null;
    ranks.set(1, fallback);
  }
  const lines = [...ranks.values()]
    .sort((a, b) => a.rank - b.rank)
    .map(({ cp, mate, pv, depth, value }) => ({ cp, mate, pv: pv.slice(0, 12), depth, value, move: pv[0] }));
  const seen = new Set();
  const unique = lines.filter((line) => !seen.has(line.move) && seen.add(line.move));
  const chosen = unique.findIndex((line) => line.move === bestMove);
  if (chosen > 0) unique.unshift(...unique.splice(chosen, 1));
  const top = unique[0];
  return {
    cp: top.cp,
    mate: top.mate,
    pv: top.pv,
    bestMove: bestMove && bestMove !== '(none)' ? bestMove : top.move,
    depth: top.depth,
    value: top.value,
    lines: unique,
  };
}

function limitsFor({ quality = 'standard', nodes, depth, movetime, multipv }) {
  const preset = QUALITY_PRESETS[quality] || QUALITY_PRESETS.standard;
  const clamp = (value, low, high) => Math.max(low, Math.min(high, Math.round(value)));
  return {
    nodes: clamp(Number(nodes) || preset.nodes, 1_000, 5_000_000),
    depth: clamp(Number(depth) || preset.depth, 4, 40),
    movetime: clamp(Number(movetime) || preset.movetime, 20, 30_000),
    multipv: clamp(Number(multipv) || preset.multipv, 1, 5),
  };
}

/**
 * Small UCI worker wrapper. Searches are serialized so a late `bestmove`
 * cannot be mistaken for the next position's result.
 */
export class StockfishEngine {
  constructor({ workerFactory, workerUrl = ENGINE_URL, hash = 16 } = {}) {
    this.workerUrl = workerUrl;
    this.workerFactory = workerFactory || ((url) => new Worker(url, { name: 'Rookery Stockfish' }));
    this.hash = hash;
    this.worker = null;
    this.listeners = new Set();
    this.queue = Promise.resolve();
    this.startPromise = null;
    this.closed = false;
    this.lastError = null;
    this.multipv = 1;
  }

  async start() {
    if (this.closed) throw new Error('The chess engine has been closed.');
    if (this.startPromise) return this.startPromise;
    this.startPromise = this._start();
    try {
      await this.startPromise;
    } catch (error) {
      this.startPromise = null;
      this.terminate();
      throw error;
    }
  }

  async _start() {
    let worker;
    try {
      worker = this.workerFactory(this.workerUrl);
    } catch (error) {
      throw new Error(`The local chess engine could not start: ${error?.message || error}`);
    }
    this.worker = worker;
    worker.onmessage = (event) => {
      const lines = String(event?.data ?? '').split(/\r?\n/).filter(Boolean);
      for (const line of lines) for (const listener of [...this.listeners]) listener(line);
    };
    worker.onerror = (event) => {
      const message = event?.message || 'The engine worker stopped unexpectedly.';
      this.lastError = new Error(message);
      for (const listener of [...this.listeners]) listener(`rookery-error ${message}`);
    };

    const uciReady = this._waitFor((line) => line === 'uciok', START_TIMEOUT);
    this._post('uci');
    await uciReady;
    this._post(`setoption name Hash value ${this.hash}`);
    this._post('setoption name MultiPV value 1');
    await this.ready();
  }

  _post(command) {
    if (!this.worker || this.closed) throw new Error('The chess engine is not available.');
    this.worker.postMessage(command);
  }

  _waitFor(predicate, timeout, signal) {
    return new Promise((resolve, reject) => {
      let timer;
      const cleanup = () => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        this.listeners.delete(onLine);
      };
      const fail = (error) => { cleanup(); reject(error); };
      const onAbort = () => fail(abortError());
      const onLine = (line) => {
        if (line.startsWith('rookery-error ')) return fail(this.lastError || new Error(line.slice(15)));
        let value;
        try { value = predicate(line); } catch (error) { return fail(error); }
        if (value) { cleanup(); resolve(value === true ? line : value); }
      };
      if (signal?.aborted) return onAbort();
      this.listeners.add(onLine);
      signal?.addEventListener('abort', onAbort, { once: true });
      timer = setTimeout(() => fail(new Error('The local chess engine took too long to respond. Try the quick setting.')), timeout);
    });
  }

  async ready() {
    const waiting = this._waitFor((line) => line === 'readyok', START_TIMEOUT);
    this._post('isready');
    await waiting;
  }

  /** Evaluate one position. All scores come back from White's perspective. */
  evaluate(fen, options = {}) {
    const run = this.queue.then(() => this._evaluate(fen, options.signal, limitsFor(options)));
    this.queue = run.catch(() => undefined);
    return run;
  }

  async _evaluate(fen, signal, { nodes, depth, movetime, multipv }) {
    if (signal?.aborted) throw abortError();
    const terminal = terminalEvaluation(fen);
    if (terminal) return terminal;
    await this.start();
    if (signal?.aborted) throw abortError();

    const infos = [];
    const onAbort = () => {
      try { this._post('stop'); } catch { /* worker already closed */ }
      // The late `bestmove` from a stopped search must never leak into a later
      // request. A cancelled review gets a fresh worker next time.
      this.terminate();
    };
    signal?.addEventListener('abort', onAbort, { once: true });

    try {
      const waiting = this._waitFor((line) => {
        const parsed = parseInfoLine(line, fen);
        if (parsed) infos.push(parsed);
        const match = /^bestmove\s+(\S+)/.exec(line);
        return match ? match[1] : false;
      }, movetime + SEARCH_GRACE, signal);

      if (this.multipv !== multipv) {
        this._post(`setoption name MultiPV value ${multipv}`);
        this.multipv = multipv;
      }
      this._post(`position fen ${fen}`);
      this._post(`go nodes ${nodes} depth ${depth} movetime ${movetime}`);
      const evaluation = collectEvaluation(infos, await waiting) || null;
      if (!evaluation) throw new Error('The engine finished without returning an evaluation.');
      return evaluation;
    } finally {
      signal?.removeEventListener('abort', onAbort);
    }
  }

  newGame() {
    const run = this.queue.then(async () => {
      await this.start();
      this._post('ucinewgame');
      await this.ready();
    });
    this.queue = run.catch(() => undefined);
    return run;
  }

  terminate() {
    this.closed = true;
    this.listeners.clear();
    try { this.worker?.terminate(); } catch { /* no-op */ }
    this.worker = null;
  }
}

export function createEngine(options) {
  return new StockfishEngine(options);
}

/** Leave a couple of cores for the browser and the rest of the machine. */
export function recommendedWorkers(cores = globalThis.navigator?.hardwareConcurrency) {
  const available = Number.isFinite(cores) && cores > 0 ? cores : 2;
  return Math.max(1, Math.min(MAX_WORKERS, Math.floor(available / 2)));
}

/** Several independent engines, so a review finishes in a fraction of the time. */
export class EnginePool {
  constructor({ size = recommendedWorkers(), ...options } = {}) {
    this.engines = Array.from({ length: Math.max(1, size) }, () => new StockfishEngine(options));
    this.concurrency = this.engines.length;
    this.idle = [...this.engines];
    this.waiting = [];
  }

  async newGame() {
    const results = await Promise.allSettled(this.engines.map((engine) => engine.newGame()));
    const working = this.engines.filter((engine, index) => results[index].status === 'fulfilled');
    if (!working.length) throw results[0].reason;
    // A machine that is short on memory may refuse some workers. Keep going
    // with the ones that did start.
    this.engines = working;
    this.idle = [...working];
    this.concurrency = working.length;
  }

  async evaluate(fen, options) {
    const engine = this.idle.pop() || await new Promise((resolve) => this.waiting.push(resolve));
    try {
      return await engine.evaluate(fen, options);
    } finally {
      const next = this.waiting.shift();
      if (next) next(engine);
      else this.idle.push(engine);
    }
  }

  terminate() {
    for (const engine of this.engines) engine.terminate();
  }
}

export function createEnginePool(options) {
  return new EnginePool(options);
}
