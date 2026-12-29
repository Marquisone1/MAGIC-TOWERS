// Punkteverlauf als gedrucktes Schaubild: eine Linie je Spieler, dazu der Mond als Uhr.
// Nach dem Zeichnen steht das Bild still; bis dahin wird es wie im Zeitraffer gedruckt.
import { calm, fmt, h } from './dom.js';
import { SKULL } from './graphics.js';

const RUN = 5500; // Dauer des Zeitraffers in ms

// Farbe, Strich und Zeichen gehören fest zu einem Platz im Raum: So bleibt jeder Spieler über alle
// Runden derselbe, und die Linien sind auch ohne Farbe zu unterscheiden. Die Farben sind auf Papier
// geprüft (Rot-/Grünblindheit: kleinster Abstand ΔE 9,5; Kontrast überall mindestens 3:1).
const INKS = [
  { color: '#b0241c', dash: '', mark: 'M-4.7-.2C-4.5-3.1-2.7-4.8.2-4.7 3-4.6 4.8-2.7 4.7.1 4.6 2.9 2.8 4.8-.1 4.7-3 4.6-4.8 2.7-4.7-.2Z' },
  { color: '#203e74', dash: '9 3', mark: 'M-4.4-4.1 4.2-4.4 4.4 4.1-4.1 4.4Z' },
  { color: '#b8780a', dash: '2.5 2.5', mark: 'M.2-5.2 5.2 4.2-5 4.4Z' },
  { color: '#17694f', dash: '9 2.5 2.5 2.5', mark: 'M.1-5.8 5.3.2-.2 5.8-5.3-.1Z' },
  { color: '#18151a', dash: '5 3.5', mark: 'M-1.7-5.1 1.8-4.9 1.7-1.7 5-1.8 4.9 1.7 1.7 1.8 1.8 5-1.8 4.9-1.7 1.7-5 1.8-4.9-1.8-1.8-1.7Z' },
  { color: '#3f88b8', dash: '14 2.5', mark: 'M-5.1 0C-5-3.3-3.2-5.2 0-5.1 3.3-5 5.2-3.2 5.1 0 5 3.3 3.2 5.2 0 5.1-3.3 5-5.2 3.2-5.1 0ZM-2.3 0C-2.3 1.5-1.5 2.3 0 2.3 1.5 2.3 2.3 1.5 2.3 0 2.3-1.5 1.5-2.3 0-2.3-1.5-2.3-2.3-1.5-2.3 0Z' },
];
// Türmchen und Stern, beide unten auf der Linie stehend.
const TOWER = 'M-5.5-16H-2.7V-13.6H-1.4V-16H1.4V-13.6H2.7V-16H5.5V-10.8L4-9.8 4.5 0H1.3V-3.6C1.3-5.6-1.3-5.6-1.3-3.6V0H-4.5L-4-9.8-5.5-10.8Z';
const STAR = 'M0-20 1.8-13 7-17 2.8-11.8 10-10 2.8-8.2 7-3 1.8-7 0 0-1.8-7-7-3-2.8-8.2-10-10-2.8-11.8-7-17-1.8-13Z';

function s(tag, attributes = {}, ...children) {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [key, value] of Object.entries(attributes)) el.setAttribute(key, value);
  el.append(...children);
  return el;
}
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const minutes = (ms) => `${Math.floor(ms / 60_000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`;
const slotOf = (players, id) => Math.max(0, players.findIndex((p) => p.id === id)) % INKS.length;

/** Das Zeichen eines Spielers, wie es auch am Ende seiner Linie steht. */
export function playerMark(timeline, id) {
  const { color, mark } = INKS[slotOf(timeline.players, id)];
  return s('svg', { class: 'mark', viewBox: '-6 -6 12 12', 'aria-hidden': 'true' }, s('path', { d: mark, fill: color, 'fill-rule': 'evenodd' }));
}

/** Zugeschaut statt gespielt: Für diese Runde gibt es keine Linie. */
export const played = (timeline, id) => Boolean(timeline.players.find((p) => p.id === id)?.points);

/** Eine Runde: Punkte springen im Augenblick des Zugs. */
export function roundChart({ timeline, ranking, round }, me) {
  const end = Math.max(1, timeline.elapsed, ...timeline.players.flatMap((p) => (p.points ?? []).map(([t]) => t)));
  const said = (list) => list.map(([t]) => minutes(t)).join(', ');
  return new Chart({
    steps: true, end, rise: end / 45, me,
    players: ranking.filter(({ id }) => played(timeline, id)).map(({ id, name }) => {
      const slot = slotOf(timeline.players, id);
      return { id, name, slot, points: timeline.players.find((p) => p.id === id)?.points ?? [] };
    }),
    title: `Punkte im Verlauf der Runde ${round}, Dauer ${minutes(end)} Minuten.`,
    tell(p) {
      const towers = p.points.filter(([, , mark]) => mark > 0);
      const clear = p.points.filter(([, , mark]) => mark === 2);
      return `${fmt(p.points.at(-1)?.[1] ?? 0)} Punkte`
        + (towers.length ? `, Türme abgeräumt nach ${said(towers)}` : '')
        + (clear.length ? `, alles abgeräumt nach ${said(clear)}` : '');
    },
  });
}

/** Die ganze Partie: Gesamtstand nach jeder Runde. */
export function gameChart({ timeline, ranking }, me) {
  const end = Math.max(1, ...ranking.map((r) => r.rounds.length));
  return new Chart({
    steps: false, end, rise: 0, me,
    players: ranking.map(({ id, name, rounds, out }) => {
      let total = 0;
      const points = rounds.map((score, i) => [i + 1, total += score, i + 1 === out ? 3 : 0]);
      if (points.length < end) points.push([end, total, 0]); // ab dem Totenkopf bleibt der Stand stehen
      return { id, name, slot: slotOf(timeline.players, id), points, out };
    }),
    title: 'Gesamtstand nach jeder Runde.',
    tell: (p) => p.points.map(([round, total]) => `Runde ${round}: ${fmt(total)}`).join(', ')
      + (p.out ? `, ausgeschieden nach Runde ${p.out}` : ''),
  });
}

class Chart {
  constructor(spec) {
    Object.assign(this, spec);
    this.max = Math.max(1000, ...this.players.map((p) => p.points.at(-1)?.[1] ?? 0));
    this.share = 0; // gedruckter Anteil, 0 bis 1
    this.svg = s('svg', { 'aria-hidden': 'true' });
    this.el = h('figure', { class: 'chart', onclick: () => this.finish() }, this.svg,
      h('figcaption', { class: 'sr-only' }, h('p', {}, this.title),
        h('ul', {}, this.players.map((p) => h('li', {}, `${p.name}: ${this.tell(p)}`)))));
    this.build();
  }

  /** Alle Teile einmal anlegen; danach werden nur noch Maße und Pfade gesetzt. */
  build() {
    this.grid = s('g', { class: 'grid' });
    this.track = s('path', { class: 'track' });
    this.trail = s('path', { class: 'track done' });
    this.moon = s('image', { href: '/art/moon.svg', width: 22, height: 22, x: -11, y: -11 });
    this.clock = s('text', { class: 'clock', 'text-anchor': 'middle' });
    const lines = s('g', { class: 'lines' });
    const marks = s('g', { class: 'signs' });
    const labels = s('g', { class: 'labels' });
    this.parts = this.players.map((p, order) => {
      const { color, dash, mark } = INKS[p.slot];
      const mine = p.id === this.me;
      const data = { 'data-player': p.id };
      const part = {
        ...p, order,
        line: s('path', { class: `line${mine ? ' me' : ''}`, stroke: color, 'stroke-dasharray': dash, ...data }),
        tip: s('circle', { r: mine ? 4 : 3, fill: color }),
        lead: s('path', { class: 'lead', stroke: color }),
        nameText: s('text', { class: 'name' }),
        scoreText: s('text', { class: 'score' }),
        signs: p.points.filter(([, , kind]) => kind > 0).map(([t, score, kind]) => ({
          t, score, el: s('g', { class: `sign ${['tower', 'star', 'skull'][kind - 1]}` }, kind === 3
            ? s('g', { transform: 'translate(-9 -10) scale(.75)' }, s('path', { d: SKULL, fill: color, 'fill-rule': 'evenodd' }))
            : s('path', { d: kind === 2 ? STAR : TOWER, fill: color })),
        })),
      };
      part.label = s('g', { class: `label${mine ? ' me' : ''}`, ...data },
        s('path', { class: 'mark', d: mark, fill: color, 'fill-rule': 'evenodd', transform: `scale(${mine ? 1.2 : 1})` }),
        part.nameText, part.scoreText);
      marks.append(part.tip, ...part.signs.map((sign) => sign.el));
      labels.append(part.lead, part.label);
      return part;
    });
    // Die eigene, dicke Linie liegt unten: Gleiche Verläufe bleiben so beide sichtbar.
    lines.append(...[...this.parts].sort((a, b) => (b.id === this.me) - (a.id === this.me)).map((part) => part.line));
    this.svg.append(this.grid, this.track, this.trail, lines, marks, this.moon, this.clock, labels);
  }

  /** Erst aufrufen, wenn das Blatt sichtbar ist – vorher haben Texte keine Breite. */
  start(animate) {
    this.sizes = new ResizeObserver(() => this.layout());
    this.sizes.observe(this.el);
    this.layout();
    if (!animate || calm.matches) return this.finish();
    this.el.dataset.state = 'running';
    let last = null;
    let began = null;
    const step = (now) => {
      began ??= now;
      const settled = this.draw(Math.min(1, (now - began) / RUN), now - (last ?? now));
      last = now;
      if (this.share === 1 && settled) return this.finish();
      this.frame = requestAnimationFrame(step);
    };
    this.frame = requestAnimationFrame(step);
  }

  /** Sofort das fertige Bild. */
  finish() {
    cancelAnimationFrame(this.frame);
    this.draw(1);
    this.el.dataset.state = 'done';
  }

  stop() {
    cancelAnimationFrame(this.frame);
    this.sizes?.disconnect();
  }

  layout() {
    const width = this.el.clientWidth;
    if (!width) return;
    const slim = width < 470; // Name und Punkte untereinander
    const font = width < 300 ? 14 : slim ? 15 : 17;
    const row = slim ? font * 2 + 3 : font + 6;
    this.el.style.minHeight = `${Math.ceil(row * this.parts.length + 58)}px`;
    const height = this.el.clientHeight;
    if (width === this.width && height === this.height) return;
    Object.assign(this, { width, height, slim, font, row });
    this.svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
    this.svg.setAttribute('font-size', font);

    const room = Math.min(width * 0.42, 190);
    let names = 0;
    let scores = 0;
    for (const part of this.parts) {
      names = Math.max(names, fit(part.nameText, part.name, room));
      scores = Math.max(scores, fit(part.scoreText, fmt(part.points.at(-1)?.[1] ?? 0), Infinity));
    }
    const text = slim ? 9 : 11;
    this.gap = slim ? 14 : 20; // vom Linienende bis zum Zeichen
    this.labelWidth = this.gap + text + (slim ? Math.max(names, scores) : names + 10 + scores);
    for (const { nameText, scoreText } of this.parts) {
      nameText.setAttribute('x', text);
      nameText.setAttribute('y', font * 0.32);
      scoreText.setAttribute('x', slim ? text : text + names + 10 + scores);
      scoreText.setAttribute('y', font * (slim ? 1.2 : 0.32));
      scoreText.setAttribute('text-anchor', slim ? 'start' : 'end');
    }

    this.left = 11;
    this.right = width - this.labelWidth - 2;
    this.top = 20;
    this.bottom = height - 38; // darunter: Mondbahn und Zeiten
    this.x = (t) => this.left + (Math.min(t, this.end) / this.end) * (this.right - this.left);
    this.y = (points) => this.bottom - (points / this.max) * (this.bottom - this.top);
    this.drawGrid();
    this.placeSigns();
    this.track.setAttribute('d', `M${this.left} ${this.bottom + 13}H${this.right}`);
    for (const part of this.parts) part.at = undefined;
    this.draw(this.share);
  }

  drawGrid() {
    const raster = niceStep(this.max / 2);
    this.ticks = [];
    const tick = (x, y, text, anchor = 'middle', below = true) => {
      const el = s('text', { x, y, 'text-anchor': anchor }, text);
      this.ticks.push({ el, x, below, until: x + (below ? 0 : 34) });
      return el;
    };
    const parts = [s('path', { class: 'ground', d: `M0 ${this.bottom}H${this.right}` })];
    for (let v = raster; v <= this.max; v += raster) {
      const y = Math.round(this.y(v)) + 0.5;
      const top = v + raster > this.max;
      parts.push(s('path', { d: `M0 ${y}H${this.right}` }), tick(0, y - 4, fmt(v) + (top ? ' Punkte' : ''), 'start', false));
    }
    if (this.steps) {
      const step = [5, 10, 15, 30, 60].map((n) => n * 1000).find((n) => (n / this.end) * (this.right - this.left) >= 40) ?? 60_000;
      for (let t = step; t < this.end; t += step) parts.push(tick(this.x(t), this.height - 3, minutes(t)));
    } else {
      for (let round = 1; round < this.end; round++) parts.push(tick(this.x(round), this.height - 3, String(round)));
      parts.push(tick(this.right - this.font * 0.3, this.height - 3, `${this.end}. Runde`, 'start'));
    }
    this.grid.replaceChildren(...parts);
  }

  /** Türmchen und Sterne stehen auf ihrer Stufe; ist der Platz besetzt, rücken sie darauf weiter. */
  placeSigns() {
    const placed = [];
    const scale = this.width < 300 ? 0.85 : 1;
    for (const part of this.parts) {
      for (const sign of part.signs) {
        const wide = (sign.el.classList.contains('tower') ? 12 : 20) * scale;
        const y = this.y(sign.score) - 1;
        const next = part.points.find(([t]) => t > sign.t)?.[0] ?? this.end;
        const from = Math.min(this.x(sign.t), this.right - 5);
        const to = Math.min(this.x(next) - 2, this.right - 5);
        const taken = (x) => placed.some((p) => Math.abs(p.x - x) < (p.wide + wide) / 2 && Math.abs(p.y - y) < 17 * scale);
        let x = from;
        while (taken(x) && x < to) x += 1;
        if (taken(x)) x = from;
        placed.push({ x, y, wide });
        sign.el.setAttribute('transform', `translate(${x.toFixed(1)} ${y.toFixed(1)}) scale(${scale})`);
      }
    }
  }

  /** Zeichnet den Stand bei Anteil `share`; ohne `dt` springen die Namen sofort an ihren Platz. */
  draw(share, dt = Infinity) {
    this.share = share;
    if (!this.width) return true;
    const now = share * (this.end + this.rise);
    const x = this.x(now);
    for (const part of this.parts) {
      const { path, points } = this.steps ? this.stairs(part.points, now) : this.slope(part.points, now);
      Object.assign(part, { points_: points, tipY: this.y(points) });
      part.line.setAttribute('d', path);
      part.tip.setAttribute('cx', x);
      part.tip.setAttribute('cy', part.tipY);
      part.scoreText.textContent = fmt(share === 1 ? Math.round(points) : Math.round(points / 100) * 100);
      for (const sign of part.signs) sign.el.classList.toggle('on', now >= Math.min(sign.t + this.rise, this.end));
    }

    const lift = this.font * 0.55; // Abstand Zeichen – Oberkante der Beschriftung
    const sorted = [...this.parts].sort((a, b) => b.points_ - a.points_ || a.order - b.order);
    const spots = spread(sorted.map((part) => part.tipY - lift), this.row, 0, this.bottom - this.row);
    const ease = 1 - Math.exp(-dt / 60);
    let settled = true;
    sorted.forEach((part, i) => {
      const target = spots[i] + lift;
      const y = part.at === undefined || dt === Infinity ? target : part.at + (target - part.at) * ease;
      part.at = y;
      if (Math.abs(target - y) > 0.4) settled = false;
      part.label.setAttribute('transform', `translate(${(x + this.gap).toFixed(1)} ${y.toFixed(1)})`);
      part.lead.setAttribute('d', `M${(x + 2).toFixed(1)} ${part.tipY.toFixed(1)}L${(x + this.gap - 5).toFixed(1)} ${y.toFixed(1)}`);
    });

    const track = this.bottom + 13;
    this.trail.setAttribute('d', `M${this.left} ${track}H${x.toFixed(1)}`);
    this.moon.setAttribute('transform', `translate(${x.toFixed(1)} ${track}) rotate(${(-18 + share * 36).toFixed(1)})`);
    if (this.steps) {
      this.clock.textContent = minutes(Math.min(now, this.end));
      this.clock.setAttribute('x', x);
      this.clock.setAttribute('y', this.height - 3);
    }
    // Skala erscheint, sobald die Linien daran vorbei sind.
    for (const tick of this.ticks) {
      tick.el.classList.toggle('on', x >= tick.until && !(this.steps && tick.below && x - tick.x < 34));
    }
    return settled;
  }

  stairs(list, now) {
    let path = `M${this.left} ${this.bottom}`;
    let points = 0;
    let before = 0;
    for (const [t, score] of list) {
      if (t > now) break;
      points += (score - before) * Math.min(1, (now - t) / this.rise);
      before = score;
      path += `H${this.x(t).toFixed(1)}V${this.y(points).toFixed(1)}`;
    }
    return { path: `${path}H${this.x(now).toFixed(1)}`, points };
  }

  slope(list, now) {
    let path = `M${this.left} ${this.bottom}`;
    let [from, points] = [0, 0];
    for (const [t, score] of list) {
      if (from >= now) break;
      const part = Math.min(1, (now - from) / (t - from));
      points += (score - points) * part;
      path += `L${this.x(from + (t - from) * part).toFixed(1)} ${this.y(points).toFixed(1)}`;
      from = t;
    }
    return { path, points };
  }
}

/** Setzt den Text und kürzt ihn auf die Breite. Liefert die wirkliche Breite. */
function fit(el, text, room) {
  const letters = [...text];
  el.textContent = text;
  while (el.getComputedTextLength() > room && letters.length > 1) {
    letters.pop();
    el.textContent = `${letters.join('').trimEnd()}…`;
  }
  return el.getComputedTextLength();
}

/** Runde Teilung der Punkteskala: 1, 2 oder 5 mal eine Zehnerpotenz, höchstens `most`. */
function niceStep(most) {
  const power = 10 ** Math.floor(Math.log10(most));
  return [5, 2, 1].find((n) => n * power <= most) * power;
}

/** Schiebt Beschriftungen so wenig wie möglich auseinander, bis jede `size` Platz hat. */
function spread(wanted, size, lo, hi) {
  const groups = [];
  wanted.forEach((y) => {
    groups.push({ n: 1, sum: y });
    for (;;) {
      const b = groups.at(-1);
      const a = groups.at(-2);
      b.y = clamp(b.sum / b.n, lo, Math.max(lo, hi - (b.n - 1) * size));
      if (!a || a.y + a.n * size <= b.y) break;
      // zusammenlegen: b rechnet ab jetzt vom Anfang der Gruppe a
      groups.splice(-2, 2, { n: a.n + b.n, sum: a.sum + b.sum - b.n * a.n * size });
    }
  });
  return groups.flatMap((g) => Array.from({ length: g.n }, (_, i) => g.y + i * size));
}
