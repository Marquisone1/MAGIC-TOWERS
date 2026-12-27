// Kartenbilder. Jede Vorderseite hat zwei Fassungen, CSS zeigt je nach Kartengröße eine davon:
// „classic“ wie ein echtes Blatt, „jumbo“ mit riesigem Wert für schmale Handykarten.

export const SUITS = ['Herz', 'Karo', 'Pik', 'Kreuz'];
const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'B', 'D', 'K'];
const RANK_NAMES = { A: 'Ass', B: 'Bube', D: 'Dame', K: 'König' };

const SUIT_PATHS = [
  'M50 92C20 68 5 51 5 32 5 16 17 7 29 7c10 0 17 6 21 15C54 13 61 7 71 7c12 0 24 9 24 25 0 19-15 36-45 60Z',
  'M50 3C60 21 73 37 89 50 73 63 60 79 50 97 40 79 27 63 11 50 27 37 40 21 50 3Z',
  'M50 4c8 19 45 36 45 59 0 14-10 21-21 21-8 0-15-4-19-10 1 9 5 16 12 21H33c7-5 11-12 12-21-4 6-11 10-19 10C15 84 5 77 5 63 5 40 42 23 50 4Z',
  'M50 5a22 22 0 0 1 17 36 22 22 0 1 1-12 34c1 9 5 15 12 20H33c7-5 11-11 12-20a22 22 0 1 1-12-34A22 22 0 0 1 50 5Z',
];

// Farbzeichen im Kartenfeld 100 × 140: linke/rechte Spalte, Mitte.
const L = 38.5, M = 50, R = 61.5;
const pair = (y) => [[L, y], [R, y]];
const PIPS = {
  2: [[M, 25], [M, 115]],
  3: [[M, 25], [M, 70], [M, 115]],
  4: [...pair(25), ...pair(115)],
  5: [...pair(25), [M, 70], ...pair(115)],
  6: [...pair(25), ...pair(70), ...pair(115)],
  7: [...pair(25), [M, 47.5], ...pair(70), ...pair(115)],
  8: [...pair(25), [M, 47.5], ...pair(70), [M, 92.5], ...pair(115)],
  9: [...pair(23), ...pair(54.3), [M, 70], ...pair(85.7), ...pair(117)],
  10: [...pair(23), [M, 38.6], ...pair(54.3), ...pair(85.7), [M, 101.4], ...pair(117)],
};

export const rankLabel = (card) => RANKS[card % 13];
const suitOf = (card) => Math.floor(card / 13);
export const isRed = (card) => card < 26;

export function cardName(card) {
  const rank = rankLabel(card);
  return `${SUITS[suitOf(card)]} ${RANK_NAMES[rank] ?? rank}`;
}

export const suitSvg = (suit) =>
  `<svg class="suit" viewBox="0 0 100 100" aria-hidden="true"><path d="${SUIT_PATHS[suit]}"/></svg>`;

// Verlauf und Goldrand kommen aus den <defs> in index.html.
const pip = (suit, x, y, size) =>
  `<g transform="translate(${x} ${y}) scale(${size / 100}) rotate(${y > 71 ? 180 : 0}) translate(-50 -50)"><path class="pip" d="${SUIT_PATHS[suit]}"/></g>`;

const courtUrl = (card) => `/img/court-${suitOf(card)}-${rankLabel(card)}.webp`;
const isCourt = (card) => card % 13 > 9;

function classic(card) {
  const suit = suitOf(card);
  const rank = rankLabel(card);
  const wide = rank === '10' ? ' textLength="24" lengthAdjust="spacingAndGlyphs"' : '';
  const corner = `<text x="17" y="34" text-anchor="middle"${wide}>${rank}</text>
    <svg x="8" y="39" width="18" height="18" viewBox="0 0 100 100"><path d="${SUIT_PATHS[suit]}"/></svg>`;
  let art;
  if (isCourt(card)) {
    // Gemälde bis zum Rand, der Wert sitzt auf Pergamentecken.
    const tab = '<path class="tab" d="M4 4h27v50a7 7 0 0 1-7 7H4Z"/>';
    art = `<image href="${courtUrl(card)}" x="4" y="4" width="92" height="132" preserveAspectRatio="xMidYMid slice"/>
      <rect class="frame" x="4" y="4" width="92" height="132"/>
      ${tab}<g transform="rotate(180 50 70)">${tab}</g>`;
  } else if (rank === 'A') {
    art = `<path class="rays" d="${rays()}"/><image href="/img/gem-${suit}.webp" x="22" y="42" width="56" height="56"/>`;
  } else {
    art = PIPS[rank].map(([x, y]) => pip(suit, x, y, 21)).join('');
  }
  return `<svg class="classic" viewBox="0 0 100 140" preserveAspectRatio="none" aria-hidden="true">
    ${art}<g class="corner">${corner}</g><g class="corner" transform="rotate(180 50 70)">${corner}</g></svg>`;
}

function rays() {
  let d = '';
  for (let i = 0; i < 32; i++) {
    if (Math.abs((i % 16) - 3) < 3) continue; // Platz für die Eckzeichen
    const a = (i * Math.PI) / 16;
    const r = i % 2 ? 37 : 43;
    d += `M${(50 + 31 * Math.cos(a)).toFixed(1)} ${(70 + 31 * Math.sin(a)).toFixed(1)}L${(50 + r * Math.cos(a)).toFixed(1)} ${(70 + r * Math.sin(a)).toFixed(1)}`;
  }
  return d;
}

function jumbo(card) {
  const suit = suitOf(card);
  const picture = isCourt(card)
    ? `<img src="${courtUrl(card)}" alt="" draggable="false">`
    : `<img class="gem" src="/img/gem-${suit}.webp" alt="" draggable="false">`;
  return `<span class="jumbo"><span class="top"><b>${rankLabel(card)}</b>${suitSvg(suit)}</span><span class="pic">${picture}</span></span>`;
}

/** Inhalt der Vorderseite. Nur feste Texte, keine Nutzereingaben. */
export const faceHtml = (card) => classic(card) + jumbo(card);

export const towerHtml = (index, extraClass = '') =>
  `<img class="tower t${index} ${extraClass}" src="/img/tower-${index}.webp" alt="" draggable="false">`;

/** Alles vorab laden, damit beim Aufdecken nichts nachlädt. */
export function preloadImages() {
  const names = ['back', 'paper', 'tower-0', 'tower-1', 'tower-2'];
  for (let suit = 0; suit < 4; suit++) names.push(`gem-${suit}`, `court-${suit}-B`, `court-${suit}-D`, `court-${suit}-K`);
  preloadImages.kept = names.map((name) => {
    const img = new Image();
    img.src = `/img/${name}.webp`;
    img.decode?.().catch(() => {});
    return img;
  });
}
