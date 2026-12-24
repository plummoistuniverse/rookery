/**
 * Rookery's pixel sprites. Every shape is drawn on a small grid from row spans,
 * then shaded and outlined by the same rules, so the whole set belongs together.
 */
const SIZE = 24;
const mirror = (half) => [[12 - half, 11 + half]];
const BASE = { 18: mirror(6), 19: mirror(7), 20: mirror(8), 21: mirror(8) };

const SHAPES = {
  p: {
    rows: { 6: mirror(2), 7: mirror(3), 8: mirror(4), 9: mirror(4), 10: mirror(4), 11: mirror(3), 12: mirror(2), 13: mirror(4), 14: mirror(2), 15: mirror(3), 16: mirror(3), 17: mirror(4), 18: mirror(5), 19: mirror(6), 20: mirror(7), 21: mirror(7) },
    accent: [[13, 9, 14]], shadow: [[19, 6, 17]],
  },
  r: {
    rows: { 3: [[4, 7], [10, 13], [16, 19]], 4: [[4, 7], [10, 13], [16, 19]], 5: [[4, 19]], 6: [[4, 19]], 7: [[5, 18]], 8: mirror(5), 9: mirror(5), 10: mirror(5), 11: mirror(5), 12: mirror(5), 13: mirror(5), 14: mirror(5), 15: mirror(5), 16: mirror(6), 17: mirror(6), ...BASE },
    accent: [[7, 5, 18], [16, 6, 17]], shadow: [[19, 5, 18]], dark: [[11, 11, 12], [12, 11, 12], [13, 11, 12]],
  },
  n: {
    rows: { 2: [[12, 12], [15, 15]], 3: [[11, 13], [15, 16]], 4: [[9, 16]], 5: [[8, 17]], 6: [[7, 17]], 7: [[6, 18]], 8: [[5, 18]], 9: [[4, 18]], 10: [[3, 18]], 11: [[3, 9], [11, 19]], 12: [[4, 8], [11, 19]], 13: [[11, 19]], 14: [[10, 18]], 15: [[9, 18]], 16: [[8, 18]], 17: [[7, 17]], ...BASE },
    accent: [[5, 16, 17], [7, 17, 18], [9, 17, 18], [11, 18, 19], [13, 18, 19], [15, 17, 18], [17, 7, 17]], shadow: [[19, 5, 18]], dark: [[7, 10, 11], [8, 10, 11], [10, 4, 4]],
  },
  b: {
    rows: { 2: mirror(1), 3: mirror(1), 4: mirror(2), 5: mirror(3), 6: mirror(4), 7: mirror(5), 8: mirror(5), 9: mirror(5), 10: mirror(5), 11: mirror(4), 12: mirror(3), 13: mirror(5), 14: mirror(2), 15: mirror(2), 16: mirror(3), 17: mirror(4), ...BASE },
    accent: [[2, 11, 12], [3, 11, 12], [13, 7, 16]], shadow: [[19, 5, 18]], dark: [[5, 13, 13], [6, 12, 13], [7, 11, 12], [8, 11, 11]],
  },
  q: {
    rows: { 2: [[3, 4], [11, 12], [19, 20]], 3: [[3, 4], [7, 8], [11, 12], [15, 16], [19, 20]], 4: [[4, 4], [7, 8], [11, 12], [15, 16], [19, 19]], 5: [[4, 5], [7, 9], [10, 13], [14, 16], [18, 19]], 6: [[4, 19]], 7: [[5, 18]], 8: [[5, 18]], 9: [[5, 18]], 10: [[6, 17]], 11: mirror(5), 12: mirror(6), 13: mirror(3), 14: mirror(3), 15: mirror(3), 16: mirror(4), 17: mirror(5), ...BASE },
    accent: [[2, 3, 4], [2, 11, 12], [2, 19, 20], [3, 3, 4], [3, 7, 8], [3, 11, 12], [3, 15, 16], [3, 19, 20], [12, 6, 17]], shadow: [[19, 5, 18]], jewel: [[8, 8, 8], [8, 11, 12], [8, 15, 15]],
  },
  k: {
    rows: { 0: mirror(1), 1: mirror(1), 2: mirror(3), 3: mirror(3), 4: mirror(1), 5: mirror(1), 6: [[5, 9], [11, 12], [14, 18]], 7: [[4, 19]], 8: [[4, 19]], 9: [[4, 19]], 10: [[5, 18]], 11: [[6, 17]], 12: mirror(5), 13: mirror(6), 14: mirror(3), 15: mirror(3), 16: mirror(4), 17: mirror(5), ...BASE },
    accent: [[0, 11, 12], [1, 11, 12], [2, 9, 14], [3, 9, 14], [4, 11, 12], [5, 11, 12], [13, 6, 17]], shadow: [[19, 5, 18]], jewel: [[9, 11, 12], [10, 11, 12]],
  },
};

export const PIECE_COLORS = Object.freeze({
  w: { line: '#5a4258', base: '#fff3d6', light: '#fffdf5', shade: '#ecd2a4', deep: '#cfa877', accent: '#f2b13c', accentShade: '#d98b2b', dark: '#7a5a63', jewel: '#ee6f5c' },
  b: { line: '#221d3d', base: '#565a94', light: '#8d93cf', shade: '#3f4174', deep: '#2f2f5a', accent: '#5fd0b8', accentShade: '#35a08f', dark: '#1c1836', jewel: '#ffc857' },
});

function paint(shape, colors) {
  const grid = Array.from({ length: SIZE }, () => new Array(SIZE).fill(null));
  for (const [key, spans] of Object.entries(shape.rows)) {
    const y = Number(key);
    for (const [from, to] of spans) {
      const width = to - from + 1;
      for (let x = from; x <= to; x += 1) {
        const across = (x - from) / Math.max(1, width - 1);
        grid[y][x] = width > 3 && x === from + (width > 7 ? 1 : 0) ? colors.light : width > 3 && across > 0.78 ? colors.shade : colors.base;
      }
    }
  }
  const lay = (runs, pick) => { for (const [y, from, to] of runs || []) for (let x = from; x <= to; x += 1) if (grid[y][x]) grid[y][x] = pick(x, from, to); };
  lay(shape.accent, (x, from, to) => (to - from > 2 && x > to - 2 ? colors.accentShade : colors.accent));
  lay(shape.shadow, () => colors.shade);
  lay([[21, 0, 23]], () => colors.deep);
  lay(shape.dark, () => colors.dark);
  lay(shape.jewel, () => colors.jewel);
  return grid;
}

function outline(grid, color) {
  const next = grid.map((row) => [...row]);
  const size = grid.length;
  for (let y = 0; y < size; y += 1) for (let x = 0; x < grid[y].length; x += 1) {
    if (grid[y][x]) continue;
    if (grid[y - 1]?.[x] || grid[y + 1]?.[x] || grid[y][x - 1] || grid[y][x + 1]) next[y][x] = color;
  }
  return next;
}

/** Read a hand-drawn sprite: one character per pixel, looked up in a palette. */
function readMap(rows, palette) {
  return rows.map((row) => [...row].map((token) => palette[token] || null));
}

const ROOK_BIRD = { k: '#241f42', n: '#3a3d73', l: '#5d64a8', h: '#8a93d6', w: '#fffaf0', e: '#241f42', y: '#f7b733', o: '#e2872b', r: '#ee6f5c', c: '#fff3d6', s: '#e2c493', p: '#ff9c8a', g: '#5fd0b8' };
const BIRD_BODY = [
  '........................',
  '.......cc..cc..cc.......',
  '.......cc..cc..cc.......',
  '.......cccccccsss.......',
  '........rrrrrrrr........',
  '.......nnnnnnnnnn.......',
  '......nllnnnnnnnnn......',
  '.....nlhlnnnnnnnnnn.....',
  '.....nllnwwnnnnwwnn.....',
  '.....nnnwwwwnnwwwwn.....',
  '.....nnnweewyyweewn.....',
  '.....nnnweeyyyyeewn.....',
  '.....nnpnwwyoowwnpn.....',
  '.....nnnnnnnonnnnnn.....',
  '....nnnnllllllllnnnn....',
  '...nnnnllhhhhhhllnnnn...',
  '...nnnnlhhhhhhhhlnnnn...',
  '...nnnnlhhhhhhhhlnnnn...',
  '....nnnnlhhhhhhlnnnn....',
  '.....nnnnllllllnnnn.....',
  '.......nnnnnnnnnn.......',
  '........oo....oo........',
  '.......ooo....ooo.......',
];
const face = (lines) => BIRD_BODY.map((row, index) => lines[index] || row);
const BIRDS = {
  idle: BIRD_BODY,
  blink: face({ 8: '.....nllnnnnnnnnnnn.....', 9: '.....nnnnnnnnnnnnnn.....', 10: '.....nnnkkknyynkkkn.....', 11: '.....nnnnnnyyyynnnn.....' }),
  happy: face({ 8: '.....nllnnnnnnnnnnn.....', 9: '.....nnnnwwnnnnwwnn.....', 10: '.....nnnwnnwyywnnwn.....', 11: '.....nnpnnnyyyynnpn.....', 12: '.....nnnnnnyrrynnnn.....', 14: '.nn.nnnnllllllllnnnn.nn.', 15: '.nnnnnnllhhhhhhllnnnnnn.', 16: '..nnnnnlhhhhhhhhlnnnnn..' }),
  think: face({ 9: '.....nnnwewwnnweww' + 'n.....', 10: '.....nnnweewyyweewn.....', 11: '.....nnnwwwyyyywwwn.....' }),
  oops: face({ 9: '.....nnnwwwwnnwwwwn.....', 10: '.....nnnwwewyywewwn.....', 11: '.....nnnwwwyyyywwwn.....', 12: '.....nnnnnnyooynnnn.....', 13: '.....gnnnnnnnnnnnnn.....' }),
};

const paths = new Map();
function toSvg(grid, className, title) {
  const key = grid;
  let body = paths.get(key);
  if (!body) {
    const runs = new Map();
    grid.forEach((row, y) => {
      for (let x = 0; x < row.length; x += 1) {
        const color = row[x];
        if (!color) continue;
        let end = x;
        while (row[end + 1] === color) end += 1;
        runs.set(color, `${runs.get(color) || ''}M${x} ${y}h${end - x + 1}v1h-${end - x + 1}z`);
        x = end;
      }
    });
    body = [...runs].map(([color, d]) => `<path fill="${color}" d="${d}"/>`).join('');
    paths.set(key, body);
  }
  return `<svg class="${className}" viewBox="0 0 ${grid[0].length} ${grid.length}" shape-rendering="crispEdges" aria-hidden="true" focusable="false">${body}</svg>`;
}

const grids = new Map();
export function pieceGrid(type, color = 'w') {
  const key = `${color}${type}`;
  if (!grids.has(key)) grids.set(key, outline(paint(SHAPES[type] || SHAPES.p, PIECE_COLORS[color] || PIECE_COLORS.w), (PIECE_COLORS[color] || PIECE_COLORS.w).line));
  return grids.get(key);
}

export function birdGrid(mood = 'idle') {
  const key = `bird-${mood}`;
  if (!grids.has(key)) grids.set(key, outline(readMap(BIRDS[mood] || BIRDS.idle, ROOK_BIRD), ROOK_BIRD.k));
  return grids.get(key);
}

const POT = ['...oooooooo...', '...qqqqqqqq...', '....oooooo....', '....oooooo....', '.....oooo.....'];
const PLANTS = [
  ['..............', '..............', '..............', '..............', '..............', '..............', '..............', '..............', '..............', '....dddddd....'],
  ['..............', '..............', '..............', '..............', '..............', '..............', '.....ll.l.....', '......lll.....', '......g.......', '....ddgddd....'],
  ['..............', '..............', '..............', '..............', '......ll......', '...ll.lg......', '....llg..ll...', '......g.ll....', '......ggl.....', '....ddgddd....'],
  ['..............', '..............', '.....pp.......', '.....ppp......', '......pg......', '...ll..g......', '....ll.g.ll...', '......gg.l....', '......ggl.....', '....ddgddd....'],
  ['.....pp.......', '...ppyypp.....', '...ppyypp.....', '.....pp.......', '......g.......', '...ll.g..ll...', '....llg.ll....', '......ggl.....', '......gg......', '....ddgddd....'],
  ['....pp..aa....', '..ppyyppaa....', '..ppyypaayaa..', '....pp.aayaa..', '...ll.g..aa...', '..llllg.gll...', '....llg.glll..', '..ll..ggg.l...', '...llllgll....', '....ddgddd....'],
];
const PLANT_COLORS = { o: '#e2875a', q: '#c9683f', d: '#7a5140', l: '#8fd271', g: '#4d9a63', p: '#ff9cae', y: '#ffd36b', a: '#8fb8f5' };
/** Practice progress, shown as a plant: 0 is bare soil, 5 is in full bloom. */
export function plantGrid(stage = 0) {
  const level = Math.max(0, Math.min(5, stage)), key = `plant-${level}`;
  if (!grids.has(key)) grids.set(key, outline(readMap(['..............', ...PLANTS[level], ...POT, '..............'], PLANT_COLORS), '#5a4258'));
  return grids.get(key);
}
export function flowerSvg(stage = 0, className = 'plant-svg') { return toSvg(plantGrid(stage), className); }

export function pieceSvg(type, color = 'w', className = 'piece-svg') { return toSvg(pieceGrid(type, color), className); }
export function birdSvg(mood = 'idle', className = 'bird-svg') { return toSvg(birdGrid(mood), className); }
export { toSvg as gridSvg, readMap, outline };
