#!/usr/bin/env node
/**
 * Draw the extension icons from the same bird sprite the app uses.
 *
 *     node scripts/make-icons.mjs
 *
 * Small sizes show only the head, so the face stays readable in the toolbar.
 * The 128 pixel icon is for the Chrome Web Store, which asks for 96 pixels of
 * artwork inside a transparent border of 16.
 */
import { writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { birdGrid } from '../sprites.js';

const SIZES = [
  { size: 16, scale: 1, rows: 14, edge: 1 },
  { size: 32, scale: 2, rows: 14, edge: 2 },
  { size: 48, scale: 2, rows: 23, edge: 2 },
  { size: 128, margin: 16, scale: 5, rows: 14, edge: 4 },
];
const INK = '#2e2545', PLATE = '#ffd978', LIGHT = '#ffeaaa', SHADE = '#f0b04a';

function crc32(bytes) {
  let crc = -1;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return (crc ^ -1) >>> 0;
}

function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]), out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body), body.length + 4);
  return out;
}

function png(size, pixels) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header.set([8, 6, 0, 0, 0], 8);
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y += 1) pixels.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

function draw({ size: canvas, margin = 0, scale, rows, edge }) {
  const size = canvas - margin * 2, pixels = Buffer.alloc(canvas * canvas * 4);
  const fill = (x, y, width, height, color) => {
    const rgb = [1, 3, 5].map((at) => Number.parseInt(color.slice(at, at + 2), 16));
    for (let row = Math.max(0, y); row < Math.min(size, y + height); row += 1) for (let column = Math.max(0, x); column < Math.min(size, x + width); column += 1) pixels.set([...rgb, 255], ((row + margin) * canvas + column + margin) * 4);
  };
  // A plate with its corners cut, like every frame in the app.
  fill(edge, 0, size - edge * 2, size, INK);
  fill(0, edge, size, size - edge * 2, INK);
  fill(edge, edge, size - edge * 2, size - edge * 2, PLATE);
  if (size > 16) {
    fill(edge, edge, size - edge * 2, edge, LIGHT);
    fill(edge, size - edge * 2, size - edge * 2, edge, SHADE);
  }
  const grid = birdGrid('idle').slice(0, rows), used = grid.flatMap((row, y) => [...row].map((color, x) => (color ? [x, y] : null)).filter(Boolean));
  const left = Math.min(...used.map(([x]) => x)), right = Math.max(...used.map(([x]) => x)), top = Math.min(...used.map(([, y]) => y)), bottom = Math.max(...used.map(([, y]) => y));
  const offsetX = Math.floor((size - (right - left + 1) * scale) / 2);
  // A cropped head sits on the bottom edge; the whole bird floats in the middle.
  const offsetY = rows < 20 ? size - edge - (bottom - top + 1) * scale : Math.floor((size - (bottom - top + 1) * scale) / 2);
  for (const [x, y] of used) {
    const px = offsetX + (x - left) * scale, py = offsetY + (y - top) * scale;
    if (px >= edge && px < size - edge && py >= edge && py < size - edge) fill(px, py, scale, scale, grid[y][x]);
  }
  return png(canvas, pixels);
}

for (const spec of SIZES) {
  const target = new URL(`../assets/icon-${spec.size}.png`, import.meta.url), data = draw(spec);
  writeFileSync(target, data);
  console.log(`icon-${spec.size}.png ${data.length} bytes`);
}
