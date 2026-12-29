import { beforeEach, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { Board } from '../server/game.js';
import { BOT_NAMES, DRAW, LEVELS, chooseMove, thinkTime } from '../server/bot.js';
import { ROUNDS, Room } from '../server/room.js';
import { solvableDeck } from '../server/solver.js';

const COUNTDOWN = 3500, ROUND = 120_000;

function client(room, name) {
  const inbox = [];
  const send = (m) => inbox.push(m);
  const player = room.addPlayer(name, send);
  room.connect(player, send);
  return { player, inbox, send, last: (t) => inbox.findLast((m) => m.t === t) };
}

/** Eine Person gegen Bots, Runde läuft. */
function solo(levels, options) {
  const room = new Room('1234', options);
  const anna = client(room, 'Anna');
  for (const level of levels) assert.equal(room.addBot(anna.player, level), null);
  assert.equal(room.start(anna.player), null);
  mock.timers.tick(COUNTDOWN);
  assert.equal(room.phase, 'playing');
  return { room, anna, bots: room.bots };
}

/** Spielt gierig, bis nichts mehr geht. */
function playOut(room, player) {
  while (!player.board.finished) {
    const move = chooseMove(player.board.view(), 'schwer');
    if (move === DRAW) room.draw(player);
    else room.play(player, move);
  }
}

beforeEach(() => {
  mock.timers.reset();
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
});

test('Bot: jede Stärke spielt nur gültige Züge zu Ende, stärkere holen mehr', () => {
  const total = {};
  for (let n = 0; n < 150; n++) {
    const deck = solvableDeck();
    for (const level of Object.keys(LEVELS)) {
      const board = new Board(deck);
      for (let moves = 0; !board.finished; moves++) {
        const move = chooseMove(board.view(), level);
        assert.ok(move === DRAW ? board.draw() : board.play(move), `${level}: ungültiger Zug ${move}`);
        assert.ok(moves < 41);
      }
      assert.equal(chooseMove(board.view(), level), null);
      total[level] = (total[level] ?? 0) + board.score;
    }
  }
  assert.ok(total.leicht < total.mittel && total.mittel < total.schwer, JSON.stringify(total));
});

test('Bot: verdeckte Karten ändern seine Entscheidung nicht', () => {
  const deck = solvableDeck();
  const other = [...deck.slice(0, 18).reverse(), ...deck.slice(18, 29), ...deck.slice(29).reverse()];
  for (const level of Object.keys(LEVELS)) {
    const half = () => 0.5;
    assert.equal(chooseMove(new Board(deck).view(), level, half), chooseMove(new Board(other).view(), level, half));
  }
});

test('Bot: Bedenkzeit bleibt im Rahmen der Stärke', () => {
  for (const [level, { pace }] of Object.entries(LEVELS)) {
    assert.equal(thinkTime(level, () => 0), pace[0]);
    assert.equal(thinkTime(level, () => 1), pace[1]);
  }
});

test('Lobby: nur der Host holt und entfernt Bots, höchstens bis der Raum voll ist', () => {
  const room = new Room('1234');
  const anna = client(room, 'Anna');
  const ben = client(room, 'Ben');
  assert.equal(room.addBot(ben.player, 'leicht'), 'botsByHost');
  for (const odd of ['gott', 'toString', null, {}, 5]) assert.equal(room.addBot(anna.player, odd), null);
  assert.equal(room.bots.length, 0);
  for (let i = 0; i < 4; i++) assert.equal(room.addBot(anna.player, 'mittel'), null);
  assert.equal(room.addBot(anna.player, 'mittel'), 'full');
  assert.deepEqual(room.bots.map((b) => b.name), BOT_NAMES.slice(0, 4));

  assert.equal(room.removeBot(ben.player, room.bots[0].id), 'botsByHost');
  room.removeBot(anna.player, ben.player.id); // Menschen lassen sich so nicht hinauswerfen
  assert.equal(room.players.length, 6);
  room.removeBot(anna.player, room.bots[0].id);
  assert.equal(room.players.length, 5);
  room.addBot(anna.player, 'schwer');
  assert.equal(new Set(room.players.map((p) => p.name)).size, 6);
  const shown = anna.last('room').players.at(-1);
  assert.deepEqual([shown.bot, shown.connected, shown.ready], ['schwer', true, true]);
});

test('Lobby: Im vollen Raum macht ein Bot Platz für einen Menschen', () => {
  const room = new Room('1234');
  const anna = client(room, 'Anna');
  for (let i = 0; i < 5; i++) room.addBot(anna.player, 'leicht');
  assert.equal(room.joinProblem(), null);
  client(room, 'Ben');
  assert.equal(room.players.length, 6);
  assert.equal(room.bots.length, 4);
});

test('Bots leiten nie den Raum und halten ihn nicht am Leben', () => {
  const room = new Room('1234');
  const anna = client(room, 'Anna');
  room.addBot(anna.player, 'leicht');
  room.leave(anna.player);
  assert.equal(room.host, null);
  assert.equal(room.findByToken(null), undefined);
  mock.timers.tick(5 * 60_000 + 1);
  room.tick();
  assert.equal(room.isDead(), true);
  const ben = client(room, 'Ben');
  assert.equal(room.host, ben.player);
});

test('Allein gegen Bots: sie spielen selbst, ganze Partie und noch einmal', () => {
  const { room, anna, bots } = solo(['leicht', 'schwer']);
  mock.timers.tick(1000);
  assert.ok(bots.every((b) => b.board.stock.length === 12 && b.board.score === 0), 'erst schauen');
  for (let round = 1; round <= ROUNDS; round++) {
    assert.equal(room.round, round);
    for (let s = 0; s < ROUND / 100 && room.phase === 'playing'; s++) {
      mock.timers.tick(100);
      if (s === 100 && anna.player.board) playOut(room, anna.player);
    }
    assert.equal(room.phase, round < ROUNDS ? 'roundEnd' : 'gameEnd');
    assert.ok(room.timeline.elapsed < 90_000, 'fertige Menschen warten nicht lange auf Bots');
    assert.ok(bots.every((b) => (b.out ?? round) < round || (b.board.finished && b.rounds.length === round)));
    if (round < ROUNDS) {
      room.setReady(anna.player);
      assert.equal(room.phase, 'countdown');
      mock.timers.tick(COUNTDOWN);
    }
  }
  assert.ok(bots[1].total > 0);
  room.setReady(anna.player);
  assert.equal(room.phase, 'countdown');
  assert.equal(bots[1].total, 0);
});

test('Bots ziehen weiter, wenn alle Menschen kurz weg sind, danach wartet die Partie', () => {
  const { room, anna, bots } = solo(['mittel']);
  room.disconnect(anna.player);
  for (let t = 0; t < ROUND; t += 500) mock.timers.tick(500); // in Schritten, sonst laufen Folgezüge nicht mit
  assert.equal(room.phase, 'roundEnd');
  assert.ok(bots[0].board.finished);
  mock.timers.tick(60_000);
  assert.equal(room.waitingForAnyone, true);
  room.connect(anna.player, anna.send);
  assert.equal(room.phase, 'countdown');
});

test('Nach destroy() zieht kein Bot mehr', () => {
  const { room, bots } = solo(['schwer']);
  room.destroy();
  mock.timers.tick(60_000);
  assert.equal(bots[0].points.length, 0);
  assert.equal(bots[0].board.stock.length, 12);
});
