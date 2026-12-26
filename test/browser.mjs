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
        for (const control of document.querySelectorAll('button, .cx-btn, input:not([type=radio], [type=color]), textarea, summary, fieldset label, .cx-brand')) {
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

/** The reader's own device settings: larger browser text, a touch screen and increased contrast. */
async function checkDeviceSettings(url, ready, prepare = async () => {}) {
  const large = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined, args: ['--no-sandbox', '--blink-settings=defaultFontSize=24'] });
  try {
    const context = await large.newContext({ locale: 'de-DE', viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    const page = await context.newPage();
    page.setDefaultTimeout(5000);
    await page.goto(url);
    await page.locator(ready).first().waitFor();
    await prepare(page);
    const report = await page.evaluate(() => {
      const shown = [...document.querySelectorAll('body *')].filter((el) => el.getBoundingClientRect().width && !el.closest('svg'));
      const size = (el) => parseFloat(getComputedStyle(el).fontSize);
      return {
        body: size(document.body),
        // innerWidth grows with the content on phones, so compare with the screen.
        fits: document.documentElement.scrollWidth <= screen.width,
        // 11px at the usual text size of 16px is 16.5px here.
        small: shown.filter((el) => [...el.childNodes].some((node) => node.nodeType === 3 && node.textContent.trim()) && size(el) < 16.4).map((el) => el.outerHTML.slice(0, 80)),
      };
    });
    assert.deepEqual(report, { body: 22.5, fits: true, small: [] }, 'Text follows the size set in the browser');
  } finally { await large.close(); }
  const context = await browser.newContext({ locale: 'de-DE', viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  await page.goto(url);
  await page.locator(ready).first().waitFor();
  await prepare(page);
  // iPhone browsers zoom into fields whose text is smaller than 16px.
  const fields = await page.evaluate(() => [...document.querySelectorAll('select, textarea, input:not([type=checkbox], [type=radio], [type=range], [type=file], [type=color])')].filter((el) => parseFloat(getComputedStyle(el).fontSize) < 16).map((el) => el.outerHTML.slice(0, 80)));
  assert.deepEqual(fields, [], 'Fields on touch screens use at least 16px');
  for (const colorScheme of ['dark', 'light']) {
    const line = async (contrast) => {
      await page.emulateMedia({ colorScheme, contrast });
      return page.evaluate(() => getComputedStyle(document.querySelector('.cx')).getPropertyValue('--cx-line').trim());
    };
    assert.notEqual(await line('more'), await line('no-preference'), `Increased contrast strengthens lines, ${colorScheme}`);
  }
  await context.close();
}

try {
  const page = await open();
  await page.goto(server.base);
  await page.locator('#qr svg').waitFor();
  await checkLayout(page, 'create');
  await checkDeviceSettings(server.base, '#qr svg');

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

  // Another destination by time. Midnight to midnight applies on every day the test may run.
  await page.goto(editLink);
  await page.route('**/api/check', (route) => route.fulfill({ json: { 'https://example.org/winterkarte': 'missing' } }));
  await page.reload();
  await page.locator('#dead').getByText('gibt es keine Seite mehr').waitFor();
  await page.getByRole('button', { name: 'Zeit hinzufügen' }).click();
  await page.fill('#rule-form [name=target]', 'example.org/mittagskarte');
  await checkLayout(page, 'edit-rule');
  for (const day of await page.locator('#days input').all()) await day.uncheck();
  await page.click('#rule-form [data-kind=primary]');
  await page.getByText('Wähle mindestens einen Tag').waitFor();
  for (const day of await page.locator('#days input').all()) await day.check();
  await page.fill('#rule-form [name=from]', '00:00');
  await page.fill('#rule-form [name=until]', '00:00');
  await page.click('#rule-form [data-kind=primary]');
  await page.locator('#rules .now').waitFor();
  await page.getByRole('button', { name: 'Zeit hinzufügen' }).click();
  await page.locator('#rule-form label').filter({ hasText: 'Zeitraum' }).first().click();
  await page.fill('#rule-form [name=start]', '2031-07-12T20:00');
  await page.fill('#rule-form [name=target]', 'example.org/fotos');
  await page.click('#rule-form [data-kind=primary]');
  await page.locator('#rules li').nth(1).waitFor();
  assert.match(await page.locator('#rules li').first().textContent(), /12\.07\.2031, 20:00[\s\S]*example\.org\/fotos/);
  await checkLayout(page, 'edit-schedule');
  await visitor.goto(link + '?lang=de'); // not counted as a scan
  assert.equal(await visitor.locator('.cx-btn[data-kind=primary]').getAttribute('href'), 'https://example.org/mittagskarte');
  await page.locator('#rules .now').waitFor();
  while (await page.locator('#rules li').count()) {
    const left = await page.locator('#rules li').count();
    await page.locator('#rules li').first().getByRole('button', { name: 'Entfernen' }).click();
    await page.locator('#rules li').nth(left - 1).waitFor({ state: 'detached' });
  }

  // Print templates, read like a phone would read the printed sheet.
  await page.click('#templates');
  await page.fill('#print [name=headline]', 'Unsere Speisekarte');
  await page.fill('#print [name=secondLine]', 'Café Lindenhof');
  for (const [template, name] of [['tent', 'Tischaufsteller'], ['stickers', 'Aufkleber'], ['cards', 'Visitenkarten']]) {
    await page.locator(`#print [value=${template}]`).check();
    const svg = await page.locator('#print-preview').innerHTML();
    await reader.setViewportSize({ width: 840, height: 1188 });
    await reader.setContent(`<body style="margin:0">${svg}`);
    assert.equal(decode(await reader.screenshot({ clip: { tent: { x: 40, y: 400, width: 320, height: 390 }, stickers: { x: 64, y: 54, width: 224, height: 260 }, cards: { x: 270, y: 50, width: 150, height: 210 } }[template] })), link, template);
    const [download] = await Promise.all([page.waitForEvent('download'), page.click('#print [data-kind=primary]')]);
    assert.equal(download.suggestedFilename(), `Speisekarte-Tisch-4-${name}.pdf`);
    assert.match(readFileSync(await download.path(), 'latin1'), /^%PDF-1\.6\n[\s\S]*%%EOF\n$/);
    if (template === 'tent') await checkLayout(page, 'print');
  }
  await page.fill('#print [name=headline]', '東京');
  await page.getByText('東 京').waitFor();
  assert.ok(await page.locator('#print [data-kind=primary]').isDisabled());
  await page.click('#close-print');

  // A page of its own instead of a link.
  await page.goto(server.base);
  await page.locator('#kind label').nth(1).click();
  await checkLayout(page, 'create-page');
  await page.click('#create [data-kind=primary]');
  await page.locator('#error:not(:empty)').waitFor();
  await page.fill('#page-title', 'Café Lindenhof');
  await page.click('#create [data-kind=primary]');
  await page.locator('#page-form').waitFor();
  await page.fill('#page-form [name=text]', 'Schön, dass du da bist.\nWir haben täglich ab 11 Uhr geöffnet.');
  for (const [label, target] of [['Speisekarte', 'example.org/karte'], ['Tisch reservieren', 'example.com/reservieren']]) {
    await page.click('#add-link');
    await page.locator('.link-row').last().locator('input').first().fill(label);
    await page.locator('.link-row').last().locator('input').last().fill(target);
  }
  await page.click('#wifi-part summary');
  await page.fill('[name=wifiName]', 'Lindenhof Gäste');
  await page.fill('[name=wifiPassword]', 'kurz');
  await page.click('#page-form [data-kind=primary]');
  await page.locator('#page-error:not(:empty)').waitFor();
  await page.fill('[name=wifiPassword]', 'apfelkuchen-11');
  await page.click('#contact-part summary');
  await page.fill('[name=contactName]', 'Mara Berg');
  await page.fill('[name=contactPhone]', '030 1234567');
  await page.fill('[name=contactEmail]', 'hallo@example.org');
  await page.click('#page-form [data-kind=primary]');
  await page.locator('#page-note:not(:empty)').waitFor();
  await checkLayout(page, 'edit-page');
  const pageLink = await page.locator('#code-link').inputValue();
  assert.equal(await page.locator('#view-page').getAttribute('href'), pageLink + '?lang=de');
  await visitor.goto(pageLink);
  assert.equal(await visitor.locator('h1').textContent(), 'Café Lindenhof');
  assert.deepEqual(await visitor.locator('.page-links span').allTextContents(), ['example.org', 'example.com']);
  await checkLayout(visitor, 'mini');
  await visitor.locator('.copy').last().click();
  const [contactFile] = await Promise.all([visitor.waitForEvent('download'), visitor.locator('a[href$=".vcf"]').click()]);
  assert.match(readFileSync(await contactFile.path(), 'utf8'), /FN:Mara Berg/);
  await visitor.getByRole('button', { name: 'Seite melden' }).or(visitor.locator('#report')).first().click();
  await visitor.locator('#report-status:not(:empty)').waitFor();
  // Leaving the page for an address is announced and removes it.
  await page.locator('#kind label').first().click();
  await page.locator('#replaces-page').waitFor();
  await page.fill('#target', 'example.org/neu');
  await page.click('#form [data-kind=primary]');
  await page.locator('#replaces-page').waitFor({ state: 'hidden' });
  await page.goto(editLink);
  await page.locator('#editor').waitFor();

  // The language can be changed without losing the edit link.
  await page.reload();
  await page.getByText('Einmal, am ').waitFor();
  await visitor.goto(link);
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

  await page.evaluate((body) => fetch('/api/codes', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }), {
    shape: 'square', color: '#101010', page: { title: 'Sommerfest', text: 'Ein langes Wort: ' + 'x'.repeat(200), links: [{ label: 'Anfahrt', target: 'example.org/anfahrt' }], contact: { name: 'Mara Berg', phone: '030 1234567' } },
  });
  const admin = await open();
  await admin.goto(server.base + '/admin');
  await admin.fill('#password', password);
  await admin.getByRole('button', { name: 'Anmelden' }).click();
  await admin.locator('td[data-status=error]').filter({ hasText: '1' }).first().waitFor();
  await admin.fill('#host-form input', 'betrug.example.net');
  await admin.click('#host-form button');
  await admin.locator('#hosts strong').filter({ hasText: 'betrug.example.net' }).waitFor();
  await admin.getByText('Mini-Seite: Sommerfest').waitFor();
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
  await page.getByRole('heading', { name: 'Gelöscht.' }).waitFor();
  await page.goto(link);
  await page.getByText('Diesen Code gibt es nicht').waitFor();
  await checkLayout(page, 'missing');

  assert.deepEqual(errors, []);
  console.log('Browser test passed');
} finally {
  await browser.close();
  await server.stop();
}
