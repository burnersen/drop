# Drop

**Dateien und Texte direkt von Gerät zu Gerät im selben WLAN.** Wie AirDrop, nur im Browser und zwischen allen Geräten: iPhone, Android, Windows, Mac, Linux. Zum Selbsthosten auf ganz normalem Webspace mit PHP und SQLite.

*English summary at the end.*

| Am Rechner | Am Handy |
|---|---|
| ![Drop am Rechner: Geräte und Übertragungen](docs/rechner.png) | ![Drop am Handy](docs/handy.png) |

## Was es kann

- **Im selben WLAN von selbst:** Seite auf zwei Geräten öffnen, sie sehen sich sofort. Keine App, kein Konto, keine Kopplung, kein Code. Mehr gibt es absichtlich nicht.
- **Ein Gerät, eine Kachel:** Jeder Browser merkt sich seine Kennung und seinen Namen. Neu laden, Display-Sperre oder ein zweiter Tab hinterlassen keine Doppelgänger.
- **Fester Gerätename:** einmal vergeben (Stift neben „Dieses Gerät“), bleibt er in diesem Browser gespeichert.
- **Dateien:** mehrere auf einmal, per Auswahl oder Drag & Drop auf eine Geräte-Kachel. Mit Fortschritt, Tempo und Restzeit.
- **Texte und Links:** schnell rüberschicken, drüben mit einem Klick in die Zwischenablage. Am Rechner schickt Einfügen (Strg+V) Text oder Bild aus der Zwischenablage direkt los.
- **Robust im Alltag:** Kommt das Handy aus der Display-Sperre oder aus einer anderen App zurück, prüft Drop sofort die Verbindung und baut sie wenn nötig neu auf. Während einer Übertragung bleibt der Bildschirm an.
- **Nichts kommt ungefragt:** Jede Datei erscheint beim Empfänger erst als Anfrage mit Name und Größe zum Annehmen oder Ablehnen.
- **Speichern als Ganzes:** Eine Übertragung wird immer komplett gespeichert, ohne Knopf pro Datei. Chrome und Edge fragen einmal nach einem Ordner, merken ihn sich und schreiben danach jede Datei direkt dorthin. Safari und Firefox laden eine einzelne Datei direkt in die Downloads, mehrere als ein ZIP.
- **Große Dateien:** In Chrome und Edge zählt nur der freie Platz auf der Festplatte. Andere Browser sammeln im Arbeitsspeicher und warnen vorher, wenn es knapp werden könnte.
- **Deutsch und Englisch**, hell und dunkel nach dem Gerät.

## Datenschutz: Was der Server sieht

Dateien und Texte laufen **nie** über den Server. Sie gehen verschlüsselt über eine Direktverbindung von Browser zu Browser (WebRTC, `RTCDataChannel`).

Der Server ist nur der Vermittler für den Verbindungsaufbau:

| Was | Wie lange | Wozu |
|---|---|---|
| Kennung des Geräts (errechnet aus einem Token, das nur der Browser kennt), Geräteart („iPhone / Safari“), Name | höchstens 60 Sekunden nach dem letzten Lebenszeichen | damit sich Geräte sehen |
| Prüfsumme der Adresse mit Tages-Salz (nie die Adresse selbst) | wie oben, die Prüfsumme wechselt jeden Tag | Geräte hinter demselben Anschluss landen in einer Lobby |
| Nachrichten für den Verbindungsaufbau (SDP, ICE) | bis der Empfänger sie abholt, höchstens 60 Sekunden | damit zwei Browser zueinander finden |
| Zähler für die Tempo-Bremse (nur als Prüfsumme) | höchstens eine Stunde | Schutz gegen Fluten |

Keine Konten, keine Cookies, keine Tracker, keine fremden Skripte, keine Protokolle. Die Seite lädt nur eigene Dateien.

Im Browser selbst (nicht auf dem Server) liegen das Token des Geräts, der Gerätename und in Chrome und Edge der gewählte Speicherordner. Andere Geräte sehen nur die Kennung, nie das Token, darum kann sich niemand als ein fremdes Gerät ausgeben.

Zwei Dinge sollte man wissen:

- Die Verbindung kommt zuerst nur über die Adressen im eigenen Netz zustande, ganz ohne fremde Server. Erst wenn das nach ein paar Sekunden nicht geklappt hat, fragt der Browser als Rückfallnetz öffentliche STUN-Server (Google und Cloudflare) nach der eigenen Adresse. Die sehen dann die IP-Adresse, aber nie Inhalte.
- Die beiden Geräte sehen gegenseitig ihre IP-Adressen. Das liegt in der Natur einer Direktverbindung.

## Installieren

Voraussetzung: Webspace mit **PHP 8.0 oder neuer** und der Erweiterung **pdo_sqlite** (bei fast jedem Hoster dabei), dazu **HTTPS**. Kein Node.js, kein Cronjob, kein Shell-Zugang, keine Dienste.

1. [`drop-install.php` aus dem neuesten Release](https://github.com/burnersen/drop/releases/latest) herunterladen.
2. In das gewünschte Verzeichnis hochladen (zum Beispiel eine Subdomain).
3. Im Browser aufrufen und auf **Jetzt installieren** klicken.

Der Installer legt `index.php` und die Ordner `app/` und `assets/` an und löscht sich danach selbst. Beim ersten Aufruf entsteht der Ordner `data/` mit der Datenbank. Der ist von außen gesperrt.

Wer lieber von Hand entpackt: das ZIP aus dem Release nehmen und den Inhalt des Ordners `drop/` hochladen.

**Update:** die neue `drop-install.php` in dasselbe Verzeichnis laden und aufrufen. Programmdateien werden ersetzt, `data/` bleibt unangetastet.

**Wieder loswerden:** `index.php`, `app/`, `assets/` und `data/` löschen. Mehr gibt es nicht.

## Benutzen

- **Selbes WLAN:** die Seite auf beiden Geräten öffnen. Das andere Gerät erscheint als Kachel, darauf „Dateien“ oder „Text“.
- **Ohne Ziel senden:** Dateien irgendwo auf die Seite ziehen oder einfügen. Ist genau ein Gerät verbunden, geht es dorthin, sonst fragt Drop kurz nach.
- **Mehrere Tabs:** In einem Browser ist immer nur ein Tab verbunden. Der zuletzt geöffnete übernimmt, im anderen steht „Hier weitermachen“.
- **Selbsttest:** `https://deine-adresse/?selftest=1` verbindet zwei Geräte auf einer Seite über die echte Vermittlung, schickt 2 MB Zufallsdaten hin und her und vergleicht die SHA-256-Prüfsumme. Gut, um nach der Installation zu sehen, ob alles läuft.

## Grenzen

- **Der Ordner „Downloads“ selbst** lässt sich in Chrome und Edge nicht als Speicherort wählen, das sperrt der Browser. Ein Unterordner darin (zum Beispiel `Downloads/Drop`) geht. Nach einem Neustart des Browsers fragt er beim nächsten Empfang eventuell einmal nach der Erlaubnis.
- **Nur im selben Netzwerk.** Geräte finden sich, wenn sie über denselben Anschluss ins Internet gehen (selbes WLAN oder LAN). Über das Internet hinweg, etwa Handy im Mobilfunk und Rechner zu Hause, verbindet Drop absichtlich nicht.
- **Es gibt keinen Relay-Server.** Gast-WLANs und manche Firmennetze trennen die Geräte voneinander, dann kommt keine Direktverbindung zustande. Drop sagt das und bietet „Noch einmal versuchen“ an. Im eigenen WLAN klappt es praktisch immer.
- **Sehr große Dateien** gehen sicher nur mit Chrome oder Edge am Computer als Empfänger. Am iPhone ist bei einigen hundert MB Schluss, weil Safari die Datei im Arbeitsspeicher sammeln muss.
- **IPv4 und IPv6 gemischt:** Geht ein Gerät per IPv4 ins Netz und das andere per IPv6, finden sie sich nicht. Meist hilft es, die Seite auf beiden Geräten über dieselbe Adresse zu öffnen.
- **Die Seite muss offen bleiben**, solange etwas übertragen wird. Am iPhone hält Safari Seiten im Hintergrund an. Drop lässt darum den Bildschirm an, solange etwas läuft, und verbindet sich nach einer Pause von selbst neu.

## Wie es funktioniert

```
Gerät A                         Server (PHP + SQLite)                      Gerät B
   │   poll: „ich bin da“  ───────────▶  merkt sich A (60 s)                   │
   │                                     merkt sich B  ◀──────────  poll       │
   │   ◀───────  „B ist da“              „A ist da“  ──────────────────────▶   │
   │   Angebot (SDP, ICE)  ───────────▶  reicht weiter  ───────────────────▶   │
   │   ◀──────────────────────────────  reicht weiter  ◀──────────  Antwort    │
   │                                                                           │
   └════════════════  Direktverbindung, verschlüsselt (WebRTC)  ═══════════════┘
                       Dateien und Texte, der Server ist raus
```

- **Kein Dauerlauf auf dem Server:** kurze Abfragen statt offener Verbindungen. Schnell (alle 1,5 Sekunden) nur während des Verbindungsaufbaus, alle 2 Sekunden, solange noch kein anderes Gerät da ist, danach alle 5 Sekunden, im Hintergrund alle 15.
- **Kennung ohne Gedächtnis:** Der Browser würfelt einmal ein Token, der Server rechnet daraus per HMAC die Kennung. Gleiches Gerät, gleiche Kennung, darum gibt es keine Doppelgänger. Jeder Seitenaufruf trägt zusätzlich ein Kennzeichen, daran merken die anderen ein Neuladen und verbinden sich sofort frisch.
- **Übertragung:** Pakete zu 16 KB mit Gegendruck (`bufferedamountlow`), dazu Bestätigungen vom Empfänger. So bleibt auch iOS Safari stabil und der Speicher läuft nicht voll.
- **Schutz gegen Fluten:** Tempo-Bremse pro Adresse, Obergrenzen für Geräte pro Lobby, für wartende Nachrichten und deren Größe. Nachrichten gehen nur an Geräte, die man selbst sieht.

## Aufbau des Codes

| Datei | Inhalt |
|---|---|
| `index.php` | einziger Einstieg, setzt die Version |
| `app/lib.php` | alles auf dem Server: Einstellungen, Datenbank, Schutz, Vermittlung |
| `app/page.php`, `app/en.php` | die Seite, englische Texte des Servers |
| `assets/drop.js` | die App: Engine (Vermittlung, Verbindungen, Übertragung), Oberfläche, Selbsttest |
| `assets/ui.js`, `assets/start.js` | Grundlage der Oberfläche (Bausteine, Dialoge, Aufruf an den Server), Start |
| `assets/base.css`, `assets/drop.css`, `assets/en.js` | Stile, englische Texte der App |
| `tools/build.php`, `tools/installer-template.php` | baut `drop-install.php` |
| `tests/` | `run.php` (Funktionen), `smoke.php` (starten und aufrufen), `browser.js` (Playwright) |

Keine Abhängigkeiten: kein Composer, kein npm, keine Frameworks.

## Selbst bauen und prüfen

```sh
git clone https://github.com/burnersen/drop.git
cd drop
php tools/build.php
```

Danach liegt in `dist/` die fertige `drop-install.php`. Der Bau ist wiederholbar: Gleicher Quellcode ergibt Byte für Byte dieselbe Datei, vergleichbar über `SHA256SUMS` im Release.

Einzeln:

```sh
php tests/run.php            # Vermittlung, Grenzen, Übersetzungen
php tests/smoke.php          # startet Drop und ruft Seite und Schnittstelle auf
php -S 127.0.0.1:8766 -t .   # lokal starten …
node tests/browser.js        # … und im echten Browser prüfen (braucht Playwright)
```

## Herkunft

Drop ist als Werkzeug der [Suchmaschine](https://github.com/burnersen/suchmaschine) entstanden (`!drop`) und läuft hier ohne sie. `assets/drop.js`, `assets/drop.css` und `assets/en.js` sind in beiden Projekten bis auf den Kopfkommentar gleich.

## Lizenz

[GNU Affero General Public License v3.0](LICENSE)

---

## English summary

**Drop sends files and text straight from device to device on the same Wi-Fi.** Like AirDrop, but in the browser and across all systems. Self-hosted on plain shared hosting with PHP and SQLite.

- **Same Wi-Fi, nothing else:** open the page on two devices and they see each other at once. No app, no account, no pairing, no codes. Devices on other networks are deliberately not supported.
- **One device, one tile:** every browser remembers its identity and its name, so reloading, a locked screen or a second tab never leave duplicates. Coming back from the lock screen, Drop checks the connection and rebuilds it if needed. The screen stays on during a transfer.
- **Privacy:** files and text never pass through the server. They travel encrypted over a direct browser-to-browser connection (WebRTC). The server only brokers the connection setup and keeps everything about it for 60 seconds at most. No accounts, no cookies, no trackers, no third-party scripts. The connection is first tried with local addresses only. Public STUN servers (Google, Cloudflare) are asked for your address only as a fallback when that has not worked after a few seconds.
- **Nothing arrives unasked:** every file shows up as a request to accept or decline, followed by progress, speed and time left.
- **Install:** download `drop-install.php` from the [latest release](https://github.com/burnersen/drop/releases/latest), upload it, open it in the browser, click install. Needs PHP 8.0+ with pdo_sqlite and HTTPS. To update, run the new installer in the same directory.
- **Self-test:** `?selftest=1` connects two devices on one page through the real signalling and verifies a test file with SHA-256.
- **Limits:** same network only. There is no relay server, so guest Wi-Fi and some company networks that isolate devices cannot connect. Very large files need Chrome or Edge on a computer as the receiver.
- **Build:** `php tools/build.php` runs all tests and writes `dist/drop-install.php`. No dependencies.
