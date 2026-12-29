// Reine Spiellogik – ohne Netzwerk, ohne Uhr. Der Server ist die einzige Instanz,
// die ein Board im Ganzen kennt; Clients bekommen nur view().
import { randomInt } from 'node:crypto';

// Karte = Zahl 0..51. Wert = karte % 13 (0 = Ass … 12 = König), Farbe = karte / 13.
export const rankOf = (card) => card % 13;

export const ROWS = [3, 6, 9, 10];
export const TABLEAU_SIZE = 28;
export const TIPS = [0, 1, 2];
export const STOCK_SIZE = 12; // so viele Karten kann man pro Runde ziehen
export const STOCK_CARD_BONUS = 500; // je übrige Stapelkarte, nur wenn alles abgeräumt ist

const ROW_START = [0, 3, 9, 18];

// COVERED_BY[i] = die zwei Karten der nächsten Reihe, die auf Karte i liegen.
export const COVERED_BY = (() => {
  const covers = [];
  for (let i = 0; i < 3; i++) covers.push([ROW_START[1] + 2 * i, ROW_START[1] + 2 * i + 1]);
  for (let i = 0; i < 6; i++) {
    const left = ROW_START[2] + 3 * Math.floor(i / 2) + (i % 2);
    covers.push([left, left + 1]);
  }
  for (let i = 0; i < 9; i++) covers.push([ROW_START[3] + i, ROW_START[3] + i + 1]);
  for (let i = 0; i < 10; i++) covers.push([]);
  return covers;
})();

export const FACE_DOWN = -1;

export function shuffledDeck(random = randomInt) {
  const deck = Array.from({ length: 52 }, (_, i) => i);
  for (let i = deck.length - 1; i > 0; i--) {
    const j = random(i + 1);
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}

/** Genau eins höher oder niedriger, im Kreis (König – Ass – 2). */
export function isNeighbour(a, b) {
  const diff = Math.abs(rankOf(a) - rankOf(b));
  return diff === 1 || diff === 12;
}

export class Board {
  /** deck: 28 Turmkarten, die erste Ablagekarte, 12 Karten Nachziehstapel; die letzten 11 bleiben aus dem Spiel. */
  constructor(deck) {
    if (deck.length !== 52 || new Set(deck).size !== 52) throw new Error('Ungültiges Kartendeck');
    this.tableau = deck.slice(0, TABLEAU_SIZE); // null = abgeräumt
    this.waste = deck[TABLEAU_SIZE];
    this.stock = deck.slice(TABLEAU_SIZE + 1, TABLEAU_SIZE + 1 + STOCK_SIZE);
    this.streak = 0;
    this.score = 0;
    this.finished = null; // null | 'cleared' | 'stuck'
  }

  get cardsLeft() {
    return this.tableau.filter((c) => c !== null).length;
  }

  get towers() {
    return TIPS.map((i) => this.tableau[i] === null);
  }

  isFree(i) {
    return this.tableau[i] !== null && COVERED_BY[i].every((c) => this.tableau[c] === null);
  }

  canPlay(i) {
    return Number.isInteger(i) && i >= 0 && i < TABLEAU_SIZE && this.isFree(i)
      && isNeighbour(this.tableau[i], this.waste);
  }

  hasMoves() {
    return this.stock.length > 0 || this.tableau.some((_, i) => this.canPlay(i));
  }

  /** Spielt Turmkarte i. Liefert das Ergebnis oder null, wenn der Zug ungültig ist. */
  play(i) {
    if (this.finished || !this.canPlay(i)) return null;
    this.waste = this.tableau[i];
    this.tableau[i] = null;
    this.streak += 1;

    const points = this.streak * 100;
    const towerBonus = TIPS.includes(i) ? this.towers.filter(Boolean).length * 1000 : 0;
    const cleared = this.cardsLeft === 0;
    const clearBonus = cleared ? this.stock.length * STOCK_CARD_BONUS : 0;
    this.score += points + towerBonus + clearBonus;

    if (cleared) this.finished = 'cleared';
    else if (!this.hasMoves()) this.finished = 'stuck';
    return { kind: 'play', index: i, points, towerBonus, clearBonus };
  }

  /** Zieht vom Nachziehstapel; beendet die Serie. */
  draw() {
    if (this.finished || this.stock.length === 0) return null;
    this.waste = this.stock.shift();
    this.streak = 0;
    if (!this.hasMoves()) this.finished = 'stuck';
    return { kind: 'draw' };
  }

  /** Was der Spieler sehen darf: verdeckte Karten und Stapel ohne Werte. */
  view() {
    return {
      cards: this.tableau.map((c, i) => (c === null ? null : this.isFree(i) ? c : FACE_DOWN)),
      waste: this.waste,
      stock: this.stock.length,
      streak: this.streak,
      score: this.score,
      towers: this.towers,
      finished: this.finished,
    };
  }
}
