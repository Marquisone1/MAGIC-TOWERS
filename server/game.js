// Reine Spiellogik – ohne Netzwerk, ohne eigene Uhr (Zeiten kommen als Zahl herein). Der Server ist die einzige Instanz,
// die ein Board im Ganzen kennt; Clients bekommen nur view().
import { randomInt } from 'node:crypto';

// Karte = Zahl 0..51. Wert = karte % 13 (0 = Ass … 12 = König), Farbe = karte / 13.
export const rankOf = (card) => card % 13;

export const ROWS = [3, 6, 9, 10];
export const TABLEAU_SIZE = 28;
export const TIPS = [0, 1, 2];
export const STOCK_SIZE = 12; // so viele Karten kann man pro Runde ziehen
export const MAX_PILES = 3; // so viele offene Ablagekarten kann es gleichzeitig geben
export const COMBO = 3; // je so viele Karten in Serie springt die nächste Ablage auf
export const TEMPO = 3000; // ms: so schnell muss die nächste Karte folgen, damit das Tempo hält
export const MAX_MULTI = 3; // nach 3 schnellen Karten zählt jede doppelt, nach 6 dreifach
const LATENCY = 250; // Nachsicht für den Weg durchs Netz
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

export const fits = (card, piles) => piles.some((top) => isNeighbour(card, top));

/**
 * Auf welche Ablage eine Karte kommt. Passt sie auf mehrere, dann dorthin, wo danach die
 * meisten der sichtbaren offenen Karten spielbar bleiben; bei Gleichstand möglichst links.
 * open: die übrigen offenen Karten vor dem Zug, damit frisch Aufgedecktes nichts verrät.
 */
export function pileFor(card, piles, open) {
  let best = -1;
  let most = -1;
  piles.forEach((top, p) => {
    if (!isNeighbour(card, top)) return;
    const after = piles.with(p, card);
    const playable = open.filter((c) => fits(c, after)).length;
    if (playable > most) [best, most] = [p, playable];
  });
  return best;
}

export class Board {
  /**
   * deck: 28 Turmkarten, die erste Ablagekarte, 12 Karten Nachziehstapel, 2 Zusatzkarten;
   * die letzten 9 bleiben aus dem Spiel.
   */
  constructor(deck, tempo = TEMPO) {
    if (deck.length !== 52 || new Set(deck).size !== 52) throw new Error('Ungültiges Kartendeck');
    this.tableau = deck.slice(0, TABLEAU_SIZE); // null = abgeräumt
    this.piles = [deck[TABLEAU_SIZE]]; // oberste Karte jeder offenen Ablage
    const extras = TABLEAU_SIZE + 1 + STOCK_SIZE;
    this.stock = deck.slice(TABLEAU_SIZE + 1, extras);
    this.extras = deck.slice(extras, extras + MAX_PILES - 1);
    this.streak = 0;
    this.tempo = tempo;
    this.quick = 0; // Karten, die ohne Pause aufeinander folgten; Ziehen unterbricht das nicht
    this.playedAt = null;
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
      && fits(this.tableau[i], this.piles);
  }

  hasMoves() {
    return this.stock.length > 0 || this.tableau.some((_, i) => this.canPlay(i));
  }

  isQuick(now) {
    return this.tempo > 0 && this.playedAt !== null && now !== null && now - this.playedAt < this.tempo + LATENCY;
  }

  /** Womit eine jetzt gespielte Karte multipliziert wird. */
  multi(now) {
    return this.isQuick(now) ? Math.min(MAX_MULTI, 1 + Math.floor(this.quick / 3)) : 1;
  }

  /**
   * Spielt Turmkarte i. Liefert das Ergebnis oder null, wenn der Zug ungültig ist.
   * now: Zeitpunkt in ms; ohne Zeit gibt es keinen Tempo-Bonus.
   */
  play(i, now = null) {
    if (this.finished || !this.canPlay(i)) return null;
    const card = this.tableau[i];
    const open = this.tableau.filter((_, k) => k !== i && this.isFree(k));
    const pile = pileFor(card, this.piles, open);
    // Die zuletzt gespielte oder gezogene Karte liegt immer obenauf. Deshalb geht jeder
    // Lösungsweg, der mit einer Ablage auskommt, auch mit den zusätzlichen auf.
    this.piles[pile] = card;
    this.tableau[i] = null;
    this.streak += 1;

    const multi = this.multi(now);
    this.quick = this.isQuick(now) ? this.quick + 1 : 1;
    this.playedAt = now;

    const points = this.streak * 100 * multi;
    const towerBonus = TIPS.includes(i) ? this.towers.filter(Boolean).length * 1000 : 0;
    const cleared = this.cardsLeft === 0;
    const clearBonus = cleared ? this.stock.length * STOCK_CARD_BONUS : 0;
    this.score += points + towerBonus + clearBonus;

    const opened = !cleared && this.streak % COMBO === 0 && this.piles.length < MAX_PILES;
    if (opened) this.piles.push(this.extras.shift());

    if (cleared) this.finished = 'cleared';
    else if (!this.hasMoves()) this.finished = 'stuck';
    return { kind: 'play', index: i, pile, opened, multi, points, towerBonus, clearBonus };
  }

  /** Zieht vom Nachziehstapel auf die erste Ablage; beendet die Serie, die anderen Ablagen bleiben. */
  draw() {
    if (this.finished || this.stock.length === 0) return null;
    this.piles[0] = this.stock.shift();
    this.streak = 0;
    if (!this.hasMoves()) this.finished = 'stuck';
    return { kind: 'draw' };
  }

  /** Was der Spieler sehen darf: verdeckte Karten und Stapel ohne Werte. */
  view(now = null) {
    const running = !this.finished && this.isQuick(now);
    return {
      cards: this.tableau.map((c, i) => (c === null ? null : this.isFree(i) ? c : FACE_DOWN)),
      piles: [...this.piles],
      stock: this.stock.length,
      streak: this.streak,
      tempo: {
        multi: running ? this.multi(now) : 1,
        left: running ? Math.min(this.tempo, Math.max(0, this.tempo - (now - this.playedAt))) : 0,
        full: this.tempo,
      },
      score: this.score,
      towers: this.towers,
      finished: this.finished,
    };
  }
}
