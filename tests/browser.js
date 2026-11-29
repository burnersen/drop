/**
 * Drop – im echten Browser prüfen. Braucht Node.js und Playwright mit Chromium und ein laufendes Drop.
 *
 *   php -S 127.0.0.1:8766 -t .                       (in einem zweiten Fenster)
 *   BASE=http://127.0.0.1:8766/ node tests/browser.js
 *   SHOTS=1 OUT=/tmp/drop node tests/browser.js      (mit Bildschirmfotos)
 *
 * 1. Selbsttest der Seite (?selftest=1): zwei Geräte auf einer Seite, echte Vermittlung, 2 MB mit Prüfsumme.
 * 2. Zwei getrennte Browser (Handy 390×844 und Rechner 1920×1080): finden sich ohne Code, Neuladen ohne Doppelgänger, fester Name,
 *    Datei hin, Text zurück, Einfügen, Ablehnen, zweiter Tab.
 * 3. Aufbau der Seite: nichts ragt über den Rand, Knöpfe sind groß genug.
 */
const { chromium } = require('playwright');
const fs = require('fs');
const crypto = require('crypto');
const B = process.env.BASE || 'http://127.0.0.1:8766/';
const OUT = (process.env.OUT || require('os').tmpdir() + '/sm-drop') + '/';
const SHOTS = !!process.env.SHOTS;
fs.mkdirSync(OUT, { recursive: true });
const URL_TOOL = B;
let bad = 0;
const check = (name, ok, detail) => { if (!ok) bad++; console.log((ok ? '  ok   ' : '  FAIL ') + name + (detail ? '  (' + detail + ')' : '')); };

/** ZIP ohne Kompression auspacken: Name → Inhalt. Liest das Verzeichnis am Ende, wie es jedes ZIP-Programm tut. */
function unzipStored(buf) {
  const out = {};
  const end = buf.length - 22;
  if (end < 0 || buf.readUInt32LE(end) !== 0x06054b50) return out;
  const n = buf.readUInt16LE(end + 10);
  let p = buf.readUInt32LE(end + 16);
  for (let i = 0; i < n; i++) {
    if (buf.readUInt32LE(p) !== 0x02014b50 || buf.readUInt16LE(p + 10) !== 0) return {};
    const size = buf.readUInt32LE(p + 24), nl = buf.readUInt16LE(p + 28), off = buf.readUInt32LE(p + 42);
    const name = buf.slice(p + 46, p + 46 + nl).toString('utf8');
    const dataAt = off + 30 + buf.readUInt16LE(off + 26) + buf.readUInt16LE(off + 28);
    const data = buf.slice(dataAt, dataAt + size);
    if (require('zlib').crc32 && require('zlib').crc32(data) !== buf.readUInt32LE(p + 16)) return {};
    out[name] = data;
    p += 46 + nl + buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32);
  }
  return out;
}

/** Läuft im Browser: Dateien im Test-Ordner mit SHA-256 */
async function readDir() {
  const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('Drop-Test', { create: true });
  const out = {};
  for await (const [name, h] of dir.entries()) {
    const sum = await crypto.subtle.digest('SHA-256', await (await h.getFile()).arrayBuffer());
    out[name] = Array.from(new Uint8Array(sum)).map(b => b.toString(16).padStart(2, '0')).join('');
  }
  return out;
}

async function layout(pg, name) {
  const r = await pg.evaluate(() => {
    const W = innerWidth, out = { wide: [], small: [] };
    if (document.documentElement.scrollWidth > W + 1) out.wide.push('Seite ' + document.documentElement.scrollWidth);
    document.querySelectorAll('body *').forEach(e => {
      const b = e.getBoundingClientRect();
      if (!b.width || !b.height) return;
      if (b.right > W + 1) out.wide.push(e.className || e.tagName);
      if (e.matches('button, a, input') && (b.height < 32 || b.width < 32)) out.small.push((e.textContent || e.className).trim().slice(0, 20) + ' ' + Math.round(b.width) + 'x' + Math.round(b.height));
    });
    return out;
  });
  check(name + ': nichts ragt über den Rand', !r.wide.length, r.wide.slice(0, 3).join(', '));
  check(name + ': Knöpfe groß genug zum Treffen', !r.small.length, r.small.slice(0, 3).join(', '));
  if (SHOTS) await pg.screenshot({ path: OUT + name + '.png', fullPage: true });
}

(async () => {
  const br = await chromium.launch();
  const watch = (pg, errs) => {
    pg.on('pageerror', e => errs.push('JS: ' + e.message));
    pg.on('console', m => { if (m.type() === 'error' && !/favicon|net::ERR/.test(m.text())) errs.push('console: ' + m.text().slice(0, 200)); });
  };

  console.log('1. Selbsttest');
  {
    const ctx = await br.newContext({ viewport: { width: 1280, height: 900 } });
    const pg = await ctx.newPage();
    const errs = [];
    watch(pg, errs);
    await pg.goto(URL_TOOL + '?selftest=1');
    await pg.waitForSelector('[data-selftest="ok"], [data-selftest="fail"]', { timeout: 120000 });
    const res = JSON.parse(await pg.textContent('[data-selftest-result]'));
    for (const s of res.steps) check(s.name, s.ok, s.detail);
    check('Selbsttest bestanden', res.ok, res.error || (res.connectMs + ' ms bis zur Verbindung, ' + res.mbPerSec + ' MB/s, ' + res.polls + ' Aufrufe'));
    check('Selbsttest: keine Fehler in der Konsole', !errs.length, errs.slice(0, 2).join(' | '));
    if (SHOTS) await pg.screenshot({ path: OUT + 'selbsttest.png', fullPage: true });
    await pg.goto('about:blank');
    await ctx.close();
  }

  console.log('2. Zwei Browser: Handy und Rechner');
  const phone = await br.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1' });
  const desk = await br.newContext({ viewport: { width: 1920, height: 1080 }, acceptDownloads: true });
  await desk.grantPermissions(['clipboard-read', 'clipboard-write']);
  // Das Handy steht für Browser ohne Ordnerzugriff (Safari, Firefox). Am Rechner ersetzt ein Ordner im privaten Speicher des Browsers
  // die Ordnerwahl, die sich im Test nicht bedienen lässt. Es sind echte Ordner-Handles, nur ohne Dialog.
  await phone.addInitScript(() => { delete window.showDirectoryPicker; });
  await desk.addInitScript(() => {
    window.__picks = 0;
    window.showDirectoryPicker = async () => { window.__picks++; return (await navigator.storage.getDirectory()).getDirectoryHandle('Drop-Test', { create: true }); };
  });
  const P = await phone.newPage(), D = await desk.newPage();
  const errs = [];
  watch(P, errs);
  watch(D, errs);
  await D.goto(URL_TOOL);
  await D.waitForSelector('.drop-empty, .drop-peer');
  await layout(D, 'rechner-leer');
  await P.goto(URL_TOOL);
  await P.waitForSelector('.drop-peer.is-open', { timeout: 40000 });
  await D.waitForSelector('.drop-peer.is-open', { timeout: 40000 });
  check('Handy und Rechner finden sich von selbst (selbe Adresse)', true);
  check('Kachel am Rechner: Gerätename', /iPhone \/ Safari/.test(await D.textContent('.drop-peer.is-open')), (await D.textContent('.drop-peer.is-open')).slice(0, 60));
  check('Reiner WLAN-Fokus: kein Raum, kein Code, kein QR-Code auf der Seite', (await D.$('.drop-room, .drop-code, .drop-qr')) === null && !/Raum|QR/.test(await D.textContent('.dropapp')) && /im selben WLAN/.test(await D.textContent('.drop-status')));
  check('Kachel am Handy: Rechner erkannt', /PC \/ Chrome|Mac \/ Chrome/.test(await P.textContent('.drop-peer.is-open')), (await P.textContent('.drop-peer.is-open')).slice(0, 60));
  await layout(P, 'handy-geraet');
  await layout(D, 'rechner-geraet');

  // Neu laden (am Handy passiert das ständig): Das Gerät behält seine Kennung, es bleibt kein Doppelgänger zurück
  const nameP = await P.textContent('.drop-me__name');
  check('Erster Besuch: zufälliger Name mit Stift zum Ändern', /^\S+ \S+$/.test(nameP) && (await P.$('.drop-me .ibtn')) !== null, nameP);
  const tiles = pg => pg.evaluate(() => document.querySelectorAll('.drop-peer').length);
  let most = 1;
  const t0 = Date.now();
  for (let i = 0; i < 3; i++) {
    await P.reload();
    // Solange das Handy neu lädt, darf am Rechner nie mehr als eine Kachel stehen
    for (let k = 0; k < 12; k++) { most = Math.max(most, await tiles(D)); await D.waitForTimeout(50); }
  }
  await P.waitForSelector('.drop-peer.is-open', { timeout: 40000 });
  await D.waitForSelector('.drop-peer.is-open', { timeout: 40000 });
  const back = Date.now() - t0;
  for (let k = 0; k < 20; k++) { most = Math.max(most, await tiles(D)); await D.waitForTimeout(100); }
  check('Dreimal neu laden: Rechner sieht das Handy nie doppelt', most === 1 && (await tiles(D)) === 1, 'höchstens ' + most + ' Kacheln, wieder verbunden nach ' + back + ' ms');
  check('Dreimal neu laden: Handy sieht sich nicht selbst, Name bleibt', (await tiles(P)) === 1 && (await P.textContent('.drop-me__name')) === nameP);

  // Fester Gerätename: einmal ändern, bleibt nach dem Neuladen und steht sofort beim anderen Gerät
  await P.click('.drop-me .ibtn');
  await P.fill('.dialog input', 'Handy von Anna');
  await P.click('.dialog .btn-primary');
  await D.waitForFunction(() => /Handy von Anna/.test((document.querySelector('.drop-peer') || {}).textContent || ''), null, { timeout: 15000 });
  check('Name ändern: steht sofort am Rechner', true);
  await P.reload();
  await P.waitForSelector('.drop-peer.is-open', { timeout: 40000 });
  await D.waitForSelector('.drop-peer.is-open', { timeout: 40000 });
  check('Name bleibt nach dem Neuladen gespeichert', (await P.textContent('.drop-me__name')) === 'Handy von Anna' && /Handy von Anna/.test(await D.textContent('.drop-peer')) && (await tiles(D)) === 1);
  await layout(P, 'handy-name');

  // Datei vom Rechner zum Handy: 5 MB, am Handy annehmen
  const data = crypto.randomBytes(5 * 1024 * 1024);
  const sum = crypto.createHash('sha256').update(data).digest('hex');
  fs.writeFileSync(OUT + 'video.mp4', data);
  let [chooser] = await Promise.all([D.waitForEvent('filechooser'), D.click('.drop-peer__act .btn-primary')]);
  await chooser.setFiles(OUT + 'video.mp4');
  await P.waitForSelector('.drop-item.is-ask');
  const ask = await P.textContent('.drop-item.is-ask');
  check('Handy: Anfrage mit Name und Größe, nichts wird ungefragt geladen', /möchte video\.mp4 \(5 MB\) senden/.test(ask) && /Annehmen/.test(ask) && /Ablehnen/.test(ask), ask.slice(0, 70));
  check('Rechner: wartet auf Bestätigung', /Wartet auf Bestätigung/.test(await D.textContent('.drop-item')));
  check('Handy: Anfrage sagt, wohin gespeichert wird', /Wird in den Downloads gespeichert/.test(ask));
  await layout(P, 'handy-anfrage');
  const dl1 = P.waitForEvent('download');
  await P.click('.drop-ask .btn-primary');
  await P.waitForSelector('.drop-item.is-done', { timeout: 60000 });
  await D.waitForSelector('.drop-item.is-done', { timeout: 60000 });
  const dl = await dl1;
  const got = await P.textContent('.drop-item.is-done');
  check('Handy: Datei wird ohne weiteren Klick gespeichert, kein Knopf pro Datei', dl.suggestedFilename() === 'video.mp4' && /Download gestartet: video\.mp4/.test(got) && (await P.$('.drop-file')) === null, got.slice(0, 90));
  const file = OUT + 'empfangen.bin';
  await dl.saveAs(file);
  check('Handy: gespeicherte Datei hat dieselbe SHA-256-Prüfsumme', crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex') === sum, sum.slice(0, 16) + '…');
  await layout(P, 'handy-empfangen');
  await layout(D, 'rechner-gesendet');

  // Fortschritt: größere Datei, währenddessen Balken, Tempo und Restzeit ablesen
  fs.writeFileSync(OUT + 'gross.bin', crypto.randomBytes(120 * 1024 * 1024));
  [chooser] = await Promise.all([D.waitForEvent('filechooser'), D.click('.drop-peer__act .btn-primary')]);
  await chooser.setFiles(OUT + 'gross.bin');
  await P.click('.drop-ask .btn-primary');
  let info = '';
  for (let i = 0; i < 100 && !/\/s/.test(info); i++) { await P.waitForTimeout(100); info = await P.evaluate(() => { const e = document.querySelector('.drop-info'); return e ? e.textContent : ''; }); }
  check('Handy: Fortschritt mit Tempo und Restzeit', /%/.test(info) && /\/s/.test(info) && /noch \d/.test(info), info);
  if (SHOTS) { await P.screenshot({ path: OUT + 'handy-fortschritt.png' }); await D.screenshot({ path: OUT + 'rechner-fortschritt.png' }); }
  await P.waitForFunction(() => document.querySelectorAll('.drop-item.is-done').length === 2, null, { timeout: 120000 });
  const mem = await D.evaluate(() => document.querySelectorAll('.drop-item.is-done').length);
  check('120 MB übertragen, beide Seiten fertig', mem === 2);
  await P.waitForEvent('download', { timeout: 5000 }).catch(() => null);

  // Mehrere Dateien zum Handy (kann nicht in Ordner schreiben, wie Safari und Firefox): ein ZIP, ein Download
  const multi = { 'Foto 1.jpg': crypto.randomBytes(800000), 'Foto 2.jpg': crypto.randomBytes(1200000), 'Notiz äöü.txt': Buffer.from('Grüße'), 'leer.bin': Buffer.alloc(0) };
  fs.writeFileSync(OUT + 'Foto 1.jpg', multi['Foto 1.jpg']);
  const asFiles = Object.entries(multi).map(([name, buffer]) => ({ name, mimeType: 'application/octet-stream', buffer }));   // direkt aus dem Speicher, damit Umlaute im Namen sicher ankommen
  [chooser] = await Promise.all([D.waitForEvent('filechooser'), D.click('.drop-peer__act .btn-primary')]);
  await chooser.setFiles(asFiles);
  await P.waitForSelector('.drop-item.is-ask');
  check('Handy: eine Anfrage für alle vier Dateien, Hinweis auf das ZIP', /möchte 4 Dateien/.test(await P.textContent('.drop-item.is-ask')) && /als ein ZIP/.test(await P.textContent('.drop-item.is-ask')));
  const dlZip = P.waitForEvent('download');
  await P.click('.drop-ask .btn-primary');
  const zd = await dlZip;
  await zd.saveAs(OUT + 'mehrere.zip');
  const zip = unzipStored(fs.readFileSync(OUT + 'mehrere.zip'));
  check('Handy: genau ein Download, ein ZIP mit allen vier Dateien', /^Drop-.*\.zip$/.test(zd.suggestedFilename()) && Object.keys(zip).sort().join('|') === Object.keys(multi).sort().join('|'), zd.suggestedFilename() + ': ' + Object.keys(zip).join(', '));
  check('Handy: Inhalt jeder Datei im ZIP stimmt (auch Umlaute im Namen und leere Datei)', Object.keys(multi).every(n => zip[n] && zip[n].equals(multi[n])));
  await layout(P, 'handy-mehrere');

  // Mehrere Dateien zum Rechner (Chrome/Edge): einzeln in den gewählten Ordner, ohne ZIP. Der Ordner wird einmal gewählt und gemerkt.
  [chooser] = await Promise.all([P.waitForEvent('filechooser'), P.click('.drop-peer__act .btn-primary')]);
  await chooser.setFiles(asFiles);
  await D.waitForSelector('.drop-item.is-ask');
  check('Rechner: Anfrage kündigt die Frage nach dem Ordner an', /fragt gleich einmal/.test(await D.textContent('.drop-item.is-ask')));
  await D.click('.drop-ask .btn-primary');
  await D.waitForSelector('.drop-item.is-done.is-in', { timeout: 60000 });
  const inDir = await D.evaluate(readDir);
  check('Rechner: alle vier Dateien einzeln im Ordner, Inhalt stimmt', Object.keys(multi).every(n => inDir[n] === crypto.createHash('sha256').update(multi[n]).digest('hex')), Object.keys(inDir).join(', '));
  check('Rechner: Karte nennt den Ordner, Speicherort steht in der Seitenspalte', /Gespeichert im Ordner „Drop-Test“/.test(await D.textContent('.drop-item.is-done.is-in')) && /Drop-Test/.test(await D.textContent('.drop-save')));
  [chooser] = await Promise.all([P.waitForEvent('filechooser'), P.click('.drop-peer__act .btn-primary')]);
  await chooser.setFiles([OUT + 'Foto 1.jpg']);
  await D.waitForSelector('.drop-item.is-ask');
  check('Rechner: zweite Übertragung nennt den gemerkten Ordner', /Wird im Ordner „Drop-Test“ gespeichert/.test(await D.textContent('.drop-item.is-ask')));
  await D.click('.drop-ask .btn-primary');
  await D.waitForFunction(() => document.querySelectorAll('.drop-item.is-done.is-in').length === 2, null, { timeout: 60000 });
  const inDir2 = await D.evaluate(readDir);
  check('Rechner: gleicher Name überschreibt nichts, die neue Datei bekommt eine Nummer', Object.keys(inDir2).includes('Foto 1 (1).jpg') && inDir2['Foto 1.jpg'] === inDir['Foto 1.jpg'], Object.keys(inDir2).join(', '));
  check('Rechner: Ordnerwahl kam genau einmal', (await D.evaluate(() => window.__picks)) === 1);
  await layout(D, 'rechner-mehrere');

  // Ablehnen
  [chooser] = await Promise.all([D.waitForEvent('filechooser'), D.click('.drop-peer__act .btn-primary')]);
  await chooser.setFiles(OUT + 'video.mp4');
  await P.click('.drop-ask .btn-second');
  await D.waitForSelector('.drop-item.is-declined');
  check('Ablehnen kommt beim Sender an', /hat abgelehnt/.test(await D.textContent('.drop-item.is-declined')));

  // Text vom Handy zum Rechner, dort kopieren
  await P.click('.drop-peer__act .btn-second');
  await P.fill('.drop-ta', 'https://example.org/weg?x=1');
  await P.click('.dialog .btn-primary');
  await D.waitForSelector('.drop-item.is-new .drop-text');
  check('Rechner: Text angekommen', (await D.textContent('.drop-item.is-new .drop-text')) === 'https://example.org/weg?x=1');
  await D.click('.drop-item.is-new .btn-primary');
  check('Rechner: ein Klick kopiert in die Zwischenablage', (await D.evaluate(() => navigator.clipboard.readText())) === 'https://example.org/weg?x=1');
  await layout(D, 'rechner-text');

  // Einfügen am Rechner (Strg+V außerhalb eines Eingabefelds): Text aus der Zwischenablage geht direkt ans Handy
  await D.evaluate(() => navigator.clipboard.writeText('Aus der Zwischenablage'));
  await D.click('.drop-sec h2');
  await D.keyboard.press('Control+V');
  await P.waitForFunction(() => Array.from(document.querySelectorAll('.drop-text')).some(e => e.textContent === 'Aus der Zwischenablage'), null, { timeout: 15000 });
  check('Einfügen am Rechner schickt den Text ans Handy', true);

  // Display-Sperre am Handy: Seite verschwindet im Hintergrund und kommt zurück, die Verbindung wird geprüft und steht
  await P.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); document.dispatchEvent(new Event('visibilitychange')); });
  await P.waitForTimeout(500);
  await P.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => false }); document.dispatchEvent(new Event('visibilitychange')); });
  await P.waitForTimeout(1500);
  check('Zurück aus dem Hintergrund: Verbindung geprüft, steht weiter', (await P.$('.drop-peer.is-open')) !== null && (await D.$('.drop-peer.is-open')) !== null);

  // Zweiter Tab im selben Browser: ein Browser ist ein Gerät. Der neue Tab übernimmt, der alte tritt zurück, am Handy bleibt genau eine Kachel.
  const D2 = await desk.newPage();
  watch(D2, errs);
  await D2.goto(URL_TOOL);
  await D.waitForSelector('.drop-other', { timeout: 15000 });
  await D2.waitForSelector('.drop-peer.is-open', { timeout: 40000 });
  await P.waitForSelector('.drop-peer.is-open', { timeout: 40000 });
  await P.waitForTimeout(1000);
  check('Zweiter Tab: der neue übernimmt, der alte zeigt „Hier weitermachen“', /anderen Tab/.test(await D.textContent('.drop-other')) && (await D2.$('.drop-other')) === null);
  check('Zweiter Tab: am Handy bleibt genau ein Rechner', (await tiles(P)) === 1, (await tiles(P)) + ' Kacheln');
  await layout(D, 'rechner-anderer-tab');
  await D.click('.drop-other .btn-primary');
  await D2.waitForSelector('.drop-other', { timeout: 15000 });
  await D.waitForSelector('.drop-peer.is-open', { timeout: 40000 });
  await P.waitForSelector('.drop-peer.is-open', { timeout: 40000 });
  check('„Hier weitermachen“ holt die Verbindung zurück in den alten Tab', (await tiles(P)) === 1 && (await tiles(D)) === 1);
  await D2.close();
  if (SHOTS) { await D.screenshot({ path: OUT + 'rechner-1920.png' }); await P.screenshot({ path: OUT + 'handy-390.png' }); }

  // Dunkles Design
  await D.emulateMedia({ colorScheme: 'dark' });
  await P.emulateMedia({ colorScheme: 'dark' });
  if (SHOTS) { await D.screenshot({ path: OUT + 'rechner-1920-dunkel.png' }); await P.screenshot({ path: OUT + 'handy-390-dunkel.png' }); }

  // Vermittlung ruht: Aufrufe in 6 Sekunden zählen
  await D.waitForSelector('.drop-peer.is-open', { timeout: 40000 });
  await D.waitForTimeout(3000);
  let polls = 0;
  D.on('request', r => { if (/api=poll/.test(r.url())) polls++; });
  await D.waitForTimeout(6000);
  check('Verbunden: höchstens ein Lebenszeichen alle 5 Sekunden', polls <= 2, polls + ' Aufrufe in 6 Sekunden');
  check('Keine Fehler in der Konsole', !errs.length, errs.slice(0, 3).join(' | '));
  await Promise.all([P.goto('about:blank'), D.goto('about:blank')]);   // abmelden, damit keine Karteileichen in der Lobby bleiben
  await br.close();
  console.log(bad ? bad + ' Fehler' : 'Alles in Ordnung');
  process.exit(bad ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
