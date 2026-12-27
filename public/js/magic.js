// Gedruckte Sterne, die beim Ausspielen kurz auffliegen. Ohne Sterne steht die Leinwand still.
import { calm } from './dom.js';

const COLORS = ['#e2a42c', '#e8e3d4'];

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
    this.stars = this.stars.filter((s) => (s.life -= dt) > 0);
    for (const s of this.stars) {
      const drag = Math.exp(-2.2 * dt);
      s.vx *= drag;
      s.vy = s.vy * drag + 260 * dt;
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
    this.frame = this.stars.length ? requestAnimationFrame((t) => this.step(t)) : 0;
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
    if (!this.frame) {
      this.last = performance.now();
      this.frame = requestAnimationFrame((t) => this.step(t));
    }
  }
}
