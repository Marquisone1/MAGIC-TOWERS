// Glühwürmchen und Funken auf einer Leinwand über dem Tisch.
import { calm } from './dom.js';

const COLORS = { gold: '255,206,102', violet: '190,110,255', green: '120,255,170' };

function glow(rgb) {
  const c = document.createElement('canvas');
  c.width = c.height = 32;
  const g = c.getContext('2d');
  const fill = g.createRadialGradient(16, 16, 0, 16, 16, 16);
  fill.addColorStop(0, 'rgba(255,255,245,1)');
  fill.addColorStop(0.18, `rgba(${rgb},.95)`);
  fill.addColorStop(0.5, `rgba(${rgb},.25)`);
  fill.addColorStop(1, `rgba(${rgb},0)`);
  g.fillStyle = fill;
  g.fillRect(0, 0, 32, 32);
  return c;
}

export class Magic {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.sprites = Object.fromEntries(Object.entries(COLORS).map(([k, rgb]) => [k, glow(rgb)]));
    this.flies = [];
    this.sparks = [];
    this.last = 0;
    this.resize();
    addEventListener('resize', () => this.resize());
    calm.addEventListener('change', () => this.run());
    this.run();
  }

  resize() {
    this.w = this.canvas.width = innerWidth;
    this.h = this.canvas.height = innerHeight;
    const count = Math.min(26, Math.round((this.w * this.h) / 32_000));
    this.flies = Array.from({ length: count }, () => ({
      x: Math.random() * this.w, y: Math.random() * this.h,
      a: Math.random() * 6.3, speed: 5 + Math.random() * 11, phase: Math.random() * 6.3,
      size: 5 + Math.random() * 9, color: ['gold', 'gold', 'violet', 'green'][Math.floor(Math.random() * 4)],
    }));
  }

  run() {
    cancelAnimationFrame(this.frame);
    this.ctx.clearRect(0, 0, this.w, this.h);
    if (!calm.matches) this.frame = requestAnimationFrame((t) => this.step(t));
  }

  step(now) {
    this.frame = requestAnimationFrame((t) => this.step(t));
    // Ohne Funken reichen 30 Bilder pro Sekunde – schont den Akku.
    if (!this.sparks.length && now - this.last < 32) return;
    const dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    const { ctx } = this;
    ctx.globalCompositeOperation = 'source-over';
    ctx.clearRect(0, 0, this.w, this.h);
    ctx.globalCompositeOperation = 'lighter';

    for (const f of this.flies) {
      f.a += (Math.random() - 0.5) * 2.2 * dt;
      f.x = (f.x + Math.cos(f.a) * f.speed * dt + this.w) % this.w;
      f.y = (f.y + (Math.sin(f.a) * f.speed - 4) * dt + this.h) % this.h;
      ctx.globalAlpha = 0.12 + 0.5 * Math.max(0, Math.sin(now / 900 + f.phase)) ** 2;
      ctx.drawImage(this.sprites[f.color], f.x - f.size / 2, f.y - f.size / 2, f.size, f.size);
    }
    this.sparks = this.sparks.filter((s) => (s.life -= dt) > 0);
    for (const s of this.sparks) {
      const drag = Math.exp(-2.4 * dt);
      s.vx *= drag;
      s.vy = s.vy * drag + 60 * dt;
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      ctx.globalAlpha = Math.min(1, s.life / s.max * 1.5);
      ctx.drawImage(this.sprites[s.color], s.x - s.size / 2, s.y - s.size / 2, s.size, s.size);
    }
    ctx.globalAlpha = 1;
  }

  /** Funken aus der Mitte eines Rechtecks. */
  burst(rect, { count = 14, power = 150, colors = ['gold'], size = 11 } = {}) {
    if (calm.matches || !rect.width) return;
    for (let i = 0; i < count && this.sparks.length < 260; i++) {
      const a = Math.random() * 6.3;
      const v = power * (0.3 + Math.random());
      const max = 0.45 + Math.random() * 0.7;
      this.sparks.push({
        x: rect.left + rect.width * (0.2 + Math.random() * 0.6),
        y: rect.top + rect.height * (0.2 + Math.random() * 0.6),
        vx: Math.cos(a) * v, vy: Math.sin(a) * v - power * 0.35,
        life: max, max, size: size * (0.5 + Math.random()), color: colors[i % colors.length],
      });
    }
  }
}
