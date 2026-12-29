// Ein Raum: Spieler, Phasen und Uhr. Kennt keine WebSockets – jeder Spieler hat
// nur eine send(message)-Funktion, solange er verbunden ist.
import { randomBytes, randomUUID } from 'node:crypto';
import { Board, STOCK_SIZE, TABLEAU_SIZE } from './game.js';
import { solvableDeck } from './solver.js';
import { BOT_NAMES, DRAW, LEVELS, chooseMove, thinkTime } from './bot.js';

export const MAX_PLAYERS = 6;
export const MIN_PLAYERS = 2;
export const ROUNDS = 10;

export const DEFAULT_TIMING = {
  countdown: 3500,
  round: 3 * 60_000,
  roundPause: 25_000, // Zwischenstand mit Punkteverlauf, danach geht es von selbst weiter
  grace: 20_000, // so lange zählt ein getrennter Spieler noch als anwesend
  lobbyGrace: 5 * 60_000, // Lobby: Zeit, um den Link in einer anderen App zu teilen
  emptyRoom: 15 * 60_000,
  botPace: 1, // Bedenkzeit der Bots als Faktor, in Tests kürzer
  maxIdle: 6 * 60 * 60_000,
};

export class Room {
  constructor(code, { timing = {}, deck = solvableDeck } = {}) {
    this.code = code;
    this.timing = { ...DEFAULT_TIMING, ...timing };
    this.newDeck = deck;
    this.players = [];
    this.ownerId = null;
    this.phase = 'lobby'; // lobby | countdown | playing | roundEnd | gameEnd
    this.round = 0;
    this.ranking = null;
    this.roundStart = 0;
    this.timeline = null; // Punkteverlauf der letzten Runde, siehe buildTimeline()
    this.timer = null;
    this.deadline = null;
    this.duration = null;
    this.waitingForAnyone = false;
    this.lastActivity = Date.now();
    this.emptySince = Date.now();
  }

  // ---------- Spieler ----------

  /** Menschen, die gerade da sind. Bots haben nie eine Leitung. */
  get connected() {
    return this.players.filter((p) => p.send);
  }

  get bots() {
    return this.players.filter((p) => p.bot);
  }

  /** Wie viele jetzt mitspielen könnten, Bots eingeschlossen. */
  get playable() {
    return this.connected.length + this.bots.length;
  }

  /** Verbunden oder erst seit Kurzem weg; Bots sind immer da. */
  isPresent(player, grace = this.timing.grace) {
    return Boolean(player.bot || player.send) || Date.now() - player.leftAt < grace;
  }

  /** Wer den Raum erstellt hat; ist er länger weg, der nächste anwesende Spieler. */
  get host() {
    const owner = this.players.find((p) => p.id === this.ownerId);
    if (owner && this.isPresent(owner)) return owner;
    return this.connected[0] ?? owner ?? this.players.find((p) => !p.bot) ?? null;
  }

  joinProblem() {
    if (this.phase !== 'lobby' && this.phase !== 'gameEnd') return 'running';
    if (this.players.length - this.bots.length >= MAX_PLAYERS) return 'full';
    return null;
  }

  addPlayer(name, send, bot = null) {
    // Menschen gehen vor: Im vollen Raum macht der zuletzt geholte Bot Platz.
    if (!bot && this.players.length >= MAX_PLAYERS) this.remove(this.bots.at(-1));
    const player = {
      id: randomUUID().slice(0, 8),
      token: bot ? null : randomBytes(18).toString('base64url'),
      bot, // null oder Spielstärke
      name: this.uniqueName(name),
      send,
      leftAt: 0,
      ready: false,
      total: 0,
      rounds: [],
      board: null,
      points: [],
    };
    this.players.push(player);
    if (!bot) this.ownerId ??= player.id;
    this.touch();
    return player;
  }

  /** Bot in die Lobby holen. Liefert einen Fehlercode oder null. */
  addBot(player, level) {
    if (this.phase !== 'lobby') return 'running';
    if (player !== this.host) return 'botsByHost';
    if (this.players.length >= MAX_PLAYERS) return 'full';
    if (typeof level !== 'string' || !Object.hasOwn(LEVELS, level)) return null;
    const taken = new Set(this.players.map((p) => p.name));
    this.addPlayer(BOT_NAMES.find((name) => !taken.has(name)) ?? BOT_NAMES[0], null, level);
    this.broadcast();
    return null;
  }

  removeBot(player, id) {
    if (this.phase !== 'lobby') return 'running';
    if (player !== this.host) return 'botsByHost';
    const bot = this.bots.find((p) => p.id === id);
    if (bot) {
      this.remove(bot);
      this.touch();
      this.broadcast();
    }
    return null;
  }

  uniqueName(name) {
    const taken = new Set(this.players.map((p) => p.name.toLowerCase()));
    if (!taken.has(name.toLowerCase())) return name;
    for (let n = 2; ; n++) {
      if (!taken.has(`${name} ${n}`.toLowerCase())) return `${name} ${n}`;
    }
  }

  findByToken(token) {
    return typeof token === 'string' ? this.players.find((p) => p.token === token) : undefined;
  }

  connect(player, send) {
    player.send = send;
    this.touch();
    if (this.waitingForAnyone) this.startCountdown();
    else this.broadcast();
    if (this.phase === 'playing' && player.board) this.sendBoard(player);
  }

  disconnect(player) {
    player.send = null;
    player.leftAt = Date.now();
    if (this.connected.length === 0) this.emptySince = Date.now();
    this.settle();
    this.broadcast();
  }

  /** Freiwillig gehen: aus der Lobby ganz raus, im Spiel ohne Wartefrist. */
  leave(player) {
    player.send = null;
    player.leftAt = 0;
    if (this.phase === 'lobby' || this.phase === 'gameEnd') this.remove(player);
    if (this.connected.length === 0) this.emptySince = Date.now();
    this.settle();
    this.broadcast();
  }

  remove(player) {
    this.players = this.players.filter((p) => p !== player);
    if (this.ownerId === player.id) this.ownerId = (this.connected[0] ?? this.players.find((p) => !p.bot))?.id ?? null;
  }

  // ---------- Ablauf ----------

  /** Startet eine neue Partie. Liefert einen Fehlercode oder null. */
  start(player) {
    if (this.phase !== 'lobby' && this.phase !== 'gameEnd') return 'running';
    if (player !== this.host) return 'notHost';
    if (this.playable < MIN_PLAYERS) return 'tooFew';
    this.beginGame();
    return null;
  }

  beginGame() {
    for (const p of this.players) if (!this.isPresent(p, this.timing.lobbyGrace)) this.remove(p);
    for (const p of this.players) {
      p.total = 0;
      p.rounds = [];
    }
    this.round = 0;
    this.startCountdown();
  }

  startCountdown() {
    this.waitingForAnyone = false;
    this.round += 1;
    this.ranking = null;
    this.timeline = null;
    for (const p of this.players) {
      p.ready = false;
      p.board = null;
      p.points = [];
    }
    this.setPhase('countdown', this.timing.countdown, () => this.startRound());
  }

  startRound() {
    const deck = this.newDeck();
    for (const p of this.players) p.board = new Board(deck);
    this.roundStart = Date.now();
    this.setPhase('playing', this.timing.round, () => this.endRound());
    for (const p of this.players) this.sendBoard(p);
    for (const p of this.bots) this.scheduleBot(p, 1200); // erst die Karten ansehen
  }

  /** Der nächste Zug eines Bots nach einer Bedenkzeit. */
  scheduleBot(bot, extra = 0) {
    clearTimeout(bot.timer);
    // Sind alle Menschen fertig, soll niemand minutenlang auf Bots warten.
    const watching = !this.players.some((p) => !p.bot && !p.board.finished && this.isPresent(p));
    const pause = (thinkTime(bot.bot) + extra) * this.timing.botPace * (watching ? 0.2 : 1);
    bot.timer = setTimeout(() => {
      if (this.phase !== 'playing' || !bot.board) return;
      const move = chooseMove(bot.board.view(), bot.bot);
      if (move === DRAW) this.draw(bot);
      else if (move !== null) this.play(bot, move);
      if (this.phase === 'playing' && !bot.board.finished) this.scheduleBot(bot);
    }, pause);
    bot.timer.unref?.();
  }

  endRound() {
    for (const p of this.players) {
      p.rounds.push(p.board.score);
      p.total += p.board.score;
    }
    this.ranking = this.computeRanking();
    this.timeline = this.buildTimeline();
    if (this.round >= ROUNDS) this.setPhase('gameEnd');
    else this.setPhase('roundEnd', this.timing.roundPause, () => this.nextRound());
  }

  nextRound() {
    // Sind gerade alle offline, wartet die nächste Runde auf den ersten Rückkehrer.
    if (this.connected.length === 0) this.waitingForAnyone = true;
    else this.startCountdown();
  }

  computeRanking() {
    const sorted = [...this.players].sort((a, b) => b.total - a.total);
    return sorted.map((p) => ({
      id: p.id,
      name: p.name,
      place: 1 + sorted.filter((o) => o.total > p.total).length,
      total: p.total,
      rounds: [...p.rounds],
      cleared: p.board.finished === 'cleared',
    }));
  }

  /** Millisekunden seit Rundenbeginn, nie außerhalb der Rundendauer. */
  roundTime() {
    return Math.min(this.timing.round, Math.max(0, Date.now() - this.roundStart));
  }

  /** Wer wann wie viele Punkte hatte – einmal beim Rundenende festgehalten, danach unverändert. */
  buildTimeline() {
    return {
      duration: this.timing.round,
      elapsed: this.roundTime(),
      players: this.players.map((p) => ({ id: p.id, name: p.name, points: p.points })),
    };
  }

  setPhase(phase, duration = null, next = null) {
    clearTimeout(this.timer);
    this.timer = null;
    this.phase = phase;
    this.duration = duration;
    this.deadline = duration === null ? null : Date.now() + duration;
    if (next) {
      this.timer = setTimeout(next, duration);
      this.timer.unref?.();
    }
    this.broadcast();
  }

  /** „Weiter“ bzw. „Nochmal spielen“. */
  setReady(player) {
    if (this.phase !== 'roundEnd' && this.phase !== 'gameEnd') return;
    player.ready = true;
    this.touch();
    if (!this.settle()) this.broadcast();
  }

  /** Geht weiter, sobald auf niemanden mehr gewartet wird. */
  settle() {
    if (this.phase === 'playing') {
      const active = this.players.some((p) => !p.board.finished && this.isPresent(p));
      const anyoneHere = this.players.some((p) => !p.bot && this.isPresent(p));
      const allDone = this.players.every((p) => p.board.finished);
      if (allDone || (!active && anyoneHere)) return this.endRound(), true;
    } else if (this.phase === 'roundEnd' || this.phase === 'gameEnd') {
      const here = this.connected;
      const enough = this.phase !== 'gameEnd' || this.playable >= MIN_PLAYERS;
      if (here.length > 0 && enough && here.every((p) => p.ready)) {
        if (this.phase === 'gameEnd') this.beginGame();
        else this.startCountdown();
        return true;
      }
    }
    return false;
  }

  /** Einmal pro Sekunde: abgelaufene Wartefristen auswerten. */
  tick() {
    if (this.phase === 'lobby' || this.phase === 'gameEnd') {
      const gone = this.players.filter((p) => !this.isPresent(p, this.timing.lobbyGrace));
      gone.forEach((p) => this.remove(p));
      if (gone.length) this.broadcast();
    }
    const hostId = this.host?.id;
    if (!this.settle() && hostId !== this.lastHostId) this.broadcast();
  }

  isDead(now = Date.now()) {
    if (now - this.lastActivity > this.timing.maxIdle) return true;
    // Nie gestartete Räume verschwinden schneller, damit sie keinen Platz blockieren.
    const patience = this.phase === 'lobby' ? this.timing.lobbyGrace : this.timing.emptyRoom;
    return this.connected.length === 0 && now - this.emptySince > patience;
  }

  destroy() {
    clearTimeout(this.timer);
    for (const p of this.bots) clearTimeout(p.timer);
  }

  touch() {
    this.lastActivity = Date.now();
  }

  // ---------- Züge ----------

  play(player, index) {
    if (this.phase !== 'playing' || !player.board || !Number.isInteger(index)) return;
    this.touch();
    const event = player.board.play(index);
    if (event) {
      // [Zeit, Rundenpunkte, 0 | 1 = Turm geschafft | 2 = alles abgeräumt]
      const mark = player.board.finished === 'cleared' ? 2 : event.towerBonus > 0 ? 1 : 0;
      // Wird die Serveruhr zurückgestellt, läuft der Verlauf trotzdem nie rückwärts.
      const time = Math.max(player.points.at(-1)?.[0] ?? 0, this.roundTime());
      player.points.push([time, player.board.score, mark]);
      this.afterMove(player, event);
    } else if (player.board.tableau[index] != null) {
      // Doppeltipp auf eine schon gespielte Karte ist kein Fehler, den man sehen muss.
      player.send?.({ t: 'reject', card: index });
    }
  }

  draw(player) {
    if (this.phase !== 'playing' || !player.board) return;
    this.touch();
    const event = player.board.draw();
    if (event) this.afterMove(player, event);
  }

  afterMove(player, event) {
    this.sendBoard(player, event);
    if (!this.settle()) this.broadcast();
  }

  // ---------- Nachrichten ----------

  sendBoard(player, event = null) {
    player.send?.({ t: 'board', round: this.round, ...player.board.view(), event });
  }

  broadcast() {
    const message = this.view();
    this.lastHostId = message.hostId;
    for (const p of this.connected) p.send(message);
  }

  /** Öffentlicher Stand – enthält nie Karten, auch nicht die der Mitspieler. */
  view() {
    const inRound = this.phase === 'playing';
    return {
      t: 'room',
      code: this.code,
      phase: this.phase,
      round: this.round,
      rounds: ROUNDS,
      remaining: this.deadline === null ? null : Math.max(0, this.deadline - Date.now()),
      duration: this.duration,
      hostId: this.host?.id ?? null,
      minPlayers: MIN_PLAYERS,
      maxPlayers: MAX_PLAYERS,
      ranking: this.ranking,
      timeline: this.timeline,
      players: this.players.map((p) => ({
        id: p.id,
        name: p.name,
        bot: p.bot,
        connected: Boolean(p.bot || p.send),
        ready: Boolean(p.bot) || p.ready,
        score: p.total + (inRound && p.board ? p.board.score : 0),
        roundScore: p.board?.score ?? 0,
        streak: p.board?.streak ?? 0,
        cardsLeft: p.board?.cardsLeft ?? TABLEAU_SIZE,
        stockLeft: p.board?.stock.length ?? STOCK_SIZE,
        towers: p.board?.towers ?? [false, false, false],
        finished: p.board?.finished ?? null,
      })),
    };
  }
}
