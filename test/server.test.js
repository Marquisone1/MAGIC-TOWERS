import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { WebSocket } from 'ws';
import { CASTLE_NAMES } from '../server/room.js';
import { createGameServer } from '../server/index.js';

let server, port;
const open = [];

before(async () => {
  server = createGameServer({ timing: { countdown: 30 }, trustProxy: true });
  port = await server.listen(0, '127.0.0.1');
});
after(async () => {
  open.forEach((ws) => ws.terminate());
  await server.close();
});

async function connect(ip = '10.0.0.1') {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: { 'X-Forwarded-For': ip } });
  open.push(ws);
  const inbox = [];
  const waiting = [];
  ws.on('message', (data) => {
    inbox.push(JSON.parse(data));
    waiting.splice(0).forEach((check) => check());
  });
  await new Promise((resolve) => ws.once('open', resolve));
  const c = {
    ws,
    inbox,
    send: (t, rest = {}) => ws.send(JSON.stringify({ t, ...rest })),
    /** Wartet auf die nächste passende Nachricht und verbraucht alles davor. */
    next: (t, match = () => true) => new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error(`Keine Nachricht „${t}“`)), 2000);
      const check = () => {
        const i = inbox.findIndex((m) => m.t === t && match(m));
        if (i < 0) return waiting.push(check);
        clearTimeout(timeout);
        resolve(inbox.splice(0, i + 1).at(-1));
      };
      check();
    }),
  };
  return c;
}

async function startedGame() {
  const a = await connect(), b = await connect();
  a.send('create', { name: 'Anna' });
  const { code, token } = await a.next('joined');
  b.send('join', { code, name: 'Ben' });
  await b.next('joined');
  a.send('start');
  return { a, b, code, token };
}

test('Startseite, Einladungslink und 404', async () => {
  const get = (path) => fetch(`http://127.0.0.1:${port}${path}`);
  assert.equal((await get('/')).status, 200);
  assert.match(await (await get('/r/1234')).text(), /Magic Towers/);
  assert.equal((await get('/r/abc')).status, 404);
  assert.equal((await get('/../server/index.js')).status, 404);
  assert.equal((await get('/%2e%2e/package.json')).status, 404);
  assert.deepEqual((await (await get('/healthz')).json()).ok, true);
});

test('Erstellen, beitreten, starten, ziehen – beide sehen es', async () => {
  const { a, b, code } = await startedGame();
  assert.match(code, /^\d{4}$/);
  const [boardA, boardB] = await Promise.all([a.next('board'), b.next('board')]);
  assert.deepEqual(boardA.cards, boardB.cards);
  a.send('draw');
  assert.equal((await a.next('board')).stock, 11);
  const room = await b.next('room', (m) => m.players[0].stockLeft === 11);
  assert.equal(room.players[1].stockLeft, 12);
});

test('Der Server lehnt unerlaubte Züge ab', async () => {
  const { a } = await startedGame();
  await a.next('board');
  a.send('play', { card: 0 }); // verdeckte Turmspitze
  assert.equal((await a.next('reject')).card, 0);
  a.send('play', { card: 'x' });
  a.send('play');
  a.send('start');
  assert.equal((await a.next('error')).code, 'running');
  assert.ok(!a.inbox.some((m) => m.t === 'board'));
});

test('Verbindung weg und zurück: gleicher Platz, gleiches Brett', async () => {
  const { a, b, code, token } = await startedGame();
  await a.next('board');
  a.send('draw');
  const before = await a.next('board');
  a.ws.terminate();
  await b.next('room', (m) => !m.players[0].connected);

  const again = await connect();
  again.send('peek', { code, token });
  assert.deepEqual((await again.next('peek')).seat, { name: 'Anna', connected: false });
  again.send('resume', { code, token });
  await again.next('joined');
  assert.deepEqual((await again.next('board')).cards, before.cards);
  await b.next('room', (m) => m.players[0].connected);
});

test('Zweites Fenster übernimmt den Platz, das alte wird informiert', async () => {
  const { a, code, token } = await startedGame();
  const second = await connect();
  second.send('resume', { code, token });
  await second.next('joined');
  await a.next('replaced');
  await new Promise((r) => setTimeout(r, 30));
  const room = [...server.rooms.values()].find((r) => r.code === code);
  assert.equal(room.connected.length, 2);
});

test('Fehler beim Beitreten: unbekannt, läuft schon, falscher Token', async () => {
  const { code } = await startedGame();
  const c = await connect();
  const missing = ['0000', '0001', '0002', '0003', '0004', '0005'].find((x) => !server.rooms.has(x));
  c.send('join', { code: missing, name: 'Cem' });
  assert.equal((await c.next('error')).code, 'notFound');
  c.send('join', { code, name: 'Cem' });
  assert.equal((await c.next('error')).code, 'running');
  c.send('resume', { code, token: 'geraten' });
  assert.equal((await c.next('error')).code, 'session');
});

test('Ohne Namen gibt es einen aus der Burgenzeit, beim Erstellen wie beim Beitreten', async () => {
  const c = await connect();
  c.send('create', { name: ' \u3164\u200b ' });
  const { code, players } = await c.next('room');
  assert.ok(CASTLE_NAMES.includes(players[0].name), players[0].name);
  const d = await connect();
  d.send('join', { code });
  const both = (await d.next('room')).players.map((p) => p.name);
  assert.ok(CASTLE_NAMES.includes(both[1]) && both[1] !== both[0], both.join());
});

test('Namen werden bereinigt und gekürzt', async () => {
  const c = await connect();
  c.send('create', { name: '  Maximilian\u0000   der  Große und Mächtige' });
  assert.equal((await c.next('room')).players[0].name, 'Maximilian der G');
});

test('Müll, zu große und zu viele Nachrichten bringen den Server nicht aus dem Tritt', async () => {
  for (const junk of ['{', 'x'.repeat(5000)]) {
    const c = await connect();
    const closed = new Promise((r) => c.ws.once('close', r));
    c.ws.send(junk);
    await closed;
  }
  const odd = await connect();
  for (const m of ['null', '[]', '5', '{"t":"constructor"}', '{"t":"__proto__"}', '{"t":{}}']) odd.ws.send(m);
  odd.send('ping');
  await odd.next('pong');

  const spam = await connect();
  const closed = new Promise((r) => spam.ws.once('close', r));
  for (let i = 0; i < 200; i++) spam.send('ping');
  await closed;
  assert.equal((await fetch(`http://127.0.0.1:${port}/healthz`)).status, 200);
});

test('Felder mit falschem Typ stürzen den Server nicht ab', async () => {
  const evil = [{ toString: null }, { toString: 1, valueOf: 1 }, [], [[1]], null, true, -1, 1e99, 'x', '__proto__'];
  const outside = await connect('10.8.0.1');
  for (const t of evil) outside.ws.send(JSON.stringify({ t }));
  outside.send('ping');
  await outside.next('pong');
  const lobby = await connect('10.8.0.2');
  for (const t of ['peek', 'join', 'resume', 'create']) {
    for (const x of evil.slice(0, 5)) lobby.send(t, { code: x, token: x, name: x });
  }
  lobby.send('ping');
  await lobby.next('pong');

  const { a, b } = await startedGame();
  await a.next('board');
  await b.next('board');
  for (const card of evil) a.send('play', { card });
  a.send('draw', { card: evil[0] });
  assert.equal((await a.next('board', (m) => m.event?.kind === 'draw')).stock, 11);
});

test('Ein unerwarteter Fehler kostet nur die eine Verbindung', async (t) => {
  t.mock.method(console, 'error', () => {});
  const { a, b, code } = await startedGame();
  await a.next('board');
  server.rooms.get(code).draw = () => { throw new Error('Absicht'); };
  const closed = new Promise((r) => a.ws.once('close', r));
  a.send('draw');
  assert.equal(await closed, 1011);
  await b.next('room', (m) => !m.players[0].connected);
});

test('Wer seinen Platz hat, kommt trotz Bremse zurück; IPv6 zählt je /64-Netz', async () => {
  const ip = '10.7.0.1';
  const a = await connect(ip);
  a.send('create', { name: 'Anna' });
  const seat = await a.next('joined');
  for (const _ of [1, 2]) {
    const guess = await connect(ip);
    for (let i = 0; i < 22; i++) guess.send('peek', { code: 'zzzz' });
    guess.send('ping');
    await guess.next('pong');
  }
  const again = await connect(ip);
  again.send('peek', { code: 'zzzz' });
  assert.equal((await again.next('error')).code, 'tooMany');
  again.send('resume', { code: seat.code, token: seat.token });
  await again.next('joined');

  for (const end of ['::1', '::2', ':a:b:c:d']) {
    const c = await connect(`2001:db8:1:2${end}`);
    for (let i = 0; i < 15; i++) c.send('peek', { code: 'zzzz' });
    if (end === ':a:b:c:d') await c.next('error', (m) => m.code === 'tooMany');
  }
  const neighbour = await connect('2001:db8:1:3::1');
  neighbour.send('peek', { code: 'zzzz' });
  await neighbour.next('peek');
});

test('Codes durchprobieren wird je IP gebremst – auch über mehrere Verbindungen', async () => {
  const clients = await Promise.all([1, 2, 3].map(() => connect('10.9.9.9')));
  for (const c of clients) for (let i = 0; i < 20; i++) c.send('peek', { code: 'zzzz' });
  await Promise.any(clients.map((c) => c.next('error', (m) => m.code === 'tooMany')));

  const other = await connect('10.9.9.10');
  other.send('peek', { code: 'zzzz' });
  assert.equal((await other.next('peek')).problem.code, 'notFound');
});
