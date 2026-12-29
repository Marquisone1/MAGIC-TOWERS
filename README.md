# Magic Towers

Multiplayer-Kartenspiel (Tri-Peaks-Solitär) für 2 bis 6 Spieler, auch allein gegen Bots, direkt im Browser auf Handy, Tablet und PC. Alle spielen gleichzeitig mit denselben Karten auf dem eigenen Brett. Eine Partie hat zehn Runden zu je zwei Minuten, dauert also höchstens rund 25 Minuten. Wer den Raum leitet, kann in der Lobby und vor einer Revanche eine kurze Partie mit fünf Runden und als Rundenzeit auch 1:00, 1:15, 1:30 oder 1:45 wählen.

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
| `server/awards.js` | Auszeichnungen am Ende der Partie |
| `server/index.js` | Webserver und WebSockets |
| `public/` | Oberfläche ohne Build-Schritt; `public/js/rules.js` benutzt auch der Server |
| `tools/art.py` | zerlegt die Linolschnitt-Vorlagen in Druckfarben und baut daraus alle Bilder; nur für neue Grafiken nötig |
| `deploy/` | Vorlagen für systemd, Caddy und nginx |

Der Server mischt, prüft jeden Zug und zählt die Punkte. Verdeckte Karten und der Nachziehstapel gehen nie an den Client, dort kommt nur „verdeckt“ und die Anzahl an. Passt eine Karte, lässt die Oberfläche sie sofort losfliegen; lehnt der Server den Zug ab, liegt sie wieder am alten Platz. Räume liegen im Arbeitsspeicher: Ein Neustart beendet laufende Partien.

## Runden und Punkte

- 28 der 52 Karten liegen in den Türmen, eine offen auf der Ablage, 12 zum Nachziehen im Stapel. Die übrigen 11 sind die Zusatzkarten.
- Nach 3 und 6 Karten in einer Serie springt rechts die nächste Kette auf und eine Zusatzkarte kommt dazu. So liegen bis zu drei Ablagekarten gleichzeitig offen, und jede ist bespielbar.
- Ziehen beendet die Serie und kostet alle Zusatzkarten: Offen liegt nur noch die gezogene Karte, die Ketten schließen sich. Die nächste Serie bringt neue Zusatzkarten.
- Passt eine Karte auf mehrere Ablagen, legt der Server sie dorthin, wo danach die meisten sichtbaren Karten spielbar bleiben, sonst möglichst weit links.
- Wer alle Türme abräumt, bekommt 500 Punkte für jede Karte, die noch im Nachziehstapel liegt. Läuft die Zeit ab oder geht nichts mehr, gibt es dafür nichts.
- Jede Verteilung lässt sich mit den 12 Karten vollständig abräumen, sogar ohne die Zusatzkarten. Der Server mischt, bis er dazu einen Lösungsweg gefunden und nachgespielt hat. Den Weg verrät er nicht. Garantiert ist, dass es einen gibt. Ein falscher Zug kann trotzdem in die Sackgasse führen.
- Zwischen den Runden zeigt eine Grafik, wer wann wie viele Punkte gemacht hat.

## Tempo

Folgt eine Karte höchstens drei Sekunden auf die vorige, hält das Tempo. Nach drei schnellen Karten zählen die Serienpunkte jeder weiteren doppelt, nach sechs dreifach. Eine Pause setzt auf einfach zurück, Ziehen allein nicht. Turmspitzen und Reststapel werden nicht vervielfacht. Gemessen wird auf dem Server, mit einer Viertelsekunde Nachsicht für den Weg durchs Netz.

## Totenkopf

| Runde | Es spielen | Danach |
|---|---|---|
| 1 bis 6 | alle | |
| 7 | alle | die besten vier bleiben |
| 8 | höchstens vier | der Vierte fliegt |
| 9 | höchstens drei | der Dritte fliegt |
| 10 | zwei | Finale |

In der kurzen Partie mit fünf Runden kommt der Totenkopf nach Runde 2, 3 und 4.

Es zählt der Gesamtstand. Bei Gleichstand entscheiden die Punkte der Runde, dann, wer sie früher hatte. Wer die Partie verlassen hat, fliegt vor allen Anwesenden. Bei weniger als fünf Spielern greift der Totenkopf entsprechend später, zu zweit gar nicht. Ausgeschiedene sehen live das Brett eines Überlebenden und können zwischen ihnen wechseln; „Weiter“ entscheiden nur die Überlebenden.

## Auszeichnungen

Am Ende der Partie vergibt `server/awards.js` bis zu fünf Wappen, ohne Punkte. Jedes geht an den, der darin wirklich der Beste war, bei Gleichstand an alle Besten; was niemand oder alle gleich gut geschafft haben, entfällt. Welche fünf auf dem Blatt stehen, wird von hinten entschieden: Erst sucht der Letzte sich eines, das er gewonnen hat, dann der Nächste, der noch keines hat.

| Wappen | Wofür |
|---|---|
| Längste Serie | meiste Karten in Folge ohne Ziehen |
| Schnellster Turm | kürzeste Zeit vom Rundenbeginn bis zur ersten Turmspitze |
| Größte Aufholjagd | meiste Plätze gutgemacht, vom schlechtesten Zwischenstand bis zum Endplatz |
| Flinkste Hand | meiste Karten mit dreifachem Tempo |
| Knapp daneben | am häufigsten höchstens drei Karten übrig, mindestens zweimal |
| Bester Start | meiste Punkte in Runde 1 |
| Knappstes Aus | dem Totenkopf mit dem kleinsten Rückstand zum Opfer gefallen |
| Ruhigste Hand | längste Bedenkzeit je Karte |

## Stimmung und Ton

- Jede Runde hat ihr eigenes Wetter: Abendrot, Dämmerung, Sternennacht, Nebel, Vollmond, Schnee, Blutmond, Sturm, Regen und im Finale ein Gewitter. Die kurze Partie beginnt beim Schnee. Bei doppeltem Tempo brennen Feuer auf den Türmen, bei dreifachem lodern sie. Ein fertiger Turm bekommt ein Feuerwerk.
- Kurze Meldungen sagen, wenn andere einen Turm schaffen, dich überholen oder der Totenkopf nach dir greift. Sie entstehen im Browser aus dem Unterschied zweier Spielstände (`public/js/news.js`).
- In den letzten 15 Sekunden pocht die Uhr immer schneller und der Himmel wird rot. In Totenkopfrunden steht über den Türmen der Abstand zur Grenze, im Finale der zum Sieg.
- Töne und Musik lassen sich im Menü und in der Lobby getrennt abschalten; der Browser merkt es sich. Die Musik läuft absichtlich leise im Hintergrund. Ton gibt es erst nach dem ersten Tippen, das verlangen die Browser.
- Wer im System „Bewegung reduzieren“ eingestellt hat, sieht weder Regen noch Blitze oder Feuerwerk.

## Bots

Wer den Raum leitet, kann in der Lobby Bots dazunehmen und wieder entfernen. Sie sehen nur, was auch ein Mensch sieht: keine verdeckten Karten, keinen Stapel und keinen Lösungsweg.

| Stärke | Spielweise | Punkte je Runde im Schnitt |
|---|---|---|
| leicht | spielt irgendeine passende Karte, übersieht jede vierte Gelegenheit | rund 5.000 |
| mittel | deckt bevorzugt neue Karten auf | rund 26.300 |
| schwer | rechnet alle Serien aus den offenen Karten durch und zieht am schnellsten | rund 44.300 |

(Gemessen über 1.500 Verteilungen.) Sind alle Menschen mit der Runde fertig, spielen die Bots fünfmal so schnell zu Ende, ohne dafür Tempo-Punkte zu bekommen. Sind nur noch Bots im Spiel, läuft es doppelt so schnell. Ist der Raum voll, macht ein Bot Platz, sobald ein Mensch beitritt.

## Regeln, die die Vorgabe offen ließ

- Der Turmbonus kommt zusätzlich zu den Serienpunkten der Karte.
- Wer die Verbindung verliert, hält das Rundenende höchstens rund 30 Sekunden auf (bis zu 10, um den Abbruch zu bemerken, dann 20 Wartezeit). Die Uhr läuft weiter, zurückkommen kann man jederzeit.
- Nach einer Runde geht es weiter, sobald alle „Weiter“ getippt haben, spätestens nach 25 Sekunden.
- In eine laufende Partie kann niemand neu einsteigen, danach schon.
- Wer keinen Namen eingibt, bekommt einen zufälligen aus der Burgenzeit, etwa Kriemhild oder Theobald, der im Raum noch frei ist.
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
| `ROUND_SECONDS` | `120` | voreingestellte Rundenzeit; steht zusätzlich in der Lobby zur Wahl |

Bilder: Die Vorlagen für Hofkarten, Türme, Tuch und Titelbild sind für dieses Spiel mit einem KI-Bildgenerator (ElevenLabs) entstanden und danach auf wenige Druckfarben reduziert. Farbzeichen, Tuchrand, Mond und Kartenrücken-Muster sind selbst gezeichnet.

Töne und Musik (`public/sound/`) sind ebenfalls mit ElevenLabs erzeugt, danach geschnitten, angeglichen und zu Schleifen geschlossen. Deren genaue Länge steht in `public/js/sound.js`: Wer eine Schleife austauscht, muss sie dort anpassen.

Schriften: Grenze Gotisch und Grenze, beide SIL Open Font License (`public/fonts/`).
