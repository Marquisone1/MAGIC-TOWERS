// Was auf was passt. Server und Oberfläche rechnen mit derselben Datei: Der Server entscheidet,
// die Oberfläche lässt eine passende Karte schon losfliegen, bevor seine Antwort da ist.

// Karte = Zahl 0..51. Wert = karte % 13 (0 = Ass … 12 = König), Farbe = karte / 13.
export const rankOf = (card) => card % 13;

/** Genau eins höher oder niedriger, im Kreis (König – Ass – 2). */
export function isNeighbour(a, b) {
  const diff = Math.abs(rankOf(a) - rankOf(b));
  return diff === 1 || diff === 12;
}

export const fits = (card, piles) => piles.some((top) => isNeighbour(card, top));

/** Die Ablagen, nachdem auf Platz p eine Karte gelegt wurde. */
export const placed = (piles, p, card) => piles.map((top, q) => (q === p ? card : top));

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
    const after = placed(piles, p, card);
    const playable = open.filter((c) => fits(c, after)).length;
    if (playable > most) [best, most] = [p, playable];
  });
  return best;
}
