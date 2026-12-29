// Die Welt um das Brett: jede Runde ein anderes Wetter, Feuer auf den Türmen bei hohem Tempo,
// und am Rundenende wird der Himmel rot. Alles gedruckte Flächen, passend zum Tuch.
import { $, calm, h } from './dom.js';

export const MOODS = ['', 'Abendrot', 'Dämmerung', 'Sternennacht', 'Nebel', 'Vollmond', 'Erster Schnee', 'Blutmond', 'Sturm', 'Regennacht', 'Gewitter'];
const RAIN = [9, 10];
const STORM = 10;
const ALARM = 15_000; // ms vor Schluss

export class World {
  constructor({ sound, magic }) {
    Object.assign(this, { sound, magic, round: 0, beat: null, bolt: null });
    this.game = $('game');
    this.alarm = $('alarm');
    this.sky = $('mood');
  }

  setRound(round) {
    if (this.round === round) return;
    this.round = round;
    this.game.dataset.mood = round;
    this.sound.loop('weather', RAIN.includes(round) ? 'rain' : null);
    clearTimeout(this.bolt);
    if (round === STORM) this.waitForBolt(5000);
  }

  leave() {
    this.setRound(0);
    this.calmDown();
  }

  /** multi 1 bis 3: Bei ×2 brennen die Türme, bei ×3 lodern sie. */
  setHeat(multi) {
    const old = Number(this.game.dataset.heat ?? 1);
    if (old === multi) return;
    this.game.dataset.heat = multi;
    if (multi > old) this.sound.play('fire', { rate: multi === 3 ? 0.85 : 1.1 });
  }

  /** Restzeit in ms, solange man selbst noch spielt; sonst null. */
  setTime(left) {
    if (left === null || left <= 0 || left > ALARM) return this.calmDown();
    this.left = left;
    this.alarm.style.opacity = 0.1 + 0.3 * (1 - left / ALARM);
    if (this.beat) return;
    this.pound();
  }

  /** Herzschlag mit eigenem Takt: je weniger Zeit, desto schneller. */
  pound() {
    const pace = this.left > 10_000 ? 1000 : this.left > 5000 ? 750 : 500;
    this.sound.play('heart', { gain: this.left > 5000 ? 0.75 : 1 });
    if (!calm.matches) {
      $('clock').animate([{ transform: 'none' }, { transform: 'scale(1.16)', offset: 0.2 }, { transform: 'none' }], { duration: pace * 0.8, easing: 'ease-out' });
    }
    this.beat = setTimeout(() => this.pound(), pace);
  }

  calmDown() {
    if (!this.beat) return;
    clearTimeout(this.beat);
    this.beat = null;
    this.alarm.style.opacity = 0;
  }

  waitForBolt(wait = 14_000 + Math.random() * 12_000) {
    this.bolt = setTimeout(() => {
      this.strike();
      this.waitForBolt();
    }, wait);
  }

  /** Ein Blitz mit zweimaligem Aufleuchten, der Donner folgt. */
  strike() {
    if (document.hidden) return;
    this.sound.play('thunder', { delay: 0.7, rate: 0.9 + Math.random() * 0.2 });
    if (calm.matches) return;
    const el = h('b', { class: 'bolt' });
    el.style.left = `${8 + Math.random() * 74}%`;
    this.sky.append(el);
    el.animate([{ opacity: 0 }, { opacity: 0.9, offset: 0.06 }, { opacity: 0.25, offset: 0.35 }, { opacity: 0.7, offset: 0.45 }, { opacity: 0 }], { duration: 900 })
      .onfinish = () => el.remove();
    this.sky.animate([{ backgroundColor: 'rgb(150 165 200 / .3)', offset: 0.05 }, { backgroundColor: 'rgb(150 165 200 / .08)', offset: 0.35 }, { backgroundColor: 'rgb(150 165 200 / .2)', offset: 0.45 }], { duration: 900 });
  }

  /** Feuerwerk über einem Rechteck, n Raketen nacheinander. */
  fireworks(rect, n, gain = 1) {
    for (let i = 0; i < n; i++) {
      setTimeout(() => {
        this.sound.play('rocket', { gain, rate: 0.92 + Math.random() * 0.2 });
        this.magic.rocket(rect.left + rect.width * (n === 1 ? 0.5 : 0.1 + Math.random() * 0.8), rect.top + rect.height * 0.35, Math.max(30, rect.top * (0.55 + Math.random() * 0.4)));
      }, i * 330);
    }
  }
}
