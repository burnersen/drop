# Drop

**Dateien und Texte direkt von Gerät zu Gerät.** Wie AirDrop, nur im Browser und zwischen allen Geräten: iPhone, Android, Windows, Mac, Linux. Zum Selbsthosten auf ganz normalem Webspace mit PHP und SQLite.

*English summary at the end.*

| Am Rechner | Am Handy |
|---|---|
| ![Drop am Rechner: Geräte, Übertragungen und Raum mit QR-Code](docs/rechner.png) | ![Drop am Handy](docs/handy.png) |

## Was es kann

- **Im selben WLAN von selbst:** Seite auf zwei Geräten öffnen, sie sehen sich sofort. Keine App, kein Konto, keine Kopplung.
- **Über das Internet mit Raum-Code:** Ein Gerät erstellt einen Raum, das andere gibt den sechsstelligen Code ein, öffnet den Einladungslink oder scannt den QR-Code. So finden sich zum Beispiel das Handy im Mobilfunk und der Rechner zu Hause.
- **Dateien:** mehrere auf einmal, per Auswahl oder Drag & Drop auf eine Geräte-Kachel. Mit Fortschritt, Tempo und Restzeit.
- **Texte und Links:** schnell rüberschicken, drüben mit einem Klick in die Zwischenablage.
- **Nichts kommt ungefragt:** Jede Datei erscheint beim Empfänger erst als Anfrage mit Name und Größe zum Annehmen oder Ablehnen.
- **Speichern als Ganzes:** Eine Übertragung wird immer komplett gespeichert, ohne Knopf pro Datei. Chrome und Edge fragen einmal nach einem Ordner, merken ihn sich und schreiben danach jede Datei direkt dorthin. Safari und Firefox laden eine einzelne Datei direkt in die Downloads, mehrere als ein ZIP.
- **Große Dateien:** In Chrome und Edge zählt nur der freie Platz auf der Festplatte. Andere Browser sammeln im Arbeitsspeicher und warnen vorher, wenn es knapp werden könnte.
- **Deutsch und Englisch**, hell und dunkel nach dem Gerät.

## Datenschutz: Was der Server sieht

Dateien und Texte laufen **nie** über den Server. Sie gehen verschlüsselt über eine Direktverbindung von Browser zu Browser (WebRTC, `RTCDataChannel`).

Der Server ist nur der Vermittler für den Verbindungsaufbau:

| Was | Wie lange | Wozu |
|---|---|---|
| Zufällige Kennung, Gerätename („iPhone / Safari“), zufälliger Spitzname | höchstens 60 Sekunden nach dem letzten Lebenszeichen | damit sich Geräte sehen |
| Prüfsumme der Adresse mit Tages-Salz (nie die Adresse selbst) | wie oben, die Prüfsumme wechselt jeden Tag | Geräte hinter demselben Anschluss landen in einer Lobby |
| Nachrichten für den Verbindungsaufbau (SDP, ICE) | bis der Empfänger sie abholt, höchstens 60 Sekunden | damit zwei Browser zueinander finden |
| Zähler für die Tempo-Bremse (nur als Prüfsumme) | höchstens eine Stunde | Schutz gegen Fluten |

Keine Konten, keine Cookies, keine Tracker, keine fremden Skripte, keine Protokolle. Die Seite lädt nur eigene Dateien.

Zwei Dinge sollte man wissen:

- Für den Verbindungsaufbau fragt der Browser öffentliche STUN-Server (Google und Cloudflare) nach der eigenen Adresse. Die sehen dabei die IP-Adresse, aber nie Inhalte.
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
- **Anderes Netz:** „Raum erstellen“, dann auf dem zweiten Gerät den Code eingeben oder den QR-Code scannen. Einladungslinks haben die Form `https://deine-adresse/?room=123456`.
- **Selbsttest:** `https://deine-adresse/?selftest=1` verbindet zwei Geräte auf einer Seite über die echte Vermittlung, schickt 2 MB Zufallsdaten hin und her und vergleicht die SHA-256-Prüfsumme. Gut, um nach der Installation zu sehen, ob alles läuft.

## Grenzen

- **Der Ordner „Downloads“ selbst** lässt sich in Chrome und Edge nicht als Speicherort wählen, das sperrt der Browser. Ein Unterordner darin (zum Beispiel `Downloads/Drop`) geht. Nach einem Neustart des Browsers fragt er beim nächsten Empfang eventuell einmal nach der Erlaubnis.
- **Es gibt keinen Relay-Server.** In manchen Netzen (manche Mobilfunkanbieter, Firmennetze, Gast-WLANs) lassen sich zwei Geräte nicht direkt verbinden. Drop sagt das dann und bietet „Noch einmal versuchen“ an. Im selben WLAN klappt es praktisch immer.
- **Sehr große Dateien** gehen sicher nur mit Chrome oder Edge am Computer als Empfänger. Am iPhone ist bei einigen hundert MB Schluss, weil Safari die Datei im Arbeitsspeicher sammeln muss.
- **IPv4 und IPv6 gemischt:** Geht ein Gerät per IPv4 ins Netz und das andere per IPv6, finden sie sich nicht von selbst. Dann hilft ein Raum.
- **Die Seite muss offen bleiben**, solange etwas übertragen wird. Am iPhone hält Safari Seiten im Hintergrund an.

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

- **Kein Dauerlauf auf dem Server:** kurze Abfragen statt offener Verbindungen. Schnell (alle 1,5 Sekunden) nur während des Verbindungsaufbaus, danach alle 5 Sekunden, im Hintergrund alle 15.
- **Übertragung:** Pakete zu 16 KB mit Gegendruck (`bufferedamountlow`), dazu Bestätigungen vom Empfänger. So bleibt auch iOS Safari stabil und der Speicher läuft nicht voll.
- **Schutz gegen Fluten:** Tempo-Bremse pro Adresse, Obergrenzen für Geräte pro Lobby und Raum, für wartende Nachrichten und deren Größe. Nachrichten gehen nur an Geräte, die man selbst sieht.

## Aufbau des Codes

| Datei | Inhalt |
|---|---|
| `index.php` | einziger Einstieg, setzt die Version |
| `app/lib.php` | alles auf dem Server: Einstellungen, Datenbank, Schutz, Vermittlung |
| `app/page.php`, `app/en.php` | die Seite, englische Texte des Servers |
| `assets/drop.js` | die App: Engine (Vermittlung, Verbindungen, Übertragung), Oberfläche, Selbsttest |
| `assets/ui.js`, `assets/start.js` | Grundlage der Oberfläche (Bausteine, Dialoge, Aufruf an den Server), Start |
| `assets/qr.js`, `assets/render.js` | QR-Code berechnen und zeichnen, eigene Umsetzung ohne fremde Bibliothek |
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

Drop ist als Werkzeug der [Suchmaschine](https://github.com/burnersen/suchmaschine) entstanden (`!drop`) und läuft hier ohne sie. `assets/drop.js` und `assets/drop.css` sind in beiden Projekten bis auf die Adressen gleich.

## Lizenz

[GNU Affero General Public License v3.0](LICENSE)

---

## English summary

**Drop sends files and text straight from device to device.** Like AirDrop, but in the browser and across all systems. Self-hosted on plain shared hosting with PHP and SQLite.

- **Same Wi-Fi:** open the page on two devices and they see each other. **Other networks:** create a room and join with the six-digit code, the invitation link or the QR code.
- **Privacy:** files and text never pass through the server. They travel encrypted over a direct browser-to-browser connection (WebRTC). The server only brokers the connection setup and keeps everything about it for 60 seconds at most. No accounts, no cookies, no trackers, no third-party scripts. Public STUN servers (Google, Cloudflare) are asked for your address during setup.
- **Nothing arrives unasked:** every file shows up as a request to accept or decline, followed by progress, speed and time left.
- **Install:** download `drop-install.php` from the [latest release](https://github.com/burnersen/drop/releases/latest), upload it, open it in the browser, click install. Needs PHP 8.0+ with pdo_sqlite and HTTPS. To update, run the new installer in the same directory.
- **Self-test:** `?selftest=1` connects two devices on one page through the real signalling and verifies a test file with SHA-256.
- **Limits:** there is no relay server, so some networks (mobile data, company, guest Wi-Fi) cannot connect directly. Very large files need Chrome or Edge on a computer as the receiver.
- **Build:** `php tools/build.php` runs all tests and writes `dist/drop-install.php`. No dependencies.
