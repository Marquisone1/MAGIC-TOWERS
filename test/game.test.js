import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Board, COVERED_BY, FACE_DOWN, ROWS, STOCK_CARD_BONUS, STOCK_SIZE, isNeighbour, pileFor, shuffledDeck } from '../server/game.js';

const A = 0, TWO = 1, THREE = 2, SEVEN = 6, EIGHT = 7, Q = 11, K = 12;

/** Baut ein gültiges Deck, bei dem bestimmte Plätze feste Karten haben. */
function deckWith(fixed) {
  const used = new Set(Object.values(fixed));
  const rest = Array.from({ length: 52 }, (_, i) => i).filter((c) => !used.has(c));
  return Array.from({ length: 52 }, (_, i) => fixed[i] ?? rest.shift());
}

/** Setzt einen Spielstand direkt: nur die genannten Turmkarten liegen noch. */
function boardWith({ cards, waste, stock = [] }) {
  const board = new Board(shuffledDeck());
  board.tableau = Array.from({ length: 28 }, (_, i) => cards[i] ?? null);
  board.piles = [waste].flat();
  board.stock = [...stock];
  return board;
}

test('Deck: 52 verschiedene Karten, wirklich gemischt', () => {
  const deck = shuffledDeck();
  assert.equal(new Set(deck).size, 52);
  assert.notDeepEqual(deck, shuffledDeck());
});

test('Aufbau: Reihen 3/6/9/10, 28 Turmkarten, 1 Ablage, 12 im Stapel', () => {
  const deck = shuffledDeck();
  const board = new Board(deck);
  assert.deepEqual(ROWS, [3, 6, 9, 10]);
  assert.equal(board.cardsLeft, 28);
  assert.equal(STOCK_SIZE, 12);
  assert.deepEqual([...board.tableau, ...board.piles, ...board.stock, ...board.extras], deck);
});

test('Ungültige Decks werden abgelehnt', () => {
  const deck = shuffledDeck();
  assert.throws(() => new Board(deck.slice(0, 41)));
  assert.throws(() => new Board([...deck.slice(0, 51), deck[0]]));
});

test('Genau 12 Karten lassen sich ziehen, in der Reihenfolge des Decks', () => {
  const deck = shuffledDeck();
  const board = new Board(deck);
  for (let n = 0; n < 12; n++) {
    assert.equal(board.finished, null);
    assert.deepEqual(board.draw(), { kind: 'draw' });
    assert.deepEqual(board.piles, [deck[29 + n]]);
    assert.equal(board.view().stock, 11 - n);
  }
  assert.equal(board.draw(), null);
  assert.deepEqual(board.piles, [deck[40]]);
  assert.equal(board.score, 0); // Ziehen allein bringt nie Punkte
});

test('Überlappung: Türme teilen sich nur die unterste Reihe', () => {
  assert.deepEqual(COVERED_BY[0], [3, 4]);
  assert.deepEqual(COVERED_BY[2], [7, 8]);
  assert.deepEqual(COVERED_BY[3], [9, 10]);
  assert.deepEqual(COVERED_BY[4], [10, 11]);
  assert.deepEqual(COVERED_BY[5], [12, 13]);
  assert.deepEqual(COVERED_BY[8], [16, 17]);
  assert.deepEqual(COVERED_BY[9], [18, 19]);
  assert.deepEqual(COVERED_BY[17], [26, 27]);
  // Innere Karten der untersten Reihe decken zwei Karten ab, die äußeren eine.
  const count = Array(28).fill(0);
  COVERED_BY.flat().forEach((i) => count[i]++);
  assert.deepEqual(count.slice(18), [1, 2, 2, 2, 2, 2, 2, 2, 2, 1]);
});

test('Start: unterste Reihe offen, 18 Karten verdeckt und ohne Wert in der Ansicht', () => {
  const board = new Board(shuffledDeck());
  const view = board.view();
  assert.deepEqual(view.cards.slice(0, 18), Array(18).fill(FACE_DOWN));
  assert.deepEqual(view.cards.slice(18), board.tableau.slice(18));
  assert.equal(view.stock, 12); // nur die Anzahl, keine Karten
});

test('Nachbarn: genau ±1, Farbe egal, im Kreis über König–Ass–2', () => {
  assert.ok(isNeighbour(SEVEN, EIGHT + 13));
  assert.ok(isNeighbour(EIGHT, SEVEN));
  assert.ok(isNeighbour(K, A + 26));
  assert.ok(isNeighbour(A, K));
  assert.ok(isNeighbour(A, TWO));
  assert.ok(!isNeighbour(K, TWO));
  assert.ok(!isNeighbour(Q, A));
  assert.ok(!isNeighbour(SEVEN, SEVEN + 13));
  assert.ok(!isNeighbour(A, THREE));
});

test('Zug: falscher Wert, verdeckte, fehlende und unsinnige Karten werden abgelehnt', () => {
  const board = new Board(deckWith({ 28: SEVEN, 18: EIGHT, 19: K, 0: EIGHT + 13 }));
  const before = JSON.stringify(board);
  for (const bad of [19, 0, -1, 28, 1.5, '18', null, undefined, NaN, {}]) {
    assert.equal(board.play(bad), null, String(bad));
  }
  assert.equal(JSON.stringify(board), before);
  assert.ok(board.play(18));
  assert.equal(board.play(18), null); // schon abgeräumt
});

test('Aufdecken: erst wenn beide überlappenden Karten weg sind', () => {
  const board = new Board(deckWith({ 28: SEVEN, 18: EIGHT, 19: SEVEN + 13 }));
  board.play(18);
  assert.equal(board.view().cards[9], FACE_DOWN);
  board.play(19);
  assert.equal(board.view().cards[9], board.tableau[9]);
  assert.equal(board.view().cards[10], FACE_DOWN);
});

test('Serie: 100, 200, 300 – Nachziehen setzt zurück', () => {
  const board = new Board(deckWith({ 28: 4, 18: 5, 19: 6, 20: 7, 29: 8, 21: 9 }));
  assert.equal(board.play(18).points, 100);
  assert.equal(board.play(19).points, 200);
  assert.equal(board.play(20).points, 300);
  assert.equal(board.score, 600);
  board.draw();
  assert.equal(board.streak, 0);
  assert.equal(board.piles[0], 8);
  assert.equal(board.stock.length, 11);
  assert.equal(board.play(21).points, 100);
  assert.equal(board.score, 700);
});

test('Turmspitzen: 1000, 2000, 3000 in beliebiger Reihenfolge, zusätzlich zur Serie', () => {
  const board = boardWith({ cards: { 2: 5, 0: 6, 1: 7 }, waste: 4 });
  assert.deepEqual(board.play(2), { kind: 'play', index: 2, pile: 0, opened: false, multi: 1, points: 100, towerBonus: 1000, clearBonus: 0 });
  assert.equal(board.play(0).towerBonus, 2000);
  assert.equal(board.play(1).towerBonus, 3000);
  assert.equal(board.score, 600 + 6000);
  assert.equal(board.finished, 'cleared');
});

test('Alles abgeräumt: 500 je übrige Stapelkarte, danach geht nichts mehr', () => {
  const board = boardWith({ cards: { 0: 5 }, waste: 4, stock: [20, 21, 22] });
  const result = board.play(0);
  assert.equal(STOCK_CARD_BONUS, 500);
  assert.equal(result.clearBonus, 1500);
  assert.equal(result.towerBonus, 3000); // die anderen beiden Spitzen sind schon weg
  assert.equal(board.score, 100 + 3000 + 1500);
  assert.equal(board.draw(), null);

  const last = boardWith({ cards: { 0: 5 }, waste: 4 });
  assert.equal(last.play(0).clearBonus, 0); // Stapel aufgebraucht
});

test('Kein Bonus für den Reststapel, solange noch Karten liegen', () => {
  const board = boardWith({ cards: { 0: 5, 1: K }, waste: 4, stock: [20, 21, 22] });
  assert.equal(board.play(0).clearBonus, 0);
  assert.equal(board.score, 100 + 2000);
});

test('Ende: erst festgefahren, wenn Stapel leer ist und keine Karte passt', () => {
  const board = boardWith({ cards: { 0: SEVEN, 1: K }, waste: A + 13, stock: [THREE, THREE + 13] });
  board.draw();
  assert.equal(board.finished, null);
  board.draw();
  assert.equal(board.finished, 'stuck');
  assert.equal(board.draw(), null);

  const open = boardWith({ cards: { 0: SEVEN, 1: K }, waste: THREE, stock: [A] });
  open.draw(); // Stapel leer, aber der König passt aufs Ass
  assert.equal(open.finished, null);
  open.play(1);
  assert.equal(open.finished, 'stuck');
});

test('Zusatzkarten: nach 3 und 6 Karten in Serie, höchstens drei Ablagen', () => {
  // Von rechts unten nach oben eine einzige Serie; Zusatzkarten sind 41 und 42.
  const deck = [...Array.from({ length: 28 }, (_, i) => 28 - i), 0, ...Array.from({ length: 23 }, (_, i) => 29 + i)];
  const board = new Board(deck);
  for (let n = 1; n <= 28; n++) {
    const last = deck[28 - n];
    const event = board.play(28 - n);
    assert.equal(event.opened, [3, 6].includes(n), `Karte ${n}`);
    assert.equal(board.piles.length, Math.min(3, 1 + Math.floor(n / 3)));
    assert.equal(board.piles[event.pile], last);
    if (event.opened) assert.equal(board.piles.at(-1), 40 + n / 3);
  }
  assert.equal(board.finished, 'cleared');
  assert.equal(board.score, 40_600 + 6000 + 6000);
});

test('Zusatzkarten: Ziehen kostet sie, die nächste Serie bringt neue', () => {
  const board = boardWith({ cards: { 18: 5, 19: 6, 20: 7, 21: 8, 22: 9, 23: 10, 27: K }, waste: 4, stock: [20, 21] });
  board.extras = [Q, 22, 23];
  board.play(18); board.play(19);
  assert.equal(board.play(20).opened, true);
  assert.deepEqual(board.view().piles, [7, Q]);
  board.draw();
  assert.deepEqual([board.piles, board.streak], [[20], 0]);
  assert.equal(board.play(27), null); // der König passte nur auf die Dame, die ist weg
  board.play(21); board.play(22);
  assert.equal(board.play(23).opened, true);
  assert.deepEqual(board.piles, [10, 22]);
});

test('Zusatzkarten: zwei Karten und eine nach dem Ziehen öffnen nichts', () => {
  const board = boardWith({ cards: { 18: 5, 19: 6, 20: 7, 27: K }, waste: 4, stock: [8 + 13, 21] });
  board.play(18); board.play(19); board.draw();
  assert.equal(board.play(20).opened, false);
  assert.equal(board.piles.length, 1);
});

test('Passt eine Karte auf mehrere Ablagen, bleibt möglichst viel spielbar', () => {
  assert.equal(pileFor(5, [4, 6], []), 0); // gleich gut: links
  assert.equal(pileFor(5, [4, 6], [3]), 1); // die 4 wird noch gebraucht
  assert.equal(pileFor(5, [4, 6], [7]), 0);
  assert.equal(pileFor(5, [9, 6], []), 1);
  assert.equal(pileFor(5, [9, 10], []), -1);
});

test('Festgefahren erst, wenn auf keine der Ablagen etwas passt', () => {
  const board = boardWith({ cards: { 0: SEVEN, 1: K }, waste: [THREE, EIGHT], stock: [] });
  assert.equal(board.hasMoves(), true);
  board.play(0);
  assert.equal(board.finished, 'stuck');
});

test('Tempo: nach 3 schnellen Karten doppelt, nach 6 dreifach, höchstens dreifach', () => {
  const deck = [...Array.from({ length: 28 }, (_, i) => 28 - i), 0, ...Array.from({ length: 23 }, (_, i) => 29 + i)];
  const board = new Board(deck);
  const seen = [];
  for (let n = 1; n <= 28; n++) seen.push(board.play(28 - n, n * 1000).multi);
  assert.deepEqual(seen, [1, 1, 1, 2, 2, 2, ...Array(22).fill(3)]);
  // Multipliziert werden nur die Serienpunkte, nicht Turmspitzen und Reststapel.
  assert.equal(board.score, 600 + 3000 + 115_500 + 6000 + 6000);
});

test('Tempo: eine Pause setzt zurück, Ziehen allein nicht', () => {
  const deck = [...Array.from({ length: 28 }, (_, i) => 28 - i), 0, ...Array.from({ length: 23 }, (_, i) => 29 + i)];
  const board = new Board(deck);
  let now = 0;
  for (let i = 27; i > 23; i--) board.play(i, now += 1000);
  assert.deepEqual(board.view(now).tempo, { multi: 2, left: 3000, full: 3000 });
  assert.deepEqual(board.view(now + 1000).tempo, { multi: 2, left: 2000, full: 3000 });
  board.draw();
  assert.equal(board.view(now + 1000).tempo.multi, 2);
  assert.deepEqual(board.view(now + 3250).tempo, { multi: 1, left: 0, full: 3000 });
  board.piles[0] = deck[24];
  assert.equal(board.play(23, now + 3250).multi, 1);
  assert.equal(board.view(now + 3250).tempo.multi, 1);
});

test('Tempo: ohne Zeitangabe oder mit Fenster 0 bleibt es beim einfachen Wert', () => {
  const deck = [...Array.from({ length: 28 }, (_, i) => 28 - i), 0, ...Array.from({ length: 23 }, (_, i) => 29 + i)];
  const [plain, off] = [new Board(deck), new Board(deck, 0)];
  for (let i = 27; i >= 0; i--) { plain.play(i); off.play(i, 5); }
  assert.deepEqual([plain.score, off.score], [52_600, 52_600]);
});

test('500 zufällige Partien: Kartenzahl und Punkte bleiben stimmig', () => {
  for (let n = 0; n < 500; n++) {
    const board = new Board(shuffledDeck());
    let expected = 0, streak = 0, tips = 0;
    while (!board.finished) {
      const i = board.tableau.findIndex((_, k) => board.canPlay(k));
      if (i < 0) { board.draw(); streak = 0; continue; }
      board.play(i);
      expected += 100 * ++streak + (i < 3 ? 1000 * ++tips : 0);
      if (board.cardsLeft === 0) expected += 500 * board.stock.length;
    }
    assert.equal(board.score, expected);
    assert.ok(board.finished === 'cleared' ? board.cardsLeft === 0 : board.stock.length === 0);
  }
});
