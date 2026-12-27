import { beforeEach, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { Room } from '../server/room.js';

const COUNTDOWN = 3500, ROUND = 180_000, PAUSE = 15_000;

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
  assert.equal(a.player.board.stock.length, 22);
  assert.equal(b.player.board.stock.length, 23);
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
  assert.equal(boards[0].stock, 23);
  for (const m of a.inbox.filter((x) => x.t === 'room')) {
    for (const p of m.players) {
      assert.ok(!('board' in p) && !('token' in p) && !('cards' in p) && !('waste' in p));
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

test('Ganze Partie: 3 Runden, Summe, Rangliste, nochmal spielen', () => {
  const { room, clients: [a, b] } = runningRoom();
  for (let round = 1; round <= 3; round++) {
    assert.equal(room.round, round);
    playOut(room, a.player); // Ben spielt nie
    mock.timers.tick(ROUND);
    if (round < 3) {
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
  assert.equal(ranking[0].rounds.length, 3);
  assert.equal(ranking[0].total, ranking[0].rounds.reduce((x, y) => x + y));
  assert.equal(ranking[1].total, 0);

  assert.equal(room.joinProblem(), null); // zwischen Partien kann man dazukommen
  room.setReady(a.player);
  room.setReady(b.player);
  assert.equal(room.phase, 'countdown');
  assert.equal(room.round, 1);
  assert.equal(a.player.total, 0);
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
  assert.equal(back.find((m) => m.t === 'board').stock, 21);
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
  assert.equal(a.player.board.stock.length, 23);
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
