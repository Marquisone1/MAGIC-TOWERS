# Magic Towers

Multiplayer-Kartenspiel (Tri-Peaks-Solitär) für 2 bis 6 Spieler, direkt im Browser auf Handy, Tablet und PC. Alle spielen gleichzeitig mit denselben Karten auf dem eigenen Brett. Eine Partie hat drei Runden zu je drei Minuten.

```bash
npm install
npm start
```

Danach http://localhost:3000 öffnen. Einrichtung auf einem Server: [DEPLOY.md](DEPLOY.md).

## Aufbau

| Pfad | Inhalt |
|---|---|
| `server/game.js` | Spiellogik ohne Netzwerk: Türme, Zugprüfung, Punkte |
| `server/room.js` | Raum: Spieler, Runden, Uhr, Rangliste, Wiedereinstieg |
| `server/index.js` | Webserver und WebSockets |
| `public/` | Oberfläche ohne Build-Schritt |
| `tools/` | Zuschnitt der Bilder (`art.py`), Holztextur (`textures.py`); nur für neue Grafiken nötig |
| `deploy/` | Vorlagen für systemd, Caddy und nginx |

Der Server mischt, prüft jeden Zug und zählt die Punkte. Verdeckte Karten und der Nachziehstapel gehen nie an den Client, dort kommt nur „verdeckt“ und die Anzahl an. Räume liegen im Arbeitsspeicher: Ein Neustart beendet laufende Partien.

## Regeln, die die Vorgabe offen ließ

- Der Turmbonus kommt zusätzlich zu den Serienpunkten der Karte.
- Wer die Verbindung verliert, hält das Rundenende höchstens 20 Sekunden auf. Die Uhr läuft weiter, zurückkommen kann man jederzeit.
- Nach einer Runde geht es weiter, sobald alle „Weiter“ getippt haben, spätestens nach 15 Sekunden.
- In eine laufende Partie kann niemand neu einsteigen, danach schon.
- Gleiche Punktzahl ergibt den gleichen Platz.

## Tests

```bash
npm test
```

Mit echten Browserfenstern (braucht Playwright, siehe Kopf der Dateien in `e2e/`):

```bash
npm run e2e
```

```bash
npm run e2e:edge
```

## Einstellungen (Umgebungsvariablen)

| Name | Standard | Bedeutung |
|---|---|---|
| `PORT` | `3000` | Port |
| `HOST` | `0.0.0.0` | Adresse; hinter einem Proxy `127.0.0.1` |
| `TRUST_PROXY` | – | `1`, wenn Caddy oder nginx davor steht |
| `ROUND_SECONDS` | `180` | kürzere Runden zum Ausprobieren |

Bilder: Hofkarten, Kartenrücken, Farbsteine, Türme, Tische und Titelbild sind für dieses Spiel mit einem KI-Bildgenerator (ElevenLabs) entstanden.

Schriften: Grenze Gotisch und Alegreya Sans, beide SIL Open Font License (`public/fonts/`).
