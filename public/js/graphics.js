// Eigene Grafiken: Farben, Hofkarten-Hüte und die drei Türme als SVG.

export const SUITS = ['Herz', 'Karo', 'Pik', 'Kreuz'];
const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'B', 'D', 'K'];
const RANK_NAMES = { A: 'Ass', B: 'Bube', D: 'Dame', K: 'König' };

const SUIT_PATHS = [
  'M50 92C20 68 5 51 5 32 5 16 17 7 29 7c10 0 17 6 21 15C54 13 61 7 71 7c12 0 24 9 24 25 0 19-15 36-45 60Z',
  'M50 3C60 21 73 37 89 50 73 63 60 79 50 97 40 79 27 63 11 50 27 37 40 21 50 3Z',
  'M50 4c8 19 45 36 45 59 0 14-10 21-21 21-8 0-15-4-19-10 1 9 5 16 12 21H33c7-5 11-12 12-21-4 6-11 10-19 10C15 84 5 77 5 63 5 40 42 23 50 4Z',
  'M50 5a22 22 0 0 1 17 36 22 22 0 1 1-12 34c1 9 5 15 12 20H33c7-5 11-11 12-20a22 22 0 1 1-12-34A22 22 0 0 1 50 5Z',
];

// Bube trägt Federkappe, Dame Diadem, König Krone.
const HATS = {
  B: '<path d="M18 40C22 20 44 10 70 18l12 22Z"/><path d="M62 20C70 4 88 0 98 4 90 8 84 20 76 26Z"/>',
  D: '<path d="M14 40 20 20l15 9L50 6l15 23 15-9 6 20Z"/><circle cx="20" cy="15" r="5"/><circle cx="80" cy="15" r="5"/>',
  K: '<path d="M8 40V8l21 14L50 0l21 22L92 8v32Z"/>',
};

export const rankLabel = (card) => RANKS[card % 13];

export function cardName(card) {
  const rank = rankLabel(card);
  return `${SUITS[Math.floor(card / 13)]} ${RANK_NAMES[rank] ?? rank}`;
}

export const suitSvg = (suit) =>
  `<svg class="suit" viewBox="0 0 100 100" aria-hidden="true"><path d="${SUIT_PATHS[suit]}"/></svg>`;

/** Inhalt der Vorderseite. Nur feste Texte, keine Nutzereingaben. */
export function faceHtml(card) {
  const rank = rankLabel(card);
  const hat = HATS[rank]
    ? `<svg class="hat" viewBox="0 0 100 40" aria-hidden="true">${HATS[rank]}</svg>` : '';
  return `<b class="rank">${rank}</b><span class="pip">${hat}${suitSvg(Math.floor(card / 13))}</span>`;
}

export const isRed = (card) => card < 26;

const WINDOW = 'v-16a9 9 0 0 1 18 0v16Z';
const win = (x, y) => `<path class="win" d="M${x - 9} ${y}${WINDOW}"/>`;

const TOWERS = [
  // Zinnenturm
  `<path class="stone" d="M54 96h92l8 204H46Z"/><path class="shade" d="M112 96h34l8 204h-38Z"/>
   <path class="stone" d="M40 58h22v14h16V58h20v14h16V58h20v14h8V58h18v40H40Z"/><path class="shade" d="M40 92h120v9H40Z"/>
   ${win(82, 150)}${win(116, 200)}${win(82, 250)}`,
  // Spitzturm
  `<path class="stone" d="M60 112h80l7 188H53Z"/><path class="shade" d="M110 112h30l7 188h-34Z"/>
   <path class="roof" d="M100 22c10 38 28 66 56 92H44c28-26 46-54 56-92Z"/><path class="roofshade" d="M100 22c10 38 28 66 56 92h-40c-2-32-8-62-16-92Z"/>
   ${win(100, 160)}${win(84, 212)}${win(116, 258)}`,
  // Kuppelturm
  `<path class="stone" d="M56 112h88l7 188H49Z"/><path class="shade" d="M112 112h32l7 188h-36Z"/>
   <path class="roof" d="M100 30c4 14 48 24 48 54 0 12-6 18-10 20H62c-4-2-10-8-10-20 0-30 44-40 48-54Z"/><path class="roofshade" d="M100 30c4 14 48 24 48 54 0 12-6 18-10 20h-24c6-26 0-50-14-74Z"/>
   <path class="stone" d="M44 102h112v12H44Z"/>
   ${win(118, 158)}${win(84, 206)}${win(114, 254)}`,
];
const FLAG_Y = [60, 24, 32];

export function towerSvg(index, extraClass = '') {
  const y = FLAG_Y[index];
  return `<svg class="tower t${index} ${extraClass}" viewBox="30 -26 140 326" aria-hidden="true">
    <g class="flag"><path class="pole" d="M98.5 ${y}V${y - 46}h3V${y}Z"/><path class="cloth" d="M101 ${y - 45}h40l-10 11 10 11h-40Z"/></g>
    ${TOWERS[index]}</svg>`;
}

const fir = (x, y, size) => `<path d="M${x} ${y - 5.2 * size}l${size} ${1.7 * size}h${-0.45 * size}l${0.9 * size} ${1.6 * size}h${-0.5 * size}l${1.1 * size} ${1.9 * size}h${-4.1 * size}l${1.1 * size} ${-1.9 * size}h${-0.5 * size}l${0.9 * size} ${-1.6 * size}h${-0.45 * size}Z"/>`;
const firs = (list) => list.map(([x, y, size]) => fir(x, y, size)).join('');

/** Nächtlicher Zauberwald hinter Start und Lobby. */
export function sceneHtml() {
  return `<span class="moon"></span>
    <svg class="wood far" viewBox="0 0 1200 400" preserveAspectRatio="xMidYMax slice">
      <path d="M0 250C180 190 330 200 520 240s420 30 680-30v190H0Z"/>
      ${firs([[60, 262, 24], [150, 240, 32], [250, 232, 22], [330, 230, 30], [860, 262, 26], [950, 262, 34], [1050, 250, 24], [1140, 240, 32], [440, 240, 18], [770, 262, 18]])}</svg>
    <span class="mist"></span>
    <div class="trio">${towerSvg(0, 'won')}${towerSvg(1, 'won')}${towerSvg(2, 'won')}</div>
    <svg class="wood near" viewBox="0 0 1200 400" preserveAspectRatio="xMidYMax slice">
      <path d="M0 330c220-50 420-30 640 0s380 10 560-30v100H0Z"/>
      ${firs([[30, 346, 40], [130, 336, 28], [230, 330, 36], [330, 330, 24], [880, 350, 26], [980, 344, 38], [1085, 336, 28], [1180, 326, 42]])}</svg>
    <span class="mist two"></span>`;
}
