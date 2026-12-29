// Ton über Web Audio. Browser erlauben ihn erst nach dem ersten Tippen; bis dahin bleibt alles
// still, und auch geladen wird vorher nichts.

// Lautstärke je Geräusch; die Dateien selbst sind gleich laut ausgesteuert.
const FX = {
  card: 0.95, draw: 0.5, deal: 0.5, open: 0.45, close: 0.5, lute: 0.34, bell: 0.5, cleared: 0.5, skull: 0.8,
  nope: 0.5, heart: 0.9, fire: 0.3, tick: 0.7, rocket: 0.35, horn: 0.32, thunder: 0.7,
};
// Schleifen mit ihrer genauen Länge in Sekunden. Davor und dahinter läuft jede Datei ein Stück
// weiter, deshalb stört die Lücke nicht, die MP3 am Anfang einfügt.
const LOOPS = {
  // Musik ist Hintergrund: gut 15 dB unter den Karten.
  night: { period: 54.5404762, gain: 0.15 },
  dread: { period: 53.5739002, gain: 0.15 },
  rain: { period: 7.5, gain: 0.12 },
};
const LEAD = 0.5;
// Eine Serie klettert die d-Moll-Pentatonik hinauf, passend zur Musik.
const SCALE = [0, 3, 5, 7, 10, 12, 15, 17, 19, 22, 24];

function load(key) {
  try { return JSON.parse(localStorage.getItem(key)) ?? {}; } catch { return {}; }
}

export class Sound {
  constructor() {
    this.on = { fx: true, music: true, ...load('mt.sound') };
    this.ctx = null;
    this.buffers = new Map();
    this.loops = { music: null, weather: null }; // was gerade läuft
    this.wanted = { music: null, weather: null }; // was laufen soll
    for (const type of ['pointerup', 'click', 'keydown']) addEventListener(type, () => this.unlock(), true);
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.ctx?.suspend();
      else if (this.ctx) this.ctx.resume().catch(() => {});
    });
  }

  unlock() {
    if (!this.on.fx && !this.on.music) return;
    if (!this.ctx) {
      const Context = window.AudioContext ?? window.webkitAudioContext;
      if (!Context) return;
      this.ctx = new Context();
      this.out = this.ctx.createDynamicsCompressor(); // fängt ab, wenn vieles zusammenkommt
      this.out.connect(this.ctx.destination);
    }
    if (this.ctx.state !== 'running') this.ctx.resume().catch(() => {});
    if (this.on.fx) for (const name of Object.keys(FX)) this.fetch(name);
    this.refresh();
  }

  /** Lädt eine Datei einmal; schlägt es fehl, bleibt nur dieser Klang aus. */
  fetch(name) {
    if (!this.buffers.has(name)) {
      const job = fetch(`/sound/${name}.mp3`).then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(name))))
        .then((data) => new Promise((resolve, reject) => { this.ctx.decodeAudioData(data, resolve, reject); }))
        .then((buffer) => { job.buffer = buffer; return buffer; });
      job.catch(() => this.buffers.delete(name));
      this.buffers.set(name, job);
    }
    return this.buffers.get(name);
  }

  play(name, { rate = 1, gain = 1, delay = 0 } = {}) {
    if (!this.on.fx || this.ctx?.state !== 'running') return;
    const { buffer } = this.fetch(name);
    if (!buffer) return; // noch nicht geladen: lieber still als zu spät
    const source = this.ctx.createBufferSource();
    source.buffer = buffer;
    source.playbackRate.value = rate;
    const volume = this.ctx.createGain();
    volume.gain.value = FX[name] * gain;
    source.connect(volume).connect(this.out);
    source.start(this.ctx.currentTime + delay);
  }

  /** Karte Nummer n einer Serie: ein Klatschen und ein Lautenton, der mit der Serie steigt. */
  card(n, gain = 1) {
    this.play('card', { rate: 0.94 + Math.random() * 0.12, gain, delay: 0.13 });
    this.play('lute', { rate: 2 ** (SCALE[Math.min(n, SCALE.length) - 1] / 12), gain, delay: 0.13 });
  }

  /** Musik oder Wetter wechseln; null heißt Stille. */
  loop(slot, name) {
    if (this.wanted[slot] === name) return;
    this.wanted[slot] = name;
    this.refresh();
  }

  async refresh() {
    if (!this.ctx) return;
    for (const slot of ['music', 'weather']) {
      const name = this.on[slot === 'music' ? 'music' : 'fx'] ? this.wanted[slot] : null;
      const now = this.loops[slot];
      if ((now?.name ?? null) === name) continue;
      if (now) {
        now.volume?.gain.setTargetAtTime(0, this.ctx.currentTime, 0.5);
        now.source?.stop(this.ctx.currentTime + 3);
      }
      const next = name && { name, source: null, volume: null };
      this.loops[slot] = next;
      if (next) this.fetch(name).then((buffer) => this.loops[slot] === next && this.startLoop(next, buffer))
        .catch(() => { if (this.loops[slot] === next) this.loops[slot] = null; });
    }
  }

  startLoop(loop, buffer) {
    const { period, gain } = LOOPS[loop.name];
    const source = this.ctx.createBufferSource();
    Object.assign(source, { buffer, loop: true, loopStart: LEAD, loopEnd: LEAD + period });
    const volume = this.ctx.createGain();
    volume.gain.value = 0;
    volume.gain.setTargetAtTime(gain, this.ctx.currentTime, 1.6);
    // Am Kompressor vorbei: Der würde leise Musik anheben.
    source.connect(volume).connect(this.ctx.destination);
    source.start(0, LEAD);
    Object.assign(loop, { source, volume });
  }

  toggle(kind) {
    this.on[kind] = !this.on[kind];
    try { localStorage.setItem('mt.sound', JSON.stringify(this.on)); } catch { /* privater Modus */ }
    this.unlock();
    this.refresh();
  }
}
