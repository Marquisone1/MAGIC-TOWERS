// Totenkopf: Nach Runde 7, 8 und 9 bleiben 4, 3 und 2 übrig, der Rest schaut zu.
import { beforeEach, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { ROUNDS, Room } from '../server/room.js';

const COUNTDOWN = 3500, ROUND = 120_000;
const NAMES = ['Anna', 'Ben', 'Cem', 'Dora', 'Eva', 'Finn'];

function client(room, name) {
  const inbox = [];
  const send = (m) => inbox.push(m);
  const player = room.addPlayer(name, send);
  room.connect(player, send);
  return { player, inbox, send, last: (t) => inbox.findLast((m) => m.t === t) };
}

/** Raum mit gestarteter Partie; `finish(points)` beendet die laufende Runde mit diesen Rundenpunkten. */
function game(count, rounds = ROUNDS) {
  const room = new Room('1234');
  const clients = NAMES.slice(0, count).map((n) => client(room, n));
  room.setRounds(clients[0].player, rounds);
  room.start(clients[0].player);
  mock.timers.tick(COUNTDOWN);
  const finish = (points = {}) => {
    assert.equal(room.phase, 'playing');
    for (const p of room.alive) p.board.score = points[p.name] ?? 0;
    mock.timers.tick(ROUND);
  };
  const next = () => {
    for (const p of room.voters) room.setReady(p);
    assert.equal(room.phase, 'countdown');
    mock.timers.tick(COUNTDOWN);
  };
  /** Bis Rundenbeginn `round`; jede Runde bringt Anna 600, Ben 500 … */
  const until = (round, points = { Anna: 600, Ben: 500, Cem: 400, Dora: 300, Eva: 200, Finn: 100 }) => {
    while (room.round < round) { finish(points); next(); }
  };
  return { room, clients, finish, next, until, alive: () => room.alive.map((p) => p.name) };
}

beforeEach(() => {
  mock.timers.reset();
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
});

test('Zu sechst: alle bis Runde 7, dann 4, 3 und im Finale 2', () => {
  const g = game(6);
  const played = [];
  for (let round = 1; round <= ROUNDS; round++) {
    assert.equal(g.room.cut, { 7: 4, 8: 3, 9: 2 }[round] ?? null);
    played.push(g.room.players.filter((p) => p.board).length);
    g.finish({ Anna: 600, Ben: 500, Cem: 400, Dora: 300, Eva: 200, Finn: 100 });
    if (round < ROUNDS) g.next();
  }
  assert.deepEqual(played, [6, 6, 6, 6, 6, 6, 6, 4, 3, 2]);
  assert.equal(g.room.phase, 'gameEnd');
  assert.deepEqual(g.room.ranking.map((r) => [r.name, r.place, r.out, r.rounds.length]),
    [['Anna', 1, null, 10], ['Ben', 2, null, 10], ['Cem', 3, 9, 9], ['Dora', 4, 8, 8], ['Eva', 5, 7, 7], ['Finn', 6, 7, 7]]);
});

test('Kurze Partie: der Totenkopf kommt nach Runde 2, 3 und 4', () => {
  const g = game(6, 5);
  const played = [];
  for (let round = 1; round <= 5; round++) {
    assert.equal(g.room.cut, { 2: 4, 3: 3, 4: 2 }[round] ?? null);
    played.push(g.room.players.filter((p) => p.board).length);
    g.finish({ Anna: 600, Ben: 500, Cem: 400, Dora: 300, Eva: 200, Finn: 100 });
    if (round < 5) g.next();
  }
  assert.deepEqual(played, [6, 6, 4, 3, 2]);
  assert.equal(g.room.phase, 'gameEnd');
  assert.deepEqual(g.room.ranking.map((r) => [r.name, r.place, r.out]),
    [['Anna', 1, null], ['Ben', 2, null], ['Cem', 3, 4], ['Dora', 4, 3], ['Eva', 5, 2], ['Finn', 6, 2]]);
  // Was beim Ausscheiden bis zum letzten sicheren Platz fehlte.
  assert.deepEqual(g.room.players.map((p) => p.feats.missed), [null, null, 400, 300, 200, 400]);
});

for (const [count, expected] of [[5, [5, 4, 3, 2]], [4, [4, 4, 3, 2]], [3, [3, 3, 3, 2]], [2, [2, 2, 2, 2]]]) {
  test(`Zu ${count}: in Runde 7 bis 10 spielen ${expected.join(', ')}`, () => {
    const g = game(count);
    g.until(7);
    const played = [];
    for (let round = 7; round <= ROUNDS; round++) {
      played.push(g.alive().length);
      g.finish({ Anna: 600, Ben: 500, Cem: 400, Dora: 300, Eva: 200 });
      if (round < ROUNDS) g.next();
    }
    assert.deepEqual(played, expected);
    assert.equal(g.room.phase, 'gameEnd');
  });
}

test('Es zählt der Gesamtstand, nicht die letzte Runde', () => {
  const g = game(5);
  g.until(7);
  g.finish({ Eva: 1000, Dora: 100 }); // Eva 1200 + 1000, Dora 1800 + 100
  assert.deepEqual(g.alive(), ['Anna', 'Ben', 'Cem', 'Eva']);
});

test('Gleichstand: erst die Rundenpunkte, dann wer sie früher hatte', () => {
  const same = Object.fromEntries(NAMES.map((n) => [n, 100]));
  const g = game(5);
  g.until(7, same);
  const [a, , , , e] = g.clients.map((c) => c.player);
  a.points = [[9000, 100, 0]];
  for (const c of g.clients.slice(1)) c.player.points = [[5000, 100, 0]];
  g.finish(same);
  assert.equal(a.out, 7);
  assert.equal(e.out, null);
  assert.equal(g.alive().length, 4);
});

test('Wer das Spiel verlassen hat, fliegt vor allen Anwesenden', () => {
  const g = game(5);
  g.until(7);
  g.room.leave(g.clients[0].player); // Anna führt, ist aber weg
  g.finish();
  assert.deepEqual(g.alive(), ['Ben', 'Cem', 'Dora', 'Eva']);
  assert.equal(g.room.ranking.at(-1).name, 'Anna');
});

test('Warnung: Der Raumstand zeigt laufend, wen es gerade träfe', () => {
  const g = game(6);
  const inDanger = () => g.clients[0].last('room').players.filter((p) => p.danger).map((p) => p.name);
  g.until(6);
  assert.deepEqual(inDanger(), []);
  g.finish(); g.next();
  assert.deepEqual(inDanger(), ['Eva', 'Finn']);
  g.clients[5].player.board.score = 5000;
  g.room.broadcast();
  assert.deepEqual(inDanger(), ['Dora', 'Eva']);
});

test('Ausgeschiedene sehen live zu, können wechseln, aber nicht eingreifen', () => {
  const g = game(6);
  g.until(8, { Anna: 600, Ben: 500, Cem: 400, Dora: 300, Eva: 200, Finn: 100 });
  const [a, b, , , eva, finn] = g.clients;
  assert.equal(eva.player.board, null);
  assert.equal(eva.last('board').of, a.player.id); // zuerst der Führende
  g.room.watch(eva.player, b.player.id);
  assert.equal(eva.last('board').of, b.player.id);

  const count = [eva.inbox.length, finn.inbox.length];
  g.room.draw(b.player);
  assert.deepEqual(eva.last('board').event, { kind: 'draw' });
  assert.deepEqual(eva.last('board').piles, b.last('board').piles);
  assert.equal(finn.last('board').of, a.player.id);
  assert.equal(eva.inbox.length - count[0], 2); // Brett und Raumstand
  assert.equal(finn.inbox.length - count[1], 1); // nur Raumstand

  const before = JSON.stringify(a.player.board);
  g.room.draw(eva.player);
  g.room.play(eva.player, 20);
  assert.equal(JSON.stringify(a.player.board), before);
  // Wer noch spielt, sieht nie ein fremdes Brett; Unsinn als Ziel führt zum Führenden.
  g.room.watch(a.player, b.player.id);
  assert.equal(a.last('board').of, a.player.id);
  for (const odd of [finn.player.id, 'x', {}, undefined]) {
    g.room.watch(eva.player, odd);
    assert.equal(eva.last('board').of, a.player.id);
  }
  // Verdecktes bleibt verdeckt.
  assert.equal(eva.last('board').cards.filter((c) => c === -1).length, 18);
});

test('Zuschauer: Wahl bleibt über Runden, nach dem Aus des Gewählten wird gewechselt, Neuladen geht', () => {
  const g = game(6);
  g.until(8);
  const [a, b, , dora, eva] = g.clients;
  g.room.watch(eva.player, dora.player.id);
  g.room.disconnect(eva.player);
  g.room.connect(eva.player, eva.send);
  assert.equal(eva.last('board').of, a.player.id);
  g.room.watch(eva.player, b.player.id);
  g.finish({ Anna: 9, Ben: 8, Cem: 7 }); g.next();
  assert.equal(eva.last('board').of, b.player.id);
  g.room.watch(eva.player, g.clients[2].player.id);
  g.finish({ Anna: 9, Ben: 8 }); g.next(); // Cem fliegt
  assert.equal(eva.last('board').of, a.player.id);
});

test('„Weiter“ entscheiden die Überlebenden, am Ende der Partie alle', () => {
  const g = game(5);
  g.until(7);
  g.finish({ Anna: 5, Ben: 4, Cem: 3, Dora: 2 });
  const [a, b, c, d, e] = g.clients.map((x) => x.player);
  for (const p of [a, b, c]) g.room.setReady(p);
  g.room.setReady(e); // zählt nicht
  assert.equal(g.room.phase, 'roundEnd');
  g.room.setReady(d);
  assert.equal(g.room.phase, 'countdown');
  mock.timers.tick(COUNTDOWN);
  g.finish({ Anna: 5, Ben: 4, Cem: 3 }); g.next();
  g.finish({ Anna: 5, Ben: 4 }); g.next();
  g.finish();
  assert.equal(g.room.phase, 'gameEnd');
  for (const p of [a, b, c, d]) g.room.setReady(p);
  assert.equal(g.room.phase, 'gameEnd');
  g.room.setReady(e);
  assert.equal(g.room.phase, 'countdown');
  assert.equal(g.room.alive.length, 5); // neue Partie, alle wieder dabei
});

test('Allein gegen fünf Bots ausgeschieden: Bots spielen das Finale, der Mensch schaut zu', () => {
  const room = new Room('1234');
  const anna = client(room, 'Anna');
  for (let i = 0; i < 5; i++) room.addBot(anna.player, 'mittel');
  room.start(anna.player);
  mock.timers.tick(COUNTDOWN);
  for (let n = 0; n < 40_000 && room.phase !== 'gameEnd'; n++) {
    if (room.phase === 'playing' && anna.player.board) while (room.phase === 'playing' && !anna.player.board.finished && anna.player.board.stock.length) room.draw(anna.player);
    if (room.phase === 'roundEnd') room.setReady(anna.player);
    mock.timers.tick(100);
  }
  assert.equal(room.phase, 'gameEnd');
  assert.equal(anna.player.out, 7);
  assert.equal(room.ranking.at(-1).name, 'Anna');
  assert.equal(room.ranking.filter((r) => r.out === null).length, 2);
  assert.ok(anna.inbox.some((m) => m.t === 'board' && m.round === 10 && m.event?.kind === 'play'));
});

test('Vorgespulte Bots bekommen dadurch kein Tempo geschenkt', () => {
  const room = new Room('1234', { timing: { tempo: 1000 } }); // kürzer als jede Bedenkzeit von „mittel“ (1500)
  const anna = client(room, 'Anna');
  room.addBot(anna.player, 'mittel');
  room.start(anna.player);
  mock.timers.tick(COUNTDOWN);
  room.leave(anna.player);
  const [bot] = room.bots;
  for (let n = 0; n < 1000 && room.phase === 'playing'; n++) mock.timers.tick(100);
  assert.equal(bot.board.quick <= 1, true);
});

test('Verlauf: Wer nur zuschaut, hat keine Linie, behält aber seinen Platz in der Liste', () => {
  const g = game(5);
  g.until(8);
  g.finish();
  const { players } = g.clients[0].last('room').timeline;
  assert.deepEqual(players.map((p) => p.points === null), [false, false, false, false, true]);
});
