import { createServer } from 'node:http';
import { createHash, randomInt } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { extname, join, relative, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { WebSocketServer } from 'ws';
import { Room } from './room.js';

const PUBLIC_DIR = fileURLToPath(new URL('../public', import.meta.url));
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.mp3': 'audio/mpeg',
  '.webmanifest': 'application/manifest+json',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};
// Alles andere fragt der Browser per ETag nach und ist nach einem Update sofort aktuell.
const CACHE = {
  '.woff2': 'public, max-age=31536000, immutable',
  '.webp': 'public, max-age=86400',
  '.mp3': 'public, max-age=86400',
};

const HEARTBEAT_MS = 5000;
const MAX_ROOMS = 1000;
const MAX_MESSAGES_PER_SECOND = 25;
const MAX_LOOKUPS_PER_MINUTE = 40; // je IP: Räume anlegen/suchen, bremst Code-Raten

const ERRORS = {
  notFound: 'Diesen Raum gibt es nicht (mehr).',
  running: 'Die Partie läuft schon. Sobald sie zu Ende ist, kannst du beitreten.',
  full: 'Der Raum ist voll – es passen höchstens 6 Spieler hinein.',
  notHost: 'Nur wer den Raum leitet, kann starten.',
  tooFew: 'Es braucht mindestens 2 Spieler.',
  botsByHost: 'Nur wer den Raum leitet, kann Bots dazunehmen oder entfernen.',
  setupByHost: 'Nur wer den Raum leitet, kann Rundenzahl und Zeit ändern.',
  session: 'Dein Platz in diesem Raum ist nicht mehr da.',
  tooMany: 'Zu viele Versuche. Bitte warte eine Minute.',
  busy: 'Der Server ist gerade voll. Versuch es später noch einmal.',
};

/** Alle Dateien aus public/ einmal beim Start laden; ausgeliefert wird nur, was hier steht. */
function loadStaticFiles() {
  const files = new Map();
  for (const entry of readdirSync(PUBLIC_DIR, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const path = join(entry.parentPath, entry.name);
    const body = readFileSync(path);
    files.set(`/${relative(PUBLIC_DIR, path).split(sep).join('/')}`, {
      body,
      type: MIME[extname(path)] ?? 'application/octet-stream',
      etag: `"${createHash('sha1').update(body).digest('base64url')}"`,
      cache: CACHE[extname(path)] ?? 'no-cache',
    });
  }
  return files;
}

/** Bereinigter Name; leer heißt, der Raum sucht einen aus. */
function cleanName(value) {
  if (typeof value !== 'string') return '';
  // Steuer- und unsichtbare Zeichen raus, Leerraum zusammenfassen, 16 Zeichen.
  const text = value.replace(/[\p{C}\p{Zl}\p{Zp}]/gu, '').replace(/\s+/g, ' ').trim();
  // Sichtbar muss auch etwas sein: Füllzeichen allein sind kein Name.
  return /[^\s\u115F\u1160\u2800\u3164\uFFA0]/u.test(text) ? [...text].slice(0, 16).join('').trim() : '';
}

export function createGameServer({ timing, deck, trustProxy = false } = {}) {
  const files = loadStaticFiles();
  const rooms = new Map();
  const lookups = new Map(); // ip -> Anzahl in der laufenden Minute

  const http = createServer((req, res) => {
    const path = req.url.split('?')[0];
    if (path === '/healthz') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ ok: true, rooms: rooms.size }));
    }
    const file = files.get(path === '/' || /^\/r\/\d{4}\/?$/.test(path) ? '/index.html' : path);
    if (!file || (req.method !== 'GET' && req.method !== 'HEAD')) {
      res.writeHead(file ? 405 : 404, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end(file ? 'Nicht erlaubt' : 'Nicht gefunden');
    }
    const headers = {
      'Content-Type': file.type,
      'Cache-Control': file.cache,
      ETag: file.etag,
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy':
        "default-src 'self'; connect-src 'self' ws: wss:; img-src 'self' data:; "
        + "object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
    };
    if (req.headers['if-none-match'] === file.etag) {
      res.writeHead(304, headers);
      return res.end();
    }
    res.writeHead(200, { ...headers, 'Content-Length': file.body.length });
    res.end(req.method === 'HEAD' ? undefined : file.body);
  });

  function newCode() {
    for (;;) {
      const code = String(randomInt(10_000)).padStart(4, '0');
      if (!rooms.has(code)) return code;
    }
  }

  function clientIp(req) {
    // Hinter Caddy/nginx: der letzte Eintrag stammt vom eigenen Proxy und ist nicht fälschbar.
    const forwarded = trustProxy && req.headers['x-forwarded-for'];
    const ip = forwarded ? forwarded.split(',').at(-1).trim() : req.socket.remoteAddress ?? '';
    // Ein IPv6-Anschluss hat Milliarden Adressen: gezählt wird sein /64-Netz.
    if (!ip.includes(':') || ip.includes('.')) return ip;
    const [head, tail] = ip.split('::');
    const groups = head ? head.split(':') : [];
    const rest = tail ? tail.split(':') : [];
    while (tail !== undefined && groups.length + rest.length < 8) groups.push('0');
    return [...groups, ...rest].slice(0, 4).join(':');
  }

  function lookupAllowed(ip) {
    const count = (lookups.get(ip) ?? 0) + 1;
    lookups.set(ip, count);
    return count <= MAX_LOOKUPS_PER_MINUTE;
  }

  const wss = new WebSocketServer({ server: http, path: '/ws', maxPayload: 1024 });

  wss.on('connection', (ws, req) => {
    const ip = clientIp(req);
    let room = null;
    let player = null;
    let budget = MAX_MESSAGES_PER_SECOND;
    let budgetAt = performance.now();

    ws.isAlive = true;
    ws.on('pong', () => { ws.isAlive = true; });
    ws.on('error', () => ws.terminate());

    const send = (message) => {
      if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(message));
    };
    const fail = (code) => send({ t: 'error', code, message: ERRORS[code] });

    function enter(nextRoom, nextPlayer) {
      room = nextRoom;
      player = nextPlayer;
      player.ws = ws;
      send({ t: 'joined', code: room.code, token: player.token, you: player.id });
      room.connect(player, send);
    }

    const beforeJoin = {
      create({ name }) {
        if (rooms.size >= MAX_ROOMS) return fail('busy');
        const created = new Room(newCode(), { timing, deck });
        rooms.set(created.code, created);
        enter(created, created.addPlayer(cleanName(name), send));
      },
      join({ code, name }) {
        const target = rooms.get(code);
        if (!target) return fail('notFound');
        const problem = target.joinProblem();
        if (problem) return fail(problem);
        enter(target, target.addPlayer(cleanName(name), send));
      },
      resume({ code, token }) {
        const target = rooms.get(code);
        const known = target?.findByToken(token);
        if (!known) return fail('session');
        const old = known.ws;
        enter(target, known);
        if (old && old !== ws && old.readyState === old.OPEN) {
          old.send(JSON.stringify({ t: 'replaced' }));
          old.close();
        }
      },
      /** Vor dem Beitreten: Gibt es den Raum, und habe ich dort schon einen Platz? */
      peek({ code, token }) {
        const target = rooms.get(code);
        const known = target?.findByToken(token);
        const problem = target ? target.joinProblem() : 'notFound';
        send({
          t: 'peek',
          code: typeof code === 'string' ? code.slice(0, 4) : '',
          problem: problem && { code: problem, message: ERRORS[problem] },
          seat: known ? { name: known.name, connected: Boolean(known.send) } : null,
        });
      },
    };

    const inRoom = {
      start() {
        const problem = room.start(player);
        if (problem) fail(problem);
      },
      addBot({ level }) {
        const problem = room.addBot(player, level);
        if (problem) fail(problem);
      },
      removeBot({ id }) {
        const problem = room.removeBot(player, id);
        if (problem) fail(problem);
      },
      setTime({ time }) {
        const problem = room.setTime(player, time);
        if (problem) fail(problem);
      },
      setRounds({ rounds }) {
        const problem = room.setRounds(player, rounds);
        if (problem) fail(problem);
      },
      play: ({ card }) => room.play(player, card),
      draw: () => room.draw(player),
      watch: ({ id }) => room.watch(player, id),
      ready: () => room.setReady(player),
      leave() {
        const left = room;
        const who = player;
        room = player = null;
        who.ws = null;
        left.leave(who);
        send({ t: 'left' });
      },
    };

    ws.on('message', (data, isBinary) => {
      const now = performance.now();
      budget = Math.min(MAX_MESSAGES_PER_SECOND, budget + ((now - budgetAt) / 1000) * MAX_MESSAGES_PER_SECOND);
      budgetAt = now;
      if (--budget < 0 || isBinary) return ws.close(1008, 'Zu viele Nachrichten');

      let message;
      try {
        message = JSON.parse(data);
      } catch {
        return ws.close(1007, 'Ungültige Nachricht');
      }
      // Alles hier kommt von außen: Feldtypen prüfen, bevor etwas damit rechnet.
      if (typeof message?.t !== 'string') return;
      if (message.t === 'ping') return send({ t: 'pong' });

      // Wurde der Platz inzwischen von einem anderen Fenster übernommen, zählt dieses nicht mehr.
      if (player && player.ws !== ws) return;
      const handlers = player ? inRoom : beforeJoin;
      if (!Object.hasOwn(handlers, message.t)) return;
      // Wer seinen Platz schon hat, darf beliebig oft zurück; gebremst wird nur das Raten.
      const seated = message.t === 'resume' && rooms.get(message.code)?.findByToken(message.token);
      if (!player && !seated && !lookupAllowed(ip)) return fail('tooMany');
      try {
        handlers[message.t](message);
      } catch (error) {
        // Ein Fehler darf höchstens diese eine Verbindung kosten, nie alle Partien.
        console.error(error);
        ws.close(1011, 'Interner Fehler');
      }
    });

    ws.on('close', () => {
      if (player && player.ws === ws) room.disconnect(player);
    });
  });

  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (!ws.isAlive) {
        ws.terminate();
        continue;
      }
      ws.isAlive = false;
      ws.ping();
    }
  }, HEARTBEAT_MS);

  const ticker = setInterval(() => {
    for (const [code, room] of rooms) {
      if (room.isDead()) {
        room.destroy();
        rooms.delete(code);
        for (const p of room.players) p.ws?.close();
      } else {
        room.tick();
      }
    }
  }, 1000);

  const lookupReset = setInterval(() => lookups.clear(), 60_000);

  return {
    http,
    rooms,
    listen: (port, host) => new Promise((resolve, reject) => {
      http.once('error', reject);
      http.listen(port, host, () => resolve(http.address().port));
    }),
    async close() {
      [heartbeat, ticker, lookupReset].forEach(clearInterval);
      for (const room of rooms.values()) room.destroy();
      for (const ws of wss.clients) ws.terminate();
      wss.close();
      await new Promise((resolve) => http.close(resolve));
    },
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.PORT ?? 3000);
  const host = process.env.HOST ?? '0.0.0.0';
  // Andere Voreinstellung für die Rundenzeit, z. B. ROUND_SECONDS=30 zum Ausprobieren
  const seconds = Number(process.env.ROUND_SECONDS);
  const server = createGameServer({
    trustProxy: process.env.TRUST_PROXY === '1',
    timing: seconds > 0 ? { round: seconds * 1000 } : {},
  });
  await server.listen(port, host);
  console.log(`Magic Towers läuft auf http://${host === '0.0.0.0' ? 'localhost' : host}:${port}`);
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.on(signal, () => server.close().then(() => process.exit(0)));
  }
}
