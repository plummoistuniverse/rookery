import { pieceGrid, birdGrid } from './sprites.js';
import { evaluationBalance } from './lib/board-data.js';
import { LABELS } from './ui.js';

const INK = '#352b52', PAPER = '#fffaf0', LINE = '#5a4258';

function sprite(context, grid, x, y, scale) {
  grid.forEach((row, gridY) => row.forEach((color, gridX) => {
    if (!color) return;
    context.fillStyle = color;
    context.fillRect(x + gridX * scale, y + gridY * scale, scale, scale);
  }));
}

function panel(context, x, y, width, height, color = PAPER) {
  context.fillStyle = LINE;
  context.fillRect(x + 4, y, width - 8, height);
  context.fillRect(x, y + 4, width, height - 8);
  context.fillStyle = color;
  context.fillRect(x + 4, y + 4, width - 8, height - 8);
}

function fit(context, text, width) {
  let value = String(text);
  if (context.measureText(value).width <= width) return value;
  while (value.length > 1 && context.measureText(`${value}…`).width > width) value = value.slice(0, -1);
  return `${value}…`;
}

const loadImage = (source) => new Promise((resolve) => {
  const image = new Image();
  image.onload = () => resolve(image);
  image.onerror = () => resolve(null);
  image.src = source;
});

/** Draw a review summary on a canvas, using only bundled art. */
export async function drawShareCard(canvas, { game, review }) {
  const context = canvas.getContext('2d'), { width, height } = canvas;
  await document.fonts?.load?.('600 40px "Pixelify Sans"').catch(() => {});
  const strip = await loadImage('assets/scenes/strip.png');
  context.imageSmoothingEnabled = false;
  context.fillStyle = '#8bd0f3';
  context.fillRect(0, 0, width, height);
  if (strip) context.drawImage(strip, 0, 0, 480, 96, 0, 0, 960, 192);
  context.fillStyle = '#86c95e';
  context.fillRect(0, 190, width, height - 190);
  const title = '600 38px "Pixelify Sans", sans-serif', body = (weight, size) => `${weight} ${size}px ui-rounded, "Segoe UI", system-ui, sans-serif`;
  panel(context, 28, 28, 904, 484);
  sprite(context, birdGrid('happy'), 48, 40, 4);
  context.textBaseline = 'alphabetic';
  context.fillStyle = INK;
  context.font = title;
  context.fillText('Game review', 164, 84);
  context.font = body(600, 19);
  context.fillStyle = '#6a5f86';
  context.fillText(fit(context, [review.summary.opening?.name, game.headers.Date?.includes('?') ? '' : game.headers.Date?.replaceAll('.', '-')].filter(Boolean).join('  ·  '), 720), 164, 114);
  for (const [index, color, name, side] of [[0, 'w', game.white, review.summary.white], [1, 'b', game.black, review.summary.black]]) {
    const x = 52 + index * 436;
    panel(context, x, 146, 420, 150, color === 'w' ? '#fff3d6' : '#e4e3f5');
    sprite(context, pieceGrid('k', color), x + 16, 164, 4);
    context.fillStyle = INK;
    context.font = body(700, 23);
    context.fillText(fit(context, name, 270), x + 126, 186);
    context.font = '600 50px "Pixelify Sans", sans-serif';
    const accuracy = Number.isFinite(side.accuracy) ? side.accuracy.toFixed(1) : '–';
    context.fillText(accuracy, x + 126, 240);
    const right = x + 126 + context.measureText(accuracy).width + 12;
    context.font = body(600, 17);
    context.fillStyle = '#6a5f86';
    context.fillText('accuracy', right, 238);
    context.fillText(side.performance.estimate ? `Game rating about ${side.performance.estimate}` : 'Too short for a game rating', x + 126, 272);
  }
  const keys = ['brilliant', 'great', 'best', 'inaccuracy', 'mistake', 'miss', 'blunder'];
  keys.forEach((key, index) => {
    const x = 60 + index * 122;
    context.fillStyle = LABELS[key].color;
    context.fillRect(x, 318, 34, 34);
    context.fillStyle = LABELS[key].ink;
    context.font = body(800, 18);
    context.textAlign = 'center';
    context.fillText(LABELS[key].symbol, x + 17, 342);
    context.textAlign = 'left';
    context.fillStyle = INK;
    context.font = body(700, 19);
    context.fillText(`${review.summary.white.counts[key]} · ${review.summary.black.counts[key]}`, x + 42, 342);
  });
  const left = 52, top = 372, wide = 856, tall = 96, { positions } = review;
  context.fillStyle = '#4b4778';
  context.fillRect(left, top, wide, tall);
  context.fillStyle = '#fff3d6';
  context.beginPath();
  context.moveTo(left, top + tall);
  positions.forEach((evaluation, index) => context.lineTo(left + index / Math.max(1, positions.length - 1) * wide, top + (1 - evaluationBalance(evaluation)) * tall));
  context.lineTo(left + wide, top + tall);
  context.fill();
  context.font = body(600, 14);
  context.fillStyle = '#6a5f86';
  context.fillText('Made with Rookery and Stockfish 19 Lite. Estimates, not official ratings.', left, 495);
}

export function downloadBlob(blob, name) {
  const url = URL.createObjectURL(blob), link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1_000);
}

export function fileName(game, extension) {
  return `${`${game.white}-vs-${game.black}`.replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 90) || 'game'}.${extension}`;
}
