// Sonderfälle im Browser: alles abräumen, ungültiger Tipp, Netzausfall, zweites Fenster,
// 6 Spieler auf verschiedenen Bildschirmgrößen. Braucht Playwright wie two-players.mjs.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import net from 'node:net';
import { fileURLToPath } from 'node:url';
import { createGameServer } from '../server/index.js';

const { chromium } = createRequire(import.meta.url)('playwright');
const SHOTS = fileURLToPath(new URL('./screenshots/', import.meta.url));
mkdirSync(SHOTS, { recursive: true });

// Deck, das sich in einer einzigen Serie von rechts unten nach oben abräumen lässt.
const deck = () => [...Array.from({ length: 28 }, (_, i) => 28 - i), 0, ...Array.from({ length: 23 }, (_, i) => 29 + i)];
const server = createGameServer({ deck, timing: { countdown: 300 } });
const port = await server.listen(0, '127.0.0.1');
const base = `http://127.0.0.1:${port}`;

// Leitung, die sich kappen lässt (Playwrights setOffline lässt offene WebSockets am Leben).
const cable = { cut: false, sockets: new Set() };
const proxy = net.createServer((socket) => {
  if (cable.cut) return socket.destroy();
  const up = net.connect(port, '127.0.0.1');
  for (const s of [socket, up]) {
    cable.sockets.add(s);
    s.on('error', () => {}).on('close', () => { cable.sockets.delete(s); socket.destroy(); up.destroy(); });
  }
  socket.pipe(up).pipe(socket);
});
await new Promise((resolve) => proxy.listen(0, '127.0.0.1', resolve));
const cableBase = `http://127.0.0.1:${proxy.address().port}`;

const browser = await chromium.launch();
const problems = [];
const log = (text) => console.log(`✔ ${text}`);

async function open(name, viewport, path = '/', context, origin = base) {
  context ??= await browser.newContext({ viewport, hasTouch: viewport.width < 1000, locale: 'de-DE' });
  const page = await context.newPage();
  page.setDefaultTimeout(9000);
  page.on('pageerror', (e) => problems.push(`${name}: ${e.message}`));
  await page.goto(origin + path);
  return page;
}
async function enter(name, viewport, path, origin) {
  const page = await open(name, viewport, path, undefined, origin);
  await page.fill('#name', name);
  await page.click('#btn-create');
  await page.waitForSelector('#lobby', { state: 'visible' });
  return page;
}
const tapAt = async (page, i) => {
  const box = await page.locator(`#field .card[data-i="${i}"]`).boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height - 4);
};
const ready = (page) => page.waitForFunction(() => document.querySelectorAll('#field:not(.empty) .card.up').length === 10);

async function specials() {
  const size = { width: 390, height: 750 };
  const a = await enter('Anna', size, '/', cableBase);
  const path = new URL(a.url()).pathname;
  const b = await enter('Ben', { width: 1100, height: 760 }, path);
  await a.click('#btn-start');
  await Promise.all([ready(a), ready(b)]);
  await a.waitForTimeout(900);

  await tapAt(a, 18);
  await a.waitForSelector('.card.nope[data-i="18"]');
  assert.equal(await a.locator('#field .card.gone').count(), 0);
  log('Unpassende Karte wackelt und bleibt liegen');

  await b.keyboard.press('Space');
  await b.waitForFunction(() => document.querySelector('#stock .count').textContent === '22');
  log('Leertaste zieht am PC');

  await tapAt(a, 27);
  await a.waitForSelector('.card.gone[data-i="27"]', { state: 'attached' });
  cable.cut = true;
  cable.sockets.forEach((s) => s.destroy());
  await a.waitForSelector('#banner', { state: 'visible' });
  await b.waitForSelector('#players li:nth-child(2).away');
  cable.cut = false;
  await a.waitForSelector('#banner', { state: 'hidden' });
  assert.equal(await a.locator('#field .card.gone').count(), 1);
  await b.waitForSelector('#players li:nth-child(2):not(.away)');
  log('Netzausfall: Hinweis erscheint, danach geht es am selben Brett weiter');

  // Gleiches Gerät, zweiter Tab: Platz wird angeboten, das alte Fenster weiß Bescheid.
  const a2 = await open('Anna2', size, path, a.context(), cableBase);
  await a2.click('#btn-seat');
  await a.waitForSelector('#replaced[open]');
  await a2.waitForSelector('#field .card.up');
  await a.click('#btn-takeover');
  await a2.waitForSelector('#replaced[open]');
  log('Zweites Fenster übernimmt den Platz und gibt ihn wieder ab');

  for (let i = 26; i >= 0; i--) {
    await a.waitForSelector(`.card.up[data-i="${i}"]`);
    await tapAt(a, i);
    if (i === 0) {
      await a.waitForTimeout(550);
      await a.screenshot({ path: `${SHOTS}alles-abgeraeumt.png` });
    }
  }
  await a.waitForFunction(() => document.querySelector('#players .me .score').textContent === '51.200');
  assert.match(await a.textContent('#note'), /abgeräumt/);
  log('Alle Türme in einer Serie: 40.600 + 6.000 + 4.600 = 51.200 Punkte');
}

async function sizes() {
  const views = [
    ['handy-klein', { width: 320, height: 568 }], ['handy', { width: 390, height: 664 }],
    ['handy-quer', { width: 740, height: 340 }], ['tablet', { width: 820, height: 1100 }],
    ['tablet-quer', { width: 1080, height: 750 }], ['pc', { width: 1680, height: 950 }],
  ];
  const first = await enter('Maximiliane Berg', views[0][1]);
  const path = new URL(first.url()).pathname;
  const names = ['Ben', 'Çiğdem', 'Friedrich-Wilh.', 'Eva', 'Jo'];
  const pages = [first, ...await Promise.all(names.map((n, i) => enter(n, views[i + 1][1], path)))];
  await first.waitForSelector('#lobby-players li:nth-child(6)');
  await first.screenshot({ path: `${SHOTS}lobby-6-klein.png`, fullPage: true });
  await first.click('#btn-start');
  await Promise.all(pages.map(ready));
  await first.waitForTimeout(900);
  await Promise.all(pages.map(async (page, i) => {
    for (const card of [27, 26, 25, 24].slice(0, i % 5)) await tapAt(page, card);
  }));
  await first.waitForTimeout(900);
  await Promise.all(pages.map(async (page, i) => {
    const [name, size] = views[i];
    await page.screenshot({ path: `${SHOTS}6er-${name}.png` });
    const layout = await page.evaluate(() => {
      const box = (el) => el.getBoundingClientRect().toJSON();
      return {
        cards: [...document.querySelectorAll('#field .card')].map(box),
        hand: box(document.querySelector('#stock')),
        waste: box(document.querySelector('#waste')),
        chips: [...document.querySelectorAll('.chip')].map(box),
        spill: [...document.querySelectorAll('.chip, .chip .info, .meter')].filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent),
        overflow: document.documentElement.scrollWidth - innerWidth,
      };
    });
    const inside = (r) => r.left >= -1 && r.right <= size.width + 1 && r.top >= -1 && r.bottom <= size.height + 1;
    assert.ok([...layout.cards, layout.hand, layout.waste, ...layout.chips].every(inside), `${name}: etwas ragt hinaus`);
    assert.deepEqual(layout.spill, [], `${name}: Text läuft über`);
    assert.ok(layout.overflow <= 0, `${name}: waagerechtes Scrollen`);
    const hit = (r, q) => r.left < q.right && q.left < r.right && r.top < q.bottom && q.top < r.bottom;
    assert.ok(!layout.cards.some((c) => hit(c, layout.hand) || hit(c, layout.waste)), `${name}: Brett überdeckt Hand`);
    log(`${name} ${size.width}×${size.height}: Karte ${layout.cards[0].width.toFixed(0)}×${layout.cards[0].height.toFixed(0)} px`);
  }));
}

const results = await Promise.allSettled([specials(), sizes()]);
await browser.close();
await server.close();
proxy.close();
for (const r of results) if (r.status === 'rejected') { console.error('✖', r.reason); process.exitCode = 1; }
if (problems.length) { console.error('✖ Fehler im Browser:', problems); process.exitCode = 1; }
