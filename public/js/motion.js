// Bewegung: Karten fliegen im Bogen, Zahlen zählen hoch. Alles über transform, damit es
// auch auf dem Handy ruckelfrei bleibt.
import { calm, fmt } from './dom.js';

const STEPS = 16;
const soft = (t) => 1 - (1 - t) ** 3; // schnell los, weich ankommen

/**
 * Lässt ein Element vom Rechteck `from` an seinen Platz fliegen.
 * tilt: Schräglage am Ziel, spin: zusätzliche Drehung am Start, sway: Schwenk unterwegs, alles in Grad.
 */
export function fly(el, from, { duration = 380, delay = 0, tilt = 0, spin = 0, sway = 0 } = {}) {
  if (calm.matches || !from.width) return;
  const to = el.getBoundingClientRect();
  const dx = from.left + from.width / 2 - to.left - to.width / 2;
  const dy = from.top + from.height / 2 - to.top - to.height / 2;
  const scale = from.width / el.offsetWidth;
  const lift = Math.min(70, 8 + Math.hypot(dx, dy) * 0.14);
  const frames = Array.from({ length: STEPS + 1 }, (_, k) => {
    const t = k / STEPS;
    const e = soft(t);
    const arc = Math.sin(Math.PI * t);
    return {
      transform: `translate(${dx * (1 - e)}px, ${dy * (1 - e) - lift * arc}px) rotate(${tilt + spin * (1 - e) + sway * arc}deg) scale(${scale + (1 - scale) * e + 0.07 * arc})`,
    };
  });
  el.animate(frames, { duration, delay, fill: 'backwards' });
}

/** Kurzes Aufhüpfen, ohne das Layout neu zu berechnen. */
export function pulse(el, size = 1.18) {
  if (calm.matches) return;
  el.animate([{ transform: 'none' }, { transform: `scale(${size})`, offset: 0.35 }, { transform: 'none' }],
    { duration: 320, easing: 'cubic-bezier(.3, .7, .4, 1)' });
}

const counting = new WeakMap(); // Element → { value, shown, frame }

/** Zählt eine Punktzahl hoch; nach unten oder beim ersten Mal steht sie sofort da. */
export function countTo(el, value) {
  const run = counting.get(el);
  if (run?.value === value) return;
  if (run) cancelAnimationFrame(run.frame);
  const next = { value, shown: value, frame: 0 };
  counting.set(el, next);
  const from = run?.shown ?? value;
  if (calm.matches || document.hidden || value <= from) {
    el.textContent = fmt(value);
    return;
  }
  const start = performance.now();
  const step = (now) => {
    const t = Math.min(1, Math.max(0, now - start) / 420);
    next.shown = Math.round((from + (value - from) * soft(t)) / 10) * 10;
    if (t === 1) next.shown = value;
    el.textContent = fmt(next.shown);
    if (t < 1) next.frame = requestAnimationFrame(step);
  };
  step(start);
}
