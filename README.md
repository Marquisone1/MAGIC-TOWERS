# Magic Towers

Multiplayer-Kartenspiel (Tri-Peaks-Solitär) für 2 bis 6 Spieler, auch allein gegen Bots, direkt im Browser auf Handy, Tablet und PC. Alle spielen gleichzeitig mit denselben Karten auf dem eigenen Brett. Eine Partie hat zehn Runden zu je drei Minuten, dauert also höchstens rund 35 Minuten.

```bash
npm install
npm start
```

Danach http://localhost:3000 öffnen. Einrichtung auf einem Server: [DEPLOY.md](DEPLOY.md).

## Aufbau

| Pfad | Inhalt |
|---|---|
| `server/game.js` | Spiellogik ohne Netzwerk: Türme, Zugprüfung, Punkte |
| `server/solver.js` | sucht zu jeder Verteilung einen Lösungsweg und lässt nur lösbare zu |
| `server/bot.js` | Mitspieler vom Server in drei Stärken |
| `server/room.js` | Raum: Spieler, Runden, Uhr, Rangliste, Punkteverlauf, Wiedereinstieg |
| `server/index.js` | Webserver und WebSockets |
| `public/` | Oberfläche ohne Build-Schritt |
| `tools/art.py` | zerlegt die Linolschnitt-Vorlagen in Druckfarben und baut daraus alle Bilder; nur für neue Grafiken nötig |
| `deploy/` | Vorlagen für systemd, Caddy und nginx |

Der Server mischt, prüft jeden Zug und zählt die Punkte. Verdeckte Karten und der Nachziehstapel gehen nie an den Client, dort kommt nur „verdeckt“ und die Anzahl an. Räume liegen im Arbeitsspeicher: Ein Neustart beendet laufende Partien.

## Runden und Punkte

- 41 der 52 Karten sind im Spiel: 28 in den Türmen, eine offene Ablagekarte und 12 zum Nachziehen. Die übrigen 11 bleiben draußen.
- Wer alle Türme abräumt, bekommt 500 Punkte für jede Karte, die noch im Nachziehstapel liegt. Läuft die Zeit ab oder geht nichts mehr, gibt es dafür nichts.
- Jede Verteilung lässt sich mit den 12 Karten vollständig abräumen. Der Server mischt, bis er dazu einen Lösungsweg gefunden und nachgespielt hat. Den Weg verrät er nicht. Garantiert ist, dass es einen gibt. Ein falscher Zug kann trotzdem in die Sackgasse führen.
- Zwischen den Runden zeigt eine Grafik, wer wann wie viele Punkte gemacht hat.

## Bots

Wer den Raum leitet, kann in der Lobby Bots dazunehmen und wieder entfernen. Sie sehen nur, was auch ein Mensch sieht: keine verdeckten Karten, keinen Stapel und keinen Lösungsweg.

| Stärke | Spielweise | Punkte je Runde im Schnitt |
|---|---|---|
| leicht | spielt irgendeine passende Karte, übersieht jede vierte Gelegenheit | rund 3.200 |
| mittel | deckt bevorzugt neue Karten auf | rund 7.300 |
| schwer | rechnet alle Serien aus den offenen Karten durch und zieht am schnellsten | rund 9.800 |

(Gemessen über 1.500 Verteilungen.) Sind alle Menschen mit der Runde fertig, spielen die Bots fünfmal so schnell zu Ende. Ist der Raum voll, macht ein Bot Platz, sobald ein Mensch beitritt.

## Regeln, die die Vorgabe offen ließ

- Der Turmbonus kommt zusätzlich zu den Serienpunkten der Karte.
- Wer die Verbindung verliert, hält das Rundenende höchstens rund 30 Sekunden auf (bis zu 10, um den Abbruch zu bemerken, dann 20 Wartezeit). Die Uhr läuft weiter, zurückkommen kann man jederzeit.
- Nach einer Runde geht es weiter, sobald alle „Weiter“ getippt haben, spätestens nach 25 Sekunden.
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

Bilder: Die Vorlagen für Hofkarten, Türme, Tuch und Titelbild sind für dieses Spiel mit einem KI-Bildgenerator (ElevenLabs) entstanden und danach auf wenige Druckfarben reduziert. Farbzeichen, Tuchrand, Mond und Kartenrücken-Muster sind selbst gezeichnet.

Schriften: Grenze Gotisch und Grenze, beide SIL Open Font License (`public/fonts/`).
