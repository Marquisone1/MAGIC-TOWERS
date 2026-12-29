# Magic Towers auf dem eigenen VPS

Für Ubuntu 24.04 oder Debian 12/13. Du brauchst eine Domain oder Subdomain. In allen Befehlen `karten.example.de` durch deine eigene ersetzen.

Am Ende läuft das Spiel als Dienst, der nach Abstürzen und Neustarts von selbst wieder startet. Davor sitzt Caddy als Webserver und kümmert sich um HTTPS.

## 1. Domain auf den Server zeigen lassen

Beim Domain-Anbieter einen **A-Eintrag** für `karten` mit der IPv4-Adresse des VPS anlegen. Einen AAAA-Eintrag nur setzen, wenn der Server auch über IPv6 erreichbar ist. Prüfen:

```bash
ping -c1 karten.example.de
```

Hier muss die Adresse deines VPS erscheinen. Bis dahin können ein paar Minuten vergehen.

## 2. Anmelden und aktualisieren

```bash
ssh DEIN_BENUTZER@karten.example.de
```

```bash
sudo apt update && sudo apt upgrade -y && sudo apt install -y git curl
```

## 3. Läuft schon ein Webserver?

```bash
sudo ss -ltnp | grep -E ':(80|443|3000) '
```

- **Keine Ausgabe:** weiter mit Schritt 4.
- **nginx auf Port 80/443:** in Schritt 7 die Variante „nginx“ nehmen, Caddy nicht installieren.
- **Etwas auf Port 3000:** in Schritt 6 einen anderen Port eintragen, zum Beispiel 3001, und denselben in Schritt 7.

## 4. Node.js installieren

```bash
curl -fsSL https://deb.nodesource.com/setup_24.x | sudo -E bash -
```

```bash
sudo apt install -y nodejs && node -v
```

Die Version muss mindestens `v22` sein.

## 5. Spiel herunterladen

```bash
sudo useradd --system --shell /usr/sbin/nologin magic
```

```bash
sudo git clone -b claude/affectionate-wright-a1cxhz https://github.com/Marquisone1/MAGIC-TOWERS.git /opt/magic-towers
```

```bash
cd /opt/magic-towers && sudo npm ci --omit=dev
```

Liegt der Code später auf `main`, kann `-b …` entfallen. Ist das Repository privat, brauchst du einen [Deploy Key](https://docs.github.com/de/authentication/connecting-to-github-with-ssh/managing-deploy-keys) und klonst dann über `git@github.com:Marquisone1/MAGIC-TOWERS.git`.

## 6. Als Dienst einrichten

```bash
sudo cp /opt/magic-towers/deploy/magic-towers.service /etc/systemd/system/
```

Nur bei belegtem Port 3000: in der kopierten Datei `Environment=PORT=3000` ändern.

```bash
sudo systemctl daemon-reload && sudo systemctl enable --now magic-towers
```

```bash
curl http://127.0.0.1:3000/healthz
```

Erwartete Antwort: `{"ok":true,"rooms":0}`

## 7. Webserver mit HTTPS

### Variante Caddy (empfohlen, wenn noch kein Webserver läuft)

```bash
sudo apt install -y caddy
```

```bash
sudo cp /opt/magic-towers/deploy/Caddyfile /etc/caddy/Caddyfile
```

```bash
sudo sed -i 's/karten.example.de/DEINE_DOMAIN/' /etc/caddy/Caddyfile
```

```bash
sudo systemctl reload caddy
```

Läuft Caddy schon für andere Seiten, die vorhandene Datei **nicht** überschreiben, sondern den Block aus `deploy/Caddyfile` unten anhängen.

### Variante nginx (wenn nginx schon läuft)

```bash
sudo cp /opt/magic-towers/deploy/nginx.conf /etc/nginx/sites-available/magic-towers
```

```bash
sudo sed -i 's/karten.example.de/DEINE_DOMAIN/' /etc/nginx/sites-available/magic-towers
```

```bash
sudo ln -s /etc/nginx/sites-available/magic-towers /etc/nginx/sites-enabled/ && sudo nginx -t && sudo systemctl reload nginx
```

```bash
sudo apt install -y certbot python3-certbot-nginx && sudo certbot --nginx -d DEINE_DOMAIN
```

## 8. Firewall

Ports 80 und 443 müssen offen sein, Port 3000 bleibt zu. Falls du `ufw` benutzt:

```bash
sudo ufw allow OpenSSH && sudo ufw allow 80/tcp && sudo ufw allow 443/tcp
```

Manche Anbieter haben zusätzlich eine Firewall im Kundenbereich. Dort dieselben Ports freigeben.

## 9. Ausprobieren

`https://DEINE_DOMAIN` auf dem Handy öffnen, Raum erstellen, Link teilen, auf einem zweiten Gerät beitreten.

## Betrieb

Neue Version einspielen. Der Neustart beendet laufende Partien:

```bash
cd /opt/magic-towers && sudo git pull && sudo npm ci --omit=dev && sudo systemctl restart magic-towers
```

Protokoll ansehen:

```bash
sudo journalctl -u magic-towers -n 50
```

## Wenn etwas klemmt

| Anzeichen | Ursache und Abhilfe |
|---|---|
| Seite nicht erreichbar | DNS (Schritt 1) oder Firewall (Schritt 8) prüfen |
| Zertifikatsfehler | `sudo journalctl -u caddy -n 50`; meist zeigt die Domain noch nicht auf den Server oder Port 80 ist zu |
| „502 Bad Gateway“ | Spiel läuft nicht: `systemctl status magic-towers`. Port in Dienst und Webserver müssen gleich sein |
| Seite lädt, aber „Verbindung unterbrochen“ bleibt stehen | WebSockets kommen nicht durch. Bei nginx prüfen, ob die `Upgrade`-Zeilen übernommen wurden |
