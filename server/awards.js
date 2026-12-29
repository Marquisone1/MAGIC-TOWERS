// Auszeichnungen am Ende einer Partie. Jede geht an den, der wirklich der Beste darin war. Welche davon
// auf dem Blatt stehen, richtet sich danach, dass möglichst viele etwas bekommen, von hinten angefangen.

const SHOWN = 5; // so viele stehen höchstens auf dem Blatt
const CLOSE = 3; // so wenige Karten dürfen für „Knapp daneben“ höchstens übrig sein
const OFTEN = 2; // einmal knapp ist noch keine Auszeichnung
const ENOUGH = 10; // ab so vielen Karten sagt das Tempo etwas aus

export const newFeats = () => ({ streak: 0, tower: null, triple: 0, close: 0, missed: null, cards: 0, spent: 0, last: 0 });

/** Nach jeder gespielten Karte. time: ms seit Rundenbeginn auf der Uhr des Spielers. */
export function noteCard(feats, event, streak, time) {
  feats.streak = Math.max(feats.streak, streak);
  if (event.multi === 3) feats.triple += 1;
  if (event.towerBonus > 0) feats.tower = Math.min(feats.tower ?? Infinity, Math.max(0, time));
  feats.cards += 1;
  feats.spent += Math.max(0, time - feats.last);
  feats.last = Math.max(feats.last, time);
}

/** Nach jeder Runde. missed: Punkte, die beim Ausscheiden fehlten, sonst null. */
export function noteRound(feats, cardsLeft, missed = null) {
  if (cardsLeft > 0 && cardsLeft <= CLOSE) feats.close += 1;
  if (missed !== null && missed >= 0) feats.missed = missed;
  feats.last = 0;
}

/** Der schlechteste Platz im Gesamtstand nach irgendeiner Runde, unter allen, die sie gespielt haben. */
function worstPlace(player, players) {
  const after = (p, round) => p.rounds.slice(0, round).reduce((sum, points) => sum + points, 0);
  const places = player.rounds.map((_, i) => 1 + players.filter((p) =>
    p.rounds.length > i && after(p, i + 1) > after(player, i + 1)).length);
  return Math.max(...places);
}

/** Alle verdienten Auszeichnungen. Was niemand geschafft hat oder alle gleich gut, wird nicht vergeben. */
export function allAwards(players, ranking) {
  const awards = [];
  /** worth: je höher, desto besser; false oder 0 heißt, das zählt nicht. facts: was dazu auf dem Blatt steht. */
  const give = (kind, worth, facts) => {
    const able = players.filter((p) => worth(p));
    const best = Math.max(...able.map(worth));
    const winners = able.filter((p) => worth(p) === best);
    if (winners.length && winners.length < players.length) awards.push({ kind, ids: winners.map((p) => p.id), ...facts(winners[0]) });
  };
  const least = (value) => value !== null && 1 / (1 + value);
  const jump = new Map(players.map((p) => {
    const to = ranking.find((r) => r.id === p.id).place;
    return [p, { from: p.rounds.length ? worstPlace(p, players) : to, to }];
  }));
  const pace = (p) => p.feats.cards >= ENOUGH && Math.round(p.feats.spent / p.feats.cards);

  give('streak', (p) => p.feats.streak, (p) => ({ value: p.feats.streak }));
  give('tower', (p) => least(p.feats.tower), (p) => ({ value: p.feats.tower }));
  // Gleich viele Plätze gutgemacht: Weiter vorn anzukommen war schwerer.
  give('comeback', (p) => jump.get(p).from > jump.get(p).to && (jump.get(p).from - jump.get(p).to) * 10 - jump.get(p).to, (p) => jump.get(p));
  give('triple', (p) => p.feats.triple, (p) => ({ value: p.feats.triple }));
  give('close', (p) => p.feats.close >= OFTEN && p.feats.close, (p) => ({ value: p.feats.close }));
  give('start', (p) => p.rounds[0] ?? 0, (p) => ({ value: p.rounds[0] }));
  give('missed', (p) => least(p.feats.missed), (p) => ({ value: p.feats.missed }));
  give('calm', pace, (p) => ({ value: pace(p) }));
  return awards;
}

/**
 * Was auf dem Blatt steht: { kind, ids, value }, bei der Aufholjagd { kind, ids, from, to }. Mehrere ids heißt: gleich gut.
 * Der Letzte sucht zuerst, dann der Nächste, der noch nichts hat; übrige Plätze füllt die Reihenfolge oben.
 */
export function computeAwards(players, ranking) {
  const all = allAwards(players, ranking);
  const shown = new Set();
  const has = (id) => [...shown].some((award) => award.ids.includes(id));
  for (const { id } of [...ranking].reverse()) {
    const award = shown.size < SHOWN && !has(id) && all.find((a) => a.ids.includes(id));
    if (award) shown.add(award);
  }
  for (const award of all) if (shown.size < SHOWN) shown.add(award);
  return all.filter((award) => shown.has(award));
}
