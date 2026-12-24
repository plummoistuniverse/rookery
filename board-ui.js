import { Chess } from './lib/game.js';
import { visualSquare, squarePoint, piecesFromFen, PIECE_NAMES } from './lib/board-data.js';
import { createBoardMotion } from './board-motion.js';
import { pieceSvg } from './art.js';
import { badge, element, LABELS } from './ui.js';

const NS = 'http://www.w3.org/2000/svg';
const DRAG_START = 5;

function arrowShape({ from, to, tone }, orientation) {
  const a = squarePoint(from, orientation), b = squarePoint(to, orientation);
  if (!a || !b || from === to) return null;
  const centre = ({ x, y }) => [x * 100 + 50, y * 100 + 50];
  const [x1, y1] = centre(a), [x2, y2] = centre(b), dx = x2 - x1, dy = y2 - y1;
  const knight = Math.abs(dx * dy) === 20_000;
  // A knight's arrow follows its long step first, the way the piece moves.
  const corner = knight ? (Math.abs(dx) > Math.abs(dy) ? [x2, y1] : [x1, y2]) : null;
  const [px, py] = corner || [x1, y1], length = Math.hypot(x2 - px, y2 - py), ux = (x2 - px) / length, uy = (y2 - py) / length;
  const first = Math.hypot((corner?.[0] ?? x2) - x1, (corner?.[1] ?? y2) - y1), sx = ((corner?.[0] ?? x2) - x1) / first, sy = ((corner?.[1] ?? y2) - y1) / first;
  const tip = [x2 - ux * 8, y2 - uy * 8], neck = [tip[0] - ux * 46, tip[1] - uy * 46];
  const group = document.createElementNS(NS, 'g');
  group.setAttribute('class', `arrow tone-${tone || 'info'}`);
  group.dataset.from = from;
  group.dataset.to = to;
  const shaft = document.createElementNS(NS, 'path');
  shaft.setAttribute('d', `M${x1 + sx * 30} ${y1 + sy * 30}${corner ? ` L${corner[0]} ${corner[1]}` : ''} L${neck[0] + ux * 2} ${neck[1] + uy * 2}`);
  const head = document.createElementNS(NS, 'path');
  head.setAttribute('class', 'arrow-head');
  head.setAttribute('d', `M${tip[0]} ${tip[1]} L${neck[0] - uy * 31} ${neck[1] + ux * 31} L${neck[0] + uy * 31} ${neck[1] - ux * 31} Z`);
  group.append(shaft, head);
  return group;
}

/** One interactive board: pieces, highlights, arrows, moving and dragging. */
export function createBoard({ board, arrows, effect, promotion, onMove }) {
  const motion = createBoardMotion(board, effect);
  let view = { fen: new Chess().fen(), orientation: 'w', interactive: false }, selected = null, legal = [], drag = null, suppressClick = false;

  function choose(square) {
    const chess = new Chess(view.fen), piece = chess.get(square);
    if (view.interactive && piece?.color === chess.turn() && selected !== square) {
      selected = square;
      legal = chess.moves({ square, verbose: true });
    } else { selected = null; legal = []; }
    paint();
  }

  async function attempt(from, to) {
    const moves = new Chess(view.fen).moves({ square: from, verbose: true }).filter((move) => move.to === to);
    if (!moves.length) return false;
    let piece = moves[0].promotion;
    const { fen } = view;
    if (piece) {
      piece = await promotion?.(moves[0].color);
      if (!piece || view.fen !== fen) { selected = null; legal = []; paint(); return true; }
    }
    selected = null;
    legal = [];
    onMove({ from, to, promotion: piece || undefined });
    return true;
  }

  function paint() {
    const { fen, orientation, lastMove, verdict, marks = [] } = view;
    const pieces = piecesFromFen(fen), chess = new Chess(fen);
    const checked = chess.isCheck() ? [...pieces].find(([, piece]) => piece.type === 'k' && piece.color === chess.turn())?.[0] : null;
    const tones = new Map(marks.filter((mark) => mark.type === 'square').map((mark) => [mark.square, mark.tone]));
    const fragment = document.createDocumentFragment();
    for (let index = 0; index < 64; index += 1) {
      const square = visualSquare(index, orientation), piece = pieces.get(square), target = legal.some((move) => move.to === square);
      const node = element('button', `square${(Math.floor(index / 8) + index % 8) % 2 ? ' dark' : ''}`);
      node.type = 'button';
      node.dataset.square = square;
      node.setAttribute('role', 'gridcell');
      node.classList.toggle('last', Boolean(lastMove && (square === lastMove.from || square === lastMove.to)));
      node.classList.toggle('selected', square === selected);
      node.classList.toggle('legal', target);
      node.classList.toggle('occupied', Boolean(piece));
      node.classList.toggle('in-check', square === checked);
      if (tones.has(square)) node.classList.add('marked', `mark-${tones.get(square)}`);
      let label = `${square}${piece ? `, ${piece.color === 'w' ? 'White' : 'Black'} ${PIECE_NAMES[piece.type]}` : ', empty'}${target ? ', legal destination' : ''}`;
      if (piece) {
        const shell = element('span', 'piece-shell');
        shell.innerHTML = pieceSvg(piece.type, piece.color);
        node.append(shell);
      }
      if (verdict?.square === square && LABELS[verdict.classification]) {
        node.dataset.classification = verdict.classification;
        if (verdict.show !== false) node.append(badge(verdict.classification, 'badge board-verdict'));
        label += `, ${LABELS[verdict.classification].label} move`;
      } else if (lastMove && verdict && square === lastMove.from) node.dataset.classification = verdict.classification;
      node.setAttribute('aria-label', label);
      if (index % 8 === 0) node.append(element('span', 'coord coord-rank', square[1]));
      if (index >= 56) node.append(element('span', 'coord coord-file', square[0]));
      fragment.append(node);
    }
    board.replaceChildren(fragment);
    board.dataset.fen = fen;
    board.classList.toggle('interactive', Boolean(view.interactive));
    arrows.replaceChildren(...(selected ? [] : marks).filter((mark) => mark.type === 'arrow').map((mark) => arrowShape(mark, orientation)).filter(Boolean));
  }

  function render(next, { animate = false } = {}) {
    const before = board.dataset.fen;
    motion.clear();
    if (next.fen !== view.fen || !next.interactive) { selected = null; legal = []; }
    view = { ...next };
    paint();
    const move = view.lastMove;
    if (animate && move && before === move.before) {
      motion.play({ beforeFen: before, afterFen: view.fen, move, orientation: view.orientation, enabled: view.animations !== false, classification: view.verdict?.classification, color: LABELS[view.verdict?.classification]?.color || '#f7b733' });
    }
  }

  function setMarks(marks) { view.marks = marks; paint(); }

  async function onClick(event) {
    if (suppressClick) { suppressClick = false; return; }
    const square = event.target.closest('[data-square]')?.dataset.square;
    if (!square || !view.interactive) return;
    if (selected && legal.some((move) => move.to === square)) { await attempt(selected, square); return; }
    choose(square);
    board.querySelector(`[data-square="${square}"]`)?.focus({ preventScroll: true });
  }

  function squareAt(x, y) { return document.elementsFromPoint(x, y).find((node) => node.dataset?.square && board.contains(node))?.dataset.square || null; }

  function onPointerDown(event) {
    if (!view.interactive || event.button !== 0) return;
    const node = event.target.closest('[data-square]'), chess = node && new Chess(view.fen);
    if (!node || chess.get(node.dataset.square)?.color !== chess.turn()) return;
    drag = { square: node.dataset.square, x: event.clientX, y: event.clientY, id: event.pointerId, ghost: null };
  }
  function onPointerMove(event) {
    if (!drag || event.pointerId !== drag.id) return;
    if (!drag.ghost) {
      if (Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < DRAG_START) return;
      if (selected !== drag.square) choose(drag.square);
      const shell = board.querySelector(`[data-square="${drag.square}"] .piece-shell`);
      if (!shell) { drag = null; return; }
      drag.ghost = shell.cloneNode(true);
      drag.ghost.classList.add('drag-ghost');
      drag.ghost.style.width = drag.ghost.style.height = `${board.clientWidth / 8}px`;
      shell.classList.add('lifted');
      document.body.append(drag.ghost);
    }
    event.preventDefault();
    drag.ghost.style.left = `${event.clientX}px`;
    drag.ghost.style.top = `${event.clientY}px`;
  }
  async function onPointerUp(event) {
    if (!drag || event.pointerId !== drag.id) return;
    const { ghost, square } = drag;
    drag = null;
    if (!ghost) return;
    ghost.remove();
    suppressClick = true;
    setTimeout(() => { suppressClick = false; }, 0);
    const to = squareAt(event.clientX, event.clientY);
    if (event.type === 'pointercancel' || !to || to === square || !await attempt(square, to)) { selected = null; legal = []; paint(); }
  }

  board.addEventListener('click', onClick);
  board.addEventListener('pointerdown', onPointerDown);
  addEventListener('pointermove', onPointerMove, { passive: false });
  addEventListener('pointerup', onPointerUp);
  addEventListener('pointercancel', onPointerUp);
  return {
    render, setMarks,
    clearMotion: () => motion.clear(),
    destroy() {
      motion.destroy();
      drag?.ghost?.remove();
      board.removeEventListener('click', onClick);
      board.removeEventListener('pointerdown', onPointerDown);
      removeEventListener('pointermove', onPointerMove);
      removeEventListener('pointerup', onPointerUp);
      removeEventListener('pointercancel', onPointerUp);
    },
  };
}
