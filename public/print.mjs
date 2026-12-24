// Print templates on A4. Every template is a list of shapes in millimetres, y pointing down.
// The same list becomes the preview (SVG) and the file (PDF), so both always look alike.
// Text is drawn as outlines, so no font can be missing at the print shop.
import { bold, regular } from './glyphs.mjs';
import { qrPath } from './qr.mjs';

export const PAGE = { width: 210, height: 297 };
export const TEMPLATES = {
  tent: { size: 72, draw: tent },
  stickers: { size: 44, draw: stickers },
  cards: { size: 34, draw: cards },
};
/** Width of the printed code without its white margin. As a rule of thumb it can be read from ten times that far. */
export const codeWidth = (name, link) => { const { size } = qrPath(link, 'square'); return Math.round(TEMPLATES[name].size * (size - 8) / size); };

const INK = '#101010';
const GUIDE = '#b4b4ae';
const TRACKING = -0.02;

const clean = (text) => text.normalize('NFC');
export const unprintable = (text) => [...new Set([...clean(text)].filter((character) => !Object.hasOwn(bold, character)))];

function textWidth(text, size, font) {
  const units = [...text].reduce((sum, character) => sum + (font[character]?.[0] ?? 0), 0);
  return (units / 1000 + TRACKING * [...text].length) * size;
}
function wrap(text, size, font, width) {
  const lines = [];
  for (const word of text.split(' ').filter(Boolean)) {
    const joined = lines.length ? `${lines.at(-1)} ${word}` : word;
    if (lines.length && textWidth(joined, size, font) <= width) lines[lines.length - 1] = joined;
    else lines.push(word);
  }
  return lines;
}
/** Text as large as allowed that fits the width in at most `maxLines` lines. */
function textBlock(raw, { font, size, smallest, width, maxLines, color = INK }) {
  const text = clean(raw).trim();
  if (!text) return { height: 0, at: () => [] };
  let lines;
  let current = size;
  for (; ; current *= 0.94) {
    lines = wrap(text, current, font, width);
    if ((lines.length <= maxLines && lines.every((line) => textWidth(line, current, font) <= width)) || current < smallest) break;
  }
  // Even at the smallest size too long: cut instead of printing over the edge.
  lines = lines.slice(0, maxLines).map((line) => { while (textWidth(line, current, font) > width) line = line.slice(0, -1); return line; });
  const lineHeight = current * 1.14;
  return {
    height: lines.length * lineHeight,
    at: (x, y, align = 'left') => lines.flatMap((line, i) => {
      let left = align === 'center' ? x - textWidth(line, current, font) / 2 : x;
      const shapes = [];
      for (const character of line) {
        const [advance, path] = font[character] ?? [0, ''];
        if (path) shapes.push({ path, x: left, y: y + i * lineHeight + current * 0.93, scale: current / 1000, color });
        left += (advance / 1000 + TRACKING) * current;
      }
      return shapes;
    }),
  };
}
/** The code including its white margin fills a square of `size`. */
const code = ({ qr, color }, x, y, size) => ({ path: qr.path, x, y, scale: size / qr.size, color, reuse: true });
const line = (x1, y1, x2, y2, dashed = false) => ({ line: [x1, y1, x2, y2], dashed, color: GUIDE });

/** Three equal panels. Folded, they make a triangular stand: two sides show the code, the third lies on the table. */
function tent(content) {
  const height = PAGE.height / 3;
  const margin = (height - TEMPLATES.tent.size) / 2;
  const headline = textBlock(content.headline, { font: bold, size: 17, smallest: 7, width: 96, maxLines: 3 });
  const second = textBlock(content.secondLine, { font: regular, size: 7, smallest: 4, width: 96, maxLines: 3 });
  const gap = headline.height && second.height ? 5 : 0;
  const top = (height - headline.height - gap - second.height) / 2;
  const side = [code(content, 14, margin, TEMPLATES.tent.size), ...headline.at(97, top), ...second.at(97, top + headline.height + gap)];
  const note = textBlock(content.fold, { font: regular, size: 4, smallest: 3, width: 150, maxLines: 2, color: '#6b6b66' });
  return [
    ...side.map((shape) => ({ ...shape, turned: [PAGE.width, height] })),
    ...side.map((shape) => ({ ...shape, y: shape.y + height })),
    ...note.at(PAGE.width / 2, height * 2.5 - note.height / 2, 'center'),
    line(0, height, PAGE.width, height, true), line(0, 2 * height, PAGE.width, 2 * height, true),
  ];
}

function grid(columns, rows, width, height, draw) {
  const left = (PAGE.width - columns * width) / 2;
  const top = (PAGE.height - rows * height) / 2;
  const shapes = [];
  for (let row = 0; row < rows; row++) for (let column = 0; column < columns; column++) shapes.push(...draw(left + column * width, top + row * height));
  for (let i = 0; i <= columns; i++) shapes.push(line(left + i * width, top - 5, left + i * width, top + rows * height + 5));
  for (let i = 0; i <= rows; i++) shapes.push(line(left - 5, top + i * height, left + columns * width + 5, top + i * height));
  return shapes;
}
function stickers(content) {
  const [width, height, size] = [60, 68, TEMPLATES.stickers.size];
  const headline = textBlock(content.headline, { font: bold, size: 6, smallest: 3, width: 52, maxLines: 1 });
  const second = textBlock(content.secondLine, { font: regular, size: 3.4, smallest: 2.4, width: 52, maxLines: 1 });
  const top = (height - size - headline.height - second.height) / 2;
  return grid(3, 4, width, height, (x, y) => [
    code(content, x + (width - size) / 2, y + top, size),
    ...headline.at(x + width / 2, y + top + size, 'center'), ...second.at(x + width / 2, y + top + size + headline.height, 'center'),
  ]);
}
function cards(content) {
  const [width, height, size] = [85, 55, TEMPLATES.cards.size];
  const headline = textBlock(content.headline, { font: bold, size: 6, smallest: 3, width: 36, maxLines: 3 });
  const second = textBlock(content.secondLine, { font: regular, size: 3.2, smallest: 2.4, width: 36, maxLines: 4 });
  const gap = headline.height && second.height ? 2 : 0;
  const top = (height - headline.height - gap - second.height) / 2;
  return grid(2, 5, width, height, (x, y) => [
    ...headline.at(x + 7, y + top), ...second.at(x + 7, y + top + headline.height + gap), code(content, x + width - size - 4, y + (height - size) / 2, size),
  ]);
}

export function drawTemplate(name, { link, shape, color, headline, secondLine, fold }) {
  return TEMPLATES[name].draw({ qr: qrPath(link, shape), color, headline, secondLine, fold });
}

// --- preview ----------------------------------------------------------------

export function toSvg(shapes) {
  const reused = shapes.find((shape) => shape.reuse);
  const body = shapes.map(({ path, line: ends, dashed, x, y, scale, color, turned, reuse }) => {
    if (ends) return `<path d="M${ends[0]} ${ends[1]}L${ends[2]} ${ends[3]}" stroke="${color}" stroke-width=".25"${dashed ? ' stroke-dasharray="2 2"' : ''}/>`;
    const transform = `${turned ? `translate(${turned.join(' ')}) rotate(180) ` : ''}translate(${x} ${y}) scale(${scale})`;
    return reuse ? `<use href="#code" fill="${color}" transform="${transform}"/>` : `<path d="${path}" fill="${color}" transform="${transform}"/>`;
  }).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${PAGE.width} ${PAGE.height}"><defs><path id="code" fill-rule="evenodd" d="${reused.path}"/></defs><rect width="100%" height="100%" fill="#fff"/>${body}</svg>`;
}

// --- file -------------------------------------------------------------------

const round = (value) => String(Math.round(value * 1000) / 1000);
const POINTS = { M: 1, L: 1, Q: 2, C: 3 };

/** PDF knows only lines and cubic curves. Returns the drawing commands for a path of M, L, Q, C, A, a and z. */
export function pdfPath(path) {
  let current = [0, 0];
  let result = '';
  const curve = (a, b, end) => { result += `${[...a, ...b, ...end].map(round).join(' ')} c\n`; current = end; };
  for (const [, command, rest] of path.matchAll(/([MLQCAaz])([^MLQCAaz]*)/g)) {
    const numbers = (rest.match(/-?\d*\.?\d+/g) ?? []).map(Number);
    if (command === 'z') result += 'h\n';
    else if (command === 'A' || command === 'a') {
      for (let i = 0; i < numbers.length; i += 7) {
        const [radius, , , , sweep, x, y] = numbers.slice(i, i + 7);
        arc(radius, sweep, command === 'a' ? [current[0] + x, current[1] + y] : [x, y]);
      }
    } else {
      for (let i = 0; i < numbers.length; i += 2 * POINTS[command]) {
        const points = Array.from({ length: POINTS[command] }, (_, k) => [numbers[i + 2 * k], numbers[i + 2 * k + 1]]);
        if (command === 'C') curve(...points);
        else if (command === 'Q') {
          const [middle, end] = points;
          const towards = (from) => from.map((value, k) => value + (middle[k] - value) * 2 / 3);
          curve(towards(current), towards(end), end);
        } else {
          result += `${points[0].map(round).join(' ')} ${command === 'M' ? 'm' : 'l'}\n`;
          [current] = points;
        }
      }
    }
  }
  return result;

  /** Circular arcs of at most half a turn, in pieces of a quarter turn or less. */
  function arc(radius, sweep, end) {
    const direction = sweep ? 1 : -1;
    const half = [(end[0] - current[0]) / 2, (end[1] - current[1]) / 2];
    const distance = Math.hypot(...half);
    const height = Math.sqrt(Math.max(0, radius * radius - distance * distance)) * direction / distance;
    const center = [current[0] + half[0] - half[1] * height, current[1] + half[1] + half[0] * height];
    const start = Math.atan2(current[1] - center[1], current[0] - center[0]);
    const turn = 2 * Math.asin(Math.min(1, distance / radius)) * direction;
    const pieces = Math.ceil(Math.abs(turn) / (Math.PI / 2) - 1e-9);
    const step = turn / pieces;
    const handle = (4 / 3) * Math.tan(step / 4) * radius;
    for (let i = 0; i < pieces; i++) {
      const [a, b] = [start + i * step, start + (i + 1) * step];
      const to = [center[0] + radius * Math.cos(b), center[1] + radius * Math.sin(b)];
      curve([current[0] - handle * Math.sin(a), current[1] + handle * Math.cos(a)], [to[0] + handle * Math.sin(b), to[1] - handle * Math.cos(b)], to);
    }
  }
}

const pdfColor = (color) => [1, 3, 5].map((i) => round(parseInt(color.slice(i, i + 2), 16) / 255)).join(' ');

export function toPdf(shapes) {
  const unit = 72 / 25.4;
  const reused = shapes.find((shape) => shape.reuse);
  const content = shapes.map(({ path, line: ends, dashed, x, y, scale, color, turned, reuse }) => {
    if (ends) return `q ${pdfColor(color)} RG .25 w ${dashed ? '[2 2] 0 d ' : ''}${ends[0]} ${round(ends[1])} m ${ends[2]} ${round(ends[3])} l S Q\n`;
    const turn = turned ? `-1 0 0 -1 ${turned.map(round).join(' ')} cm ` : '';
    return `q ${pdfColor(color)} rg ${turn}${scale.toFixed(6)} 0 0 ${scale.toFixed(6)} ${round(x)} ${round(y)} cm\n${reuse ? '/Code Do' : pdfPath(path) + 'f'} Q\n`;
  }).join('');
  const size = [PAGE.width * unit, PAGE.height * unit].map(round);
  const stream = (data, entries = '') => `<<${entries}/Length ${data.length}>>\nstream\n${data}\nendstream`;
  const objects = [
    '<</Type/Catalog/Pages 2 0 R/ViewerPreferences<</PrintScaling/None>>>>',
    '<</Type/Pages/Kids[3 0 R]/Count 1>>',
    `<</Type/Page/Parent 2 0 R/MediaBox[0 0 ${size.join(' ')}]/Resources<</XObject<</Code 5 0 R>>>>/Contents 4 0 R>>`,
    stream(`${unit.toFixed(6)} 0 0 -${unit.toFixed(6)} 0 ${size[1]} cm\n${content}`),
    stream(`${pdfPath(reused.path)}f*`, '/Type/XObject/Subtype/Form/BBox[0 0 200 200]'),
  ];
  let file = '%PDF-1.6\n';
  const offsets = objects.map((object, i) => { const offset = file.length; file += `${i + 1} 0 obj\n${object}\nendobj\n`; return offset; });
  const start = file.length;
  file += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<</Size ${objects.length + 1}/Root 1 0 R>>\nstartxref\n${start}\n%%EOF\n`;
  return file; // ASCII only, so characters and bytes are the same.
}
