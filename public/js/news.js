// Meldungen im Spiel: Aus zwei aufeinanderfolgenden Spielständen wird, was gerade passiert ist.
import { calm, fmt } from './dom.js';

const NTH = ['', 'den ersten', 'den zweiten', 'den dritten'];
const built = (p) => p.towers.filter(Boolean).length;
const leader = (players) => players.reduce((best, p) => (p.score > (best?.score ?? 0) ? p : best), null);

/**
 * Liste von { text, rank, kind, player }. rank: 3 wichtig … 1 nebenbei.
 * Über einen selbst wird nur gemeldet, was man am eigenen Brett nicht sieht.
 */
export function whatHappened(before, now, me) {
  if (before?.phase !== 'playing' || now.phase !== 'playing' || before.round !== now.round) return [];
  const news = [];
  const add = (rank, kind, player, text) => news.push({ rank, kind, player: player?.id, text });
  const old = (p) => before.players.find((o) => o.id === p.id);
  const alive = now.players.filter((p) => !p.out && old(p));
  const mine = alive.find((p) => p.id === me);

  if (mine) {
    if (mine.danger && !old(mine).danger) add(3, 'danger', mine, 'Der Totenkopf greift nach dir!');
    if (!mine.danger && old(mine).danger) add(3, 'safe', mine, 'Du bist wieder in Sicherheit.');
  }
  for (const p of alive) {
    if (p === mine) continue;
    if (p.finished === 'cleared' && !old(p).finished) add(3, 'cleared', p, `${p.name} hat alles abgeräumt!`);
    else if (built(p) > built(old(p))) add(2, 'tower', p, `${p.name} hat ${NTH[built(p)]} Turm geschafft.`);
    else if (p.finished === 'stuck' && !old(p).finished) add(1, 'stuck', p, `${p.name} kommt nicht mehr weiter.`);
    const run = Math.floor(p.streak / 6);
    if (run && run > Math.floor(old(p).streak / 6)) add(1, 'streak', p, `${p.name}: ${run * 6} Karten in Serie!`);
    if (mine && old(p).score <= old(mine).score && p.score > mine.score) add(2, 'passed', p, `${p.name} überholt dich.`);
    if (mine && old(p).score >= old(mine).score && old(p).score > 0 && p.score < mine.score) add(2, 'pass', p, `Du überholst ${p.name}.`);
  }
  const first = leader(alive);
  const last = leader(before.players.filter((p) => !p.out));
  if (first && last && first.id !== last.id) {
    if (first === mine) add(2, 'lead', mine, 'Du gehst in Führung!');
    else if (last.id !== me) add(1, 'lead', first, `${first.name} geht in Führung.`);
  }
  return news;
}

/** Ab der ersten Totenkopfrunde: Wie viel fehlt, wie viel ist Vorsprung? null, wenn es nichts zu sagen gibt. */
export function gap(room, me) {
  const alive = room.players.filter((p) => !p.out);
  const mine = alive.find((p) => p.id === me);
  if (!mine || room.phase !== 'playing') return null;
  if (room.cut) {
    const others = alive.filter((p) => p !== mine && p.danger !== mine.danger).map((p) => p.score);
    if (!others.length) return null;
    const lack = mine.danger ? Math.min(...others) - mine.score : 0;
    if (mine.danger) return { danger: true, text: lack > 0 ? `Dir fehlen ${fmt(lack)} Punkte zum Weiterkommen` : 'Eine Karte fehlt dir zum Weiterkommen' };
    const lead = mine.score - Math.max(...others);
    return { danger: false, text: lead > 0 ? `${fmt(lead)} Punkte Vorsprung vor dem Totenkopf` : 'Der Totenkopf ist dir dicht auf den Fersen' };
  }
  if (room.round !== room.rounds || alive.length < 2) return null;
  const lead = mine.score - Math.max(...alive.filter((p) => p !== mine).map((p) => p.score));
  return { danger: lead < 0, text: lead === 0 ? 'Gleichstand im Finale' : lead > 0 ? `Du führst mit ${fmt(lead)} Punkten` : `Dir fehlen ${fmt(-lead)} Punkte zum Sieg` };
}

const SHOW = 2300; // ms je Meldung
const STALE = 3500; // was länger wartet, ist keine Neuigkeit mehr
const PAUSE = { passed: 7000, pass: 7000, lead: 7000, danger: 5000, safe: 5000, streak: 5000 };

/** Zeigt Meldungen nacheinander: Wichtiges zuerst, Veraltetes und Wiederholungen gar nicht. */
export class Ticker {
  constructor(el, onShow) {
    Object.assign(this, { el, onShow, queue: [], last: new Map(), timer: null });
  }

  add(news) {
    const now = performance.now();
    for (const n of news) {
      if (now - (this.last.get(n.kind) ?? -Infinity) < (PAUSE[n.kind] ?? 0)) continue;
      if (this.queue.some((q) => q.kind === n.kind && q.player === n.player)) continue;
      this.queue.push({ ...n, at: now });
    }
    if (!this.timer) this.next();
  }

  next() {
    const now = performance.now();
    this.queue = this.queue.filter((n) => now - n.at < STALE).sort((a, b) => b.rank - a.rank || a.at - b.at);
    const item = this.queue.shift();
    this.timer = null;
    this.el.hidden = !item;
    if (!item) return;
    this.last.set(item.kind, now);
    this.el.textContent = item.text;
    this.el.dataset.kind = item.kind;
    this.onShow(item);
    if (!calm.matches) {
      this.el.animate([{ opacity: 0, transform: 'translateY(-110%) rotate(-2deg)' }, { opacity: 1, transform: 'none', offset: 0.13, easing: 'linear' },
        { opacity: 1, transform: 'none', offset: 0.88, easing: 'ease-in' }, { opacity: 0, transform: 'translateY(-60%)' }],
      { duration: SHOW, easing: 'cubic-bezier(.2, 1.3, .4, 1)', fill: 'forwards' });
    }
    this.timer = setTimeout(() => this.next(), SHOW);
  }

  clear() {
    clearTimeout(this.timer);
    this.timer = null;
    this.queue = [];
    this.last.clear();
    this.el.hidden = true;
  }
}
