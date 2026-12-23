// Turns an address into a drawable QR code. Used by the pages and, for its checks, by the server.
import { qrcode } from './vendor/qrcode.mjs';

export const SHAPES = ['square', 'round', 'dots'];
const QUIET_ZONE = 4;
const FINDER = 7;

/** Scanners need dark modules on the white background. */
export function isReadableColor(color) {
  if (typeof color !== 'string' || !/^#[0-9a-f]{6}$/i.test(color)) return false;
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(color.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 1.05 / (0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05) >= 4.5;
}

/** Outlines of connected modules. One outline instead of many squares leaves no hairlines in print. */
function outlines(size, dark, radius) {
  const edges = new Map();
  const add = (x, y, dx, dy) => {
    const key = `${x},${y}`;
    if (!edges.has(key)) edges.set(key, []);
    edges.get(key).push({ x, y, dx, dy });
  };
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (!dark(x, y)) continue;
      if (!dark(x, y - 1)) add(x, y, 1, 0);
      if (!dark(x + 1, y)) add(x + 1, y, 0, 1);
      if (!dark(x, y + 1)) add(x + 1, y + 1, -1, 0);
      if (!dark(x - 1, y)) add(x, y + 1, 0, -1);
    }
  }
  let path = '';
  for (const start of edges.values()) {
    while (start.length) {
      const first = start[0];
      const loop = [];
      let edge = first;
      do {
        const next = edges.get(`${edge.x + edge.dx},${edge.y + edge.dy}`);
        // Where two modules touch only at a corner, turn right to stay on the same one.
        const right = next.findIndex((e) => e.dx === -edge.dy && e.dy === edge.dx);
        [edge] = next.splice(Math.max(right, 0), 1);
        loop.push(edge);
      } while (edge !== first);
      let command = 'M';
      loop.forEach((e, i) => {
        const before = loop.at(i - 1);
        if (before.dx === e.dx && before.dy === e.dy) return;
        const sweep = before.dx * e.dy - before.dy * e.dx > 0 ? 1 : 0;
        path += radius
          ? `${command}${e.x - before.dx * radius} ${e.y - before.dy * radius}A${radius} ${radius} 0 0 ${sweep} ${e.x + e.dx * radius} ${e.y + e.dy * radius}`
          : `${command}${e.x} ${e.y}`;
        command = 'L';
      });
      path += 'z';
    }
  }
  return path;
}

/** Returns the width in modules including the quiet zone and one path for SVG and canvas. */
export function qrPath(text, shape) {
  const code = qrcode(0, 'Q');
  code.addData(text);
  code.make();
  const count = code.getModuleCount();
  const size = count + 2 * QUIET_ZONE;
  const inFinder = (col, row) => (col < FINDER || col >= count - FINDER) && (row < FINDER || row >= count - FINDER) && !(col >= count - FINDER && row >= count - FINDER);
  // The small square at the lower right that scanners use to straighten the picture (absent in the smallest codes).
  const inAlignment = (col, row) => count > 21 && Math.abs(col - (count - 7)) <= 2 && Math.abs(row - (count - 7)) <= 2;
  const isMark = (col, row) => inFinder(col, row) || (shape === 'dots' && inAlignment(col, row));
  const dark = (mark) => (x, y) => {
    const col = x - QUIET_ZONE;
    const row = y - QUIET_ZONE;
    return col >= 0 && row >= 0 && col < count && row < count && isMark(col, row) === mark && code.isDark(row, col);
  };
  // Marks stay square: some scanners miss rounded corner marks and dotted alignment marks.
  let path = outlines(size, dark(true), 0);
  const isDark = dark(false);
  if (shape !== 'dots') return { size, path: path + outlines(size, isDark, shape === 'round' ? 0.5 : 0) };
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) if (isDark(x, y)) path += `M${x} ${y + 0.5}a.5 .5 0 0 1 1 0a.5 .5 0 0 1-1 0z`;
  }
  return { size, path };
}

export function qrSvg(text, { shape, color }) {
  const { size, path } = qrPath(text, shape);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" width="${size * 8}" height="${size * 8}"><rect width="${size}" height="${size}" fill="#ffffff"/><path fill="${color}" fill-rule="evenodd" d="${path}"/></svg>`;
}

/** Whole pixels per module keep the edges sharp. */
export function drawQr(canvas, text, { shape, color }, minWidth) {
  const { size, path } = qrPath(text, shape);
  const scale = Math.ceil(minWidth / size);
  canvas.width = canvas.height = size * scale;
  const context = canvas.getContext('2d');
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.scale(scale, scale);
  context.fillStyle = color;
  context.fill(new Path2D(path), 'evenodd');
}
