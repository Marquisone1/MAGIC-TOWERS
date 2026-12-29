// Prüft, ob eine Verteilung vollständig abgeräumt werden kann, und liefert nur solche.
// Läuft synchron im einzigen Serverprozess, deshalb ist jede Suche hart begrenzt.
// Lösbarkeit und Lösungsweg bleiben hier: Clients erfahren davon nichts.
import { randomInt } from 'node:crypto';
import { Board, COVERED_BY, STOCK_SIZE, TABLEAU_SIZE, isNeighbour, rankOf, shuffledDeck } from './game.js';

/** Eintrag „ziehen“ in einer Zugliste; alle anderen Einträge sind Plätze im Turm. */
export const DRAW = -1;

// Gesucht wird mit einer einzigen Ablage. Wer unterwegs weitere öffnet, hat es nur leichter:
// Jeder so gefundene Weg gilt auch dann (siehe Board.play).
//
// Etwa jede dritte Verteilung ist lösbar, gut jede fünfte wird innerhalb der Grenze gelöst.
// Dass alle Versuche scheitern, passiert so rechnerisch einmal in rund einer Million Runden.
const NODES_PER_DEAL = 4096;
const MAX_DEALS = 60;

const RANKS = 13;
const FULL = 2 ** TABLEAU_SIZE - 1;
const COVER_MASK = COVERED_BY.map((cards) => cards.reduce((mask, i) => mask | (1 << i), 0));

const below = (rank) => (rank === 0 ? RANKS - 1 : rank - 1);
const above = (rank) => (rank === RANKS - 1 ? 0 : rank + 1);

/**
 * Tiefensuche über (liegende Karten, gezogene Karten, Wert der Ablage).
 * solvable: true mit Zugliste, false = bewiesen unlösbar, null = Grenze erreicht.
 */
export function solve(deck, maxNodes = NODES_PER_DEAL) {
  const ranks = deck.map(rankOf);
  const moves = [];
  let nodes = 0;

  // Sackgassen als Hashtabelle: Schlüssel = liegende Karten (28 Bit) + gezogene (4 Bit),
  // Inhalt = ein Bit je Ablagewert. Höchstens ein Eintrag je Knoten, also nie über halb voll.
  const bits = 33 - Math.clz32(maxNodes - 1);
  const keys = new Int32Array(2 ** bits);
  const dead = new Uint16Array(2 ** bits);
  const slotOf = (key) => {
    let slot = Math.imul(key, 0x9e3779b1) >>> (32 - bits);
    while (keys[slot] !== 0 && keys[slot] !== key) slot = (slot + 1) & (keys.length - 1);
    return slot;
  };

  // Je Wert: wie viele Karten liegen noch im Turm (need) und wie viele könnten noch
  // Ablage sein (supply = Turm + Reststapel + jetzige Ablage).
  const need = new Int8Array(RANKS);
  const supply = new Int8Array(RANKS);
  for (let i = 0; i < TABLEAU_SIZE; i++) need[ranks[i]]++;
  for (let i = 0; i <= TABLEAU_SIZE + STOCK_SIZE; i++) supply[ranks[i]]++;

  /**
   * Jede Turmkarte braucht eine eigene Ablagekarte mit Nachbarwert. Haben die Werte
   * r, r+2, r+4 … zusammen mehr Karten als ihre Nachbarn, ist der Stand verloren.
   */
  function hopeless() {
    for (let start = 0; start < RANKS; start++) {
      let missing = -supply[below(start)];
      for (let rank = start, n = 0; n < 5; n++) {
        missing += need[rank] - supply[above(rank)];
        if (missing > 0) return true;
        rank = above(above(rank));
      }
    }
    return false;
  }

  function search(left, drawn, waste) {
    if (left === 0) return true;
    const key = left | (drawn << TABLEAU_SIZE);
    if ((dead[slotOf(key)] >> waste) & 1) return false;
    if (++nodes > maxNodes) return null;

    if (!hopeless()) {
      supply[waste]--; // die jetzige Ablage wird gleich überdeckt
      // Oberste Reihen zuerst: die Türme sollen schnell fallen.
      for (let open = left; open !== 0; open &= open - 1) {
        const i = 31 - Math.clz32(open & -open);
        const rank = ranks[i];
        if ((left & COVER_MASK[i]) !== 0 || (rank !== below(waste) && rank !== above(waste))) continue;
        need[rank]--;
        const result = search(left & ~(1 << i), drawn, rank);
        need[rank]++;
        if (result) moves.push(i);
        if (result !== false) return result;
      }
      if (drawn < STOCK_SIZE) {
        const result = search(left, drawn + 1, ranks[TABLEAU_SIZE + 1 + drawn]);
        if (result) moves.push(DRAW);
        if (result !== false) return result;
      }
      supply[waste]++;
    }

    const slot = slotOf(key);
    keys[slot] = key;
    dead[slot] |= 1 << waste;
    return false;
  }

  const solvable = search(FULL, 0, ranks[TABLEAU_SIZE]);
  return { solvable, moves: solvable ? moves.reverse() : null, nodes };
}

/** Gegenprobe mit den echten Spielregeln: Räumt diese Zugliste das Brett ab? */
export function clears(deck, moves) {
  const board = new Board(deck);
  return moves.every((move) => (move === DRAW ? board.draw() : board.play(move)))
    && board.finished === 'cleared';
}

/**
 * Notnagel, der immer aufgeht: legt eine Kette fortlaufender Werte in zufälliger
 * Abräumreihenfolge aus. 41 Karten im Kreis brauchen jeden Wert höchstens viermal.
 */
export function chainDeal(random = randomInt) {
  const cards = Array.from({ length: RANKS }, () => []);
  for (const card of shuffledDeck(random)) cards[rankOf(card)].push(card);
  const step = random(2) ? above : below;
  let rank = random(RANKS);
  const next = () => {
    rank = step(rank);
    return cards[rank].pop();
  };

  const tableau = Array(TABLEAU_SIZE).fill(null);
  const waste = next();
  const stock = [];
  const moves = [];
  while (tableau.includes(null)) {
    if (stock.length < STOCK_SIZE && random(TABLEAU_SIZE + STOCK_SIZE) < STOCK_SIZE) {
      stock.push(next());
      moves.push(DRAW);
    } else {
      const free = [...tableau.keys()]
        .filter((i) => tableau[i] === null && COVERED_BY[i].every((c) => tableau[c] !== null));
      const i = free[random(free.length)];
      tableau[i] = next();
      moves.push(i);
    }
  }
  while (stock.length < STOCK_SIZE) stock.push(next());
  return { deck: [...tableau, waste, ...stock, ...cards.flat()], moves };
}

/** Fair gemischtes Deck, das sich nachweislich abräumen lässt. */
export function solvableDeck(random = randomInt) {
  for (let n = 0; n < MAX_DEALS; n++) {
    const deck = shuffledDeck(random);
    const { moves } = solve(deck);
    if (moves && clears(deck, moves)) return deck;
  }
  const { deck, moves } = chainDeal(random);
  if (!clears(deck, moves)) throw new Error('Notverteilung geht nicht auf');
  return deck;
}
