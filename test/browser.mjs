// Clicks through the pages in Chromium and reads the downloaded codes with a real decoder.
// Needs playwright, jsqr and pngjs (see .github/workflows/test.yml). SCREENSHOT_DIR keeps pictures.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { password, startServer } from './helpers.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const jsQR = require('jsqr');
const { PNG } = require('pngjs');

const server = await startServer();
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
const errors = [];
async function open(options = {}) {
  const context = await browser.newContext({ locale: 'de-DE', colorScheme: 'dark', viewport: { width: 1280, height: 900 }, ...options });
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error' && !/status of 4\d\d/.test(message.text())) errors.push(message.text()); });
  return page;
}
function decode(png) {
  const { data, width, height } = PNG.sync.read(png);
  return jsQR(new Uint8ClampedArray(data), width, height)?.data;
}
/** Every state must fit and stay usable on small and large screens in both themes. */
async function checkLayout(page, state) {
  for (const colorScheme of ['dark', 'light']) {
    await page.emulateMedia({ colorScheme });
    for (const width of [320, 390, 768, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      const problems = await page.evaluate(async () => {
        await document.fonts.ready;
        await Promise.all(document.getAnimations().filter((animation) => animation instanceof CSSTransition).map((animation) => animation.finished.catch(() => {})));
        const found = document.documentElement.scrollWidth > innerWidth ? ['page scrolls sideways'] : [];
        for (const control of document.querySelectorAll('button, .cx-btn, input:not([type=radio], [type=color]), fieldset label, .cx-brand')) {
          const box = control.getBoundingClientRect();
          if (!box.width) continue;
          // The design system allows 32px in table rows on large screens without touch.
          const smallest = innerWidth >= 768 && control.closest('[data-density=compact]') ? 32 : 44;
          if (box.height < smallest - .5 || box.left < 0 || box.right > innerWidth + 1) found.push(`${control.outerHTML.slice(0, 80)} ${Math.round(box.height)}px`);
        }
        return found;
      });
      assert.deepEqual(problems, [], `${state} at ${width}px, ${colorScheme}`);
      if (process.env.SCREENSHOT_DIR && [390, 1280].includes(width)) await page.screenshot({ path: path.join(process.env.SCREENSHOT_DIR, `${state}-${width}-${colorScheme}.png`), fullPage: true });
    }
  }
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.setViewportSize({ width: 1280, height: 900 });
}

try {
  const page = await open();
  await page.goto(server.base);
  await page.locator('#qr svg').waitFor();
  await checkLayout(page, 'create');

  await page.fill('#target', 'javascript:alert(1)');
  await page.click('#create [data-kind=primary]');
  await page.getByText('Nur Webadressen mit http oder https').waitFor();
  await page.fill('#target', 'example.org/speisekarte');
  await page.getByRole('radio', { name: 'Rund', exact: true }).check();
  await page.click('#create [data-kind=primary]');
  await page.locator('#keep').waitFor();
  await page.fill('#name', 'Speisekarte Tisch 4');
  await page.locator('#name').blur();
  await checkLayout(page, 'created');
  assert.ok(!page.url().includes('new=1'));
  const editLink = await page.locator('#keep .edit-link').inputValue();
  const link = await page.locator('#code-link').inputValue();

  const reader = await open({ viewport: { width: 400, height: 400 } });
  for (const shape of ['Eckig', 'Rund', 'Punkte']) {
    for (const color of ['Schwarz', 'Blau', 'Rot']) {
      await page.getByRole('radio', { name: shape, exact: true }).check();
      await page.getByRole('radio', { name: color, exact: true }).check();
      const [download] = await Promise.all([page.waitForEvent('download'), page.click('#png')]);
      assert.equal(download.suggestedFilename(), 'Speisekarte-Tisch-4.png');
      const [svgDownload] = await Promise.all([page.waitForEvent('download'), page.click('#svg')]);
      // At the size of a camera picture, not at print resolution.
      for (const [file, type] of [[download, 'png'], [svgDownload, 'svg+xml']]) {
        await reader.setContent(`<body style="margin:0"><img width="400" src="data:image/${type};base64,${readFileSync(await file.path()).toString('base64')}">`);
        assert.equal(decode(await reader.screenshot()), link, `${shape} ${color} ${type}`);
      }
    }
  }
  await page.locator('input[type=color]').evaluate((input) => { input.value = '#e1ff24'; input.dispatchEvent(new Event('input', { bubbles: true })); });
  await page.getByText('Diese Farbe ist zu hell zum Scannen').waitFor();

  assert.ok(await page.locator('#form [data-kind=primary]').isHidden());
  await page.fill('#target', 'example.org/winterkarte');
  await page.click('#form [data-kind=primary]');
  await page.getByText('Der gedruckte Code führt ab jetzt hierhin.').waitFor();

  // Someone else scans the printed code.
  const visitor = await open({ colorScheme: 'light', viewport: { width: 390, height: 844 } });
  await visitor.goto(link);
  assert.equal(await visitor.locator('h1').textContent(), 'Dieser Code führt zu example.org');
  assert.equal(await visitor.locator('.cx-btn[data-kind=primary]').getAttribute('href'), 'https://example.org/winterkarte');
  await checkLayout(visitor, 'notice');
  await visitor.getByRole('button', { name: 'Code melden' }).click();
  await visitor.getByText('Danke, die Meldung ist da.').waitFor();

  // The language can be changed without losing the edit link.
  await page.reload();
  await page.getByText('Einmal, am ').waitFor();
  await visitor.reload();
  await page.reload();
  await page.getByText('2-mal, davon 2 in den letzten 30 Tagen.').waitFor();
  assert.ok(await page.getByRole('radio', { name: 'Rot', exact: true }).isChecked(), 'the appearance saves itself');
  assert.equal(await page.locator('#name').inputValue(), 'Speisekarte Tisch 4');
  await page.locator('.languages a[hreflang=en]').click();
  await page.getByRole('button', { name: 'Pause code' }).click();
  await page.getByText('Paused. Scanning it leads nowhere for now.').waitFor();
  await page.getByRole('button', { name: 'Switch code back on' }).click();

  await page.goto(server.base);
  await page.getByText('Von diesem Gerät').waitFor();
  await checkLayout(page, 'saved');

  const admin = await open();
  await admin.goto(server.base + '/admin');
  await admin.fill('#password', password);
  await admin.getByRole('button', { name: 'Anmelden' }).click();
  await admin.locator('td[data-status=error]').filter({ hasText: '1' }).waitFor();
  await admin.fill('#host-form input', 'betrug.example.net');
  await admin.click('#host-form button');
  await admin.locator('#hosts strong').filter({ hasText: 'betrug.example.net' }).waitFor();
  await checkLayout(admin, 'admin');
  await admin.goto(server.base);
  await admin.fill('#target', 'example.org/visitenkarte');
  await admin.click('#create [data-kind=primary]');
  await admin.waitForURL(/\/edit#~/);
  await admin.locator('#editor').waitFor();
  assert.ok(await admin.locator('#edit-link-row').isHidden());
  await admin.fill('#target', 'example.org/kontakt');
  await admin.click('#form [data-kind=primary]');
  await admin.getByText('Der gedruckte Code führt ab jetzt hierhin.').waitFor();

  await page.goto(editLink);
  await page.getByRole('button', { name: 'Code löschen' }).first().click();
  await page.locator('#confirm [data-kind=danger]').click();
  await page.getByText('Gelöscht.').waitFor();
  await page.goto(link);
  await page.getByText('Diesen Code gibt es nicht').waitFor();
  await checkLayout(page, 'missing');

  assert.deepEqual(errors, []);
  console.log('Browser test passed');
} finally {
  await browser.close();
  await server.stop();
}
