import { buildDeck, dueCards, gradeCard, INTERVALS } from './lib/practice.js';
import { getPractice, savePracticeResult } from './lib/store.js';
import { explainAttempt, moveFrom, purposeOf, SIDE } from './lib/coach.js';
import { PIECE_NAMES } from './lib/board-data.js';
import { birdSvg, flowerSvg } from './art.js';
import { createBoard } from './board-ui.js';
import { badge, button, element, LABELS, renderParts, toast } from './ui.js';

const STAGES = ['Seed', 'Sprout', 'Seedling', 'Bud', 'Flower', 'Full bloom'];
const SESSION = 10;

function dueLabel(card, now = Date.now()) {
  if (card.due <= now) return 'Ready now';
  const hours = (card.due - now) / 3_600_000;
  return hours < 1 ? 'Back in a few minutes' : hours < 24 ? `Back in ${Math.ceil(hours)} h` : `Back in ${Math.ceil(hours / 24)} days`;
}

/** The practice garden: the player's own mistakes as positions to solve again. */
export function mountPractice({ root, live, promotion, getSettings, onOpenGame, onImport, onSound = () => {}, onCount = () => {} }) {
  let deck = [], records = [], names = [], progress = { cards: {} }, visible = false, session = null, current = null, board = null, token = 0, hover = null;
  const cache = new Map();
  const nodes = {};

  const heading = element('div', 'view-heading'), copy = element('div');
  const title = element('h1', '', 'Practice garden');
  title.id = 'practice-title';
  copy.append(title, element('p', '', 'Mistakes from your reviewed games, ready to try again. Solve one on the first try and its plant grows.'));
  heading.append(copy);
  nodes.overview = element('div', 'garden');
  nodes.session = element('div', 'practice-session');
  nodes.session.hidden = true;
  root.replaceChildren(heading, nodes.overview, nodes.session);

  function buildSession() {
    if (board) return;
    const column = element('section', 'board-column'), stage = element('div', 'board-stage no-eval'), frame = element('div', 'board-frame');
    const squares = element('div', 'board'), arrows = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), effect = element('div', 'board-effect');
    squares.id = 'practice-board';
    squares.setAttribute('role', 'grid');
    squares.setAttribute('aria-label', 'Practice board');
    arrows.setAttribute('class', 'board-arrows');
    arrows.setAttribute('viewBox', '0 0 800 800');
    arrows.setAttribute('aria-hidden', 'true');
    effect.setAttribute('aria-hidden', 'true');
    frame.append(squares, arrows, effect);
    stage.append(frame);
    column.append(stage);
    const panel = element('aside', 'review-panel practice-panel'), card = element('section', 'coach-card'), bird = element('div', 'coach-bird'), bubble = element('div', 'coach-bubble');
    const head = element('header', 'coach-head');
    nodes.badge = element('span');
    nodes.title = element('h2');
    head.append(nodes.badge, nodes.title);
    nodes.text = element('p');
    nodes.text.setAttribute('aria-live', 'polite');
    nodes.actions = element('div', 'coach-actions');
    bubble.append(head, nodes.text, nodes.actions);
    card.append(bird, bubble);
    nodes.card = card;
    nodes.bird = bird;
    nodes.plant = element('section', 'practice-plant');
    nodes.steps = element('div', 'practice-steps');
    panel.append(card, nodes.plant, nodes.steps);
    nodes.session.append(column, panel);
    board = createBoard({ board: squares, arrows, effect, promotion, onMove: (move) => void attempt(move) });
  }

  function paintBoard({ animate = false } = {}) {
    const { card, move, marks = [], status } = current, settings = getSettings();
    board.render({
      fen: move?.after || card.fen, orientation: card.color, lastMove: move, marks: hover || marks, animations: settings.animations,
      verdict: move && ['solved', 'shown'].includes(status) ? { square: move.to, classification: 'best', show: settings.boardLabels } : null,
      interactive: ['waiting', 'wrong'].includes(status) && !move,
    }, { animate });
  }

  function say({ mood = 'idle', heading: words, parts, classification = 'neutral', actions }) {
    nodes.bird.innerHTML = birdSvg(mood);
    nodes.card.dataset.classification = classification;
    nodes.badge.replaceChildren(...(LABELS[classification] ? [badge(classification)] : []));
    nodes.title.textContent = words;
    renderParts(nodes.text, parts, (marks) => { hover = marks; if (current) board.setMarks(marks || current.marks || []); });
    nodes.actions.replaceChildren(...actions.map(([label, icon, run, primary]) => button(`button button-small${primary ? ' button-primary' : ''}`, label, { icon, onClick: run })));
  }

  function paintSide() {
    const { card, result } = current, stage = result?.box ?? card.box;
    const plant = element('span', 'practice-flower'), words = element('div');
    plant.innerHTML = flowerSvg(stage);
    words.append(element('strong', '', STAGES[stage]), element('span', '', result ? (result.box > card.box ? `Comes back in ${INTERVALS[result.box]} day${INTERVALS[result.box] === 1 ? '' : 's'}.` : 'Comes back in ten minutes.') : 'Solve it on the first try, without a hint, and this plant grows.'));
    nodes.plant.replaceChildren(plant, words);
    nodes.steps.replaceChildren(element('span', '', `Position ${session.index + 1} of ${session.cards.length}`), ...session.cards.map((_, index) => {
      const dot = element('i', index < session.index || (index === session.index && result) ? (session.results[index] ? 'done good' : 'done') : index === session.index ? 'now' : '');
      return dot;
    }), button('text-button', 'Back to the garden', { onClick: endSession }));
  }

  function paint({ animate = false } = {}) {
    const { card, status, said, move, hint } = current;
    paintBoard({ animate });
    paintSide();
    const tools = [['Hint', 'bulb', giveHint], ['Show the move', 'target', reveal]];
    const open = ['Open the game', 'board', () => onOpenGame(card.gameId, card.ply)];
    const next = [session.index + 1 < session.cards.length ? 'Next position' : 'Finish', 'arrow-right', advance, true];
    if (status === 'checking') say({ mood: 'think', heading: move.san, parts: ['Checking your idea…'], actions: [] });
    else if (status === 'solved') say({ mood: 'happy', heading: current.clean ? 'First try!' : 'That’s it!', parts: said, classification: 'best', actions: [next, open] });
    else if (status === 'shown') say({ heading: `${card.bestSan} was the move`, parts: said, classification: 'best', actions: [next, open] });
    else if (status === 'wrong') say({ mood: 'oops', heading: said.heading, parts: said.parts, actions: [['Try again', 'retry', () => { current.move = null; current.status = 'waiting'; paint(); }, true], ...tools] });
    else say({ heading: `${SIDE[card.color]} to move`, parts: hint ? [hint] : [`In ${card.title}, ${card.played} was ${card.classification === 'miss' ? 'a miss' : `a ${card.classification}`}. What is better?`], actions: tools });
  }

  function giveHint() {
    const best = moveFrom(current.card.fen, current.card.bestMove);
    if (!best) return;
    Object.assign(current, { clean: false, status: 'waiting', move: null, hint: `Look at the ${PIECE_NAMES[best.piece]} on ${best.from}.`, marks: [{ type: 'square', square: best.from, tone: 'info' }] });
    paint();
  }

  function reveal() {
    const { card } = current, best = moveFrom(card.fen, card.bestMove);
    if (!best) return;
    current.move = null;
    paintBoard();
    const purpose = purposeOf(best, card.phase);
    Object.assign(current, { clean: false, status: 'shown', move: best, marks: [], said: purpose ? [`${best.san} `, ...purpose.parts, '.'] : [`${best.san} is the engine’s first choice here.`] });
    void grade();
    paint({ animate: true });
    onSound('move', best);
  }

  async function attempt(played) {
    const mine = ++token, { card } = current, state = current, move = moveFrom(card.fen, `${played.from}${played.to}${played.promotion || ''}`);
    if (!move) return;
    Object.assign(state, { status: 'checking', move, marks: [] });
    paint({ animate: true });
    onSound('move', move);
    try {
      const evaluation = await live.evaluate(move.after);
      if (!evaluation || mine !== token || current !== state) return;
      const said = explainAttempt({ fen: card.fen, uci: `${move.from}${move.to}${move.promotion || ''}`, evaluation, bestUci: card.bestMove, had: card.had, phase: card.phase });
      if (said.solved) {
        Object.assign(state, { status: 'solved', said: said.parts });
        onSound('success');
        void grade();
      } else {
        Object.assign(state, { status: 'wrong', clean: false, said: { heading: said.close ? `${move.san} is close` : `Not ${move.san}`, parts: said.parts } });
        onSound('retry');
      }
      paint();
    } catch (error) {
      if (current !== state) return;
      Object.assign(state, { status: 'waiting', move: null });
      paint();
      toast(error.message, true);
    }
  }

  async function grade() {
    const { card } = current;
    if (current.result) return;
    current.result = gradeCard(card, { clean: current.clean });
    session.results[session.index] = current.clean;
    try { progress = await savePracticeResult(card.key, current.result); } catch (error) { toast(error.message, true); }
    rebuild();
  }

  function openCard() {
    token += 1;
    live.cancel();
    hover = null;
    current = { card: session.cards[session.index], status: 'waiting', clean: true, move: null, marks: [], hint: null, result: null };
    paint();
  }
  function advance() {
    if (session.index + 1 < session.cards.length) { session.index += 1; openCard(); return; }
    const solved = session.results.filter(Boolean).length, total = session.cards.length;
    endSession();
    toast(solved === total ? `All ${total} solved on the first try. Lovely!` : `${solved} of ${total} solved on the first try. The rest will come back soon.`);
  }

  function startSession(first = null) {
    const due = dueCards(deck).filter((card) => card !== first), cards = (first ? [first, ...due] : due).slice(0, SESSION);
    if (!cards.length) return;
    buildSession();
    session = { cards, index: 0, results: [] };
    nodes.overview.hidden = true;
    nodes.session.hidden = false;
    openCard();
  }
  function endSession() {
    token += 1;
    live.cancel();
    session = null;
    current = null;
    nodes.session.hidden = true;
    nodes.overview.hidden = false;
    renderOverview();
  }

  function flowerBed(cards) {
    const bed = element('div', 'garden-bed');
    for (const card of cards) {
      const pot = button(`garden-pot${card.tries && card.due <= Date.now() ? ' is-due' : ''}`, '', { onClick: () => startSession(card) }), art = element('span', 'garden-plant');
      art.innerHTML = flowerSvg(card.box);
      const about = `${card.title}, move ${Math.ceil(card.ply / 2)}`;
      pot.append(art, element('strong', '', `Instead of ${card.played}`), element('small', '', card.tries ? dueLabel(card) : about));
      pot.title = about;
      pot.setAttribute('aria-label', `${STAGES[card.box]}. Find a better move than ${card.played} in ${about}. ${dueLabel(card)}`);
      bed.append(pot);
    }
    return bed;
  }

  function renderOverview() {
    if (session) return;
    const due = dueCards(deck).length, bloom = deck.filter((card) => card.box === 5).length, box = nodes.overview;
    box.replaceChildren();
    if (!deck.length) {
      const empty = element('div', 'garden-empty'), pot = element('span', 'empty-bird');
      pot.innerHTML = flowerSvg(0);
      const reviewed = records.some((record) => record.review && !record.sample);
      empty.append(pot, element('h2', '', reviewed ? 'Nothing to practise yet' : 'The garden is empty'), element('p', '', reviewed ? (names.length ? 'None of your reviewed games has a serious mistake by you. Review another one, or check your player names in Preferences.' : 'Your reviewed games have no serious mistakes. Review another one to plant something.') : 'Review one of your own games. Each serious mistake becomes a plant here.'), button('button button-primary', 'Import a game', { icon: 'plus', onClick: onImport }));
      box.append(empty);
      return;
    }
    const bar = element('div', 'garden-bar'), facts = element('p');
    facts.append(element('strong', '', due ? `${due} ready` : 'All tended for now'), document.createTextNode(` of ${deck.length} position${deck.length === 1 ? '' : 's'}${bloom ? `, ${bloom} in full bloom` : ''}.`));
    bar.append(facts);
    if (due) bar.append(button('button button-primary', `Practise ${Math.min(due, SESSION)}`, { icon: 'play', onClick: () => startSession() }));
    box.append(bar);
    const growing = deck.filter((card) => card.tries > 0).sort((a, b) => b.box - a.box || a.due - b.due), seeds = deck.filter((card) => !card.tries).slice(0, 12);
    if (growing.length) box.append(element('h2', 'garden-title', 'Growing'), flowerBed(growing.slice(0, 48)));
    if (seeds.length) box.append(element('h2', 'garden-title', growing.length ? 'Plant next' : 'Your costliest mistakes'), flowerBed(seeds));
    if (!names.length) box.append(element('p', 'quiet-note', 'Rookery does not know which player is you yet, so mistakes from both sides are planted here. Add your name in Preferences to see only yours.'));
  }

  function rebuild() {
    deck = buildDeck(records, { names, progress, cache });
    onCount(dueCards(deck).length);
    if (visible && !session) renderOverview();
  }

  let refreshing = 0;
  async function refresh(nextRecords, nextNames) {
    const mine = ++refreshing;
    records = nextRecords;
    names = nextNames;
    try {
      progress = await getPractice();
      const owner = names.map((name) => name.trim().toLowerCase()).join('|');
      // Read new games one at a time so a large library never freezes the page.
      for (const record of records) {
        const id = `${record.id}:${record.updatedAt}`;
        if (cache.get('seen')?.has(`${id}:${owner}`)) continue;
        buildDeck([record], { names, progress, cache });
        if (!cache.has('seen')) cache.set('seen', new Set());
        cache.get('seen').add(`${id}:${owner}`);
        await new Promise((resolve) => setTimeout(resolve, 0));
        if (mine !== refreshing) return;
      }
      rebuild();
    } catch (error) { toast(error.message, true); }
  }

  return {
    refresh,
    show() { visible = true; if (session) endSession(); else renderOverview(); },
    hide() { visible = false; if (session) endSession(); },
    destroy() { refreshing += 1; token += 1; board?.destroy(); },
  };
}

