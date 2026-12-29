// Gedruckte Sterne, die beim Ausspielen kurz auffliegen. Ohne Sterne steht die Leinwand still.
import { calm } from './dom.js';

const COLORS = ['#e2a42c', '#e8e3d4', '#c8452f'];

function star(ctx, r) {
  ctx.beginPath();
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4;
    const d = i % 2 ? r * 0.36 : r;
    ctx.lineTo(Math.cos(a) * d, Math.sin(a) * d);
  }
  ctx.fill();
}

export class Magic {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.stars = [];
    this.frame = 0;
    this.resize();
    addEventListener('resize', () => this.resize());
  }

  resize() {
    const scale = Math.min(2, devicePixelRatio || 1);
    this.canvas.width = innerWidth * scale;
    this.canvas.height = innerHeight * scale;
    this.ctx.scale(scale, scale);
  }

  step(now) {
    const dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    const { ctx } = this;
    ctx.clearRect(0, 0, innerWidth, innerHeight);
    const risen = [];
    this.stars = this.stars.filter((s) => {
      s.life -= dt;
      if (s.life <= 0 && s.rocket) risen.push(s);
      return s.life > 0;
    });
    for (const s of this.stars) {
      const drag = Math.exp(-2.2 * dt);
      s.vx *= drag;
      s.vy = s.vy * drag + (s.rocket ? 0 : s.heavy ?? 260) * dt;
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.a += s.spin * dt;
      ctx.save();
      ctx.translate(s.x, s.y);
      ctx.rotate(s.a);
      ctx.fillStyle = s.color;
      star(ctx, s.size * Math.min(1, (s.life / s.max) * 2.5));
      ctx.restore();
    }
    for (const s of risen) this.bloom(s.x, s.y);
    this.frame = this.stars.length ? requestAnimationFrame((t) => this.step(t)) : 0;
  }

  wake() {
    if (this.frame) return;
    this.last = performance.now();
    this.frame = requestAnimationFrame((t) => this.step(t));
  }

  /** Eine Rakete steigt um `rise` Pixel und geht dann als Stern aus Sternen auf. */
  rocket(x, y, rise) {
    if (calm.matches) return;
    // Mit der Bremse e^(-2,2t) kommt sie nach 0,55 s auf rund ein Drittel ihrer Startgeschwindigkeit mal Weg.
    this.stars.push({ x, y, vx: 0, vy: (-rise * 2.2) / (1 - Math.exp(-2.2 * 0.55)), a: 0, spin: 6, life: 0.55, max: 0.55, size: 7, color: COLORS[1], rocket: true });
    this.wake();
  }

  bloom(x, y) {
    const rays = 14;
    for (let ring = 0; ring < 2; ring++) {
      for (let i = 0; i < rays; i++) {
        const a = ((i + ring / 2) * 2 * Math.PI) / rays;
        const v = (ring ? 130 : 230) * (0.92 + Math.random() * 0.16);
        const max = 0.9 + Math.random() * 0.4;
        this.stars.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, a, spin: 3, life: max, max, size: ring ? 5 : 8, color: ring ? COLORS[1] : COLORS[i % 2 ? 0 : 2], heavy: 90 });
      }
    }
  }

  /** Sterne aus einem Rechteck. */
  burst(rect, { count = 6, power = 150, size = 6 } = {}) {
    if (calm.matches || !rect.width) return;
    for (let i = 0; i < count && this.stars.length < 160; i++) {
      const a = Math.random() * 6.3;
      const v = power * (0.4 + Math.random() * 0.8);
      const max = 0.5 + Math.random() * 0.6;
      this.stars.push({
        x: rect.left + rect.width * (0.2 + Math.random() * 0.6),
        y: rect.top + rect.height * (0.2 + Math.random() * 0.6),
        vx: Math.cos(a) * v, vy: Math.sin(a) * v - power * 0.5,
        a, spin: (Math.random() - 0.5) * 9, life: max, max,
        size: size * (0.6 + Math.random() * 0.8), color: COLORS[i % 3 ? 0 : 1],
      });
    }
    this.wake();
  }
}
