import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';

globalThis.matchMedia = () => ({ matches: false }); // dom.js fragt danach
const { gap, whatHappened } = await import('../public/js/news.js');

const player = (id, score, more = {}) => ({ id, name: id, score, streak: 0, towers: [false, false, false], finished: null, out: null, danger: false, ...more });
const room = (players, more = {}) => ({ phase: 'playing', round: 7, rounds: 10, cut: 4, players, ...more });
const texts = (before, now) => whatHappened(before, now, 'ich').map((n) => n.text);

test('Meldungen: Türme, Abräumen und Serien der anderen, nicht die eigenen', () => {
  const before = room([player('ich', 500), player('Ben', 400, { streak: 5 }), player('Eva', 100)]);
  const now = room([
    player('ich', 900, { towers: [true, false, false], streak: 6 }),
    player('Ben', 450, { towers: [true, true, false], streak: 6 }),
    player('Eva', 200, { finished: 'cleared', towers: [true, true, true] }),
  ]);
  assert.deepEqual(texts(before, now), ['Ben hat den zweiten Turm geschafft.', 'Ben: 6 Karten in Serie!', 'Eva hat alles abgeräumt!']);
});

test('Meldungen: Überholen und Führung', () => {
  const low = room([player('ich', 500), player('Ben', 400)]);
  const high = room([player('ich', 500), player('Ben', 700)]);
  assert.deepEqual(texts(low, high), ['Ben überholt dich.']);
  assert.deepEqual(texts(high, room([player('ich', 900), player('Ben', 700)])), ['Du überholst Ben.', 'Du gehst in Führung!']);
  assert.deepEqual(texts(low, low), []);
});

test('Meldungen: Totenkopf kommt und geht, Rundenwechsel meldet nichts', () => {
  const safe = room([player('ich', 500), player('Ben', 500)]);
  const danger = room([player('ich', 500, { danger: true }), player('Ben', 500)]);
  assert.deepEqual(texts(safe, danger), ['Der Totenkopf greift nach dir!']);
  assert.deepEqual(texts(danger, safe), ['Du bist wieder in Sicherheit.']);
  assert.deepEqual(texts({ ...safe, round: 6 }, danger), []);
  assert.deepEqual(texts({ ...safe, phase: 'countdown' }, danger), []);
  assert.deepEqual(texts(null, danger), []);
});

test('Abstand zum Totenkopf: gemessen an der Grenze, nicht am Ersten', () => {
  const players = [player('Ben', 9000), player('Eva', 5000), player('ich', 3000, { danger: true }), player('Uli', 1000, { danger: true })];
  assert.deepEqual(gap(room(players), 'ich'), { danger: true, text: 'Dir fehlen 2.000 Punkte zum Weiterkommen' });
  assert.deepEqual(gap(room(players), 'Eva'), { danger: false, text: '2.000 Punkte Vorsprung vor dem Totenkopf' });
  assert.equal(gap(room(players, { cut: null }), 'ich'), null);
  assert.equal(gap(room(players, { phase: 'roundEnd' }), 'ich'), null);
  assert.equal(gap(room([...players, player('Raus', 0, { out: 7 })]), 'Raus'), null);
});

test('Abstand im Finale zeigt Führung oder Rückstand', () => {
  const final = (mine) => gap(room([player('ich', mine), player('Ben', 4000), player('Raus', 9999, { out: 7 })], { round: 10, cut: null }), 'ich').text;
  assert.equal(final(3000), 'Dir fehlen 1.000 Punkte zum Sieg');
  assert.equal(final(5500), 'Du führst mit 1.500 Punkten');
  assert.equal(final(4000), 'Gleichstand im Finale');
});

test('Ton: Zu jedem Klang gibt es eine Datei, und die Musik bleibt leise', () => {
  const source = readFileSync(new URL('../public/js/sound.js', import.meta.url), 'utf8');
  const block = (name) => source.match(new RegExp(`const ${name} = \\{([\\s\\S]*?)\\n\\};`))[1];
  const fx = [...block('FX').matchAll(/(\w+): [\d.]+/g)].map((m) => m[1]);
  const loops = [...block('LOOPS').matchAll(/(\w+): \{ period: [\d.]+, gain: ([\d.]+) \}/g)];
  const files = readdirSync(new URL('../public/sound/', import.meta.url)).map((f) => f.replace('.mp3', ''));
  assert.deepEqual([...fx, ...loops.map((m) => m[1])].sort(), files.sort());
  for (const [, name, gain] of loops) assert.ok(gain <= 0.15, name);
});
