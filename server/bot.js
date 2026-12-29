// Mitspieler vom Server. Ein Bot entscheidet allein anhand von Board.view(), sieht also genau
// das, was auch ein Mensch sieht: keine verdeckten Karten, keinen Stapel, keinen Lösungsweg.
import { COVERED_BY, FACE_DOWN, TIPS, isNeighbour } from './game.js';

export const DRAW = -1;

// pace: Bedenkzeit je Zug in ms; miss: so oft übersieht der Bot, dass etwas passt.
export const LEVELS = {
  leicht: { pace: [2200, 4200], miss: 0.25, choose: anyCard },
  mittel: { pace: [1500, 3000], miss: 0.06, choose: openingCard },
  schwer: { pace: [900, 1900], miss: 0, choose: longestRun },
};
export const BOT_NAMES = ['Wenzel', 'Ottilie', 'Balthasar', 'Walburga', 'Kasimir', 'Kunigunde'];

/** Nächster Zug: Platz im Turm, DRAW oder null, wenn nichts mehr geht. */
export function chooseMove(view, level, random = Math.random) {
  if (view.finished) return null;
  const { choose, miss } = LEVELS[level];
  const fitting = playable(view.cards, view.waste);
  const missed = view.stock > 0 && random() < miss;
  if (fitting.length && !missed) return choose(view, fitting, random);
  return view.stock > 0 ? DRAW : null;
}

export function thinkTime(level, random = Math.random) {
  const [from, to] = LEVELS[level].pace;
  return Math.round(from + random() * (to - from));
}

const playable = (cards, waste) =>
  cards.flatMap((card, i) => (card !== null && card !== FACE_DOWN && isNeighbour(card, waste) ? [i] : []));

/** Wie viele verdeckte Karten frei werden, wenn Karte i weg ist. */
function uncovers(gone, i) {
  return COVERED_BY.filter((covers) => covers.includes(i) && covers.every((c) => c === i || gone(c))).length;
}

function anyCard(view, fitting, random) {
  return fitting[Math.floor(random() * fitting.length)];
}

function openingCard(view, fitting) {
  const worth = (i) => (TIPS.includes(i) ? 3 : uncovers((c) => view.cards[c] === null, i));
  return fitting.reduce((best, i) => (worth(i) > worth(best) ? i : best));
}

/** Spielt alle Ketten aus den offenen Karten durch und beginnt die wertvollste. */
function longestRun(view, fitting) {
  const open = view.cards.flatMap((card, i) => (card !== null && card !== FACE_DOWN ? [i] : []));
  const known = new Map();
  // played: Bitmaske über `open`. Höchstens zehn Karten liegen offen, das bleibt überschaubar.
  function best(played, count, waste, choices) {
    const key = played * 64 + (waste % 13);
    if (known.has(key)) return known.get(key);
    const gone = (c) => view.cards[c] === null || (open.includes(c) && Boolean((played >> open.indexOf(c)) & 1));
    let result = { value: 0, move: null };
    for (const i of choices) {
      const bit = 1 << open.indexOf(i);
      if (played & bit || !isNeighbour(view.cards[i], waste)) continue;
      const streak = view.streak + count + 1;
      const tip = TIPS.includes(i) ? 1000 * (1 + TIPS.filter(gone).length) : 0;
      const value = streak * 100 + tip + uncovers(gone, i) * 300
        + best(played | bit, count + 1, view.cards[i], open).value;
      if (value > result.value) result = { value, move: i };
    }
    known.set(key, result);
    return result;
  }
  return best(0, 0, view.waste, fitting).move;
}
