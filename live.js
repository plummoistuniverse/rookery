import { createEngine } from './lib/engine.js';

/**
 * One small engine for the position on the board right now: explored
 * variations, Retry and Practice. Only the newest request is answered.
 */
export function createLiveEngine() {
  let engine = null, token = 0, running = Promise.resolve();
  async function evaluate(fen, { nodes = 260_000, multipv = 2 } = {}) {
    const mine = ++token;
    await running.catch(() => {});
    if (mine !== token) return null;
    if (!engine || engine.closed) engine = createEngine();
    const search = engine.evaluate(fen, { nodes, multipv, depth: 24, movetime: 4_000 });
    running = search;
    const result = await search;
    return mine === token ? result : null;
  }
  return {
    evaluate,
    cancel() { token += 1; },
    destroy() { token += 1; engine?.terminate(); engine = null; },
  };
}
