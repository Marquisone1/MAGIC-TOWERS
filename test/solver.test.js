import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Board, COVERED_BY, isNeighbour, rankOf, shuffledDeck } from '../server/game.js';
import { Room } from '../server/room.js';
import { DRAW, chainDeal, clears, solvableDeck, solve } from '../server/solver.js';

const NO_LIMIT = 2 ** 20;
const ACE = 0, TWO = 1, KING = 12;

/** Spielt die Zugliste auf einem echten Brett nach; jeder Zug muss gültig sein. */
function replay(deck, moves) {
  const board = new Board(deck);
  for (const move of moves) assert.ok(move === DRAW ? board.draw() : board.play(move), `Zug ${move}`);
  return board;
}

function assertDeck(deck) {
  assert.deepEqual([...deck].sort((a, b) => a - b), Array.from({ length: 52 }, (_, i) => i));
}

/** Verteilt Karten nach Vorgabe (Platz → Wert), den Rest beliebig. */
function dealRanks(ranks) {
  const left = Array.from({ length: 52 }, (_, i) => i);
  const deck = Array(52);
  for (const [i, rank] of Object.entries(ranks)) {
    [deck[i]] = left.splice(left.findIndex((c) => rankOf(c) === rank), 1);
  }
  for (let i = 0; i < 52; i++) deck[i] ??= left.shift();
  return deck;
}

/** Zweite, bewusst schlichte Suche ohne jede Abkürzung als Vergleich. */
function bruteForce(deck) {
  let states = new Map([[`${2 ** 28 - 1},${rankOf(deck[28])}`, [2 ** 28 - 1, deck[28]]]]);
  for (let drawn = 0; ; drawn++) {
    const open = [...states.values()];
    for (let state; (state = open.pop());) {
      const [left, waste] = state;
      if (left === 0) return true;
      for (let i = 0; i < 28; i++) {
        if (!(left >> i & 1) || COVERED_BY[i].some((c) => left >> c & 1) || !isNeighbour(deck[i], waste)) continue;
        const next = [left & ~(1 << i), deck[i]];
        const key = `${next[0]},${rankOf(deck[i])}`;
        if (!states.has(key)) states.set(key, next) && open.push(next);
      }
    }
    if (drawn === 12) return false;
    const waste = deck[29 + drawn];
    states = new Map([...states.values()].map(([left]) => [`${left},${rankOf(waste)}`, [left, waste]]));
  }
}

test('Lösbar: fortlaufende Kette ohne Nachziehen', () => {
  // Ablage Ass, dann von rechts unten bis zur ersten Spitze immer eins höher.
  const deck = dealRanks(Object.fromEntries(Array.from({ length: 29 }, (_, n) => [28 - n, n % 13])));
  const { solvable, moves } = solve(deck, NO_LIMIT);
  assert.equal(solvable, true);
  assert.equal(replay(deck, moves).finished, 'cleared');
  assert.equal(moves.filter((m) => m !== DRAW).length, 28);
});

test('Unlösbar: Asse im Turm, alle Zweien und Könige aus dem Spiel', () => {
  const out = [TWO, TWO, TWO, TWO, KING, KING, KING, KING];
  const deck = dealRanks({ 0: ACE, ...Object.fromEntries(out.map((rank, n) => [44 + n, rank])) });
  assert.deepEqual({ ...solve(deck, NO_LIMIT), nodes: 0 }, { solvable: false, moves: null, nodes: 0 });
});

test('Unlösbar: alles, was aufs Ass passt, liegt darunter', () => {
  const under = new Set([22]); // Platz in der untersten Reihe und alles, was er mit verdeckt
  for (let i = 17; i >= 0; i--) if (COVERED_BY[i].some((c) => under.has(c))) under.add(i);
  under.delete(22);
  const places = [...under, 51, 50, 49, 48, 47, 46, 45, 44].slice(0, 8);
  const partners = [TWO, KING, TWO, KING, TWO, KING, TWO, KING];
  const deck = dealRanks({ 22: ACE, ...Object.fromEntries(places.map((i, n) => [i, partners[n]])) });
  assert.equal(solve(deck, NO_LIMIT).solvable, false);
  assert.equal(bruteForce(deck), false);
});

test('Der Löser urteilt wie eine schlichte vollständige Suche', () => {
  for (let n = 0; n < 15; n++) {
    const deck = shuffledDeck();
    const { solvable, moves } = solve(deck, NO_LIMIT);
    assert.equal(solvable, bruteForce(deck), deck.join());
    if (solvable) assert.equal(replay(deck, moves).finished, 'cleared');
  }
});

test('Suchgrenze: bricht ab, ohne etwas zu behaupten', () => {
  for (let n = 0; n < 200; n++) {
    const { solvable, moves, nodes } = solve(shuffledDeck(), 50);
    assert.ok(nodes <= 51);
    assert.equal(moves !== null, solvable === true);
  }
});

test('Gegenprobe lehnt unvollständige und ungültige Zuglisten ab', () => {
  const { deck, moves } = chainDeal();
  assert.equal(clears(deck, moves), true);
  assert.equal(clears(deck, moves.slice(0, -1)), false);
  assert.equal(clears(deck, [0, ...moves]), false);
  assert.equal(clears(deck, [...moves, DRAW]), false);
  assert.equal(clears(deck, []), false);
});

test('1000 ausgeteilte Decks: vollständig, verschieden und nachweislich lösbar', () => {
  const seen = new Set();
  for (let n = 0; n < 1000; n++) {
    const deck = solvableDeck();
    assertDeck(deck);
    seen.add(deck.join());
    const { solvable, moves } = solve(deck, NO_LIMIT);
    assert.equal(solvable, true);
    assert.equal(replay(deck, moves).finished, 'cleared');
  }
  assert.equal(seen.size, 1000);
});

test('Notverteilung geht immer auf', () => {
  for (let n = 0; n < 2000; n++) {
    const { deck, moves } = chainDeal();
    assertDeck(deck);
    assert.equal(replay(deck, moves).finished, 'cleared');
  }
});

test('Schlägt jede Suche fehl, kommt die Notverteilung', () => {
  // Dieser „Zufall“ mischt immer gleich, und an dem Deck beißt sich die Suche die Zähne aus.
  let calls = 0;
  const stuck = (n) => (calls++, Math.floor(n / 3));
  assert.notEqual(solve(shuffledDeck(stuck)).solvable, true);
  calls = 0;
  const deck = solvableDeck(stuck);
  assert.ok(calls > 60 * 51); // alle Versuche verbraucht
  assertDeck(deck);
  assert.deepEqual(deck, chainDeal(stuck).deck);
  assert.equal(solve(deck, NO_LIMIT).solvable, true);
});

test('Räume teilen ohne weitere Angabe nur lösbare Decks aus', () => {
  assert.equal(new Room('1234').newDeck, solvableDeck);
});
