import { beforeEach, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { BOT_NAMES } from '../server/bot.js';
import { CASTLE_NAMES, ROUNDS, ROUND_TIMES, Room } from '../server/room.js';
import { DRAW, chainDeal } from '../server/solver.js';

const COUNTDOWN = 3500, ROUND = 120_000, PAUSE = 25_000;

function client(room, name) {
  const inbox = [];
  const send = (m) => inbox.push(m);
  const player = room.addPlayer(name, send);
  room.connect(player, send);
  return { player, inbox, send, last: (t) => inbox.findLast((m) => m.t === t) };
}

/** Raum mit laufender erster Runde. */
function runningRoom(names = ['Anna', 'Ben'], options) {
  const room = new Room('1234', options);
  const clients = names.map((n) => client(room, n));
  assert.equal(room.start(clients[0].player), null);
  mock.timers.tick(COUNTDOWN);
  assert.equal(room.phase, 'playing');
  return { room, clients };
}

/** Spielt gierig, bis nichts mehr geht. */
function playOut(room, player) {
  while (!player.board.finished) {
    const i = player.board.tableau.findIndex((_, k) => player.board.canPlay(k));
    if (i >= 0) room.play(player, i);
    else room.draw(player);
  }
}

beforeEach(() => {
  mock.timers.reset();
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
});

test('Lobby: 2 bis 6 Spieler, nur der Host startet', () => {
  const room = new Room('1234');
  const anna = client(room, 'Anna');
  assert.equal(room.start(anna.player), 'tooFew');
  const ben = client(room, 'Ben');
  assert.equal(room.start(ben.player), 'notHost');
  for (const n of ['C', 'D', 'E']) client(room, n);
  assert.equal(room.joinProblem(), null);
  client(room, 'F');
  assert.equal(room.joinProblem(), 'full');
  assert.equal(room.start(anna.player), null);
  assert.equal(room.joinProblem(), 'running');
});

test('Gleiche Namen werden unterscheidbar', () => {
  const room = new Room('1234');
  assert.deepEqual(['Anna', 'anna', 'Anna'].map((n) => client(room, n).player.name), ['Anna', 'anna 2', 'Anna 3']);
});

test('Alle bekommen dieselbe Verteilung auf getrennten Brettern', () => {
  const { room, clients: [a, b] } = runningRoom();
  assert.deepEqual(a.last('board').cards, b.last('board').cards);
  assert.deepEqual(a.player.board.stock, b.player.board.stock);
  room.draw(a.player);
  assert.equal(a.player.board.stock.length, 11);
  assert.equal(b.player.board.stock.length, 12);
});

test('Kein Kartenwert vorab: weder im Countdown noch verdeckt noch über Mitspieler', () => {
  const room = new Room('1234');
  const a = client(room, 'Anna'), b = client(room, 'Ben');
  room.start(a.player);
  assert.equal(a.last('board'), undefined);
  mock.timers.tick(COUNTDOWN);
  playOut(room, b.player); // Ben spielt, Anna schaut nur zu
  const boards = a.inbox.filter((m) => m.t === 'board');
  assert.equal(boards.length, 1);
  assert.deepEqual(boards[0].cards.slice(0, 18), Array(18).fill(-1));
  assert.equal(boards[0].stock, 12);
  for (const m of a.inbox.filter((x) => x.t === 'room')) {
    for (const p of m.players) {
      assert.ok(!('board' in p) && !('token' in p) && !('cards' in p) && !('piles' in p));
    }
  }
});

test('Live-Stand: Punkte, Serie und Restkarten der Mitspieler', () => {
  const { room, clients: [a, b] } = runningRoom();
  while (a.player.board.streak === 0) {
    const i = a.player.board.tableau.findIndex((_, k) => a.player.board.canPlay(k));
    if (i >= 0) room.play(a.player, i);
    else room.draw(a.player);
  }
  const seen = b.last('room').players.find((p) => p.name === 'Anna');
  assert.equal(seen.streak, 1);
  assert.equal(seen.cardsLeft, 27);
  assert.equal(seen.score, 100);
});

test('Runde endet nach genau 3 Minuten', () => {
  const { room } = runningRoom();
  mock.timers.tick(ROUND - 1);
  assert.equal(room.phase, 'playing');
  mock.timers.tick(1);
  assert.equal(room.phase, 'roundEnd');
});

test('Runde endet sofort, wenn niemand mehr ziehen kann', () => {
  const { room, clients: [a, b] } = runningRoom();
  playOut(room, a.player);
  assert.equal(room.phase, 'playing');
  playOut(room, b.player);
  assert.equal(room.phase, 'roundEnd');
});

test('Ganze Partie: 10 Runden, Summe, Rangliste, nochmal spielen', () => {
  const { room, clients: [a, b] } = runningRoom();
  assert.equal(ROUNDS, 10);
  for (let round = 1; round <= 10; round++) {
    assert.equal(room.round, round);
    playOut(room, a.player); // Ben spielt nie
    mock.timers.tick(ROUND);
    if (round < 10) {
      assert.equal(room.phase, 'roundEnd');
      room.setReady(a.player);
      assert.equal(room.phase, 'roundEnd');
      if (round === 1) room.setReady(b.player); // alle bereit → sofort weiter
      else mock.timers.tick(PAUSE); // sonst von selbst
      assert.equal(room.phase, 'countdown');
      mock.timers.tick(COUNTDOWN);
    }
  }
  assert.equal(room.phase, 'gameEnd');
  const { ranking } = a.last('room');
  assert.deepEqual(ranking.map((r) => [r.name, r.place]), [['Anna', 1], ['Ben', 2]]);
  assert.equal(ranking[0].rounds.length, 10);
  assert.equal(ranking[0].total, ranking[0].rounds.reduce((x, y) => x + y));
  assert.equal(ranking[1].total, 0);

  assert.equal(room.joinProblem(), null); // zwischen Partien kann man dazukommen
  room.setReady(a.player);
  room.setReady(b.player);
  assert.equal(room.phase, 'countdown');
  assert.equal(room.round, 1);
  assert.equal(a.player.total, 0);
  assert.deepEqual(a.player.rounds, []);
  mock.timers.tick(COUNTDOWN);
  assert.equal(room.phase, 'playing');
});

test('Gleichstand ergibt denselben Platz', () => {
  const { room, clients: [a] } = runningRoom(['A', 'B', 'C']);
  a.player.board.score = 0;
  mock.timers.tick(ROUND);
  assert.deepEqual(room.ranking.map((r) => r.place), [1, 1, 1]);
});

test('Wiedereinstieg: Brett, Punkte und Restzeit bleiben erhalten', () => {
  const { room, clients: [a] } = runningRoom();
  room.draw(a.player);
  room.draw(a.player);
  room.disconnect(a.player);
  mock.timers.tick(60_000);
  assert.equal(room.phase, 'playing');

  const back = [];
  assert.equal(room.findByToken(a.player.token), a.player);
  room.connect(a.player, (m) => back.push(m));
  assert.equal(back.find((m) => m.t === 'board').stock, 10);
  assert.equal(back.find((m) => m.t === 'room').remaining, ROUND - 60_000);
});

test('Getrennter Spieler hält die Runde nur während der Wartefrist auf', () => {
  const { room, clients: [a, b] } = runningRoom();
  room.disconnect(b.player);
  playOut(room, a.player);
  mock.timers.tick(19_000);
  room.tick();
  assert.equal(room.phase, 'playing');
  mock.timers.tick(2_000);
  room.tick();
  assert.equal(room.phase, 'roundEnd');
});

test('Wer das Spiel verlässt, hält niemanden auf', () => {
  const { room, clients: [a, b] } = runningRoom();
  playOut(room, a.player);
  room.leave(b.player);
  assert.equal(room.phase, 'roundEnd');
});

test('Sind alle weg, wartet die nächste Runde auf den ersten Rückkehrer', () => {
  const { room, clients: [a, b] } = runningRoom();
  room.disconnect(a.player);
  room.disconnect(b.player);
  mock.timers.tick(ROUND);
  mock.timers.tick(PAUSE);
  mock.timers.tick(60_000);
  assert.equal(room.phase, 'roundEnd');
  assert.equal(room.round, 1);
  room.connect(b.player, () => {});
  assert.equal(room.phase, 'countdown');
  assert.equal(room.round, 2);
});

test('Wer am Partieende kurz weg ist, behält seinen Platz in der nächsten Partie', () => {
  const { room, clients: [a, b, c] } = runningRoom(['Anna', 'Ben', 'Cem']);
  room.round = ROUNDS;
  room.endRound();
  assert.equal(room.phase, 'gameEnd');
  room.disconnect(c.player);
  mock.timers.tick(60_000);
  room.tick();
  room.setReady(a.player);
  room.setReady(b.player);
  assert.equal(room.phase, 'countdown');
  assert.equal(room.findByToken(c.player.token), c.player);
  mock.timers.tick(COUNTDOWN);
  room.connect(c.player, c.send);
  assert.equal(c.last('board').cards.length, 28);
});

test('Host-Rolle geht über, wenn der Host länger weg ist, und kommt zurück', () => {
  const room = new Room('1234');
  const a = client(room, 'Anna'), b = client(room, 'Ben');
  room.disconnect(a.player);
  assert.equal(room.host, a.player); // z. B. nur kurz im Messenger
  mock.timers.tick(21_000);
  room.tick();
  assert.equal(b.last('room').hostId, b.player.id);
  room.connect(a.player, a.send);
  assert.equal(room.host, a.player);
});

test('Züge außerhalb der Runde bewirken nichts', () => {
  const { room, clients: [a] } = runningRoom();
  mock.timers.tick(ROUND);
  const { score } = a.player.board;
  room.draw(a.player);
  for (let i = 0; i < 28; i++) room.play(a.player, i);
  assert.equal(a.player.board.stock.length, 12);
  assert.equal(a.player.board.score, score);
});

test('Leere Räume werden nach einer Weile aufgeräumt', () => {
  const { room, clients: [a, b] } = runningRoom();
  room.disconnect(a.player);
  room.disconnect(b.player);
  assert.equal(room.isDead(), false);
  mock.timers.tick(16 * 60_000);
  assert.equal(room.isDead(), true);
});

test('Die längste Partie übersteht alle Fristen, auch wenn nie jemand tippt', () => {
  const { room, clients: [a] } = runningRoom(['Anna', 'Ben'], { timing: { round: Math.max(...ROUND_TIMES) } });
  let seconds = 0;
  while (room.phase !== 'gameEnd') {
    mock.timers.tick(1000);
    room.tick();
    assert.equal(room.isDead(), false);
    assert.ok(++seconds < 26 * 60);
  }
  assert.ok(seconds > 23 * 60);
  assert.equal(a.last('room').ranking[0].rounds.length, 10);
});

// ---------- Punkteverlauf ----------

/** Runde mit bekannter Verteilung samt Zugliste, die alles abräumt. */
function solvedRoom(names, options) {
  const deal = chainDeal();
  return { ...deal, ...runningRoom(names, { ...options, deck: () => deal.deck }) };
}

const step = (room, player, move) => (move === DRAW ? room.draw(player) : room.play(player, move));

test('Verlauf: ein Eintrag je gespielter Karte mit Zeit, Rundenpunkten und Marke', () => {
  const { room, moves, clients: [a, b] } = solvedRoom();
  const expected = [];
  moves.forEach((move, n) => {
    mock.timers.tick(700);
    step(room, a.player, move);
    if (move === DRAW) return;
    const last = expected.length === 27;
    expected.push([700 * (n + 1), a.player.board.score, last ? 2 : move < 3 ? 1 : 0]);
  });
  assert.equal(a.player.board.finished, 'cleared');
  assert.equal(expected.length, 28);
  assert.equal(room.timeline, null); // Ben spielt noch
  room.play(b.player, moves.find((m) => m !== DRAW)); // passt vielleicht nicht – dann ohne Eintrag
  const bens = b.player.board.score;
  mock.timers.tick(ROUND);

  const { timeline } = b.last('room');
  assert.deepEqual(Object.keys(timeline).sort(), ['duration', 'elapsed', 'players']);
  assert.equal(timeline.duration, ROUND);
  assert.equal(timeline.elapsed, ROUND);
  assert.deepEqual(timeline.players[0], { id: a.player.id, name: 'Anna', points: expected });
  assert.deepEqual(timeline.players[1].points, bens ? [[700 * moves.length, bens, 0]] : []);
  assert.equal(expected.filter(([, , mark]) => mark === 1).length, 2);
});

test('Verlauf: nur in den Pausen sichtbar, mit tatsächlicher Dauer', () => {
  const { room, moves, clients: [a, b] } = solvedRoom();
  for (const c of [a, b]) {
    mock.timers.tick(5000);
    moves.forEach((move) => step(room, c.player, move));
  }
  assert.equal(room.phase, 'roundEnd');
  assert.equal(b.last('room').timeline.elapsed, 10_000);
  for (const m of a.inbox.filter((x) => x.t === 'room')) {
    assert.equal(m.timeline !== null, m.phase === 'roundEnd', m.phase);
  }
});

test('Verlauf: Ziehen und abgelehnte Züge hinterlassen keine Einträge', () => {
  const { room, clients: [a] } = runningRoom();
  room.play(a.player, 0); // verdeckt
  room.play(a.player, 'x');
  for (let i = 0; i < 13; i++) room.draw(a.player);
  mock.timers.tick(ROUND);
  assert.deepEqual(a.last('room').timeline.players.map((p) => p.points), [[], []]);
});

test('Kein Reststapel-Bonus, wenn die Zeit abläuft', () => {
  const { room, moves, clients: [a] } = solvedRoom(['Anna', 'Ben'], { timing: { tempo: 0 } });
  let expected = 0, streak = 0, tips = 0;
  for (const move of moves.slice(0, -1)) {
    step(room, a.player, move);
    if (move === DRAW) streak = 0;
    else expected += 100 * ++streak + (move < 3 ? 1000 * ++tips : 0);
  }
  mock.timers.tick(ROUND);
  const [anna, ben] = room.ranking;
  assert.equal(anna.cleared, false);
  assert.equal(anna.total, expected);
  assert.equal(a.last('room').timeline.players[0].points.at(-1)[1], expected);
  assert.equal(ben.total, 0); // ganzer Stapel übrig, trotzdem nichts
});

test('Verlauf: übersteht Wiedereinstieg und enthält, wer mittendrin gegangen ist', () => {
  const { room, moves, clients: [a, b, c] } = solvedRoom(['Anna', 'Ben', 'Cem']);
  const half = moves.length >> 1;
  for (const x of [a, b, c]) for (const move of moves.slice(0, half)) step(room, x.player, move);
  room.disconnect(a.player);
  room.leave(b.player);
  mock.timers.tick(8000);
  const back = [];
  room.connect(a.player, (m) => back.push(m));
  assert.equal(back.find((m) => m.t === 'room').timeline, null);
  for (const move of moves.slice(half)) step(room, a.player, move);
  room.disconnect(c.player);
  mock.timers.tick(ROUND);

  const { timeline } = back.findLast((m) => m.t === 'room');
  assert.deepEqual(timeline.players.map((p) => p.name), ['Anna', 'Ben', 'Cem']);
  const first = moves.slice(0, half).filter((m) => m !== DRAW).length;
  assert.deepEqual(timeline.players.map((p) => p.points.length), [28, first, first]);
  assert.equal(timeline.players[0].points[first][0], 8000);
  assert.equal(timeline.players[0].points.at(-1)[2], 2);

  // Wer erst in der Pause zurückkommt, sieht ihn auch.
  const late = [];
  room.connect(c.player, (m) => late.push(m));
  assert.deepEqual(late.find((m) => m.t === 'room').timeline, timeline);
});

test('Verlauf: läuft nie rückwärts, auch wenn die Serveruhr zurückgestellt wird', () => {
  const { deck, moves } = chainDeal();
  const { room, clients: [a] } = runningRoom(['Anna', 'Ben'], { deck: () => deck });
  mock.timers.tick(30_000);
  for (const [n, move] of moves.entries()) {
    if (n === 20) mock.timers.setTime(Date.now() - 20_000);
    if (move === DRAW) room.draw(a.player);
    else room.play(a.player, move);
  }
  const times = a.player.points.map(([time]) => time);
  assert.equal(times.length, 28);
  assert.deepEqual(times, [...times].sort((x, y) => x - y));
});

test('Verlauf: jede Runde beginnt leer', () => {
  const { room, moves, clients: [a, b] } = solvedRoom();
  moves.forEach((move) => step(room, a.player, move));
  mock.timers.tick(ROUND);
  assert.equal(room.view().timeline.players[0].points.length, 28);
  mock.timers.tick(PAUSE);
  assert.equal(room.phase, 'countdown');
  assert.equal(room.view().timeline, null);
  mock.timers.tick(COUNTDOWN);
  mock.timers.tick(4000);
  moves.forEach((move) => step(room, b.player, move));
  mock.timers.tick(ROUND);
  const { players } = room.view().timeline;
  assert.deepEqual(players.map((p) => p.points.length), [0, 28]);
  assert.equal(players[1].points[0][0], 4000);
});

test('Verlauf: bleibt am Partieende eingefroren, wenn jemand geht oder dazukommt', () => {
  const { room, moves, clients: [a, b] } = solvedRoom();
  while (room.round < ROUNDS) mock.timers.tick(1000);
  mock.timers.tick(COUNTDOWN);
  moves.forEach((move) => step(room, a.player, move));
  mock.timers.tick(ROUND);
  assert.equal(room.phase, 'gameEnd');
  const frozen = JSON.stringify(room.view().timeline);
  assert.equal(JSON.parse(frozen).players[0].points.length, 28);

  mock.timers.tick(10_000);
  room.leave(b.player);
  const cem = client(room, 'Cem');
  moves.forEach((move) => step(room, a.player, move));
  assert.equal(JSON.stringify(cem.last('room').timeline), frozen);

  room.setReady(a.player);
  room.setReady(cem.player);
  assert.equal(room.phase, 'countdown');
  assert.equal(cem.last('room').timeline, null);
});

test('Clients erfahren weder den Lösungsweg noch Karten über den Raumstand', () => {
  const { room, clients: [a] } = runningRoom();
  playOut(room, a.player);
  mock.timers.tick(ROUND);
  assert.deepEqual(Object.keys(a.last('room')).sort(), ['awards', 'code', 'cut', 'duration', 'hostId', 'maxPlayers', 'minPlayers',
    'nextRounds', 'phase', 'players', 'ranking', 'remaining', 'round', 'roundCounts', 'roundTime', 'roundTimes', 'rounds', 't', 'timeline']);
  assert.deepEqual(Object.keys(a.last('board')).sort(),
    ['cards', 'event', 'finished', 'of', 'piles', 'round', 'score', 'stock', 'streak', 't', 'tempo', 'towers']);
  for (const p of a.last('room').timeline.players) assert.deepEqual(Object.keys(p), ['id', 'name', 'points']);
});

test('Rundenzeit: nur der Host stellt sie ein, nur zwischen Partien und nur auf angebotene Werte', () => {
  const room = new Room('1234');
  const a = client(room, 'Anna'), b = client(room, 'Ben');
  assert.equal(a.last('room').roundTime, ROUND);
  assert.deepEqual(a.last('room').roundTimes, [60_000, 75_000, 90_000, 105_000, 120_000]);
  assert.equal(room.setTime(b.player, 60_000), 'setupByHost');
  for (const odd of [0, 1, -60_000, '60000', null, undefined, NaN, Infinity, {}]) assert.equal(room.setTime(a.player, odd), null);
  assert.equal(a.last('room').roundTime, ROUND);
  assert.equal(room.setTime(a.player, 60_000), null);
  assert.equal(b.last('room').roundTime, 60_000);

  room.start(a.player);
  mock.timers.tick(COUNTDOWN);
  assert.equal(room.setTime(a.player, 90_000), 'running');
  assert.equal(a.last('room').duration, 60_000);
  mock.timers.tick(59_999);
  assert.equal(room.phase, 'playing');
  mock.timers.tick(1);
  assert.equal(room.phase, 'roundEnd');
  assert.equal(a.last('room').timeline.duration, 60_000);
  assert.equal(new Room('5678').timing.round, ROUND, 'andere Räume bleiben bei ihrer Zeit');
});

test('Zufallsnamen: im Raum nie doppelt, nie wie ein Bot, höchstens 16 Zeichen', () => {
  assert.equal(new Set(CASTLE_NAMES).size, CASTLE_NAMES.length);
  assert.ok(CASTLE_NAMES.every((name) => name.length <= 16 && !BOT_NAMES.includes(name)));
  const seen = new Set();
  for (let n = 0; n < 200; n++) {
    const room = new Room('1234');
    client(room, CASTLE_NAMES[n % CASTLE_NAMES.length].toUpperCase()); // selbst gewählt zählt auch als vergeben
    const names = [1, 2, 3, 4, 5].map(() => client(room, '').player.name);
    assert.ok(names.every((name) => CASTLE_NAMES.includes(name)), names.join());
    assert.equal(new Set(room.players.map((p) => p.name.toLowerCase())).size, 6);
    names.forEach((name) => seen.add(name));
  }
  assert.equal(seen.size, CASTLE_NAMES.length, 'jeder Name kommt vor');
});

test('Rundenzahl: der Host wählt fünf oder zehn, die laufende Partie bleibt, wie sie ist', () => {
  const room = new Room('1234');
  const a = client(room, 'Anna'), b = client(room, 'Ben');
  assert.deepEqual([a.last('room').nextRounds, a.last('room').roundCounts], [10, [5, 10]]);
  assert.equal(room.setRounds(b.player, 5), 'setupByHost');
  for (const odd of [0, 1, 7, -5, '5', null, undefined, NaN, Infinity, {}]) assert.equal(room.setRounds(a.player, odd), null);
  assert.equal(room.nextRounds, 10);
  assert.equal(room.setRounds(a.player, 5), null);
  assert.equal(b.last('room').nextRounds, 5);

  room.start(a.player);
  assert.equal(room.setRounds(a.player, 10), 'running');
  let seconds = 0;
  while (room.phase !== 'gameEnd') {
    mock.timers.tick(1000);
    assert.ok(++seconds < 13 * 60);
  }
  assert.equal(room.round, 5);
  assert.equal(room.setRounds(a.player, 10), null);
  assert.deepEqual([b.last('room').rounds, b.last('room').nextRounds], [5, 10], 'das Blatt zeigt weiter „5 von 5“');
  room.setReady(a.player);
  room.setReady(b.player);
  assert.deepEqual([a.last('room').round, a.last('room').rounds, a.last('room').awards], [1, 10, null]);
});
