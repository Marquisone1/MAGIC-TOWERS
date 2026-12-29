// WebSocket mit Herzschlag und automatischem Neuverbinden.
const PING_EVERY = 4000;
const SILENCE_LIMIT = 9000;
const PONG_LIMIT = 5000;

export class Net {
  constructor({ onOpen, onMessage, onDown }) {
    Object.assign(this, { onOpen, onMessage, onDown });
    this.attempt = 0;
    this.stopped = false;
    this.connect();
    setInterval(() => this.beat(), PING_EVERY);
    // Handy entsperrt oder Netz zurück: nicht erst auf den nächsten Versuch warten.
    document.addEventListener('visibilitychange', () => { if (!document.hidden) this.wake(); });
    addEventListener('online', () => this.wake());
    addEventListener('pageshow', () => this.wake());
  }

  connect() {
    clearTimeout(this.retry);
    this.stopped = false;
    const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
    this.ws = ws;
    this.lastHeard = Date.now();
    this.pingAt = Date.now(); // auch ein Verbindungsaufbau darf nicht ewig hängen
    ws.onopen = () => {
      if (ws !== this.ws) return;
      this.attempt = 0;
      this.lastHeard = Date.now();
      this.pingAt = null;
      this.onOpen();
    };
    ws.onmessage = (e) => {
      if (ws !== this.ws) return;
      this.lastHeard = Date.now();
      this.pingAt = null;
      const message = JSON.parse(e.data);
      if (message.t !== 'pong') this.onMessage(message);
    };
    ws.onclose = () => { if (ws === this.ws) this.lost(); };
  }

  lost() {
    const old = this.ws;
    this.ws = null;
    old?.close();
    if (this.stopped) return;
    this.onDown();
    const delay = Math.min(5000, 300 * 2 ** this.attempt++) * (0.8 + Math.random() * 0.4);
    clearTimeout(this.retry);
    this.retry = setTimeout(() => this.connect(), delay);
  }

  beat() {
    if (!this.ws || this.stopped) return;
    // Nur ein unbeantworteter Ping zählt: In verdeckten Tabs läuft dieser Takt viel seltener.
    if (this.pingAt && Date.now() - this.pingAt > PONG_LIMIT) return this.lost();
    if (this.send('ping')) this.pingAt ??= Date.now();
  }

  wake() {
    if (this.stopped) return;
    if (!this.ws) this.connect();
    else if (Date.now() - this.lastHeard > SILENCE_LIMIT) this.lost();
    else this.beat();
  }

  stop() {
    this.stopped = true;
    clearTimeout(this.retry);
    const old = this.ws;
    this.ws = null;
    old?.close();
  }

  get isOpen() {
    return this.ws?.readyState === WebSocket.OPEN;
  }

  send(t, data = {}) {
    if (!this.isOpen) return false;
    this.ws.send(JSON.stringify({ t, ...data }));
    return true;
  }
}
