// Auszeichnungen: rein aus Zahlen, dazu einmal über echte Züge im Raum.
import { beforeEach, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { allAwards, computeAwards, newFeats, noteCard, noteRound } from '../server/awards.js';
import { Room } from '../server/room.js';
import { DRAW, chainDeal } from '../server/solver.js';

const player = (id, rounds, feats = {}) => ({ id, rounds, feats: { ...newFeats(), ...feats } });
/** Rangliste wie im Raum: wer länger dabei war, steht vorn, sonst zählt die Summe. */
function awards(...players) { return give(allAwards, players); }
const shown = (...players) => give(computeAwards, players);
function give(how, players) {
  const sum = (p) => p.rounds.reduce((a, b) => a + b, 0);
  const better = (a, b) => a.rounds.length > b.rounds.length || (a.rounds.length === b.rounds.length && sum(a) > sum(b));
  const ranking = players.map((p) => ({ id: p.id, place: 1 + players.filter((o) => better(o, p)).length })).sort((a, b) => a.place - b.place);
  return how(players, ranking);
}

test('Jede Auszeichnung geht an den Besten darin, auch an Ausgeschiedene', () => {
  assert.deepEqual(awards(
    player('a', [900, 900, 900], { streak: 9, tower: 30_000, triple: 4 }),
    player('b', [500, 500, 500], { streak: 12, tower: 40_000, triple: 4, close: 1 }),
    player('c', [100], { streak: 3, tower: 12_000, close: 2 }),
  ), [
    { kind: 'streak', ids: ['b'], value: 12 },
    { kind: 'tower', ids: ['c'], value: 12_000 },
    { kind: 'triple', ids: ['a', 'b'], value: 4 },
    { kind: 'close', ids: ['c'], value: 2 },
    { kind: 'start', ids: ['a'], value: 900 },
  ]);
  assert.deepEqual(awards(
    player('a', [1, 9], { cards: 40, spent: 80_000 }),
    player('b', [1, 2], { missed: 700, cards: 20, spent: 90_000 }),
    player('c', [1], { missed: 0, cards: 9, spent: 90_000 }),
  ), [{ kind: 'missed', ids: ['c'], value: 0 }, { kind: 'calm', ids: ['b'], value: 4500 }]);
});

test('Das Blatt zeigt höchstens fünf und bedenkt möglichst viele, von hinten angefangen', () => {
  const best = { streak: 20, tower: 9000, triple: 50, close: 4 };
  const list = shown(player('a', [900, 900], best), player('b', [500, 500], { missed: 5, cards: 20, spent: 20_000 }), player('c', [100], { cards: 20, spent: 90_000 }));
  assert.deepEqual(list.map((x) => [x.kind, ...x.ids]), [['streak', 'a'], ['tower', 'a'], ['triple', 'a'], ['missed', 'b'], ['calm', 'c']]);
});

test('Nichts wird vergeben, wenn alle gleich gut waren oder niemand etwas geschafft hat', () => {
  assert.deepEqual(awards(player('a', [0]), player('b', [0])), []);
  assert.deepEqual(awards(player('a', [5], { streak: 6 }), player('b', [5], { streak: 6 })), []);
  assert.deepEqual(awards(player('a', [5], { streak: 6 })), [], 'allein übrig');
  assert.deepEqual(awards(player('a', [], {}), player('b', [])), []);
});

test('Aufholjagd: vom schlechtesten Platz zum Endplatz; bei gleichem Sprung zählt, wer weiter vorn ankam', () => {
  const only = (...players) => awards(...players).filter((a) => a.kind === 'comeback');
  assert.deepEqual(only(player('a', [100, 900]), player('b', [500, 100])), [{ kind: 'comeback', ids: ['a'], from: 2, to: 1 }]);
  assert.deepEqual(only(player('a', [500, 0, 900]), player('b', [400, 400, 400]), player('c', [300, 300, 300])),
    [{ kind: 'comeback', ids: ['a'], from: 3, to: 1 }]);
  // c springt von 4 auf 3, a von 2 auf 1.
  assert.deepEqual(only(player('a', [80, 100]), player('b', [90, 0]), player('c', [10, 50]), player('d', [20, 0])),
    [{ kind: 'comeback', ids: ['a'], from: 2, to: 1 }]);
  assert.deepEqual(only(player('a', [900, 900]), player('b', [100, 100])), []);
});

test('Mitzählen: beste Serie, frühester Turm, dreifache Karten, knappe Runden', () => {
  const feats = newFeats();
  noteCard(feats, { multi: 3, towerBonus: 1000 }, 8, 20_000);
  noteCard(feats, { multi: 2, towerBonus: 2000 }, 2, 9000);
  noteCard(feats, { multi: 3, towerBonus: 0 }, 5, 1000);
  noteRound(feats, 0);
  noteCard(feats, { multi: 1, towerBonus: 0 }, 1, 4000);
  for (const [left, missed] of [[1], [3], [4, null], [28, 250]]) noteRound(feats, left, missed);
  assert.deepEqual(feats, { streak: 8, tower: 9000, triple: 2, close: 2, missed: 250, cards: 4, spent: 24_000, last: 0 });
});

beforeEach(() => {
  mock.timers.reset();
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
});

test('Im Raum: Züge zählen, erst am Partieende stehen die Auszeichnungen da, die nächste Partie beginnt leer', () => {
  const { deck, moves } = chainDeal();
  const room = new Room('1234', { deck: () => deck });
  const inbox = [];
  const [a, b] = ['Anna', 'Ben'].map((name) => room.addPlayer(name, (m) => inbox.push(m)));
  room.setRounds(a, 5);
  room.start(a);
  for (let round = 1; round <= 5; round++) {
    mock.timers.tick(3500);
    assert.equal(room.phase, 'playing');
    if (round === 1) {
      mock.timers.tick(4000);
      for (const move of moves) {
        if (move === DRAW) room.draw(a);
        else room.play(a, move);
      }
      assert.equal(a.board.finished, 'cleared');
    }
    mock.timers.tick(120_000);
    if (round < 5) {
      assert.equal(room.view().awards, null);
      room.setReady(a);
      room.setReady(b);
    }
  }
  const given = room.view().awards;
  assert.deepEqual(given.map((x) => [x.kind, x.ids]), [['streak', [a.id]], ['tower', [a.id]], ['triple', [a.id]], ['start', [a.id]], ['calm', [a.id]]]);
  assert.equal(given[1].value, 4000);
  room.leave(a);
  assert.deepEqual(room.view().awards, given, 'bleibt stehen, wenn jemand geht');
  room.addPlayer('Cem', () => {});
  room.players.forEach((p) => room.setReady(p));
  assert.equal(room.phase, 'countdown');
  assert.deepEqual([room.awards, b.feats], [null, newFeats()]);
});
