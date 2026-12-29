// Zeichnet das eigene Brett. Der Server schickt nach jedem Zug den ganzen
// sichtbaren Stand; hier wird nur verglichen und animiert.
import { $, calm, fmt, h } from './dom.js';
import { fly, pulse } from './motion.js';
import { pileFor, placed } from './rules.js';
import { cardName, chains, faceHtml, isRed, towerOnCloth } from './graphics.js';

// Position jeder Turmkarte: x in Kartenbreiten, Reihe von oben.
const LAYOUT = [
  ...[0, 1, 2].map((t) => [3 * t + 1.5, 0]),
  ...[0, 1, 2, 3, 4, 5].map((j) => [3 * Math.floor(j / 2) + (j % 2) + 1, 1]),
  ...Array.from({ length: 9 }, (_, i) => [i + 0.5, 2]),
  ...Array.from({ length: 10 }, (_, i) => [i, 3]),
];
const DOWN = -1;
const PILES = 3;
const COMBO = 3; // Karten in Serie, bis die nächste Ablage aufspringt

// Sterne auf dem Tuch in Prozent des Bretts. Jede Karte einer Serie zündet einen an.
const SKY = [
  [50, 6], [22, 9], [79, 7], [36, 15], [64, 16], [9, 20], [92, 19], [27, 27], [73, 26], [50, 21],
  [15, 5], [86, 13], [43, 5], [58, 9], [4, 9], [96, 5], [31, 6], [69, 5], [18, 18], [82, 22],
  [38, 24], [62, 25], [5, 32], [95, 31], [48, 30], [12, 28], [89, 27], [55, 27],
];

/** Der Stand, nachdem Karte i gespielt ist, soweit man das ohne den Server wissen kann. */
function ahead(state, i) {
  const card = state.cards[i];
  if (card === null || card === DOWN || state.finished) return null;
  const open = state.cards.filter((c, k) => k !== i && c !== null && c !== DOWN);
  const pile = pileFor(card, state.piles, open);
  if (pile < 0) return null;
  return { ...state, pile, piles: placed(state.piles, pile, card), cards: placed(state.cards, i, null) };
}

function cardParts(value) {
  const face = h('span', { class: 'face' });
  if (value >= 0) setFace(face, value);
  return h('span', { class: 'flip' }, h('span', { class: 'back' }), face);
}

function setFace(face, value) {
  face.innerHTML = faceHtml(value);
  face.classList.toggle('red', isRed(value));
}

export class BoardView {
  constructor({ onPlay, onDraw, onTempo, magic, sound, world }) {
    Object.assign(this, { magic, sound, world });
    this.onPlay = onPlay;
    this.onDraw = onDraw;
    this.onTempo = onTempo;
    this.field = $('field');
    this.stock = $('stock');
    this.waste = $('waste');
    this.tempo = $('tempo');
    this.cards = [];
    this.state = null; // was zu sehen ist
    this.truth = null; // was der Server zuletzt geschickt hat
    this.pending = []; // schon losgeflogene Karten, deren Antwort noch aussteht
    this.drawing = false;
    this.buildField();
    this.bindInput();
  }

  buildField() {
    this.towers = [0, 1, 2].map((t) => {
      const el = h('div', { class: 'tower-slot', html: `${towerOnCloth(t)}<span class="beacon"><i></i><i></i></span>` });
      el.style.setProperty('--x', 3 * t + 2);
      return el;
    });
    this.cards = LAYOUT.map(([x, row], i) => {
      const el = h('button', { class: 'card', type: 'button', 'data-i': i }, cardParts(DOWN));
      el.style.setProperty('--x', x);
      el.style.setProperty('--r', row);
      el.style.setProperty('--n', i);
      // Von Hand gelegt: jede Karte liegt eine Spur schief.
      el.style.rotate = `${((i * 37) % 11 - 5) * 0.16}deg`;
      return el;
    });
    this.field.replaceChildren(...this.towers, ...this.cards);
    this.stars = SKY.map(([x, y], i) => {
      const el = h('i');
      el.style.left = `${x}%`;
      el.style.top = `${y}%`;
      el.style.setProperty('--z', 0.8 + ((i * 5) % 4) * 0.2);
      // Nur jeder dritte Stern funkelt, jeder in seinem eigenen Takt.
      if (i % 3 === 0) {
        el.className = 'twinkle';
        el.style.animationDuration = `${5 + (i % 4) * 1.3}s`;
        el.style.animationDelay = `${-i * 0.7}s`;
      }
      return el;
    });
    $('sky').replaceChildren(...this.stars);
    this.piles = Array.from({ length: PILES }, () => h('div', { class: 'pile waste', html: `<span class="steps"><i></i><i></i><i></i></span>${chains()}` }));
    this.waste.replaceChildren(...this.piles);
    this.stock.replaceChildren(h('span', { class: 'pilecards' }), h('span', { class: 'count' }));
  }

  bindInput() {
    // pointerdown statt click: reagiert ohne Verzögerung. click bleibt für die Tastatur.
    this.field.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      const i = this.cardAt(e);
      if (i !== null) this.play(i);
    });
    this.field.addEventListener('click', (e) => {
      const card = e.detail === 0 && e.target.closest('.card');
      if (card) this.play(Number(card.dataset.i));
    });
    this.stock.addEventListener('pointerdown', (e) => { if (e.button === 0) this.draw(); });
    this.stock.addEventListener('click', (e) => { if (e.detail === 0) this.draw(); });
  }

  /** Trifft auch knapp daneben: nimmt die nächste offene Karte im Umkreis. */
  cardAt({ clientX, clientY }) {
    let best = null;
    let bestDistance = Infinity;
    this.state?.cards.forEach((value, i) => {
      if (value === null || value === DOWN) return;
      const r = this.cards[i].getBoundingClientRect();
      const dx = Math.max(r.left - clientX, 0, clientX - r.right);
      const dy = Math.max(r.top - clientY, 0, clientY - r.bottom);
      const distance = Math.hypot(dx, dy);
      if (distance <= r.width * 0.3 && distance < bestDistance) [best, bestDistance] = [i, distance];
    });
    return best;
  }

  /** Schickt den Zug ab. Passt die Karte, fliegt sie sofort und nicht erst nach der Antwort. */
  play(i) {
    if (this.pending.includes(i)) return;
    if (!this.onPlay(i) || !this.state || this.drawing) return;
    const next = ahead(this.state, i);
    if (!next) return;
    this.pending.push(i);
    this.flyToWaste(i, next.pile, next.piles[next.pile]);
    this.sound.card(this.state.streak + this.pending.length);
    this.setCard(i, null);
    this.state = next;
  }

  draw() {
    // Ein versehentlicher Doppeltipp soll nicht zwei Karten kosten.
    const now = performance.now();
    if (now - (this.lastDraw ?? -1000) < 220) return;
    this.lastDraw = now;
    if (this.onDraw() && this.state?.stock) this.drawing = true;
  }

  clear() {
    this.state = this.truth = null;
    this.pending = [];
    this.drawing = false;
    this.awaitsDeal = true;
    this.field.classList.add('empty');
    this.setPiles([]);
    this.setStock(0);
    this.setStreak(0, 1);
    this.setTempo({ multi: 1, left: 0, full: 1 });
    this.towers.forEach((t) => t.classList.remove('won'));
  }

  update(next) {
    const { event } = next;
    const fresh = !this.state || !event;
    const expected = event?.kind === 'play' && this.pending[0] === event.index;
    if (expected) this.pending.shift();
    else this.pending = [];
    if (event?.kind !== 'play') this.drawing = false;
    this.field.classList.remove('empty');

    if (event?.kind === 'play' && !fresh && !expected) {
      this.flyToWaste(event.index, event.pile, next.piles[event.pile]);
      this.sound.card(next.streak, 0.55); // jemand anderem zugeschaut
    }
    else if (event?.kind === 'draw' && !fresh) {
      this.sound.play('draw');
      if (this.state.piles.length > 1) this.sound.play('close', { delay: 0.32 });
      this.drawToWaste(next.piles[0]);
    }
    this.truth = next;
    this.show(this.pending.reduce((state, i) => ahead(state, i) ?? state, next),
      { opened: event?.opened && !fresh, drawn: event?.kind === 'draw' && !fresh, fresh });
    this.setStock(next.stock);
    this.setStreak(next.streak, next.piles.length);
    this.setTempo(next.tempo);
    next.towers.forEach((won, t) => this.towers[t].classList.toggle('won', won));

    // Nur das erste Brett nach dem Countdown wird ausgeteilt, nicht das nach einem Neuladen.
    if (this.awaitsDeal && next.cards.every((c) => c !== null)) this.deal();
    this.awaitsDeal = false;
    if (event?.kind === 'play') this.celebrate(event);
  }

  /** Bringt Türme und Ablagen auf den Stand; frisch Aufgedecktes dreht sich nacheinander um. */
  show(state, { fresh = false, ...how } = {}) {
    this.state = state;
    this.setPiles(state.piles, how);
    let turned = 0;
    state.cards.forEach((value, i) => { if (this.setCard(i, value) && !fresh) this.turnUp(this.cards[i], turned++); });
  }

  /** Eine freigelegte Karte hebt sich beim Umdrehen kurz vom Tuch. */
  turnUp(el, n) {
    const delay = 90 + n * 70;
    el.style.setProperty('--wait', `${delay}ms`);
    if (calm.matches) return;
    el.animate([{ transform: 'none' }, { transform: 'translateY(-.13em) scale(1.07)', offset: 0.45 }, { transform: 'none' }],
      { duration: 400, delay, easing: 'ease-in-out' });
  }

  /** Liefert true, wenn die Karte dabei von verdeckt auf offen wechselt. */
  setCard(i, value) {
    const el = this.cards[i];
    const wasDown = !el.classList.contains('up');
    const gone = value === null;
    const up = !gone && value !== DOWN;
    if (up && el.dataset.value !== String(value)) setFace(el.querySelector('.face'), value);
    if (up) el.dataset.value = value;
    if (value === DOWN && el.dataset.value) { // sonst trüge sie beim Austeilen noch die Zahl der letzten Runde
      delete el.dataset.value;
      el.querySelector('.face').replaceChildren();
    }
    el.classList.toggle('gone', gone);
    if (!gone) el.classList.toggle('up', up);
    el.disabled = !up;
    el.setAttribute('aria-label', up ? cardName(value) : 'Verdeckte Karte');
    return up && wasDown;
  }

  setStreak(streak, piles) {
    this.stars.forEach((el, i) => el.classList.toggle('lit', i < streak));
    // Auf der nächsten Kette zählen drei Sterne mit, wie viel noch fehlt.
    this.piles.forEach((pile, p) => {
      pile.classList.toggle('next', p === piles && p < PILES);
      [...pile.querySelector('.steps').children].forEach((el, i) => el.classList.toggle('on', p === piles && i < streak % COMBO));
    });
  }

  /** Das Rohr läuft leer; bis dahin gilt der Multiplikator über ihm. */
  setTempo({ multi, left, full }) {
    this.draining?.cancel();
    this.showMulti(multi);
    if (!left) return;
    this.draining = this.tempo.animate([{ transform: `scaleY(${left / full})` }, { transform: 'scaleY(0)' }], left);
    this.draining.onfinish = () => {
      this.showMulti(1);
      this.onTempo();
    };
  }

  showMulti(multi) {
    const el = $('multi');
    const text = `×${multi}`;
    if (el.textContent === text) return;
    const up = text > el.textContent;
    el.textContent = text;
    this.world.setHeat(multi);
    el.classList.toggle('on', multi > 1);
    if (up) pulse(el, 1.45);
  }

  /** Gleicht alle Ablagen mit dem Stand vom Server ab; was schon richtig liegt, bleibt unberührt. */
  setPiles(tops, { opened = false, drawn = false } = {}) {
    this.piles.forEach((pile, p) => {
      const value = tops[p];
      const open = value !== undefined;
      const shown = pile.lastElementChild.dataset.value;
      pile.classList.toggle('open', open);
      if (!open && drawn) this.dropCard(pile, p);
      else if (!open) pile.querySelectorAll('.card').forEach((el) => el.remove());
      else if (shown !== String(value)) {
        if (opened && p === tops.length - 1) this.openPile(pile, value);
        else {
          pile.querySelectorAll('.card').forEach((el) => el.remove());
          pile.append(this.wasteCard(value));
        }
      }
    });
    if (tops.length) this.waste.setAttribute('aria-label', `Ablage: ${tops.map(cardName).join(', ')}`);
    else this.waste.removeAttribute('aria-label');
  }

  /** Ziehen kostet die Zusatzkarten: Sie fallen herunter, danach schließt sich die Kette. */
  dropCard(pile, p) {
    const cards = [...pile.querySelectorAll('.card')];
    const top = cards.pop();
    cards.forEach((el) => el.remove());
    if (!top || calm.matches) return top?.remove();
    top.removeAttribute('data-value');
    top.animate([{ opacity: 1 }, { opacity: 1, offset: 0.4 }, { transform: `translateY(70%) rotate(${p % 2 ? -13 : 15}deg)`, opacity: 0 }],
      { duration: 340, delay: (p - 1) * 70, easing: 'cubic-bezier(.5, 0, .85, .6)', fill: 'forwards' })
      .onfinish = () => top.remove();
  }

  /** Die Kette springt auf, dahinter dreht sich eine neue Karte um. */
  openPile(pile, value) {
    const el = this.wasteCard(value);
    pile.append(el);
    this.sound.play('open', { delay: 0.12 });
    $('live').textContent = `Neue Ablagekarte: ${cardName(value)}.`;
    if (calm.matches) return;
    el.animate([{ opacity: 0, transform: 'translateY(18%) scale(.72)' }, { opacity: 1, offset: 0.4 }, { opacity: 1, transform: 'none' }],
      { duration: 420, delay: 180, fill: 'backwards', easing: 'cubic-bezier(.3, 1.35, .5, 1)' });
    this.flip(el, { duration: 420, delay: 240 });
    this.magic.burst(pile.getBoundingClientRect(), { count: 16, power: 230, size: 7 });
  }

  setStock(count) {
    this.stock.disabled = count === 0;
    this.stock.dataset.layers = Math.min(3, Math.ceil(count / 4));
    this.stock.querySelector('.count').textContent = count || (this.state ? 'leer' : '');
    this.stock.setAttribute('aria-label', count ? `Ziehen, noch ${count} Karten` : 'Stapel leer');
  }

  wasteCard(value) {
    return h('span', { class: 'card up', 'data-value': value }, cardParts(value));
  }

  /** Dreht eine Karte von der Rückseite auf ihr Bild. */
  flip(el, options) {
    if (calm.matches) return;
    el.querySelector('.flip').animate([{ transform: 'perspective(6em) rotateY(180deg)' }, { transform: 'perspective(6em) rotateY(0)' }],
      { fill: 'backwards', easing: 'cubic-bezier(.4, 0, .3, 1)', ...options });
  }

  pushWaste(pile, value, from, options) {
    const el = this.wasteCard(value);
    pile.append(el);
    const tilt = (Math.random() - 0.5) * 7;
    el.style.transform = `rotate(${tilt}deg)`;
    const cards = pile.querySelectorAll('.card');
    if (cards.length > 4) cards[0].remove();
    fly(el, from, { tilt, ...options });
    return el;
  }

  flyToWaste(index, pile, value) {
    const from = this.cards[index].getBoundingClientRect();
    // Von links geworfen dreht sich die Karte nach rechts und umgekehrt.
    const spin = from.left < this.piles[pile].getBoundingClientRect().left ? -16 : 16;
    this.pushWaste(this.piles[pile], value, from, { spin });
  }

  drawToWaste(value) {
    const el = this.pushWaste(this.piles[0], value, this.stock.getBoundingClientRect(), { duration: 340, spin: -6 });
    this.flip(el, { duration: 280 });
  }

  deal() {
    this.sound.play('deal');
    if (calm.matches) return;
    // Alle Karten kommen vom Stapel, die offene Reihe dreht sich beim Landen in einer Welle um.
    const from = this.stock.getBoundingClientRect();
    this.cards.forEach((el, i) => {
      const delay = i * 13;
      fly(el, from, { duration: 440, delay, sway: (i % 3 - 1) * 12 });
      if (this.state.cards[i] !== DOWN) this.flip(el, { duration: 280, delay: delay + 260 });
    });
  }

  celebrate({ index, pile, multi, points, towerBonus, clearBonus }) {
    this.pop(this.piles[pile], `+${fmt(points)}`);
    const streak = points / 100 / multi;
    this.magic.burst(this.cards[index].getBoundingClientRect(), { count: 1 + Math.min(streak, 9) });
    if (towerBonus) {
      this.pop(this.towers[index], `+${fmt(towerBonus)}`, 'big');
      const tower = this.towers[index].getBoundingClientRect();
      this.magic.burst(tower, { count: 30, power: 330, size: 9 });
      this.sound.play('bell', { rate: [1, 1, 1.122, 1.335][this.state.towers.filter(Boolean).length] });
      if (!clearBonus) this.world.fireworks(tower, 2);
    }
    if (clearBonus) {
      setTimeout(() => {
        this.pop(this.field, `Alles abgeräumt! +${fmt(clearBonus)}`, 'big clear');
        const field = this.field.getBoundingClientRect();
        this.magic.burst(field, { count: 60, power: 460, size: 10 });
        this.sound.play('cleared');
        this.world.fireworks(field, 5, 0.7);
      }, 350);
    }
    if (towerBonus) {
      $('live').textContent = `Turm abgeräumt, ${fmt(towerBonus)} Punkte.`
        + (clearBonus ? ` Alles abgeräumt, ${fmt(clearBonus)} Punkte extra.` : '');
    }
  }

  pop(anchor, text, extra = '') {
    if (!extra) document.querySelectorAll('.pop:not(.big)').forEach((old) => old.remove());
    const rect = anchor.getBoundingClientRect();
    const el = h('span', { class: `pop ${extra}`, 'aria-hidden': 'true' }, text);
    el.style.left = `${Math.min(innerWidth - 60, Math.max(60, rect.left + rect.width / 2))}px`;
    // Steht die Serie über den Karten (Handy), kommen die Punkte noch darüber,
    // im Querformat links neben die erste Ablage, weil oben kein Platz ist.
    const meter = $('streak').getBoundingClientRect();
    const above = meter.bottom <= rect.top ? meter.top - 8 : rect.top;
    const beside = !extra && matchMedia('(orientation: landscape) and (max-height: 520px)').matches;
    if (beside) el.style.left = `${this.waste.getBoundingClientRect().left - 42}px`;
    el.style.top = `${extra ? rect.top + rect.height * (extra.includes('clear') ? 0.68 : 0.35) : beside ? this.piles[0].getBoundingClientRect().top + rect.height / 2 : above}px`;
    document.body.append(el);
    setTimeout(() => el.remove(), extra ? 1500 : 900);
  }

  reject(i) {
    // Doch nicht: Alles, was schon losgeflogen ist, liegt wieder da, wo der Server es sieht.
    if (this.pending.length) {
      this.pending = [];
      this.show(this.truth);
    }
    const el = this.cards[i];
    if (!el || el.classList.contains('gone')) return;
    el.classList.remove('nope');
    void el.offsetWidth;
    this.sound.play('nope');
    el.classList.add('nope');
    setTimeout(() => el.classList.remove('nope'), 400);
  }
}
