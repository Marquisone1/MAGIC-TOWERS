// Sonderfälle im Browser: alles abräumen, ungültiger Tipp, Netzausfall, zweites Fenster,
// 6 Spieler auf verschiedenen Bildschirmgrößen. Braucht Playwright wie two-players.mjs.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import net from 'node:net';
import { fileURLToPath } from 'node:url';
import { createGameServer } from '../server/index.js';
import { CASTLE_NAMES } from '../server/room.js';
import { assertChart, readChart, tableScores } from './chart-check.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');
const SHOTS = fileURLToPath(new URL('./screenshots/', import.meta.url));
mkdirSync(SHOTS, { recursive: true });

// Deck, das sich in einer einzigen Serie von rechts unten nach oben abräumen lässt.
const deck = () => [...Array.from({ length: 28 }, (_, i) => 28 - i), 0, ...Array.from({ length: 23 }, (_, i) => 29 + i)];
// Großzügiges Tempo-Fenster, damit die Punkte auch auf langsamen Rechnern feststehen.
const server = createGameServer({ deck, timing: { countdown: 300, tempo: 60_000 } });
const port = await server.listen(0, '127.0.0.1');
// Zweiter Server mit kurzen Runden, damit auch zu sechst ein Rundenende zu sehen ist.
const quick = createGameServer({ deck, timing: { countdown: 300, round: 11_000 } });
const quickBase = `http://127.0.0.1:${await quick.listen(0, '127.0.0.1')}`;
const base = `http://127.0.0.1:${port}`;
// Dritter Server für den Totenkopf: Ende der Runde nach wenigen Sekunden.
const skullServer = createGameServer({ deck, timing: { countdown: 1200, round: 9000 } });
const skullBase = `http://127.0.0.1:${await skullServer.listen(0, '127.0.0.1')}`;

// Vierter Server: Die Runde beginnt kurz vor dem Endspurt.
const moodServer = createGameServer({ deck, timing: { countdown: 300, round: 19_000, tempo: 60_000 } });
const moodBase = `http://127.0.0.1:${await moodServer.listen(0, '127.0.0.1')}`;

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

async function open(name, viewport, path = '/', context, origin = base, options = {}) {
  context ??= await browser.newContext({ viewport, hasTouch: viewport.width < 1000, locale: 'de-DE', ...options });
  const page = await context.newPage();
  page.setDefaultTimeout(9000);
  page.on('pageerror', (e) => problems.push(`${name}: ${e.message}`));
  await page.goto(origin + path);
  return page;
}
async function enter(name, viewport, path, origin, options) {
  const page = await open(name, viewport, path, undefined, origin, options);
  await page.fill('#name', name);
  await page.click('#btn-create');
  await page.waitForSelector('#lobby', { state: 'visible' });
  return page;
}
const tapAt = async (page, i) => {
  const box = await page.locator(`#field .card[data-i="${i}"]`).boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height - 4);
};
// Alle zehn offenen Karten sind da und das Austeilen ist fertig geflogen.
const ready = (page) => page.waitForFunction(() => document.querySelectorAll('#field:not(.empty) .card.up').length === 10
  && [...document.querySelectorAll('#field .card')].every((card) => !card.getAnimations().length));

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
  await b.waitForFunction(() => document.querySelector('#stock .count').textContent === '11');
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
    // Je drei Karten in Serie springt eine Kette auf, bis drei Ablagen offen sind.
    const piles = Math.min(3, 1 + Math.floor((28 - i) / 3));
    await a.waitForFunction((n) => document.querySelectorAll('#waste .open').length === n
      && document.querySelector('#waste').getAttribute('aria-label').split(', ').length === n, piles);
    if (i === 0) {
      await a.waitForTimeout(550);
      await a.screenshot({ path: `${SHOTS}alles-abgeraeumt.png` });
    }
  }
  await a.waitForFunction(() => document.querySelector('#players .me .score').textContent === '131.100');
  assert.match(await a.textContent('#note'), /abgeräumt/);
  log('Zusatzkarten: nach 3 und 6 Karten in Serie geht je eine Ablage auf');
  log('Alle Türme in einer Serie: 119.100 mit Tempo + 6.000 + 12 × 500 = 131.100 Punkte');
}

async function sizes() {
  const views = [
    ['handy-klein', { width: 320, height: 568 }], ['handy', { width: 390, height: 664 }],
    ['handy-quer', { width: 740, height: 340 }], ['tablet', { width: 820, height: 1100 }],
    ['tablet-quer', { width: 1080, height: 750 }], ['pc', { width: 1680, height: 950 }],
  ];
  const first = await enter('Maximiliane Berg', views[0][1], '/', quickBase);
  const path = new URL(first.url()).pathname;
  const names = ['Ben', 'Çiğdem', 'Friedrich-Wilh.', 'Eva', 'Jo'];
  const pages = [first, ...await Promise.all(names.map((n, i) => enter(n, views[i + 1][1], path, quickBase, { reducedMotion: n === 'Jo' ? 'reduce' : null })))];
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
        piles: [...document.querySelectorAll('#waste .pile')].map(box),
        endless: document.getAnimations().filter((a) => a.effect.getTiming().iterations === Infinity).length,
        chips: [...document.querySelectorAll('.chip')].map(box),
        spill: [...document.querySelectorAll('.chip, .chip .info, .meter')].filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent),
        overflow: document.documentElement.scrollWidth - innerWidth,
      };
    });
    const inside = (r) => r.left >= -1 && r.right <= size.width + 1 && r.top >= -1 && r.bottom <= size.height + 1;
    assert.ok([...layout.cards, layout.hand, layout.waste, ...layout.piles, ...layout.chips].every(inside), `${name}: etwas ragt hinaus`);
    assert.equal(layout.piles.length, 3);
    assert.equal(layout.endless > 0, names[i - 1] !== 'Jo', `${name}: Hintergrund bewegt sich nur, wenn erwünscht`);
    assert.deepEqual(layout.spill, [], `${name}: Text läuft über`);
    assert.ok(layout.overflow <= 0, `${name}: waagerechtes Scrollen`);
    const hit = (r, q) => r.left < q.right && q.left < r.right && r.top < q.bottom && q.top < r.bottom;
    assert.ok(!layout.cards.some((c) => hit(c, layout.hand) || hit(c, layout.waste)), `${name}: Brett überdeckt Hand`);
    log(`${name} ${size.width}×${size.height}: Karte ${layout.cards[0].width.toFixed(0)}×${layout.cards[0].height.toFixed(0)} px`);
  }));

  // Rundenende durch Zeitablauf
  await Promise.all(pages.map(async (page, i) => {
    const [name] = views[i];
    await page.waitForSelector('#results', { state: 'visible', timeout: 20_000 });
    // Wer wenig Bewegung wünscht, sieht sofort das fertige Bild.
    assert.equal(await page.getAttribute('.chart', 'data-state'), names[i - 1] === 'Jo' ? 'done' : 'running');
    await page.waitForSelector('.chart[data-state="done"]');
    await page.screenshot({ path: `${SHOTS}6er-verlauf-${name}.png` });
    assertChart(await readChart(page), await tableScores(page, 3), name);
  }));
  log('Punkteverlauf zu sechst: auf allen Größen lesbar, bei „weniger Bewegung“ sofort fertig');

  // Mitten in der Pause neu geladen: Blatt und fertiges Bild sind gleich wieder da.
  await first.reload();
  await first.waitForSelector('.chart[data-state="done"]', { timeout: 2000 });
  assertChart(await readChart(first), await tableScores(first, 3), 'nach dem Neuladen');
  await first.setViewportSize({ width: 568, height: 320 });
  await first.waitForTimeout(200);
  assertChart(await readChart(first), await tableScores(first, 3), 'nach dem Drehen');
  await first.click('#btn-ready');
  await first.waitForSelector('#results tbody tr.me.ready');
  log('Neuladen in der Pause und Drehen des Handys: Blatt bleibt vollständig');
}

/** Ergebnisblatt mit erfundenen Zahlen: Gleichstand, 0 Punkte, breite Namen, hohe Punkte, 2 und 6 Spieler. */
async function sheets() {
  const names = ['WWWWWWWWWWWWWWWW', 'Maximiliane Berg', 'gjpqy ÄÖÜ Çğ', '<b>Eva</b>', 'Friedrich-Wilh.', 'Jo'];
  const run = (n, last) => Array.from({ length: n }, (_, i) => [Math.round((last * (i + 1)) / n), (i + 1) ** 2 * 100, i === n - 1 ? 2 : i % 9 === 8 ? 1 : 0]);
  const cases = {
    Gleichstand: () => run(12, 61_000),
    'Null Punkte': () => [],
    'Alles abgeräumt': (i) => run(23 - i * 3, 178_000 - i * 9000),
    'Schnelle Runde': (i) => run(5 + i, 4000 + i * 300),
  };
  const views = [[320, 568], [390, 760], [740, 340], [820, 1100], [1440, 860]];
  await Promise.all(views.map(async ([width, height]) => {
    const context = await browser.newContext({ viewport: { width, height }, locale: 'de-DE' });
    const page = await context.newPage();
    page.on('pageerror', (e) => problems.push(`${width}×${height}: ${e.message}`));
    page.on('console', (m) => m.type() === 'error' && problems.push(`${width}×${height}: ${m.text()}`));
    const ws = await new Promise((resolve) => {
      page.routeWebSocket(/.*/, resolve).then(() => page.goto(`${base}/r/1234`));
    });
    const say = (message) => ws.send(JSON.stringify(message));
    say({ t: 'joined', code: '1234', token: 'x', you: 'p1' });
    for (const [what, points] of Object.entries(cases)) {
      for (const count of [2, 6]) {
        for (const final of [false, true]) {
          const where = `${what}, ${count} Spieler, ${final ? 'Rangliste' : 'Runde'}, ${width}×${height}`;
          const players = names.slice(0, count).map((name, i) => ({ id: `p${i}`, name, points: points(i) }));
          const ranking = players.map(({ id, name, points: p }) => {
            const score = p.at(-1)?.[1] ?? 0;
            const rounds = Array(final ? 10 : 9).fill(score);
            return { id, name, place: 1, rounds, total: score * rounds.length, cleared: false };
          }).sort((a, b) => b.total - a.total);
          const room = {
            t: 'room', code: '1234', round: final ? 10 : 9, rounds: 10, duration: 120_000, roundTime: 120_000, roundTimes: [60_000, 75_000, 90_000, 105_000, 120_000], nextRounds: 10, roundCounts: [5, 10], hostId: 'p0', minPlayers: 2, maxPlayers: 6,
            players: players.map(({ id, name }) => ({ id, name, connected: true, ready: false, score: 0, roundScore: 0, streak: 0, cardsLeft: 9, stockLeft: 0, towers: [false, false, false], finished: 'stuck' })),
          };
          const awards = [{ kind: 'streak', ids: players.slice(1).map(({ id }) => id), value: 28 }, { kind: 'tower', ids: ['p0'], value: 59_600 },
            { kind: 'comeback', ids: ['p1'], from: 6, to: 1 }, count === 6 ? { kind: 'missed', ids: ['p1'], value: 128_400 } : { kind: 'close', ids: ['p1'], value: 10 }, { kind: 'calm', ids: ['p0'], value: 12_345 }];
          say({ ...room, phase: 'playing', remaining: 1000, ranking: null, timeline: null });
          await page.waitForSelector('#results', { state: 'hidden' });
          say({ ...room, phase: final ? 'gameEnd' : 'roundEnd', remaining: final ? null : 25_000, ranking, awards: final ? awards : null, timeline: { duration: 180_000, elapsed: 180_000, players } });
          await page.waitForSelector('.chart[data-state]');
          await page.click('.chart');
          const view = await readChart(page);
          assertChart(view, await tableScores(page, final ? 4 : 3), where);
          assert.equal(view.signs, final ? 0 : players.flatMap((p) => p.points).filter(([, , mark]) => mark).length, `${where}: Türme und Sterne`);
          assert.equal(await page.locator('#results b:text-is("Eva")').count(), 0, 'Namen sind nur Text');
          await page.locator('#btn-ready').scrollIntoViewIfNeeded();
          const button = await page.locator('#btn-ready').boundingBox();
          assert.ok(button.y >= 0 && button.y + button.height <= height + 1, `${where}: Knopf nicht erreichbar`);
          if (what === 'Alles abgeräumt' && count === 6) await page.screenshot({ path: `${SHOTS}blatt-${final ? 'rangliste' : 'runde'}-${width}.png` });
        }
      }
    }
    await context.close();
  }));
  log('Ergebnisblatt mit Gleichstand, 0 Punkten und langen Namen: keine Beschriftung überdeckt eine andere');
}

/** Kleinigkeiten, die beim Fehlersuchen aufgefallen sind und nicht wiederkommen sollen. */
async function regressions() {
  const small = { width: 320, height: 568 };
  const reader = await open('Leser', { width: 390, height: 664 });
  await reader.click('text=Spielregeln');
  assert.equal(await reader.evaluate(() => document.querySelector('#rules').scrollTop), 0, 'Regeln beginnen oben');

  const a = await enter('Anna', small, '/', quickBase);
  const code = new URL(a.url()).pathname.slice(-4);
  const b = await enter('Ben', { width: 740, height: 340 }, `/r/${code}`, quickBase);
  const room = quick.rooms.get(code);
  await a.click('#btn-start');
  await Promise.all([ready(a), ready(b)]);
  room.players.forEach((p) => { p.total = 212_400; });
  room.broadcast();
  await a.waitForFunction(() => document.querySelector('.chip .score').textContent === '212.400');
  for (const page of [a, b]) {
    assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('.chip')].filter((chip) => {
      const range = document.createRange();
      return [...chip.querySelectorAll('.score, .streak, .left')].some((el) => {
        range.selectNodeContents(el);
        return range.getBoundingClientRect().right > chip.getBoundingClientRect().right + 1;
      });
    }).map((chip) => chip.textContent)), [], 'Zu zweit: hoher Punktestand läuft über');
  }
  const ids = await a.evaluate(async () => {
    const { faceHtml } = await import('/js/graphics.js');
    return [0, 0, 13].flatMap((card) => [...faceHtml(card).matchAll(/id="([^"]+)"/g)].map((m) => m[1]));
  });
  assert.equal(new Set(ids).size, ids.length, 'jedes Ass braucht eine eigene Kennung');

  // Runde endet, während die Regeln offen sind und jemand weiter auf die Leertaste hämmert.
  await a.click('#btn-menu');
  await a.click('#menu [data-open="rules"]');
  await a.waitForSelector('#results', { state: 'visible', timeout: 15_000 });
  assert.equal(await a.locator('dialog[open]').count(), 0, 'Dialoge schließen vor dem Ergebnis');
  for (let i = 0; i < 6; i++) await b.keyboard.press('Space');
  assert.deepEqual(room.players.map((p) => p.ready), [false, false], 'niemand ist aus Versehen weiter');
  assert.equal(await a.evaluate(() => document.querySelector('#game').inert), true, 'Spiel dahinter ist gesperrt');
  await a.click('#btn-ready');
  await a.waitForFunction(() => document.querySelector('#btn-ready').disabled);

  // Verlassen wirkt sofort und gibt das Spiel dahinter wieder frei.
  await b.click('#btn-ready');
  await a.waitForSelector('#results', { state: 'hidden' });
  await a.click('#btn-menu');
  await a.click('[data-leave]:visible');
  await a.waitForSelector('#home', { state: 'visible' });
  await b.waitForSelector('#players li:nth-child(2).away');
  log('Regeln oben, hohe Punktestände, kein versehentliches „Weiter“, Verlassen wirkt sofort');
}

/** Allein gegen Bots: Lobby, Mitspielen, Ergebnisblatt. */
async function bots() {
  const a = await enter('Anna', { width: 360, height: 640 }, '/', quickBase);
  assert.equal(await a.isDisabled('#btn-start'), true);
  for (const level of ['leicht', 'mittel', 'schwer']) await a.click(`[data-bot="${level}"]`);
  await a.waitForSelector('#lobby-players li:nth-child(4)');
  await a.click('[aria-label="Wenzel entfernen"]');
  await a.waitForFunction(() => document.querySelectorAll('#lobby-players li').length === 3);
  await a.screenshot({ path: `${SHOTS}lobby-bots.png`, fullPage: true });
  assert.ok(await a.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Lobby mit Bots: waagerechtes Scrollen');

  const guest = await enter('Ben', { width: 390, height: 664 }, new URL(a.url()).pathname, quickBase);
  assert.equal(await guest.isVisible('#lobby-bots'), false, 'Gäste holen keine Bots');
  assert.equal(await guest.locator('#lobby-players button').count(), 0);
  await guest.click('[data-leave]:visible');
  await a.waitForFunction(() => document.querySelectorAll('#lobby-players li').length === 3);

  await a.click('#btn-start');
  await ready(a);
  await a.waitForFunction(() => [...document.querySelectorAll('.chip:not(.me) .score')].some((el) => el.textContent !== '0'));
  await a.waitForSelector('#results', { state: 'visible', timeout: 15_000 });
  assert.equal(await a.locator('#results tbody tr').count(), 3);
  await a.click('.chart');
  await a.screenshot({ path: `${SHOTS}ergebnis-bots.png` });
  await a.click('#btn-ready'); // auf Bots muss niemand warten
  await a.waitForFunction(() => document.querySelector('#round-label').textContent === 'Runde 2 von 10');
  log('Allein gegen Bots: dazunehmen, entfernen, spielen, weiter ohne Warten');
}

/** Langsame Leitung: Karten fliegen sofort los, Ziehen kostet die Zusatzkarten, Abgelehntes kommt zurück. */
async function smooth() {
  const a = await open('Anna', { width: 390, height: 750 });
  let block = false; // Züge verschlucken und selbst ablehnen, wie es ein Server mit anderem Stand täte
  await a.routeWebSocket(/\/ws$/, (ws) => {
    const up = ws.connectToServer();
    ws.onMessage((text) => {
      const m = JSON.parse(text);
      if (block && m.t === 'play') setTimeout(() => ws.send(JSON.stringify({ t: 'reject', card: m.card })), 250);
      else up.send(text);
    });
    up.onMessage((text) => setTimeout(() => ws.send(text), 250));
  });
  await a.reload();
  await a.fill('#name', 'Anna');
  await a.click('#btn-create');
  await a.click('[data-bot="leicht"]');
  await a.waitForSelector('#lobby-players li:nth-child(2)');
  await a.click('#btn-start');
  await ready(a);
  await a.waitForTimeout(1000);
  const seen = () => a.evaluate(() => ({
    gone: document.querySelectorAll('#field .card.gone').length,
    piles: [...document.querySelectorAll('#waste .open')].map((p) => p.lastElementChild.dataset.value),
    flying: document.querySelectorAll('#waste .card').length,
    streak: document.querySelector('#streak b').textContent,
  }));
  // Drei Karten, bevor die erste Antwort da ist; die Reihe darüber ist noch verdeckt.
  for (const i of [27, 26, 25]) await a.evaluate((n) => {
    const r = document.querySelector(`#field .card[data-i="${n}"]`).getBoundingClientRect();
    document.querySelector('#field').dispatchEvent(new PointerEvent('pointerdown', { button: 0, clientX: r.left + r.width / 2, clientY: r.bottom - 4 }));
  }, i);
  const early = await seen();
  assert.deepEqual([early.gone, early.piles, early.streak], [3, ['3'], '0'], 'Karten fliegen vor der Antwort los');
  await a.waitForFunction(() => document.querySelector('#streak b').textContent === '3');
  await a.waitForTimeout(500);
  const later = await seen();
  assert.deepEqual([later.gone, later.piles.length, later.flying], [3, 2, 5], 'Jede Karte fliegt nur einmal');

  block = true;
  await tapAt(a, 24);
  assert.equal((await seen()).gone, 4);
  await a.waitForSelector('.card.nope[data-i="24"]');
  const back = await seen();
  assert.deepEqual([back.gone, back.piles], [3, later.piles], 'Abgelehnte Karte liegt wieder am Platz');
  block = false;

  for (const i of [24, 23, 22]) await tapAt(a, i);
  await a.waitForFunction(() => document.querySelectorAll('#waste .open').length === 3);
  await a.waitForTimeout(600);
  await a.screenshot({ path: `${SHOTS}ziehen-vorher.png` });
  await a.click('#stock');
  await a.waitForFunction(() => document.querySelectorAll('#waste .open').length === 1);
  await a.waitForTimeout(120);
  await a.screenshot({ path: `${SHOTS}ziehen-mitten.png` });
  await a.waitForTimeout(700);
  const drawn = await seen();
  assert.deepEqual([drawn.piles, drawn.streak], [['29'], '0'], 'Nur die gezogene Karte bleibt');
  assert.equal(await a.locator('#waste .pile:not(.open) .card').count(), 0);
  await a.screenshot({ path: `${SHOTS}ziehen-nachher.png` });
  log('Langsame Leitung: Karten fliegen sofort, Ablehnung legt zurück, Ziehen lässt nur eine Karte offen');
}

/** Totenkopf nach Runde 7, danach Zuschauen; Tempo-Rohr. */
async function skulls() {
  const a = await enter('Anna', { width: 360, height: 640 }, '/', skullBase);
  const code = new URL(a.url()).pathname.slice(-4);
  const b = await enter('Ben', { width: 1280, height: 760 }, `/r/${code}`, skullBase);
  for (let i = 0; i < 4; i++) await a.click('[data-bot="leicht"]');
  await a.waitForSelector('#lobby-players li:nth-child(6)');
  const room = skullServer.rooms.get(code);
  const [anna, ben, ...others] = room.players;
  const running = async () => { while (room.phase !== 'playing') await a.waitForTimeout(50); await a.waitForTimeout(150); };
  await a.click('#btn-start');
  await Promise.all([ready(a), ready(b)]);

  await a.waitForTimeout(1000);
  for (const i of [27, 26, 25]) await tapAt(a, i);
  await a.waitForFunction(() => document.querySelector('#multi').textContent === '×2');
  await a.screenshot({ path: `${SHOTS}tempo.png` });
  await a.waitForFunction(() => document.querySelector('#multi').textContent === '×1', null, { timeout: 5000 });
  assert.match(await a.textContent('#points'), /nächste \+400/);

  // Vorspulen: gleich Runde 7, Anna liegt hinten.
  room.round = 6;
  room.endRound();
  const past = (p, points) => { p.rounds = [2, 0, 1, 3, 1, 2].map((n) => (n * points) / 9); p.total = points; };
  past(anna, 1800);
  past(ben, 90_000);
  others.forEach((p, i) => past(p, 36_000 + i * 9000));
  for (const page of [a, b]) await page.click('#btn-ready:not(:disabled)');
  await a.waitForSelector('.countdown .warning .skull');
  await a.screenshot({ path: `${SHOTS}totenkopf-ansage.png` });
  await running();
  await a.waitForSelector('.chip.me.danger .doom .skull');
  assert.equal(await a.locator('.chip.danger').count(), 2);
  await a.screenshot({ path: `${SHOTS}totenkopf-warnung.png` });

  await a.waitForSelector('.verdict', { timeout: 15_000 });
  assert.match(await a.textContent('.verdict'), /holt .*dich.*schaust du zu/);
  assert.match(await b.textContent('.verdict'), /Du bist weiter!/);
  assert.equal(await a.isVisible('#btn-ready'), false, 'Ausgeschiedene halten niemanden auf');
  assert.equal(await a.locator('#results tr.out .fallen').count(), 2);
  await a.click('.chart');
  assertChart(await readChart(a), await tableScores(a, 3), 'Totenkopfrunde');
  for (const [page, n] of [[a, 'handy'], [b, 'pc']]) await page.screenshot({ path: `${SHOTS}totenkopf-${n}.png`, fullPage: true });

  // Runde 8: Anna sieht zuerst dem Führenden zu, wechselt dann und kann nicht eingreifen.
  await b.click('#btn-ready:not(:disabled)');
  await a.waitForSelector('#watching:not([hidden])');
  assert.match(await a.textContent('#watching'), /Du schaust Ben zu/);
  const cards = (page) => page.$$eval('#field .card.up', (list) => list.map((el) => el.getAttribute('aria-label')).join());
  await running();
  await b.waitForTimeout(1000);
  await tapAt(b, 27);
  await b.waitForFunction(() => document.querySelectorAll('#field .card.gone').length === 1);
  await a.waitForFunction(() => document.querySelectorAll('#field .card.gone').length === 1);
  assert.equal(await cards(a), await cards(b));
  await a.keyboard.press('Space');
  await a.waitForTimeout(150);
  assert.equal(ben.board.stock.length, 12);
  await a.screenshot({ path: `${SHOTS}zuschauen.png` });
  const other = room.alive.find((p) => p.bot);
  await a.locator('.chip.choice', { hasText: other.name }).click();
  await a.waitForFunction((name) => document.querySelector('#watching').textContent.includes(name), other.name);
  assert.equal(anna.watching, other.id);
  assert.equal(await a.locator('.chip.watched').count(), 1);

  // Sechsstellige Stände, Ausgeschiedene und Warnungen passen auf jede Größe.
  room.players.forEach((p) => { p.total += 600_000; });
  room.broadcast();
  for (const [width, height] of [[320, 568], [740, 340], [820, 1100], [360, 640]]) {
    await a.setViewportSize({ width, height });
    await a.waitForTimeout(100);
    assert.deepEqual(await a.evaluate(() => [...document.querySelectorAll('.chip')].filter((chip) => {
      const parts = [...chip.querySelectorAll('.score, .streak, .left')].filter((el) => el.getClientRects().length);
      const boxes = parts.map((el) => { const r = document.createRange(); r.selectNodeContents(el); return r.getBoundingClientRect(); });
      const right = chip.getBoundingClientRect().right + 1;
      return boxes.some((q, i) => q.right > right || boxes.slice(i + 1).some((r) => q.left < r.right && r.left < q.right && Math.abs(q.top + q.bottom - r.top - r.bottom) < 20));
    }).map((chip) => chip.textContent)), [], `Spielstände bei ${width}×${height}`);
  }
  room.players.forEach((p) => { p.total -= 600_000; });

  // Bis zum Ende: Finale zu zweit, Rangliste mit allen sechs.
  room.endRound();
  await b.click('#btn-ready:not(:disabled)');
  await running();
  assert.equal(room.alive.length, 3);
  room.endRound();
  await b.click('#btn-ready:not(:disabled)');
  await b.waitForFunction(() => document.querySelector('#countdown').textContent.includes('Finale'));
  await running();
  assert.equal(room.alive.length, 2);
  room.endRound();
  await a.waitForSelector('.podium', { timeout: 5000 });
  await a.click('.chart');
  assertChart(await readChart(a), await tableScores(a, 4), 'Rangliste nach Totenköpfen');
  assert.equal(await a.locator('.sign.skull.on').count(), 4);
  await b.click('.chart');
  for (const [page, n] of [[a, 'handy'], [b, 'pc']]) await page.screenshot({ path: `${SHOTS}totenkopf-ende-${n}.png`, fullPage: true });
  assert.equal(await a.isVisible('#btn-ready'), true, 'Nochmal spielen dürfen wieder alle');
  log('Totenkopf: Ansage, Warnung, Ausscheiden, Zuschauen mit Wechsel, Finale zu zweit; Tempo-Rohr läuft leer');
}

async function times() {
  // Ohne Namen losgelegt: Der Raum vergibt einen, und das Feld bleibt beim nächsten Mal leer.
  const nobody = await open('Ohne Namen', { width: 320, height: 568 });
  await nobody.click('#btn-create');
  await nobody.waitForSelector('#lobby', { state: 'visible' });
  const given = await nobody.textContent('#lobby-players .name');
  assert.ok(CASTLE_NAMES.includes(given), given);
  await nobody.click('#lobby [data-leave]');
  await nobody.waitForSelector('#home', { state: 'visible' });
  assert.equal(await nobody.inputValue('#name'), '');
  await nobody.screenshot({ path: `${SHOTS}ohne-namen.png` });
  log(`Ohne Namen heißt man zum Beispiel ${given}`);

  const a = await enter('Anna', { width: 320, height: 568 }, '/');
  const b = await enter('Ben', { width: 740, height: 340 }, new URL(a.url()).pathname);
  const room = server.rooms.get(new URL(a.url()).pathname.slice(-4));
  const chosen = () => a.locator('[data-setup="time"] [aria-pressed="true"]:visible').textContent();
  assert.equal(await chosen(), '2:00');
  await a.click('#lobby [data-value="5"]');
  await b.waitForFunction(() => document.querySelector('#lobby [data-setup="rounds"] b').textContent === '5');
  await a.click('#lobby [data-value="60000"]');
  await b.waitForFunction(() => document.querySelector('#lobby [data-setup="time"] b').textContent === '1:00 Minuten');
  await a.waitForFunction(() => document.querySelector('#lobby [data-value="60000"]').getAttribute('aria-pressed') === 'true');
  assert.equal(await chosen(), '1:00');
  assert.equal(await b.locator('.choice button:visible').count(), 0, 'nur der Host wählt');
  await a.click('#btn-start');
  await ready(a);
  assert.match(await a.textContent('#clock'), /^(1:00|0:5\d)$/);
  assert.equal(await a.textContent('#round-label'), 'Runde 1 von 5');

  // Vor der Revanche lässt sich die Zeit wieder ändern.
  room.round = 5;
  const [anna, ben] = room.players;
  for (let i; !ben.board.finished;) { // damit bei Ben auch obere Karten offen lagen
    i = ben.board.tableau.findIndex((_, k) => ben.board.canPlay(k));
    if (i >= 0) room.play(ben, i);
    else room.draw(ben);
  }
  await b.waitForFunction((n) => document.querySelectorAll('#field .card.gone').length === n, 28 - ben.board.cardsLeft);
  Object.assign(anna.feats, { streak: 14, tower: 23_400 });
  Object.assign(ben.feats, { streak: 9, tower: 41_000, triple: 31, close: 3 });
  room.endRound();
  await a.waitForSelector('.honours li');
  const honours = (page) => page.$$eval('.honours li', (list) => list.map((el) => el.textContent.replace(/\s+/g, ' ')));
  assert.deepEqual((await honours(a)).slice(0, 4), ['Längste Serie 14 KartenDu', 'Schnellster Turm nach 23 SekundenDu', 'Flinkste Hand 31 Karten dreifachBen', 'Knapp daneben 3-mal fast alles wegBen']);
  await b.waitForSelector('.honours li');
  assert.match((await honours(b))[0], /Anna$/);
  await a.click('#results [data-value="10"]');
  await b.waitForFunction(() => document.querySelector('#results [data-setup="rounds"] b')?.textContent === '10');
  await a.click('#results [data-value="90000"]');
  await b.waitForFunction(() => document.querySelector('#results [data-setup="time"] b')?.textContent === '1:30 Minuten');
  for (const [page, name] of [[a, 'host'], [b, 'gast']]) {
    await page.locator('#results .setup').scrollIntoViewIfNeeded();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
    await page.screenshot({ path: `${SHOTS}zeit-${name}.png` });
  }
  // Beim nächsten Austeilen darf keine verdeckte Karte ihre alte Vorderseite zeigen, in keinem Bild.
  await b.evaluate(() => {
    window.leaks = 0;
    window.dealt = 0;
    const look = () => {
      for (const el of document.querySelectorAll('#field:not(.empty) .card:not(.up):not(.gone)')) {
        window.dealt += 1;
        const turned = new DOMMatrix(getComputedStyle(el.querySelector('.flip')).transform).m11 > -0.99;
        if (turned || el.querySelector('.face').childElementCount) window.leaks += 1;
      }
      requestAnimationFrame(look);
    };
    look();
  });
  await a.click('#btn-ready:not(:disabled)');
  await b.click('#btn-ready:not(:disabled)');
  await b.waitForFunction(() => /^1:(30|2\d)$/.test(document.querySelector('#clock').textContent));
  assert.equal(await b.textContent('#round-label'), 'Runde 1 von 10');
  await ready(b);
  const { leaks, dealt } = await b.evaluate(() => ({ leaks, dealt }));
  assert.ok(dealt > 0);
  assert.equal(leaks, 0, 'verdeckte Karten zeigen Zahlen der letzten Runde');
  log('Auszeichnungen stehen auf der Rangliste, Rundenzahl und Rundenzeit: Host wählt in der Lobby und vor der Revanche, alle sehen und bekommen sie');
}

async function mood() {
  const context = await browser.newContext({ viewport: { width: 390, height: 750 }, hasTouch: true, locale: 'de-DE' });
  await context.addInitScript(() => {
    window.played = [];
    const { start } = AudioBufferSourceNode.prototype;
    AudioBufferSourceNode.prototype.start = function (...args) {
      window.played.push({ loop: this.loop, rate: this.playbackRate.value });
      return start.apply(this, args);
    };
  });
  const a = await open('Ton', { width: 390, height: 750 }, '/', context, moodBase);
  const loaded = [];
  a.on('request', (r) => { if (r.url().includes('/sound/')) loaded.push(r.url().split('/').pop()); });
  await a.waitForTimeout(300);
  assert.deepEqual(loaded, [], 'vor dem ersten Tippen wird kein Ton geladen');
  await a.fill('#name', 'Anna');
  await a.click('#btn-create');
  await a.waitForSelector('#lobby', { state: 'visible' });
  await a.waitForFunction(() => window.played.some((p) => p.loop));
  assert.ok(loaded.includes('night.mp3') && loaded.includes('card.mp3'));

  await a.click('#lobby [data-sound="music"]');
  await a.reload();
  await a.waitForSelector('#lobby', { state: 'visible' });
  assert.deepEqual(await a.locator('#lobby [data-sound]').allTextContents(), ['Töne: an', 'Musik: aus']);
  await a.click('[data-bot="leicht"]');
  await a.waitForSelector('#lobby-players li:nth-child(2)');
  await a.click('#btn-start');
  await ready(a);
  await a.waitForTimeout(1000);
  assert.equal(await a.evaluate(() => window.played.some((p) => p.loop)), false, 'Musik bleibt nach dem Neuladen aus');
  assert.equal(await a.getAttribute('#game', 'data-mood'), '1');

  // Schnelle Serie: Die Töne steigen, und auf den Türmen brennt es.
  await a.evaluate(() => { window.played = []; });
  for (let i = 27; i > 20; i--) { await tapAt(a, i); await a.waitForTimeout(120); }
  await a.waitForFunction(() => document.querySelector('#game').dataset.heat === '3');
  await a.waitForFunction(() => +getComputedStyle(document.querySelector('.beacon')).scale > 1);
  const rates = await a.evaluate(() => window.played.map((p) => p.rate));
  assert.ok(Math.max(...rates) > 1.9, `Töne steigen: ${rates}`);

  const room = moodServer.rooms.get(new URL(a.url()).pathname.slice(-4));
  await a.waitForFunction(() => +document.querySelector('#alarm').style.opacity > 0.1, null, { timeout: 15_000 });
  await a.screenshot({ path: `${SHOTS}endspurt.png` });

  // Überholt werden steht als Meldung über den Türmen und verschwindet wieder.
  room.players[1].total += 500_000;
  room.broadcast();
  await a.waitForFunction(() => !document.querySelector('#news').hidden && document.querySelector('#news').textContent.includes('überholt dich'));
  await a.waitForFunction(() => document.querySelector('#news').hidden, null, { timeout: 12_000 });
  room.endRound();
  await a.waitForFunction(() => +document.querySelector('#alarm').style.opacity === 0);
  log('Ton erst nach dem Tippen, Musik abschaltbar, steigende Töne, Turmfeuer, Meldung und roter Himmel am Ende');
}

const results = await Promise.allSettled([specials(), sizes(), sheets(), regressions(), bots(), skulls(), mood(), times()]);
// Misst Millisekunden und braucht den Rechner deshalb für sich.
results.push(...await Promise.allSettled([smooth()]));
await browser.close();
await server.close();
await quick.close();
await skullServer.close();
await moodServer.close();
proxy.close();
for (const r of results) if (r.status === 'rejected') { console.error('✖', r.reason); process.exitCode = 1; }
if (problems.length) { console.error('✖ Fehler im Browser:', problems); process.exitCode = 1; }
