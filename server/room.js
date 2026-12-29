// Ein Raum: Spieler, Phasen und Uhr. Kennt keine WebSockets – jeder Spieler hat
// nur eine send(message)-Funktion, solange er verbunden ist.
import { randomBytes, randomUUID } from 'node:crypto';
import { Board, STOCK_SIZE, TABLEAU_SIZE, TEMPO } from './game.js';
import { solvableDeck } from './solver.js';
import { computeAwards, newFeats, noteCard, noteRound } from './awards.js';
import { BOT_NAMES, DRAW, LEVELS, chooseMove, thinkTime } from './bot.js';

export const MAX_PLAYERS = 6;
export const MIN_PLAYERS = 2;
/** Partielängen zur Auswahl, in Runden. */
export const ROUND_COUNTS = [5, 10];
export const ROUNDS = 10; // Voreinstellung
/** Der Totenkopf: wie viele höchstens übrig bleiben, wenn danach noch so viele Runden kommen. Der Rest schaut zu. */
export const SURVIVORS = { 3: 4, 2: 3, 1: 2 };

/** Für alle, die keinen Namen eingeben. Keiner davon heißt wie ein Bot. */
export const CASTLE_NAMES = ['Adalbert', 'Adelheid', 'Brunhilde', 'Dietrich', 'Eberhard', 'Edeltraud', 'Gerlinde', 'Gottfried',
  'Griseldis', 'Gunther', 'Hadubrand', 'Hartmut', 'Heidrun', 'Hildegard', 'Irmgard', 'Isolde', 'Konrad', 'Kriemhild', 'Kuno',
  'Lothar', 'Mechthild', 'Parzival', 'Roswitha', 'Rüdiger', 'Siegfried', 'Sieglinde', 'Theobald', 'Tristan', 'Ulrich', 'Wolfram'];

/** Rundenzeiten zur Auswahl, in ms. */
export const ROUND_TIMES = [60_000, 75_000, 90_000, 105_000, 120_000];

export const DEFAULT_TIMING = {
  countdown: 3500,
  round: 2 * 60_000,
  tempo: TEMPO,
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
    // Eine eigene Voreinstellung (ROUND_SECONDS) steht mit zur Wahl.
    this.roundTimes = [...new Set([...ROUND_TIMES, this.timing.round])].sort((a, b) => a - b);
    this.newDeck = deck;
    this.players = [];
    this.ownerId = null;
    this.phase = 'lobby'; // lobby | countdown | playing | roundEnd | gameEnd
    this.round = 0;
    this.rounds = ROUNDS; // Länge der laufenden Partie
    this.nextRounds = ROUNDS; // gewählt für die nächste
    this.ranking = null;
    this.awards = null;
    this.cut = null; // Totenkopfrunde: so viele kommen weiter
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

  /** Wer noch im Spiel ist; die anderen hat der Totenkopf geholt. */
  get alive() {
    return this.players.filter((p) => p.out === null);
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
      name: this.uniqueName(name || this.randomName()),
      send,
      leftAt: 0,
      ready: false,
      total: 0,
      rounds: [],
      out: null, // Runde, nach der Schluss war
      watching: null, // wem ein Ausgeschiedener zusieht
      clock: 0, // Bots: eigene Uhr, damit schnelles Vorspulen ihnen kein Tempo schenkt
      board: null,
      points: [],
      feats: newFeats(),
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

  /** Rundenzeit für die nächste Partie. Liefert einen Fehlercode oder null. */
  setTime(player, time) {
    return this.setup(player, this.roundTimes.includes(time), () => { this.timing.round = time; });
  }

  /** Rundenzahl für die nächste Partie. Liefert einen Fehlercode oder null. */
  setRounds(player, rounds) {
    return this.setup(player, ROUND_COUNTS.includes(rounds), () => { this.nextRounds = rounds; });
  }

  setup(player, offered, change) {
    if (this.phase !== 'lobby' && this.phase !== 'gameEnd') return 'running';
    if (player !== this.host) return 'setupByHost';
    if (!offered) return null;
    change();
    this.touch();
    this.broadcast();
    return null;
  }

  /** Ein Name aus der Burgenzeit, den hier noch niemand trägt. */
  randomName() {
    const taken = new Set(this.players.map((p) => p.name.toLowerCase()));
    const free = CASTLE_NAMES.filter((name) => !taken.has(name.toLowerCase()));
    return free[Math.floor(Math.random() * free.length)];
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
    if (this.phase !== 'playing') return;
    if (player.board) this.sendBoard(player);
    else this.watch(player);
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
      p.feats = newFeats();
      p.out = null;
      p.watching = null;
    }
    this.round = 0;
    this.rounds = this.nextRounds;
    this.startCountdown();
  }

  startCountdown() {
    this.waitingForAnyone = false;
    this.round += 1;
    this.ranking = null;
    this.awards = null;
    this.timeline = null;
    const keep = SURVIVORS[this.rounds - this.round];
    this.cut = keep && this.alive.length > keep ? keep : null;
    for (const p of this.players) {
      p.ready = false;
      p.board = null;
      p.points = [];
    }
    this.setPhase('countdown', this.timing.countdown, () => this.startRound());
  }

  startRound() {
    const deck = this.newDeck();
    this.roundStart = Date.now();
    for (const p of this.alive) {
      p.board = new Board(deck, this.timing.tempo);
      p.clock = this.roundStart;
    }
    this.setPhase('playing', this.timing.round, () => this.endRound());
    for (const p of this.alive) this.sendBoard(p);
    for (const p of this.connected) if (p.out !== null) this.watch(p, p.watching);
    for (const p of this.alive) if (p.bot) this.scheduleBot(p, 1200); // erst die Karten ansehen
  }

  /** Der nächste Zug eines Bots nach einer Bedenkzeit. */
  scheduleBot(bot, extra = 0) {
    clearTimeout(bot.timer);
    // Sind alle Menschen fertig, soll niemand minutenlang auf Bots warten.
    // Sind nur noch Bots im Spiel, geht es doppelt so schnell; so lässt sich noch folgen.
    const humans = this.alive.filter((p) => !p.bot && this.isPresent(p));
    const speed = humans.some((p) => !p.board.finished) ? 1 : humans.length ? 5 : 2;
    const think = thinkTime(bot.bot) + extra;
    bot.timer = setTimeout(() => {
      if (this.phase !== 'playing' || !bot.board) return;
      bot.clock += think;
      const move = chooseMove(bot.board.view(), bot.bot);
      if (move === DRAW) this.draw(bot);
      else if (move !== null) this.play(bot, move);
      if (this.phase === 'playing' && !bot.board.finished) this.scheduleBot(bot);
    }, (think * this.timing.botPace) / speed);
    bot.timer.unref?.();
  }

  endRound() {
    for (const p of this.alive) {
      p.rounds.push(p.board.score);
      p.total += p.board.score;
    }
    const played = this.standing((p) => p.total);
    const line = this.cut && played[this.cut - 1].total; // so viel hätte zum Weiterkommen gereicht
    played.forEach((p, i) => {
      const gone = this.cut !== null && i >= this.cut;
      noteRound(p.feats, p.board.cardsLeft, gone ? line - p.total : null);
      if (gone) p.out = this.round;
    });
    this.ranking = this.computeRanking();
    this.timeline = this.buildTimeline();
    if (this.round >= this.rounds) {
      this.awards = computeAwards(this.players, this.ranking);
      this.setPhase('gameEnd');
    } else this.setPhase('roundEnd', this.timing.roundPause, () => this.nextRound());
  }

  nextRound() {
    // Sind gerade alle offline, wartet die nächste Runde auf den ersten Rückkehrer.
    if (this.connected.length === 0) this.waitingForAnyone = true;
    else this.startCountdown();
  }

  /**
   * Reihenfolge der Überlebenden für den Totenkopf. Er braucht immer eine Entscheidung, deshalb
   * zählt bei gleichem Stand die Rundenpunktzahl, dann wer sie früher hatte. Wer das Spiel
   * verlassen hat, steht hinten: Im Finale sollen Leute sitzen, die da sind.
   */
  standing(score) {
    const reached = (p) => p.points.at(-1)?.[0] ?? Infinity;
    return this.alive.sort((a, b) => this.isPresent(b) - this.isPresent(a) || score(b) - score(a)
      || (b.board?.score ?? 0) - (a.board?.score ?? 0) || (reached(a) < reached(b) ? -1 : reached(a) > reached(b) ? 1 : 0));
  }

  computeRanking() {
    const last = (p) => p.out ?? Infinity; // wer länger dabei war, steht weiter vorn
    const better = (a, b) => last(a) > last(b) || (last(a) === last(b) && a.total > b.total);
    const sorted = [...this.players].sort((a, b) => (better(a, b) ? -1 : better(b, a) ? 1 : 0));
    return sorted.map((p) => ({
      id: p.id,
      name: p.name,
      place: 1 + sorted.filter((o) => better(o, p)).length,
      out: p.out,
      total: p.total,
      rounds: [...p.rounds],
      cleared: p.board?.finished === 'cleared',
    }));
  }

  /** Millisekunden seit Rundenbeginn, nie außerhalb der Rundendauer. */
  roundTime() {
    return Math.min(this.timing.round, Math.max(0, Date.now() - this.roundStart));
  }

  /** points ist null, wenn jemand nur zugesehen hat. Wer wann wie viele Punkte hatte – einmal beim Rundenende festgehalten, danach unverändert. */
  buildTimeline() {
    return {
      duration: this.timing.round,
      elapsed: this.roundTime(),
      players: this.players.map((p) => ({ id: p.id, name: p.name, points: p.board && p.points })),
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

  /** Auf wessen „Weiter“ gewartet wird: Überlebende; ist kein Mensch mehr dabei, alle Zuschauer. */
  get voters() {
    const alive = this.connected.filter((p) => p.out === null);
    return this.phase === 'gameEnd' || !alive.length ? this.connected : alive;
  }

  /** Geht weiter, sobald auf niemanden mehr gewartet wird. */
  settle() {
    if (this.phase === 'playing') {
      const { alive } = this;
      const active = alive.some((p) => !p.board.finished && this.isPresent(p));
      const anyoneHere = this.players.some((p) => !p.bot && this.isPresent(p));
      const allDone = alive.every((p) => p.board.finished);
      if (allDone || (!active && anyoneHere)) return this.endRound(), true;
    } else if (this.phase === 'roundEnd' || this.phase === 'gameEnd') {
      const here = this.voters;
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
    const event = player.board.play(index, this.timeOf(player));
    if (event) {
      // [Zeit, Rundenpunkte, 0 | 1 = Turm geschafft | 2 = alles abgeräumt]
      const mark = player.board.finished === 'cleared' ? 2 : event.towerBonus > 0 ? 1 : 0;
      // Wird die Serveruhr zurückgestellt, läuft der Verlauf trotzdem nie rückwärts.
      const time = Math.max(player.points.at(-1)?.[0] ?? 0, this.roundTime());
      player.points.push([time, player.board.score, mark]);
      noteCard(player.feats, event, player.board.streak, Math.min(this.timing.round, this.timeOf(player) - this.roundStart));
      this.afterMove(player, event);
    } else if (player.board.tableau[index] != null) {
      // Doppeltipp auf eine schon gespielte Karte ist kein Fehler, den man sehen muss.
      player.send?.({ t: 'reject', card: index });
    }
  }

  timeOf(player) {
    return player.bot ? player.clock : Date.now();
  }

  /** Ausgeschiedene sehen einem Überlebenden zu; ohne gültige Wahl dem, der gerade vorn liegt. */
  watch(player, id = null) {
    if (this.phase !== 'playing' || player.out === null) return;
    const live = (p) => p.total + p.board.score;
    const target = this.alive.find((p) => p.id === id) ?? this.standing(live)[0];
    if (!target) return;
    player.watching = target.id;
    player.send?.(this.boardMessage(target));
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

  boardMessage(player, event = null) {
    return { t: 'board', of: player.id, round: this.round, ...player.board.view(this.timeOf(player)), event };
  }

  sendBoard(player, event = null) {
    const viewers = this.connected.filter((p) => p === player || (p.out !== null && p.watching === player.id));
    if (!viewers.length) return;
    const message = this.boardMessage(player, event);
    for (const p of viewers) p.send(message);
  }

  broadcast() {
    const message = this.view();
    this.lastHostId = message.hostId;
    for (const p of this.connected) p.send(message);
  }

  /** Öffentlicher Stand – enthält nie Karten, auch nicht die der Mitspieler. */
  view() {
    const inRound = this.phase === 'playing';
    const live = (p) => p.total + (inRound && p.board ? p.board.score : 0);
    // Wen der Totenkopf holen würde, wenn die Runde jetzt endete.
    const doomed = this.cut && (inRound || this.phase === 'countdown') ? this.standing(live).slice(this.cut) : [];
    return {
      t: 'room',
      code: this.code,
      phase: this.phase,
      round: this.round,
      rounds: this.rounds,
      nextRounds: this.nextRounds,
      roundCounts: ROUND_COUNTS,
      remaining: this.deadline === null ? null : Math.max(0, this.deadline - Date.now()),
      duration: this.duration,
      roundTime: this.timing.round,
      roundTimes: this.roundTimes,
      hostId: this.host?.id ?? null,
      minPlayers: MIN_PLAYERS,
      maxPlayers: MAX_PLAYERS,
      cut: this.cut,
      ranking: this.ranking,
      awards: this.awards,
      timeline: this.timeline,
      players: this.players.map((p) => ({
        id: p.id,
        name: p.name,
        bot: p.bot,
        connected: Boolean(p.bot || p.send),
        ready: Boolean(p.bot) || p.ready,
        out: p.out,
        danger: doomed.includes(p),
        score: live(p),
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
