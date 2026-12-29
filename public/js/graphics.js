// Kartenbilder. Jede Vorderseite hat zwei Fassungen, CSS zeigt je nach Kartengröße eine davon:
// „classic“ wie ein echtes Blatt, „jumbo“ mit großem Wert für schmale Handykarten.

export const SUITS = ['Herz', 'Karo', 'Pik', 'Kreuz'];
const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'B', 'D', 'K'];
const RANK_NAMES = { A: 'Ass', B: 'Bube', D: 'Dame', K: 'König' };

const SUIT_PATHS = [
  'M50 92C20 68 5 51 5 32 5 16 17 7 29 7c10 0 17 6 21 15C54 13 61 7 71 7c12 0 24 9 24 25 0 19-15 36-45 60Z',
  'M50 3C60 21 73 37 89 50 73 63 60 79 50 97 40 79 27 63 11 50 27 37 40 21 50 3Z',
  'M50 4c8 19 45 36 45 59 0 14-10 21-21 21-8 0-15-4-19-10 1 9 5 16 12 21H33c7-5 11-12 12-21-4 6-11 10-19 10C15 84 5 77 5 63 5 40 42 23 50 4Z',
  'M50 5a22 22 0 0 1 17 36 22 22 0 1 1-12 34c1 9 5 15 12 20H33c7-5 11-11 12-20a22 22 0 1 1-12-34A22 22 0 0 1 50 5Z',
];
// Der helle Schnitt, den das Messer im Druckstock stehen lässt.
const CUTS = ['M27 19c-9 4-11 13-7 22', 'M42 30c-5 7-10 13-16 19', 'M31 48c-10 7-14 14-11 21', 'M39 17c-6 5-7 11-4 17'];

// Farbzeichen im Kartenfeld 100 × 140: linke/rechte Spalte, Mitte.
const L = 37, M = 50, R = 63;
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
const isCourt = (card) => card % 13 > 9;
const courtUrl = (card) => `/art/court-${suitOf(card)}-${rankLabel(card)}.webp`;

export function cardName(card) {
  const rank = rankLabel(card);
  return `${SUITS[suitOf(card)]} ${RANK_NAMES[rank] ?? rank}`;
}

export const suitSvg = (suit) =>
  `<svg class="suit" viewBox="0 0 100 100" aria-hidden="true"><path d="${SUIT_PATHS[suit]}"/></svg>`;

const pipMark = (suit) => `<path d="${SUIT_PATHS[suit]}"/><path class="cut" d="${CUTS[suit]}"/>`;
const pip = (suit, x, y, size) =>
  `<g transform="translate(${x} ${y}) scale(${size / 100}) rotate(${y > 71 ? 180 : 0}) translate(-50 -50)">${pipMark(suit)}</g>`;

/** Ass: großes Farbzeichen, darin ein Turm als Aussparung, vom Rand des Zeichens beschnitten. */
const ACE = [[1, 24, 92], [1, 16, 96], [2, 30, 92], [0, 13, 84]]; // Turm, Oberkante, Höhe
let aces = 0;
function ace(suit) {
  const [tower, y, height] = ACE[suit];
  // Jedes Ass mit eigener Kennung: Verweise auf eine ausgeblendete Karte gehen ins Leere.
  const id = `ace-${aces++}`;
  return `<clipPath id="${id}"><path transform="translate(50 50) scale(.9) translate(-50 -50)" d="${SUIT_PATHS[suit]}"/></clipPath>
    <path d="${SUIT_PATHS[suit]}"/>
    <g clip-path="url(#${id})"><image href="/art/tower-${tower}.webp" x="0" y="${y}" width="100" height="${height}"/></g>`;
}

function classic(card) {
  const suit = suitOf(card);
  const rank = rankLabel(card);
  const wide = rank === '10' ? ' textLength="20" lengthAdjust="spacingAndGlyphs"' : '';
  const corner = `<text x="16" y="31" text-anchor="middle"${wide}>${rank}</text>
    <svg x="7.500" y="36" width="17" height="17" viewBox="0 0 100 100"><path d="${SUIT_PATHS[suit]}"/></svg>`;
  let art;
  if (isCourt(card)) {
    const half = `<image href="${courtUrl(card)}" x="3" y="4" width="94" height="67"/>`;
    art = `${half}<g transform="rotate(180 50 70)">${half}</g>`;
  } else if (rank === 'A') {
    art = `<g transform="translate(13 33) scale(.74)">${ace(suit)}</g>`;
  } else {
    art = PIPS[rank].map(([x, y]) => pip(suit, x, y, PIPS[rank].length > 8 ? 17 : 20)).join('');
  }
  return `<svg class="classic" viewBox="0 0 100 140" preserveAspectRatio="none" aria-hidden="true">
    ${art}<g class="corner">${corner}</g><g class="corner" transform="rotate(180 50 70)">${corner}</g></svg>`;
}

function jumbo(card) {
  const suit = suitOf(card);
  const picture = isCourt(card)
    ? `<img src="${courtUrl(card)}" alt="" draggable="false">`
    : `<svg viewBox="0 0 100 100">${rankLabel(card) === 'A' ? ace(suit) : pipMark(suit)}</svg>`;
  return `<span class="jumbo"><span class="top${rankLabel(card) === '10' ? ' ten' : ''}"><b>${rankLabel(card)}</b>${suitSvg(suit)}</span><span class="pic">${picture}</span></span>`;
}

/** Inhalt der Vorderseite. Nur feste Texte, keine Nutzereingaben. */
export const faceHtml = (card) => classic(card) + jumbo(card);

/** Turm, hell auf das Tuch gedruckt; das Licht in den Fenstern liegt darüber. */
export const towerOnCloth = (i) =>
  `<img class="tower" src="/art/tower-${i}.webp" alt="" draggable="false"><img class="light" src="/art/light-${i}.webp" alt="" draggable="false">`;

/** Turm in Schwarz auf Papier. */
export const towerOnPaper = (i) => `<img class="tower" src="/art/print-${i}.webp" alt="" draggable="false">`;

/** Strichliste: immer vier Striche und ein Querstrich. */
export function tally(count) {
  const shown = Math.min(count, 20);
  let d = '';
  for (let i = 0; i < shown; i++) {
    const x = Math.floor(i / 5) * 27 + 3;
    const wobble = ((i * 7) % 5) - 2;
    d += i % 5 === 4 ? `M${x - 3} 16.500L${x + 20} ${4 + wobble * 0.6}` : `M${x + (i % 5) * 5.5} ${2.5 + wobble * 0.4}l${wobble * 0.35} 15`;
  }
  const width = Math.max(1, Math.ceil(shown / 5)) * 27;
  return `<svg class="tally" viewBox="0 0 ${width} 20" width="${width}" height="20" aria-hidden="true"><path d="${d}"/></svg>`;
}

/** Der Totenkopf, 24 × 24, Augen und Nase sind ausgestochen. */
export const SKULL = 'M12 1.500C6 1.500 2 5.600 2 11c0 3 1.200 5 3.200 6.300V21.500H8.200V19.600H9.600V22.500H11.300V19.900H12.700V22.500H14.400V19.600H15.800V21.500H18.800V17.300C20.800 16 22 14 22 11 22 5.600 18 1.500 12 1.500ZM8 8.800c-1.900 0-3 1.300-2.900 2.900.1 1.600 1.200 2.600 2.800 2.500 1.700-.1 2.800-1.200 2.800-2.800 0-1.600-1-2.600-2.700-2.600ZM16 8.800c1.900 0 3 1.300 2.900 2.900-.1 1.600-1.200 2.600-2.800 2.500-1.700-.1-2.800-1.200-2.800-2.800 0-1.600 1-2.600 2.700-2.600ZM12 14.300l1.600 2.900h-3.200Z';
export const skull = () => `<svg class="skull" viewBox="0 0 24 24" aria-hidden="true"><path fill-rule="evenodd" d="${SKULL}"/></svg>`;

/** Wappen der Auszeichnungen, 40 × 46: Schild in einer Druckfarbe, das Zeichen ist ausgespart. */
const CRESTS = {
  streak: ['#b0241c', 'M8 15.500 17 12 22.500 28 13.500 31ZM18.500 11.500 24.500 10.500 26 27 24 27.500ZM26.200 10.800 33 13.500 28.800 28.500 27.700 27Z'],
  tower: ['#203e74', 'M11.500 9H15.800V12H18V9H22V12H24.200V9H28.500V17L26.500 18.500 27.300 33.500H22.500V28.500C22.500 25 17.500 25 17.500 28.500V33.500H12.700L13.500 18.500 11.500 17Z'],
  comeback: ['#17694f', 'M20 7.500 30.500 18.500 25 18.200V24.500H15V18.200L9.500 18.500ZM15.200 27H24.800V30H15.200ZM15.400 32.500H24.600V35H15.400Z'],
  triple: ['#18151a', 'M23.500 6.500 10.500 23.500 18.500 23 15.500 37 29.500 18.500 21.300 19Z'],
  start: ['#8d2f5a', 'M11 7.500H13.800V9.500L31 14.500 13.800 21V36.500H11Z'],
  missed: ['#5d5650', null],
  calm: ['#2c6a90', 'M12 8H28V11H26.500C26.500 17 23 19.500 21.300 21.500 23 23.500 26.500 26 26.500 32H28V35H12V32H13.500C13.500 26 17 23.500 18.700 21.500 17 19.500 13.500 17 13.500 11H12ZM16.500 32H23.500C22.500 29 21 27.500 20 26.500 19 27.500 17.500 29 16.500 32Z'],
  close: ['#8a5a08', 'M12.500 9.500 27 8.500 28.500 31.500 14 33ZM16 13 16.900 29.500 25.300 28.700 24.200 12.300ZM20.200 15.500 23.300 20.500 20.700 25.500 17.800 20.700Z'],
};
export function crest(kind) {
  const [color, sign] = CRESTS[kind];
  return `<svg class="crest" viewBox="0 0 40 46" aria-hidden="true"><path fill="${color}" d="M2.500 2.800C14 1.800 26 2.200 37.600 2.500 38.200 12 38 19 36.800 26 35 35 28 41 20.200 45 12 41 5 35 3.200 26.300 2 19 1.900 11 2.500 2.800Z"/><path fill="#f1ebdc" fill-rule="evenodd" ${sign ? `d="${sign}"` : `transform="translate(8 9)" d="${SKULL}"`}/></svg>`;
}

/** Zwei gekreuzte Ketten vor einer Ablage, die noch zu ist. */
export function chains() {
  let links = '';
  for (let i = 0; i < 9; i++) {
    const y = 11 + i * 14.750;
    links += i % 2 ? `<path d="M70 ${y - 9}v18"/>` : `<ellipse cx="70" cy="${y}" rx="5.500" ry="10"/>`;
  }
  const chain = (turn) => `<g class="chain"><g transform="rotate(${turn} 50 70) translate(-20 0)">${links}</g></g>`;
  return `<svg class="chains" viewBox="0 0 100 140" aria-hidden="true">${chain(33)}${chain(-33)}</svg>`;
}

/** Alles vorab laden, damit beim Aufdecken nichts nachlädt. */
export function preloadImages() {
  const names = ['paper', 'back', 'back-tall', 'back-small'];
  for (let i = 0; i < 3; i++) names.push(`tower-${i}`, `light-${i}`, `print-${i}`);
  for (let suit = 0; suit < 4; suit++) names.push(`court-${suit}-B`, `court-${suit}-D`, `court-${suit}-K`);
  preloadImages.kept = names.map((name) => {
    const img = new Image();
    img.src = `/art/${name}.webp`;
    img.decode?.().catch(() => {});
    return img;
  });
}
