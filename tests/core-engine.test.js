import test from 'node:test';
import assert from 'node:assert/strict';
import { collectEvaluation, EnginePool, recommendedWorkers, StockfishEngine, evaluationValue, parseInfoLine, terminalEvaluation } from '../lib/engine.js';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

test('parseInfoLine converts side-to-move UCI scores to White perspective', () => {
  const white = parseInfoLine('info depth 14 score cp 37 nodes 10 pv e2e4 e7e5', START);
  assert.deepEqual({ cp: white.cp, mate: white.mate, depth: white.depth, bestMove: white.bestMove }, { cp: 37, mate: null, depth: 14, bestMove: 'e2e4' });
  const blackFen = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1';
  const black = parseInfoLine('info depth 11 score cp 25 pv e7e5', blackFen);
  assert.equal(black.cp, -25);
  const mate = parseInfoLine('info depth 20 score mate -3 pv g7g6', blackFen);
  assert.equal(mate.mate, 3);
  assert.ok(evaluationValue(mate) > 90_000);
});

test('terminalEvaluation handles checkmate and draw without a worker', () => {
  const blackMated = terminalEvaluation('7k/6Q1/6K1/8/8/8/8/8 b - - 0 1');
  assert.equal(blackMated.terminal, 'checkmate');
  assert.equal(blackMated.mate, 1);
  const stalemate = terminalEvaluation('7k/5Q2/6K1/8/8/8/8/8 b - - 0 1');
  assert.equal(stalemate.terminal, 'draw');
  assert.equal(stalemate.cp, 0);
  assert.equal(terminalEvaluation(START), null);
});

class FakeWorker {
  constructor({ hang = false } = {}) { this.hang = hang; this.commands = []; this.terminated = false; }
  emit(data) { queueMicrotask(() => this.onmessage?.({ data })); }
  postMessage(command) {
    this.commands.push(command);
    if (command === 'uci') this.emit('id name Fakefish\nuciok');
    if (command === 'isready') this.emit('readyok');
    if (command.startsWith('go ') && !this.hang) {
      this.emit('info depth 12 score cp 42 nodes 100 pv e2e4 e7e5');
      this.emit('bestmove e2e4');
    }
  }
  terminate() { this.terminated = true; }
}

test('StockfishEngine performs and serializes a UCI worker search', async () => {
  const fake = new FakeWorker();
  const engine = new StockfishEngine({ workerFactory: () => fake });
  const result = await engine.evaluate(START, { movetime: 20, depth: 8 });
  assert.equal(result.cp, 42);
  assert.equal(result.bestMove, 'e2e4');
  assert.ok(fake.commands.some((line) => line.startsWith('position fen ')));
  assert.ok(fake.commands.some((line) => /^go nodes \d+ depth 8 movetime 20$/.test(line)));
  engine.terminate();
  assert.equal(fake.terminated, true);
});

test('StockfishEngine cancellation terminates a hanging worker', async () => {
  const fake = new FakeWorker({ hang: true });
  const engine = new StockfishEngine({ workerFactory: () => fake });
  const controller = new AbortController();
  const pending = engine.evaluate(START, { signal: controller.signal, movetime: 2_000 });
  setTimeout(() => controller.abort(), 5);
  await assert.rejects(pending, (error) => error?.name === 'AbortError');
  assert.equal(fake.terminated, true);
});

test('unfinished engine scores are ignored and the top lines are kept in order', () => {
  const read = (line) => parseInfoLine(line, START);
  const infos = [
    'info depth 12 multipv 1 score cp 30 pv e2e4 e7e5', 'info depth 12 multipv 2 score cp 12 pv d2d4 d7d5',
    'info depth 13 multipv 1 score cp 34 pv e2e4 c7c5', 'info depth 13 multipv 2 score cp 15 pv g1f3 d7d5',
    'info depth 14 multipv 1 score cp 900 lowerbound nodes 5 pv e2e4',
  ].map(read);
  const result = collectEvaluation(infos, 'e2e4');
  assert.equal(result.cp, 34);
  assert.equal(result.depth, 13);
  assert.deepEqual(result.lines.map((line) => line.move), ['e2e4', 'g1f3']);
});

test('a pool shares positions between workers and survives one that will not start', async () => {
  let made = 0;
  const pool = new EnginePool({ size: 3, workerFactory: () => { made += 1; if (made === 2) throw new Error('out of memory'); return new FakeWorker(); } });
  await pool.newGame();
  assert.equal(pool.concurrency, 2);
  const results = await Promise.all(Array.from({ length: 5 }, () => pool.evaluate(START, { movetime: 20, depth: 8 })));
  assert.ok(results.every((result) => result.cp === 42));
  pool.terminate();
  assert.equal(recommendedWorkers(2), 1);
  assert.ok(recommendedWorkers(64) <= 4);
});
