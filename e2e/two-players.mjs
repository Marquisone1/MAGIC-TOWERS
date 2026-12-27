// Spielt eine ganze Partie mit zwei echten Browserfenstern (Handy und PC).
// Braucht Playwright mit Chromium: npm i --no-save playwright && npx playwright install chromium
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createGameServer } from '../server/index.js';

const { chromium, devices } = createRequire(import.meta.url)('playwright');
const SHOTS = fileURLToPath(new URL('./screenshots/', import.meta.url));
mkdirSync(SHOTS, { recursive: true });

const server = createGameServer({ timing: { countdown: 1200 } });
const port = await server.listen(0, '127.0.0.1');
const base = `http://127.0.0.1:${port}`;
const browser = await chromium.launch();
const problems = [];

async function player(name, options) {
  const context = await browser.newContext({ locale: 'de-DE', ...options });
  const page = await context.newPage();
  page.frames_ = [];
  page.on('websocket', (ws) => ws.on('framereceived', (f) => page.frames_.push(JSON.parse(f.payload))));
  page.on('pageerror', (e) => problems.push(`${name}: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/WebSocket|ERR_INTERNET/.test(m.text())) problems.push(`${name}: ${m.text()}`); });
  return { name, context, page };
}
const shot = ({ page, name }, label) => page.screenshot({ path: `${SHOTS}${label}-${name}.png` });
const log = (text) => console.log(`✔ ${text}`);

const ORDER = ['Ass', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'Bube', 'Dame', 'König'];

/** Ein Zug über die Oberfläche: passende Karte antippen, sonst ziehen. */
async function move({ page }) {
  const target = await page.evaluate((order) => {
    const rank = (label) => order.indexOf(label.split(' ').at(-1));
    const waste = rank(document.querySelector('#waste').getAttribute('aria-label'));
    const cards = [...document.querySelectorAll('#field .card.up:not(.gone)')];
    const hit = cards.find((c) => [1, 12].includes(Math.abs(rank(c.getAttribute('aria-label')) - waste)));
    const el = hit ?? document.querySelector('#stock:not(:disabled)');
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2, draw: !hit };
  }, ORDER);
  if (!target) return false;
  await page.mouse.click(target.x, target.y);
  await page.waitForTimeout(target.draw ? 230 : 40);
  return true;
}
const phase = ({ page }) => page.frames_.findLast((f) => f.t === 'room')?.phase;
async function playOut(p) {
  while (phase(p) === 'playing' && (await move(p)));
}

try {
  const anna = await player('Anna', { ...devices['iPhone 13'], defaultBrowserType: undefined });
  const ben = await player('Ben', { viewport: { width: 1280, height: 800 } });

  await anna.page.goto(base);
  await anna.page.waitForSelector('#home', { state: 'visible' });
  await shot(anna, '1-start');
  await anna.page.fill('#name', 'Anna');
  await anna.page.click('#btn-create');
  await anna.page.waitForSelector('#lobby', { state: 'visible' });
  const link = anna.page.url();
  assert.match(link, /\/r\/\d{4}$/);
  log(`Raum erstellt: ${link}`);

  await ben.page.goto(link);
  await ben.page.fill('#name', 'Ben');
  await shot(ben, '1-einladung');
  await ben.page.click('#btn-create');
  await ben.page.waitForSelector('#lobby', { state: 'visible' });
  await anna.page.waitForSelector('#lobby-players li:nth-child(2)');
  await shot(anna, '2-lobby');
  await shot(ben, '2-lobby');
  log('Ben ist über den Link beigetreten');

  await anna.page.click('#btn-start');
  await anna.page.waitForTimeout(250);
  await shot(anna, '3-countdown');
  const cardsOf = (p) => p.page.$$eval('#field .card', (els) => els.map((e) => e.getAttribute('aria-label')));
  await Promise.all([anna, ben].map((p) => p.page.waitForFunction(() =>
    document.querySelectorAll('#field:not(.empty) .card.up').length === 10)));
  await anna.page.waitForTimeout(900);
  assert.deepEqual(await cardsOf(anna), await cardsOf(ben));
  assert.equal((await cardsOf(anna)).filter((c) => c === 'Verdeckte Karte').length, 18);
  for (const p of [anna, ben]) {
    const boards = p.page.frames_.filter((f) => f.t === 'board');
    assert.equal(boards.length, 1);
    assert.equal(boards[0].cards.filter((c) => c >= 0).length, 10);
  }
  await shot(anna, '4-spielbeginn');
  await shot(ben, '4-spielbeginn');
  log('Gleiche Karten auf beiden Brettern, nichts Verdecktes übertragen');

  for (let i = 0; i < 14; i++) await move(anna);
  await ben.page.waitForFunction((score) =>
    document.querySelector('#players li:nth-child(2) .score').textContent === score,
  await anna.page.textContent('#players li:nth-child(1) .score'));
  await shot(anna, '5-mittendrin');
  await shot(ben, '5-mittendrin');
  log('Ben sieht Annas Punkte live');

  const before = await cardsOf(anna);
  await anna.page.close(); // Browser zu
  await ben.page.waitForSelector('#players li:nth-child(2).away');
  anna.page = await anna.context.newPage();
  anna.page.frames_ = [];
  anna.page.on('websocket', (ws) => ws.on('framereceived', (f) => anna.page.frames_.push(JSON.parse(f.payload))));
  anna.page.on('pageerror', (e) => problems.push(`Anna: ${e.message}`));
  await anna.page.goto(link);
  await anna.page.waitForSelector('#field:not(.empty) .card.up');
  assert.deepEqual(await cardsOf(anna), before);
  await ben.page.waitForSelector('#players li:nth-child(2):not(.away)');
  log('Anna hat den Browser geschlossen und ist über den Link auf dasselbe Brett zurückgekehrt');

  for (let round = 1; round <= 3; round++) {
    if (round > 1) {
      await Promise.all([anna, ben].map((p) => p.page.click('#btn-ready')));
      await Promise.all([anna, ben].map((p) => p.page.waitForFunction((r) =>
        document.querySelector('#round-label').textContent === `Runde ${r} von 3`
        && document.querySelector('#countdown').hidden
        && document.querySelectorAll('#field:not(.empty) .card.up').length === 10, round)));
      await anna.page.waitForTimeout(400);
    }
    await Promise.all([playOut(anna), playOut(ben)]);
    await Promise.all([anna, ben].map((p) => p.page.waitForSelector('#results', { state: 'visible' })));
    await anna.page.waitForTimeout(500);
    if (round === 1) await shot(anna, '7-zwischenstand');
    log(`Runde ${round} zu Ende: ${(await anna.page.$$eval('#results tbody tr', (r) => r.map((x) => x.innerText.replace(/\s+/g, ' ')))).join(' | ')}`);
  }
  await anna.page.waitForTimeout(500);
  await shot(anna, '8-rangliste');
  await shot(ben, '8-rangliste');
  assert.equal(await anna.page.textContent('#btn-ready'), 'Nochmal spielen');

  await Promise.all([anna, ben].map((p) => p.page.click('#btn-ready')));
  await ben.page.waitForFunction(() => document.querySelector('#round-label').textContent === 'Runde 1 von 3');
  assert.equal(await ben.page.textContent('#players li:nth-child(1) .score'), '0');
  log('„Nochmal spielen“ startet eine neue Partie bei 0 Punkten');

  assert.deepEqual(problems, []);
  console.log('\nAlles bestanden. Bilder: e2e/screenshots/');
} catch (error) {
  console.error('✖', error, problems);
  process.exitCode = 1;
} finally {
  await browser.close();
  await server.close();
}
