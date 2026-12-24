import assert from 'node:assert/strict';
import test from 'node:test';
import { codeWidth, drawTemplate, pdfPath, TEMPLATES, toPdf, toSvg, unprintable } from '../public/print.mjs';

const link = 'https://qr.example.com/abc2345';
const content = { link, shape: 'dots', color: '#1d4ed8', headline: 'Scan mich', secondLine: '', fold: 'Falten' };

test('every template is a complete file of its own', () => {
  for (const name of Object.keys(TEMPLATES)) {
    const file = toPdf(drawTemplate(name, content));
    assert.ok(/^[\x00-\x7f]*$/.test(file), 'only then characters and bytes are the same');
    const start = Number(/startxref\n(\d+)\n%%EOF\n$/.exec(file)[1]);
    assert.ok(file.startsWith('xref', start));
    for (const [i, [, offset]] of [...file.slice(start).matchAll(/^(\d{10}) 00000 n $/gm)].entries()) assert.ok(file.startsWith(`${i + 1} 0 obj`, Number(offset)));
    for (const [, length, data] of file.matchAll(/\/Length (\d+)>>\nstream\n([\s\S]*?)\nendstream/g)) assert.equal(data.length, Number(length));
    assert.ok(!/NaN|undefined|Infinity/.test(file + toSvg(drawTemplate(name, content))));
    assert.ok(codeWidth(name, link) >= 20, 'smaller codes are hard to scan');
  }
});

test('long and empty texts stay inside the page', () => {
  for (const name of Object.keys(TEMPLATES)) {
    const longest = drawTemplate(name, { ...content, headline: 'W'.repeat(60), secondLine: 'Wort '.repeat(18) });
    assert.ok(longest.every(({ x = 0, y = 0 }) => x >= 0 && x <= 210 && y >= 0 && y <= 297));
    assert.ok(drawTemplate(name, { ...content, headline: '' }).some((shape) => shape.reuse));
  }
});

test('names characters that have no printable shape', () => {
  assert.deepEqual(unprintable('Größe: Łódź, 5 € – „Café“'), []);
  assert.deepEqual(unprintable('東京 東 😀'), ['東', '京', '😀']);
  assert.deepEqual(unprintable('constructor'), []);
});

test('curves are converted for PDF', () => {
  assert.equal(pdfPath('M0 0L1 2Q4 2 4 5C1 1 2 2 3 3z'), '0 0 m\n1 2 l\n3 2 4 3 4 5 c\n1 1 2 2 3 3 c\nh\n');
  // Half a circle to the right becomes two quarter circles.
  assert.equal(pdfPath('M0 0a1 1 0 0 1 2 0'), '0 0 m\n0 -0.552 0.448 -1 1 -1 c\n1.552 -1 2 -0.552 2 0 c\n');
});
