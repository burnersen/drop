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

## Datenschutz in Kürze

Dateien und Texte laufen **nie** über den Server, sondern verschlüsselt direkt von Browser zu Browser (WebRTC). Der Server vermittelt nur den Verbindungsaufbau und vergisst alles dazu nach höchstens 60 Sekunden. Keine Konten, keine Cookies, keine Tracker. Was genau der Server sieht: [Anleitung](ANLEITUNG.md#datenschutz-was-der-server-sieht).

## 📖 Mehr

**[Ausführliche Anleitung](ANLEITUNG.md):** Datenschutz im Detail, wie es funktioniert, Aufbau des Codes, selbst bauen und prüfen, Herkunft.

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
- **Build:** `php tools/build.php` runs all tests and writes `dist/drop-install.php`. No dependencies. Details (German): [ANLEITUNG.md](ANLEITUNG.md).
