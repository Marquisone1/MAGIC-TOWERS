import { $, fmt, h } from './dom.js';
import { crest, preloadImages, skull, suitSvg, tally, towerOnPaper } from './graphics.js';
import { Net } from './net.js';
import { BoardView } from './board.js';
import { Magic } from './magic.js';
import { countTo, pulse } from './motion.js';
import { Sound } from './sound.js';
import { Ticker, gap, whatHappened } from './news.js';
import { MOODS, World } from './world.js';
import { gameChart, playerMark, played, roundChart } from './chart.js';

// ---------- Gemerkte Plätze ----------
// sessionStorage: der Platz dieses Tabs (überlebt Neuladen).
// localStorage: letzte Plätze dieses Geräts (überlebt Schließen des Browsers).

const store = {
  get(area, key) {
    try { return JSON.parse(area.getItem(key)); } catch { return null; }
  },
  set(area, key, value) {
    try { area.setItem(key, JSON.stringify(value)); } catch { /* privater Modus */ }
  },
};
const savedSeats = () => store.get(localStorage, 'mt.seats') ?? [];
const savedToken = (code) => savedSeats().find((s) => s.code === code)?.token;

function saveSeat(seat) {
  store.set(sessionStorage, 'mt.seat', seat);
  if (seat) store.set(localStorage, 'mt.seats', [seat, ...savedSeats().filter((s) => s.code !== seat.code)].slice(0, 5));
}
function forgetSeat(code) {
  store.set(sessionStorage, 'mt.seat', null);
  store.set(localStorage, 'mt.seats', savedSeats().filter((s) => s.code !== code));
}

// ---------- Zustand ----------

let seat = store.get(sessionStorage, 'mt.seat'); // { code, token }
let linkCode = location.pathname.match(/^\/r\/(\d{4})/)?.[1] ?? null;
if (seat && linkCode && seat.code !== linkCode) seat = null; // neuer Link im selben Tab
if (seat && !linkCode) seat = null; // Startseite bewusst geöffnet
let me = null;
let room = null;
let deadline = null;
let pending = null; // Beitreten/Erstellen, solange die Verbindung noch aufgebaut wird
let seatOffer = null;
let resultsTimer = null;
let resultsKey = null;
let held = false; // Ergebnis eben erst erschienen: Tippen zählt noch nicht
let chart = null;
let watched = null; // wem ich zuschaue, seit mich der Totenkopf geholt hat

const sound = new Sound();
const magic = new Magic($('magic'));
const world = new World({ sound, magic });
const ticker = new Ticker($('news'), ({ kind, player }) => {
  if (kind === 'passed' || kind === 'danger') sound.play('horn', { rate: kind === 'danger' ? 0.75 : 1 });
  if (kind === 'tower' || kind === 'cleared') {
    // Ein kleines Feuerwerk über dem Namen, damit man sieht, bei wem.
    const chip = chips.get(player)?.el.getBoundingClientRect();
    if (chip) magic.burst(chip, { count: 12, power: 170, size: 6 });
    sound.play('bell', { gain: 0.35, rate: 1.5 });
  }
});

const board = new BoardView({
  magic,
  sound,
  world,
  onPlay: (card) => canMove() && net.send('play', { card }),
  onDraw: () => canMove() && net.send('draw'),
  onTempo: () => renderHand(board.state, 1),
});

const net = new Net({
  onOpen() {
    banner(null);
    if (seat) return net.send('resume', seat);
    if (pending) {
      const [t, data] = pending;
      pending = null;
      return net.send(t, data);
    }
    askForSeat();
  },
  onMessage(message) {
    handlers[message.t]?.(message);
  },
  onDown() {
    banner('Verbindung unterbrochen. Verbinde neu …');
  },
});

function askForSeat() {
  const code = linkCode ?? savedSeats()[0]?.code;
  if (code) net.send('peek', { code, token: savedToken(code) });
  if (!linkCode) showHome();
}

// ---------- Nachrichten vom Server ----------

const handlers = {
  joined({ code, token, you }) {
    seat = { code, token };
    me = you;
    linkCode = code;
    saveSeat(seat);
    if (location.pathname !== `/r/${code}`) history.replaceState(null, '', `/r/${code}`);
    resultsKey = null;
  },

  peek({ code, problem, seat: known }) {
    if (seat) return;
    const token = savedToken(code);
    if (known && token) {
      // Platz frei? Dann über den Link direkt zurück ins Spiel.
      if (linkCode && !known.connected) {
        seat = { code, token };
        return net.send('resume', seat);
      }
      seatOffer = { code, token, name: known.name };
    } else if (!linkCode) {
      forgetSeat(code);
    }
    showHome(linkCode && !seatOffer ? problem : null);
  },

  room(next) {
    if (!seat) return; // gerade gegangen, Nachricht war noch unterwegs
    const before = room;
    room = next;
    deadline = next.remaining === null ? null : performance.now() + next.remaining;
    render(before);
  },

  board(next) {
    if (!seat) return;
    if (room?.phase === 'playing') $('countdown').hidden = true;
    // Ein anderes Brett wird ohne Zuganimation hingelegt.
    board.update(next.of === watched || next.of === me ? next : { ...next, event: null });
    if (next.of !== watched) {
      watched = next.of;
      if (room) renderPlayers(room);
      renderNote();
    }
    renderHand(next);
  },

  reject: ({ card }) => board.reject(card),

  error({ code, message }) {
    if (code === 'session') {
      forgetSeat(seat?.code ?? linkCode);
      seat = null;
      goHome(message);
    } else if (room && $('lobby').offsetParent) {
      showError('lobby-error', message);
    } else if (!room) {
      showHome({ message });
    }
  },

  replaced() {
    net.stop();
    $('replaced').showModal();
  },
};

// ---------- Startseite ----------

function screen(name) {
  if (document.body.dataset.screen === name) return;
  document.body.dataset.screen = name;
  if (name === 'game') return;
  hideResults();
  world.leave();
  ticker.clear();
  sound.loop('music', name === 'lobby' ? 'night' : null);
}

function goHome(message) {
  seat = room = me = watched = null;
  linkCode = null;
  seatOffer = null;
  store.set(sessionStorage, 'mt.seat', null);
  document.querySelectorAll('dialog[open]').forEach((d) => d.close());
  history.replaceState(null, '', '/');
  showHome(message ? { message } : null);
  if (net.isOpen && savedSeats()[0]) askForSeat();
}

function showHome(problem = null) {
  screen('home');
  const invited = Boolean(linkCode) && problem?.code !== 'notFound';
  $('btn-create').textContent = invited ? `Raum ${linkCode} beitreten` : 'Raum erstellen';
  $('form-join').hidden = invited;
  $('btn-other').hidden = !invited;
  $('btn-seat').hidden = !seatOffer;
  if (seatOffer) $('btn-seat').textContent = `Als ${seatOffer.name} in Raum ${seatOffer.code} weiterspielen`;
  $('btn-create').classList.toggle('primary', !seatOffer);
  showError('home-error', problem?.message);
  if (!$('name').value) $('name').value = store.get(localStorage, 'mt.name') ?? '';
}

function showError(id, message) {
  $(id).textContent = message ?? '';
  $(id).hidden = !message;
}

function request(t, data) {
  showError('home-error', null);
  if (!net.send(t, data)) pending = [t, data];
}

/** Darf leer sein: Dann vergibt der Server einen Namen aus der Burgenzeit. */
function myName() {
  const name = $('name').value.trim();
  store.set(localStorage, 'mt.name', name);
  return name;
}

$('form-name').addEventListener('submit', (e) => {
  e.preventDefault();
  const name = myName();
  if (linkCode && !$('btn-other').hidden) request('join', { code: linkCode, name });
  else request('create', { name });
});
$('form-join').addEventListener('submit', (e) => {
  e.preventDefault();
  request('join', { code: $('code').value, name: myName() });
});
$('code').addEventListener('input', () => { $('code').value = $('code').value.replace(/\D/g, ''); });
$('btn-seat').addEventListener('click', () => {
  seat = { code: seatOffer.code, token: seatOffer.token };
  seatOffer = null;
  net.send('resume', seat);
});
$('btn-other').addEventListener('click', () => {
  linkCode = null;
  seatOffer = null;
  history.replaceState(null, '', '/');
  showHome();
});

// ---------- Raum ----------

const self = () => room.players.find((p) => p.id === me);
const spectating = () => Boolean(room && self()?.out);
/** Kurze Partien überspringen den ruhigen Anfang: Wetter und Musik enden immer im Gewitter. */
const act = () => room.round + MOODS.length - 1 - room.rounds;
const canMove = () => room?.phase === 'playing' && !spectating();
const isHost = () => room.hostId === me;

function render(before) {
  if (room.phase === 'lobby') {
    screen('lobby');
    renderLobby();
    return;
  }
  screen('game');
  $('round-label').textContent = `Runde ${Math.max(1, room.round)} von ${room.rounds}`;
  renderPlayers(before);

  if (room.phase === 'countdown' && before?.phase !== 'countdown') {
    board.clear();
    renderHand(null);
    closeDialogs();
  }
  $('countdown').hidden = room.phase !== 'countdown';
  $('game').classList.toggle('paused', room.phase !== 'playing');
  $('game').classList.toggle('spectating', spectating());
  renderNote();
  renderResults(before);
  world.setRound(room.phase === 'gameEnd' ? 0 : act());
  sound.loop('music', room.rounds - room.round <= 3 && room.phase !== 'gameEnd' ? 'dread' : 'night');
  if (room.phase === 'playing') ticker.add(whatHappened(before, room, me));
  else ticker.clear();
  renderGap();
  tickClock();
}

/** In den Totenkopfrunden steht über den Türmen, wie viel fehlt oder wie viel Vorsprung man hat. */
function renderGap() {
  const state = gap(room, me);
  $('gap').hidden = !state;
  if (!state) return;
  $('gap').classList.toggle('danger', state.danger);
  if ($('gap').lastChild?.textContent !== state.text) $('gap').replaceChildren(...(room.cut ? [h('span', { html: skull() })] : []), h('span', {}, state.text));
}

const minutes = (ms) => `${Math.floor(ms / 60_000)}:${String(Math.round((ms % 60_000) / 1000)).padStart(2, '0')}`;

/** Rundenzahl und Rundenzeit: Wer den Raum leitet, wählt; die anderen sehen, was gilt. */
const SETUP = {
  rounds: { label: 'Runden:', about: 'Runden je Partie', now: () => room.nextRounds, all: () => room.roundCounts, button: String, text: String,
    choose: (rounds) => net.send('setRounds', { rounds }) },
  time: { label: 'Rundenzeit:', about: 'Zeit je Runde', now: () => room.roundTime, all: () => room.roundTimes, button: minutes, text: (ms) => `${minutes(ms)} Minuten`,
    choose: (time) => net.send('setTime', { time }) },
};

function setupPicker() {
  return h('div', { class: 'setup' }, Object.entries(SETUP).map(([what, { label, about, all, button, choose }]) =>
    h('div', { class: 'choice', role: 'group', 'aria-label': about, 'data-setup': what },
      h('span', {}, label), h('b', {}),
      h('div', {}, all().map((value) => h('button', { class: 'link', type: 'button', 'data-value': value, onclick: () => choose(value) }, button(value)))))));
}

function updateSetup() {
  for (const el of document.querySelectorAll('.choice')) {
    const { now, text } = SETUP[el.dataset.setup];
    el.querySelector('b').hidden = isHost();
    el.querySelector('b').textContent = text(now());
    for (const button of el.querySelectorAll('button')) {
      button.hidden = !isHost();
      button.setAttribute('aria-pressed', Number(button.dataset.value) === now());
    }
  }
}

function renderLobby() {
  if (!$('lobby-setup').hasChildNodes()) $('lobby-setup').append(setupPicker());
  updateSetup();
  const cards = [...room.code].map((digit, i) =>
    h('span', { class: `digit ${i < 2 ? 'red' : ''}`, 'aria-hidden': 'true' },
      h('b', {}, digit), h('span', { html: suitSvg(i) })));
  $('lobby-code').replaceChildren(h('span', { class: 'sr-only' }, `Code ${[...room.code].join(' ')}`), ...cards);
  $('lobby-count').textContent = `${room.players.length} von ${room.maxPlayers}`;
  $('lobby-players').replaceChildren(...room.players.map((p) =>
    h('li', { class: p.connected ? '' : 'away' }, h('span', { class: 'name', dir: 'auto' }, p.name), tags(p))));
  const online = room.players.filter((p) => p.connected).length;
  $('lobby-bots').hidden = !isHost() || room.players.length >= room.maxPlayers;
  $('btn-start').hidden = !isHost();
  $('btn-start').disabled = online < room.minPlayers;
  const host = room.players.find((p) => p.id === room.hostId);
  $('lobby-hint').textContent = online < room.minPlayers
    ? 'Teile den Link oder nimm einen Bot dazu. Ab zwei Spielern geht es los.'
    : isHost() ? '' : `Warte, bis ${host?.name ?? 'der Host'} startet.`;
  if (online >= room.minPlayers) showError('lobby-error', null);
}

function tags(p) {
  return [
    p.bot && h('span', { class: 'tag' }, `Bot, ${p.bot}`),
    p.bot && isHost() && h('button', { class: 'link', type: 'button', 'aria-label': `${p.name} entfernen`,
      onclick: () => net.send('removeBot', { id: p.id }) }, 'Entfernen'),
    p.id === me && h('span', { class: 'tag' }, 'Du'),
    p.id === room.hostId && h('span', { class: 'tag' }, 'Host'),
    !p.connected && h('span', { class: 'tag off' }, 'offline'),
  ];
}

const roomLink = () => `${location.origin}/r/${room.code}`;
$('btn-share').hidden = !navigator.share;
$('btn-share').addEventListener('click', () => {
  navigator.share({ title: 'Magic Towers', text: `Spiel mit! Raum ${room.code}`, url: roomLink() }).catch(() => {});
});
$('btn-copy').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(roomLink());
    $('btn-copy').textContent = 'Kopiert';
    setTimeout(() => { $('btn-copy').textContent = 'Link kopieren'; }, 1600);
  } catch {
    // Ohne HTTPS gibt es keine Zwischenablage: Link zum Markieren zeigen.
    const field = $('lobby-link');
    field.hidden = false;
    field.value = roomLink();
    field.select();
  }
});
$('btn-start').addEventListener('click', () => net.send('start'));
for (const el of document.querySelectorAll('[data-bot]')) {
  el.addEventListener('click', () => net.send('addBot', { level: el.dataset.bot }));
}

// ---------- Spiel ----------

const chips = new Map();

function renderPlayers(before) {
  const best = Math.max(...room.players.map((p) => p.score));
  const list = [self(), ...room.players.filter((p) => p.id !== me)].filter(Boolean);
  $('players').dataset.count = list.length;
  for (const id of chips.keys()) if (!list.some((p) => p.id === id)) chips.delete(id);
  const nodes = list.map((p) => {
    if (!chips.has(p.id)) {
      const parts = {
        name: h('span', { class: 'name', dir: 'auto' }), skull: h('span', { class: 'doom', html: skull() }), score: h('b', { class: 'score' }),
        streak: h('span', { class: 'streak' }), left: h('span', { class: 'left' }),
        towers: h('span', { class: 'dots', 'aria-hidden': 'true' }, h('i'), h('i'), h('i')),
      };
      const el = h('li', { class: 'chip' },
        h('span', { class: 'line' }, parts.skull, parts.name, parts.towers),
        h('span', { class: 'line' }, parts.score, h('span', { class: 'info' }, parts.streak, parts.left)));
      const watch = () => { if (el.hasAttribute('tabindex')) net.send('watch', { id: p.id }); };
      el.addEventListener('click', watch);
      el.addEventListener('keydown', (e) => { if (e.key === 'Enter') watch(); });
      chips.set(p.id, { el, ...parts });
    }
    const chip = chips.get(p.id);
    const old = before?.players.find((o) => o.id === p.id);
    chip.name.textContent = p.id === me ? `${p.name} (du)` : p.name;
    countTo(chip.score, p.score);
    chip.streak.textContent = `Serie ${p.streak}`;
    chip.streak.hidden = Boolean(p.finished) || !p.connected || Boolean(p.out);
    chip.left.replaceChildren(...(p.out ? ['raus', h('span', { class: 'long' }, ` nach Runde ${p.out}`)] : p.connected ? status(p) : ['offline']));
    chip.skull.hidden = !p.out && !p.danger;
    chip.skull.title = p.out ? 'Ausgeschieden' : 'Würde gerade ausscheiden';
    chip.towers.hidden = Boolean(p.out);
    const choice = spectating() && !p.out && room.phase === 'playing';
    chip.el.classList.toggle('choice', choice);
    chip.el.classList.toggle('watched', choice && p.id === watched);
    if (choice) for (const [k, v] of [['role', 'button'], ['tabindex', '0'], ['aria-pressed', p.id === watched]]) chip.el.setAttribute(k, v);
    else for (const k of ['role', 'tabindex', 'aria-pressed']) chip.el.removeAttribute(k);
    chip.el.classList.toggle('rich', p.score >= 100_000);
    chip.el.classList.toggle('out', Boolean(p.out));
    chip.el.classList.toggle('danger', p.danger);
    [...chip.towers.children].forEach((dot, i) => dot.classList.toggle('won', p.towers[i]));
    chip.el.classList.toggle('me', p.id === me);
    chip.el.classList.toggle('lead', best > 0 && p.score === best);
    chip.el.classList.toggle('away', !p.connected);
    chip.el.classList.toggle('hot', p.streak >= 3);
    if (old && p.score > old.score) pulse(chip.score);
    return chip.el;
  });
  const current = [...$('players').children];
  if (nodes.length !== current.length || nodes.some((n, i) => n !== current[i])) $('players').replaceChildren(...nodes);
}

function status(p) {
  if (p.finished === 'cleared') return ['abgeräumt'];
  if (p.finished === 'stuck') return [h('span', { class: 'done' }, 'fertig, '), `${p.cardsLeft} übrig`];
  return [`${p.cardsLeft} `, h('span', { class: 'unit' }, p.cardsLeft === 1 ? 'Karte' : 'Karten')];
}

/** Serie und Punkte neben den Karten; die Elemente bleiben stehen, damit sie sich bewegen können. */
function meter(id, label, sub) {
  const value = h('b', {}, '0');
  $(id).replaceChildren(h('span', { class: 'label' }, label), value, sub);
  return { value, sub };
}
const streakMeter = meter('streak', 'Serie', h('span', { class: 'marks' }));
const pointsMeter = meter('points', 'Punkte', h('span', { class: 'sub' }));

function renderHand(state, multi = state?.tempo.multi ?? 1) {
  const streak = state?.streak ?? 0;
  const { value, sub } = streakMeter;
  if (value.textContent !== String(streak)) {
    if (streak > Number(value.textContent)) pulse(value, 1.3);
    value.textContent = streak;
    sub.innerHTML = tally(streak);
  }
  countTo(pointsMeter.value, state?.score ?? 0);
  pointsMeter.sub.textContent = `nächste +${fmt((streak + 1) * 100 * multi)}`;
}

function renderNote() {
  const mine = self();
  const other = spectating() && room.phase === 'playing' && room.players.find((p) => p.id === watched);
  $('watching').hidden = !other;
  if (other && $('watching').dataset.id !== other.id) {
    $('watching').dataset.id = other.id;
    $('watching').replaceChildren(h('span', {}, `Du schaust ${other.name} zu.`), ' ', h('span', {}, 'Zum Wechseln einen Namen antippen.'));
  }
  const text = room.phase !== 'playing' || !mine?.finished ? null
    : mine.finished === 'cleared' ? 'Alle Türme abgeräumt! Die anderen spielen noch.'
      : 'Kein Zug mehr möglich. Die anderen spielen noch.';
  $('note').hidden = !text;
  if (text && $('note').textContent !== text) $('note').textContent = text;
}

function tickClock() {
  if (room?.phase !== 'playing' || !self() || self().out || self().finished) world.setTime(null);
  if (!room || deadline === null) {
    if (room && room.phase === 'gameEnd') setClock(0, 0);
    return;
  }
  const left = Math.max(0, deadline - performance.now());
  if (room.phase === 'playing') {
    setClock(left, left / room.duration);
    if (!self()?.out && !self()?.finished) world.setTime(left);
  } else if (room.phase === 'countdown') {
    const n = Math.min(3, Math.ceil(left / 1000));
    const text = n > 0 ? String(n) : 'Los!';
    const el = $('countdown');
    if (el.dataset.text !== `${room.round}-${text}`) {
      sound.play('tick', { rate: n > 0 ? 1 : 0.7, gain: n > 0 ? 0.8 : 1.2 });
      const running = el.dataset.text?.startsWith(`${room.round}-`) && n < 3;
      el.dataset.text = `${room.round}-${text}`;
      if (running) el.querySelector('b').replaceWith(h('b', {}, text)); // nur die Zahl wechselt
      else el.replaceChildren(h('span', {}, room.round === room.rounds ? 'Finale' : `Runde ${room.round}`), h('b', {}, text),
        ...(room.cut ? [] : [h('span', { class: 'mood-name' }, MOODS[act()])]),
        ...(room.cut ? [h('span', { class: 'warning' }, h('span', { html: skull() }), `Die besten ${['', '', 'zwei', 'drei', 'vier'][room.cut]} kommen weiter`)] : []));
    }
    $('clock').textContent = '–:––';
    $('clock').classList.remove('low');
  } else if (room.phase === 'roundEnd') {
    setClock(0, 0);
    const el = $('auto-next');
    if (el) el.textContent = `Weiter geht es in ${Math.ceil(left / 1000)} s`;
  }
}

function setClock(ms, share) {
  const s = Math.ceil(ms / 1000);
  $('clock').textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  $('clock').classList.toggle('low', ms > 0 && ms <= 15_000);
  $('moon').style.setProperty('--gone', 1 - share);
}
setInterval(tickClock, 200);

// ---------- Zwischenstand und Rangliste ----------

function renderResults(before) {
  const done = room.phase === 'roundEnd' || room.phase === 'gameEnd';
  if (!done) {
    resultsKey = null;
    hideResults();
    return;
  }
  const key = `${room.phase}-${room.round}`;
  if (resultsKey === key) return updateReady();
  resultsKey = key;
  clearTimeout(resultsTimer);
  // Wer das Ende miterlebt, sieht den Verlauf im Zeitraffer; wer dazukommt, gleich das fertige Blatt.
  const live = before?.phase === 'playing';
  const show = () => {
    closeDialogs();
    document.querySelectorAll('.pop').forEach((el) => el.remove());
    // Wer bis zuletzt schnell tippt, trifft sonst aus Versehen „Weiter“, das über dem Stapel liegt.
    held = live;
    if (live) {
      resultsTimer = setTimeout(() => {
        held = false;
        updateReady();
      }, 1000);
    }
    buildResults();
    $('results').hidden = false;
    $('game').inert = true;
    chart?.start(live);
    if (live) {
      if (room.phase === 'gameEnd') sound.play('cleared');
      else if (room.ranking.some((r) => r.out === room.round)) sound.play('skull', { delay: 0.25 });
    }
    $('results-title').focus({ preventScroll: true });
  };
  // Den letzten Zug noch kurz stehen lassen, einen Jubel ganz.
  if (live) resultsTimer = setTimeout(show, self()?.finished === 'cleared' ? 2000 : 1100);
  else show();
}

function hideResults() {
  clearTimeout(resultsTimer);
  chart?.stop();
  chart = null;
  held = false;
  $('results').hidden = true;
  $('game').inert = false;
}

function buildResults() {
  const final = room.phase === 'gameEnd';
  const { ranking } = room;
  const winners = ranking.filter((r) => r.place === 1);
  const title = !final ? `Runde ${room.round} von ${room.rounds}`
    : winners.length > 1 ? 'Gleichstand!'
      : winners[0].id === me ? 'Du hast gewonnen!' : `${winners[0].name} gewinnt!`;
  chart?.stop();
  chart = !room.timeline ? null : final ? gameChart(room, me) : roundChart(room, me);

  const head = h('tr', {}, h('th', { scope: 'col' }, 'Platz'), h('th', { scope: 'col' }, 'Name'),
    h('th', { scope: 'col', class: 'num part' }, final ? 'Beste Runde' : `Runde ${room.round}`),
    h('th', { scope: 'col', class: 'num' }, 'Gesamt'));
  const rows = ranking.map((r) => h('tr', { class: `${r.id === me ? 'me' : ''} ${r.out ? 'out' : ''}`, 'data-player': r.id },
    h('td', {}, `${r.place}.`),
    h('td', { class: 'name' }, chart && (r.out ? h('span', { class: 'fallen', role: 'img', 'aria-label': 'ausgeschieden', html: skull() }) : playerMark(room.timeline, r.id)),
      h('span', { class: 'who', dir: 'auto' }, r.name), h('span', { class: 'check', 'aria-label': 'bereit' })),
    h('td', { class: 'num part' }, final ? fmt(Math.max(...r.rounds)) : played(room.timeline, r.id) ? fmt(r.rounds.at(-1)) : '–'),
    h('td', { class: 'num total' }, fmt(r.total))));

  $('results').replaceChildren(h('div', { class: `panel ${final ? 'final' : ''}` },
    h('h2', { id: 'results-title', tabindex: '-1' }, title),
    h('div', { class: 'course' }, final && podium(ranking), chart?.el),
    h('div', { class: 'tally-up' },
      !final && verdict(ranking),
      h('table', {}, h('thead', {}, head), h('tbody', {}, rows)),
      final && honours(ranking, room.awards),
      final && setupPicker(),
      h('button', { id: 'btn-ready', class: 'btn primary wide', type: 'button', onclick: () => net.send('ready') },
        final ? 'Nochmal spielen' : 'Weiter'),
      h('p', { id: 'ready-hint', class: 'hint' }),
      !final && h('p', { id: 'auto-next', class: 'hint' }),
      final && h('button', { id: 'btn-force', class: 'btn wide', type: 'button', hidden: true, onclick: () => net.send('start') },
        'Ohne Warten starten'),
      (final || spectating()) && h('button', { class: 'link', type: 'button', onclick: leave }, 'Raum verlassen'))));
  updateReady();
}

const listed = (names) => (names.length > 1 ? `${names.slice(0, -1).join(', ')} und ${names.at(-1)}` : names[0]);

const HONOURS = {
  streak: ['Längste Serie', ({ value }) => `${value} Karten`],
  tower: ['Schnellster Turm', ({ value }) => `nach ${Math.max(1, Math.round(value / 1000))} Sekunden`],
  comeback: ['Größte Aufholjagd', ({ from, to }) => `von Platz ${from} auf ${to}`],
  triple: ['Flinkste Hand', ({ value }) => (value === 1 ? '1 Karte dreifach' : `${value} Karten dreifach`)],
  close: ['Knapp daneben', ({ value }) => `${value}-mal fast alles weg`],
  start: ['Bester Start', ({ value }) => `${fmt(value)} in Runde 1`],
  missed: ['Knappstes Aus', ({ value }) => `${fmt(value)} Punkte fehlten`],
  calm: ['Ruhigste Hand', ({ value }) => `${(value / 1000).toLocaleString('de-DE', { maximumFractionDigits: 1 })} s je Karte`],
};

/** Auszeichnungen: Auch wer nicht gewonnen hat, war irgendworin der Beste. */
function honours(ranking, awards) {
  if (!awards?.length) return null;
  return h('ul', { class: 'honours', 'aria-label': 'Auszeichnungen' }, awards.map(({ kind, ids, ...facts }) => {
    const [title, tell] = HONOURS[kind];
    return h('li', { 'data-award': kind }, h('span', { html: crest(kind) }), h('span', {}, title, ' ', h('small', {}, tell(facts))),
      h('b', { dir: 'auto', class: ids.includes(me) ? 'me' : '' }, listed(ids.map((id) => (id === me ? 'Du' : ranking.find((r) => r.id === id).name)))));
  }));
}

/** Nach einer Totenkopfrunde: Wen hat es erwischt? */
function verdict(ranking) {
  const gone = ranking.filter((r) => r.out === room.round);
  if (!gone.length) return null;
  const list = listed(gone.map((r) => (r.id === me ? 'dich' : r.name)));
  const mine = self();
  return h('p', { class: 'verdict' }, h('span', { html: skull() }), h('span', {}, `Der Totenkopf holt ${list}.`,
    h('b', {}, gone.some((r) => r.id === me) ? ' Ab jetzt schaust du zu.' : mine.out ? '' : room.round === room.rounds - 1 ? ' Du bist im Finale!' : ' Du bist weiter!')));
}

/** Die ersten drei Plätze als Türme: je besser, desto höher. */
function podium(ranking) {
  const top = ranking.slice(0, 3);
  const order = top.length === 3 ? [top[1], top[0], top[2]] : top;
  return h('div', { class: 'podium', 'aria-hidden': 'true' }, order.map((r) =>
    h('div', { class: `step p${r.place}` },
      h('div', { class: 'mast', html: towerOnPaper([1, 0, 2][r.place - 1]) }),
      h('b', { dir: 'auto' }, r.name))));
}

function updateReady() {
  const button = $('btn-ready');
  if (!button) return;
  const final = room.phase === 'gameEnd';
  if (final) updateSetup();
  const mine = self();
  // In der Pause warten alle nur auf die Überlebenden; sind das nur noch Bots, auf die Zuschauer.
  const people = room.players.filter((p) => p.connected && !p.bot);
  const alive = people.filter((p) => !p.out);
  const waiting = (final || !alive.length ? people : alive).filter((p) => !p.ready);
  button.hidden = !final && Boolean(mine?.out) && alive.length > 0;
  const alone = final && room.players.filter((p) => p.connected).length < room.minPlayers;
  button.disabled = held || Boolean(mine?.ready);
  button.classList.toggle('held', held);
  for (const row of $('results').querySelectorAll('[data-player]')) {
    row.classList.toggle('ready', room.players.some((p) => p.id === row.dataset.player && p.ready && p.connected));
  }
  $('ready-hint').textContent = alone ? 'Gerade ist sonst niemand da.'
    : mine?.ready && waiting.length ? `Warte auf ${waiting.map((p) => p.name).join(', ')}.` : '';
  const force = $('btn-force');
  if (force) force.hidden = !(isHost() && mine?.ready && waiting.length && !alone);
}

// ---------- Allgemeines ----------

function closeDialogs() {
  $('menu').close();
  $('rules').close();
}

function banner(text) {
  $('banner').hidden = !text;
  if (text) $('banner').textContent = text;
}

/** Sofort zur Startseite, auch wenn die Leitung tot ist und keine Antwort mehr kommt. */
function leave() {
  net.send('leave');
  goHome();
}

for (const el of document.querySelectorAll('[data-open]')) {
  el.addEventListener('click', () => $(el.dataset.open).showModal());
}
const switches = [...document.querySelectorAll('[data-sound]')];
function renderSwitches() {
  for (const el of switches) {
    const on = sound.on[el.dataset.sound];
    el.textContent = `${el.dataset.sound === 'fx' ? 'Töne' : 'Musik'}: ${on ? 'an' : 'aus'}`;
    el.setAttribute('aria-checked', on);
  }
}
for (const el of switches) {
  el.addEventListener('click', () => {
    sound.toggle(el.dataset.sound);
    renderSwitches();
  });
}
renderSwitches();
for (const el of document.querySelectorAll('[data-leave]')) el.addEventListener('click', leave);
$('replaced').addEventListener('cancel', (e) => e.preventDefault());
$('btn-takeover').addEventListener('click', () => {
  $('replaced').close();
  net.connect();
});

// Leertaste zieht – egal, welche Karte gerade den Fokus hat.
const spaceDraws = (e) => e.code === 'Space' && (room?.phase === 'playing' || held) && !document.querySelector('dialog[open]');
addEventListener('keydown', (e) => {
  if (!spaceDraws(e)) return;
  e.preventDefault();
  if (!e.repeat && !held) board.draw();
});
addEventListener('keyup', (e) => { if (spaceDraws(e)) e.preventDefault(); });

renderHand(null);
preloadImages();
