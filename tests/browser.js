/**
 * Drop – im echten Browser prüfen. Braucht Node.js und Playwright mit Chromium und ein laufendes Drop.
 *
 *   php -S 127.0.0.1:8766 -t .                       (in einem zweiten Fenster)
 *   BASE=http://127.0.0.1:8766/ node tests/browser.js
 *   SHOTS=1 OUT=/tmp/drop node tests/browser.js      (mit Bildschirmfotos)
 *
 * 1. Selbsttest der Seite (?selftest=1): zwei Geräte auf einer Seite, echte Vermittlung, 2 MB mit Prüfsumme.
 * 2. Zwei getrennte Browser (Handy 390×844 und Rechner 1920×1080): finden sich, Neuladen ohne Doppelgänger, Datei hin, Text zurück, Ablehnen, Raum mit QR-Code.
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
  check('Kachel am Rechner: Gerätename und „Im selben WLAN“', /iPhone \/ Safari/.test(await D.textContent('.drop-peer.is-open')) && /Im selben WLAN/.test(await D.textContent('.drop-peer.is-open .badge')), (await D.textContent('.drop-peer.is-open')).slice(0, 60));
  check('Kachel am Handy: Rechner erkannt', /PC \/ Chrome|Mac \/ Chrome/.test(await P.textContent('.drop-peer.is-open')), (await P.textContent('.drop-peer.is-open')).slice(0, 60));
  await layout(P, 'handy-geraet');
  await layout(D, 'rechner-geraet');

  // Neu laden (am Handy passiert das ständig): Das Gerät behält seine Kennung, es bleibt kein Doppelgänger zurück
  const nameP = await P.textContent('.drop-me__name');
  check('Ohne Konto: zufälliger Name, nicht änderbar', /^\S+ \S+$/.test(nameP) && (await P.$('.drop-me button')) === null, nameP);
  await P.reload();
  await P.waitForSelector('.drop-peer.is-open', { timeout: 40000 });
  await P.reload();
  await P.waitForSelector('.drop-peer.is-open', { timeout: 40000 });
  await D.waitForSelector('.drop-peer.is-open', { timeout: 40000 });
  await D.waitForTimeout(1500);
  check('Nach zweimal Neuladen: Rechner sieht das Handy genau einmal', (await D.$$('.drop-peer')).length === 1, (await D.$$('.drop-peer')).length + ' Kacheln');
  check('Nach zweimal Neuladen: Handy sieht sich nicht selbst, Name bleibt', (await P.$$('.drop-peer')).length === 1 && (await P.textContent('.drop-me__name')) === nameP, (await P.$$('.drop-peer')).length + ' Kacheln');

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
  await layout(P, 'handy-anfrage');
  await P.click('.drop-ask .btn-primary');
  await P.waitForSelector('.drop-item.is-done', { timeout: 60000 });
  await D.waitForSelector('.drop-item.is-done', { timeout: 60000 });
  const got = await P.evaluate(async () => {
    const [t] = [...document.querySelectorAll('.drop-item.is-done')];
    return t.textContent;
  });
  check('Handy: Datei empfangen, Knopf „Speichern“', /video\.mp4/.test(got) && /Speichern/.test(got), got.slice(0, 80));
  const [dl] = await Promise.all([P.waitForEvent('download'), P.click('.drop-file .btn-primary')]);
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

  // Raum mit Code und QR-Code
  await D.click('.drop-room .btn-primary');
  await D.waitForSelector('.drop-code');
  const code = (await D.textContent('.drop-code')).replace(/\D/g, '');
  check('Raum: sechs Ziffern, QR-Code gezeichnet, Adresse trägt den Raum', /^\d{6}$/.test(code) && (await D.$('.drop-qr svg')) !== null && D.url().includes('?room=' + code), code);
  await layout(D, 'rechner-raum');
  if (SHOTS) await D.screenshot({ path: OUT + 'rechner-1920.png' });
  await P.goto(URL_TOOL + '?room=' + code);
  await P.waitForSelector('.drop-peer.is-open', { timeout: 40000 });
  check('Handy: Einladungslink führt in den Raum', (await P.textContent('.drop-code')).replace(/\D/g, '') === code);
  await layout(P, 'handy-raum');
  if (SHOTS) await P.screenshot({ path: OUT + 'handy-390.png' });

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
