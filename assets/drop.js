/* Drop – Dateien und Texte direkt von Browser zu Browser (WebRTC, RTCDataChannel).
   Der eigene Server vermittelt nur den Verbindungsaufbau (app/lib.php: poll, leave). Dateien und Texte sieht er nie.
   Dieselbe Datei läuft als Werkzeug in der „Suchmaschine“ (github.com/burnersen/suchmaschine). Bis auf diese drei Zeilen ist sie dort gleich.

   Aufbau der Datei:
     1. Helfer (Größen, Gerätename, Speicherort)
     2. Engine: Vermittlung, Verbindungen, Übertragung. Kennt keine Oberfläche, meldet sich über opts.on(art, daten).
     3. Oberfläche (CF.views.drop, gestartet von start.js)
     4. Selbsttest (?selftest=1): zwei Engines auf einer Seite, echte Vermittlung, Testdatei mit Prüfsumme

   Protokoll im Datenkanal (geordnet, zuverlässig): Texte sind JSON-Steuernachrichten, Binärpakete sind Dateiinhalt.
     hi {name, dev} · text {id, text} · offer {id, files: [{name, size, type}]} · accept/decline/cancel {id}
     file {id, i} → Binärpakete zu je höchstens 16 KB → eof {id, i} · done {id} · ack {id, n} · fin {id}
     ping {k} → pong {k}: lebt der Kanal noch? · bye: die Seite wird gerade geschlossen oder neu geladen
     part {k, i, n, d}: Stück einer Steuernachricht, die für ein Paket zu lang wäre */
(function () {
'use strict';
const CF = window.CF;
const { el, fill, btn, ibtn, T, input, msg } = CF;

/* ---------- 1. Helfer ---------- */

const CHUNK = 16384;              // 16 KB pro Paket. iOS Safari bricht den Kanal bei großen Paketen ab.
const BLOCK = CHUNK * 64;         // so viel wird auf einmal aus der Datei gelesen (1 MB)
const BUF_LOW = 256 * 1024;       // unter dieser Füllung meldet der Kanal „bufferedamountlow“
const BUF_HIGH = 1024 * 1024;     // über dieser Füllung wartet der Sender
const WINDOW = 16 * 1024 * 1024;  // höchstens so viel unbestätigt unterwegs (der Empfänger schreibt vielleicht langsamer, als das Netz liefert)
const ACK_EVERY = 256 * 1024;
const CTL_MAX = 4000;             // Zeichen pro Steuernachricht, längere werden gestückelt (4000 Zeichen sind höchstens 12 KB)
const TEXT_MAX = 200000;
const FILES_MAX = 500;
// Im selben WLAN finden sich die Geräte über ihre lokalen Adressen, ganz ohne fremde Server. Nur wenn das nach LOCAL_FIRST Millisekunden
// nicht geklappt hat, hilft STUN als Rückfallnetz (verrät dem Browser seine öffentliche Adresse, Daten laufen darüber nie).
const STUN = [{ urls: 'stun:stun.l.google.com:19302' }, { urls: 'stun:stun.cloudflare.com:3478' }];
const LOCAL_FIRST = 4000;
const PING_TIMEOUT = 4000;          // so lange darf die Antwort auf „lebst du noch?“ dauern
const POLL_FAST = 1500, POLL_ALONE = 2000, POLL_IDLE = 5000, POLL_HIDDEN = 15000;   // ALONE: noch niemand da, ein neues Gerät soll sofort auftauchen
const CONNECT_TIMEOUT = 40000;      // ein Gerät im Hintergrund meldet sich nur alle 15 Sekunden
const FAST_FOR = 8000;              // so lange nach dem letzten Zeichen der Gegenseite wird schnell nachgefragt

/** Kann der Browser direkt in einen Ordner schreiben? (Chrome und Edge, nicht Safari und Firefox) */
const canDisk = () => typeof window.showDirectoryPicker === 'function';

function fmtSize(n) {
    const u = ['B', 'KB', 'MB', 'GB', 'TB'];
    let i = 0;
    while (n >= 1000 && i < u.length - 1) { n /= 1024; i++; }
    return n.toLocaleString(CF.locale(), { maximumFractionDigits: i === 0 || n >= 100 ? 0 : 1 }) + ' ' + u[i];
}
function fmtLeft(sec) {
    sec = Math.max(0, Math.round(sec));
    const h = Math.floor(sec / 3600), m = Math.floor(sec % 3600 / 60), s = sec % 60;
    return (h ? h + ':' + String(m).padStart(2, '0') : String(m)) + ':' + String(s).padStart(2, '0');
}
/** Geheimes Token eines Geräts: 32 Hex-Zeichen aus dem Zufallsgenerator des Browsers. Der Server rechnet daraus die Kennung aus. */
function newToken() {
    const b = new Uint8Array(16);
    crypto.getRandomValues(b);
    return Array.from(b).map(x => x.toString(16).padStart(2, '0')).join('');
}
/** Dateiname aus fremder Hand: keine Steuerzeichen, keine Pfade */
function cleanName(s, max) {
    return cleanLabel(s, max || 200).replace(/[\\/]+/g, '_');
}
/** Name eines Geräts aus fremder Hand */
function cleanLabel(s, max) {
    return String(s == null ? '' : s).replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, max || 40);
}

/** „iPhone / Safari“, „Windows PC / Chrome“ … aus der Kennung des Browsers */
function detectDev() {
    const ua = navigator.userAgent || '';
    const os = /iPhone|iPod/.test(ua) ? 'iPhone'
        : /iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1) ? 'iPad'
        : /Android/.test(ua) ? (/Mobile/.test(ua) ? 'Android' : 'Android-Tablet')
        : /Windows/.test(ua) ? 'Windows PC'
        : /CrOS/.test(ua) ? 'Chromebook'
        : /Macintosh|Mac OS X/.test(ua) ? 'Mac'
        : /Linux/.test(ua) ? 'Linux PC' : 'PC';
    const br = /Edg(e|A|iOS)?\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Firefox|FxiOS/.test(ua) ? 'Firefox'
        : /CriOS|Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
    return os + ' / ' + br;
}
const isPhone = dev => /^(iPhone|Android \/|Android$)/.test(dev || '');
const isTablet = dev => /^(iPad|Android-Tablet)/.test(dev || '');

/** Spitzname zum Start, damit zwei gleiche Geräte auseinanderzuhalten sind (lässt sich ändern) */
function randomNick() {
    const de = CF.lang !== 'en';
    const a = de ? ['Blauer', 'Roter', 'Grüner', 'Gelber', 'Flinker', 'Stiller', 'Kluger', 'Mutiger', 'Wilder', 'Sanfter']
        : ['Blue', 'Red', 'Green', 'Yellow', 'Swift', 'Quiet', 'Clever', 'Brave', 'Wild', 'Gentle'];
    const b = de ? ['Fuchs', 'Dachs', 'Otter', 'Igel', 'Falke', 'Luchs', 'Biber', 'Rabe', 'Wolf', 'Hase', 'Specht', 'Marder']
        : ['Fox', 'Badger', 'Otter', 'Hedgehog', 'Falcon', 'Lynx', 'Beaver', 'Raven', 'Wolf', 'Hare', 'Woodpecker', 'Marten'];
    const r = n => Math.floor(Math.random() * n);
    return a[r(a.length)] + ' ' + b[r(b.length)];
}

/* ---------- Ziele für empfangene Dateien ---------- */

/** Im Arbeitsspeicher sammeln. Kleine Stücke werden laufend zu größeren zusammengefasst, das schont den Speicher. */
function memorySink(type) {
    let parts = [], small = [], n = 0;
    return {
        write(buf) {
            small.push(buf);
            n += buf.byteLength;
            if (n >= 8 * 1024 * 1024) { parts.push(new Blob(small)); small = []; n = 0; }
            return null;
        },
        close() {
            if (small.length) parts.push(new Blob(small));
            const blob = new Blob(parts, { type: type || 'application/octet-stream' });
            parts = small = [];
            return Promise.resolve({ blob });
        },
        abort() { parts = small = []; },
    };
}

/** Direkt in eine Datei schreiben (Chrome und Edge am Computer). getHandle liefert das FileSystemFileHandle. */
function diskSink(getHandle) {
    let w = null, buf = [], n = 0, dead = false;
    let p = Promise.resolve().then(getHandle).then(h => h.createWritable()).then(x => { w = x; });
    const flush = () => {
        if (!buf.length) return;
        const b = new Blob(buf);
        buf = [];
        n = 0;
        p = p.then(() => (dead ? null : w.write(b)));
    };
    return {
        write(data) {
            buf.push(data);
            n += data.byteLength;
            if (n >= BLOCK) flush();
            return p;
        },
        close() {
            flush();
            p = p.then(() => w.close());
            return p.then(() => ({ saved: true }));
        },
        abort() {
            dead = true;
            buf = [];
            p = p.then(() => w && w.abort()).catch(() => { /* egal */ });
        },
    };
}

/** Freier Name in einem Ordner: vorhandene Dateien werden nie überschrieben */
async function freeHandle(dir, name) {
    const dot = name.lastIndexOf('.');
    const base = dot > 0 ? name.slice(0, dot) : name, ext = dot > 0 ? name.slice(dot) : '';
    for (let i = 0; i < 500; i++) {
        const cand = i ? base + ' (' + i + ')' + ext : name;
        try { await dir.getFileHandle(cand); } catch (e) {
            if (e && e.name === 'NotFoundError') return dir.getFileHandle(cand, { create: true });
            throw e;
        }
    }
    throw new Error('name');
}

/* ---------- Mehrere Dateien als ein ZIP (für Browser, die nicht in einen Ordner schreiben können) ---------- */

const CRC_TABLE = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
        let c = n;
        for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
        t[n] = c >>> 0;
    }
    return t;
})();
/** Prüfsumme CRC-32 fortschreiben. Anfang: 0xFFFFFFFF, am Ende (c ^ 0xFFFFFFFF) >>> 0. */
function crcUpdate(c, u8) {
    for (let i = 0; i < u8.length; i++) c = CRC_TABLE[(c ^ u8[i]) & 255] ^ (c >>> 8);
    return c;
}
const ZIP_MAX = 0xFFFFFFFF;   // darüber bräuchte es ZIP64, so große Mengen passen ohnehin nicht in den Arbeitsspeicher

/**
 * ZIP ohne Kompression aus fertigen Stücken: entries = [{ name, blob, size, crc }]. Die Inhalte werden nicht kopiert,
 * das Archiv verweist nur auf die vorhandenen Stücke. Doppelte Namen bekommen eine Nummer.
 */
function makeZip(entries, when) {
    const enc = new TextEncoder();
    const d = when || new Date();
    const time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
    const date = (Math.max(0, d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
    const parts = [], central = [], used = new Set();
    let off = 0;
    for (const e of entries) {
        let name = e.name;
        const dot = name.lastIndexOf('.');
        for (let i = 1; used.has(name.toLowerCase()); i++) name = dot > 0 ? e.name.slice(0, dot) + ' (' + i + ')' + e.name.slice(dot) : e.name + ' (' + i + ')';
        used.add(name.toLowerCase());
        const nb = enc.encode(name);
        const lh = new DataView(new ArrayBuffer(30));
        lh.setUint32(0, 0x04034b50, true);
        lh.setUint16(4, 20, true);
        lh.setUint16(6, 0x0800, true);   // Namen in UTF-8
        lh.setUint16(8, 0, true);        // gespeichert, nicht komprimiert
        lh.setUint16(10, time, true);
        lh.setUint16(12, date, true);
        lh.setUint32(14, e.crc, true);
        lh.setUint32(18, e.size, true);
        lh.setUint32(22, e.size, true);
        lh.setUint16(26, nb.length, true);
        parts.push(lh.buffer, nb, e.blob);
        const ch = new DataView(new ArrayBuffer(46));
        ch.setUint32(0, 0x02014b50, true);
        ch.setUint16(4, 20, true);
        ch.setUint16(6, 20, true);
        ch.setUint16(8, 0x0800, true);
        ch.setUint16(10, 0, true);
        ch.setUint16(12, time, true);
        ch.setUint16(14, date, true);
        ch.setUint32(16, e.crc, true);
        ch.setUint32(20, e.size, true);
        ch.setUint32(24, e.size, true);
        ch.setUint16(28, nb.length, true);
        ch.setUint32(42, off, true);
        central.push(ch.buffer, nb);
        off += 30 + nb.length + e.size;
    }
    const cdSize = central.reduce((a, x) => a + x.byteLength, 0);
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true);
    end.setUint16(8, entries.length, true);
    end.setUint16(10, entries.length, true);
    end.setUint32(12, cdSize, true);
    end.setUint32(16, off, true);
    return new Blob([...parts, ...central, end.buffer], { type: 'application/zip' });
}
/** Passt die Übertragung in ein einfaches ZIP? */
function zipFits(files) {
    const total = files.reduce((a, f) => a + f.size + 76 + 2 * 3 * f.name.length, 22);
    return files.length < 65535 && total < ZIP_MAX;
}
function zipName(d) {
    const z = n => String(n).padStart(2, '0');
    return 'Drop-' + d.getFullYear() + '-' + z(d.getMonth() + 1) + '-' + z(d.getDate()) + '-' + z(d.getHours()) + z(d.getMinutes()) + z(d.getSeconds()) + '.zip';
}

/* ---------- Gemerkter Ordner zum Speichern (Chrome und Edge). Liegt nur im Browser, in IndexedDB. ---------- */

function idb(mode, fn) {
    return new Promise((res, rej) => {
        let rq;
        try { rq = indexedDB.open('sm-drop', 1); } catch (e) { rej(e); return; }
        rq.onupgradeneeded = () => rq.result.createObjectStore('kv');
        rq.onerror = () => rej(rq.error);
        rq.onsuccess = () => {
            const db = rq.result;
            const tx = db.transaction('kv', mode);
            const r = fn(tx.objectStore('kv'));
            tx.oncomplete = () => { db.close(); res(r && r.result); };
            tx.onerror = tx.onabort = () => { db.close(); rej(tx.error); };
        };
    });
}
const dirStore = {
    get: () => idb('readonly', s => s.get('dir')).catch(() => null),
    set: h => idb('readwrite', s => s.put(h, 'dir')).catch(() => null),
    clear: () => idb('readwrite', s => s.delete('dir')).catch(() => null),
};
/** Darf in den gemerkten Ordner geschrieben werden? Fragt wenn nötig nach (geht nur direkt nach einem Klick). */
async function dirAllowed(h, ask) {
    if (!h) return false;
    if (!h.queryPermission) return true;
    try {
        if ((await h.queryPermission({ mode: 'readwrite' })) === 'granted') return true;
        return !!ask && (await h.requestPermission({ mode: 'readwrite' })) === 'granted';
    } catch (e) { return false; }
}
function pickDir() {
    return window.showDirectoryPicker({ id: 'drop', mode: 'readwrite', startIn: 'downloads' });
}

/* ---------- 2. Engine ---------- */

class Engine {
    /** opts: name, dev, tok (gemerktes Token des Geräts), on(art, daten), filter(peer) → nur mit diesen verbinden, autoAccept, api (für Tests) */
    constructor(opts) {
        this.o = opts || {};
        this.name = this.o.name || '';
        this.dev = this.o.dev || '';
        this.tok = /^[a-f0-9]{32,64}$/.test(this.o.tok || '') ? this.o.tok : newToken();   // gleiches Token, gleiche Kennung: nie ein Doppelgänger
        this.ep = CF.uid();            // Kennzeichen dieses Seitenaufrufs: daran merken die anderen, dass neu geladen wurde
        this.id = '';                  // Kennung, die der Server aus dem Token errechnet
        this.peers = new Map();
        this.transfers = new Map();
        this.outbox = [];
        this.fails = 0;
        this.online = false;
        this.stopped = true;
        this.busy = false;
        this.timer = null;
        this.nextAt = 0;
        this.polls = 0;
        this.stats = { maxChunk: 0, chunks: 0 };
        this.api = this.o.api || CF.api;
        // Zurück aus dem Hintergrund (Display-Sperre, anderer Tab, andere App) oder wieder im Netz: sofort melden und Verbindungen prüfen
        this.onVis = () => { if (!document.hidden) this.wakeUp(); };
        this.onNet = () => this.wakeUp();
    }

    wakeUp() {
        if (this.stopped) return;
        this.fails = 0;
        this.kick(0);
        this.check();
    }

    emit(type, data) { try { if (this.o.on) this.o.on(type, data); } catch (e) { if (window.console) console.error(e); } }

    start() {
        if (!this.stopped) return;
        this.stopped = false;
        document.addEventListener('visibilitychange', this.onVis);
        window.addEventListener('online', this.onNet);
        this.kick(0);
    }

    /** Alles schließen. leave = dem Server Bescheid sagen (geht auch noch beim Verlassen der Seite). */
    stop(leave) {
        if (this.stopped) return;
        this.stopped = true;
        clearTimeout(this.timer);
        document.removeEventListener('visibilitychange', this.onVis);
        window.removeEventListener('online', this.onNet);
        // „bye“ sagt den anderen sofort Bescheid (kommt meistens noch an), sonst merken sie es erst, wenn der Kanal abreißt
        for (const p of this.peers.values()) { clearTimeout(p.retry); if (p.state === 'open') this.ctl(p, { t: 'bye' }); this.closePc(p); }
        this.peers.clear();
        if (leave) {
            const body = new URLSearchParams();
            body.set('csrf', CF.boot.csrf || '');
            body.set('data', JSON.stringify({ tok: this.tok, ep: this.ep }));
            // Eigenständiges Drop hat CF.apiUrl, in der Suchmaschine läuft der Aufruf über die Adresse des Werkzeugs
            const url = CF.apiUrl ? CF.apiUrl('leave') : (CF.boot.base || './') + '?a=tools&tool=' + encodeURIComponent(CF.boot.tool || 'drop') + '&api=leave';
            // sendBeacon kommt auch beim Schließen der Seite noch an (wichtig am iPhone), sonst der normale Weg
            let sent = false;
            try { sent = !!navigator.sendBeacon && navigator.sendBeacon(url, body); } catch (e) { sent = false; }
            if (!sent) { try { fetch(url, { method: 'POST', body, credentials: 'same-origin', keepalive: true }).catch(() => { /* egal */ }); } catch (e) { /* egal */ } }
        }
    }

    /* ----- Vermittlung über den Server ----- */

    /** Abstand bis zum nächsten Lebenszeichen: schnell nur, solange eine Verbindung im Aufbau ist */
    delay() {
        if (this.fails) return Math.min(20000, POLL_FAST * Math.pow(2, this.fails));
        if (this.outbox.length) return 200;
        // Antwortet die Gegenseite nicht (Seite im Hintergrund, Gerät weg), läuft der Versuch im langsamen Takt weiter
        const now = Date.now();
        for (const p of this.peers.values()) if (p.state === 'connecting' && now - p.fast < FAST_FOR) return POLL_FAST;
        if (document.hidden) return POLL_HIDDEN;
        return this.peers.size ? POLL_IDLE : POLL_ALONE;
    }

    /** Nächstes Lebenszeichen spätestens in ms Millisekunden */
    kick(ms) {
        if (this.stopped) return;
        const at = Date.now() + ms;
        if (this.timer && this.nextAt <= at) return;
        clearTimeout(this.timer);
        this.nextAt = at;
        this.timer = setTimeout(() => { this.timer = null; this.poll(); }, ms);
    }

    async poll() {
        if (this.stopped) return;
        if (this.busy) { this.again = true; return; }
        this.busy = true;
        const send = this.outbox.splice(0, 24);
        try {
            const r = await this.api('poll', { tok: this.tok, ep: this.ep, name: this.name, dev: this.dev, send });
            if (this.stopped) return;
            this.polls++;
            if (typeof r.id === 'string') this.id = r.id;
            if (typeof r.name === 'string' && r.name !== '') this.name = r.name;   // angemeldet: der Server setzt den Kontonamen
            this.fails = 0;
            this.online = true;
            this.lastError = '';
            this.syncPeers(r.peers || []);
            for (const s of r.signals || []) this.onSignal(s[0], s[1]);
        } catch (e) {
            this.outbox.unshift(...send);
            if (this.outbox.length > 200) this.outbox.length = 200;
            this.fails++;
            this.online = false;
            this.lastError = e.message || '';
        } finally {
            this.busy = false;
        }
        if (this.stopped) return;
        this.emit('state');
        if (this.again) { this.again = false; this.kick(0); } else this.kick(this.delay());
    }

    signal(to, obj) {
        this.outbox.push([to, JSON.stringify(obj)]);
        this.kick(150);   // kurz sammeln: mehrere ICE-Kandidaten gehen in einem Aufruf
    }

    setName(name) {
        this.name = name;
        for (const p of this.peers.values()) if (p.state === 'open') this.ctl(p, { t: 'hi', name: this.name, dev: this.dev });
        this.kick(0);
    }

    allowed(peer) { return !this.o.filter || this.o.filter(peer); }

    syncPeers(list) {
        const seen = new Set();
        for (const x of list) {
            if (!x || typeof x.id !== 'string' || x.id === this.id) continue;
            seen.add(x.id);
            const ep = typeof x.ep === 'string' ? x.ep : '';
            let p = this.peers.get(x.id);
            if (!p) {
                p = { id: x.id, state: 'new', tries: 0, chain: Promise.resolve(), outQ: [], parts: {}, name: '', dev: '', ep };
                this.peers.set(x.id, p);
            }
            // Neues Kennzeichen: Die Gegenseite hat neu geladen, die alte Verbindung ist tot. Sofort frisch anfangen statt auf den Abriss zu warten.
            if (p.ep !== ep) {
                p.ep = ep;
                clearTimeout(p.retry);
                p.retry = null;
                this.sever(p);
                p.state = 'new';
                p.tries = 0;
            }
            // Solange der Kanal offen ist, zählt der Name, den das Gerät selbst genannt hat
            if (p.state !== 'open' || !p.hi) { p.name = cleanLabel(x.name); p.dev = cleanLabel(x.dev); }
            const back = !p.listed;
            p.listed = true;
            if (back && p.state === 'failed') { p.state = 'new'; p.tries = 0; }
            if (p.state === 'new' && !p.retry) this.tryConnect(p);
        }
        for (const p of [...this.peers.values()]) {
            if (seen.has(p.id)) continue;
            p.listed = false;
            // Beim Server abgemeldet: Ohne Vermittlung kommt keine neue Verbindung zustande. Eine offene bleibt, bis sie von selbst endet.
            if (p.state !== 'open') { clearTimeout(p.retry); p.att = (p.att || 0) + 1; this.closePc(p); this.peers.delete(p.id); }
        }
    }

    /* ----- Verbindungen ----- */

    /** Das Gerät mit der kleineren Kennung macht das Angebot, das andere bittet darum. So gibt es nie zwei Angebote gleichzeitig. */
    tryConnect(p) {
        p.retry = null;
        if (this.stopped || !this.peers.has(p.id) || p.state === 'open' || p.state === 'connecting' || !this.allowed(p)) return;
        if (this.id < p.id) this.offer(p);
        else {
            this.closePc(p);
            p.state = 'connecting';
            p.fast = Date.now();
            this.watch(p);
            this.signal(p.id, { t: 'hello' });
        }
        this.emit('state');
    }

    /** Dauert der Aufbau zu lange, gilt der Versuch als gescheitert */
    watch(p) {
        const att = p.att = (p.att || 0) + 1;
        setTimeout(() => { if (p.att === att && p.state === 'connecting' && this.peers.get(p.id) === p) this.lost(p); }, CONNECT_TIMEOUT);
    }

    /** stun = auch die öffentliche Adresse erfragen (Rückfallnetz). Ohne bleibt alles im eigenen Netz. */
    newPc(p, s, stun) {
        this.closePc(p);
        const pc = new RTCPeerConnection({ iceServers: stun ? STUN : [] });
        p.viaStun = !!stun;
        p.pc = pc;
        p.s = s;
        p.ice = [];
        p.remote = false;
        p.state = 'connecting';
        p.fast = Date.now();
        this.watch(p);
        p.diag = { here: new Set(), there: new Set() };   // welche Arten von Adressen beide Seiten gefunden haben, für die Fehlersuche
        pc.onicecandidate = e => {
            if (!e.candidate || p.pc !== pc) return;
            this.note(p.diag.here, e.candidate.candidate);
            this.signal(p.id, { t: 'ice', s, c: e.candidate.toJSON() });
        };
        pc.onconnectionstatechange = () => {
            if (p.pc !== pc) return;
            if (pc.connectionState === 'failed' || pc.connectionState === 'closed') this.lost(p);
            else if (pc.connectionState === 'disconnected') this.probe(p, PING_TIMEOUT);   // wackelt: nachfragen statt eine halbe Minute zu warten
        };
        return pc;
    }

    /** Art einer Adresse aus einem ICE-Kandidaten merken: host (im eigenen Netz), srflx (öffentlich, über STUN), relay, dazu IPv6 */
    note(set, cand) {
        const m = / typ (\w+)/.exec(String(cand || ''));
        if (!m) return;
        const addr = String(cand).split(' ')[4] || '';
        set.add(m[1] + (addr.includes(':') ? '6' : ''));
    }

    closePc(p) {
        const pc = p.pc, ch = p.ch;
        p.pc = p.ch = null;
        if (ch) { ch.onopen = ch.onclose = ch.onmessage = ch.onerror = null; try { ch.close(); } catch (e) { /* egal */ } }
        if (pc) { pc.onicecandidate = pc.onconnectionstatechange = pc.ondatachannel = null; try { pc.close(); } catch (e) { /* egal */ } }
    }

    offer(p) {
        const s = CF.uid();
        const stun = !!p.stun;
        const pc = this.newPc(p, s, stun);
        this.wire(p, pc.createDataChannel('drop', { ordered: true }));
        p.chain = p.chain.then(async () => {
            await pc.setLocalDescription(await pc.createOffer());
            if (p.pc === pc) this.signal(p.id, { t: 'offer', s, sdp: pc.localDescription.sdp, stun: stun ? 1 : 0 });
        }).catch(() => { if (p.pc === pc) this.lost(p); });
    }

    onSignal(from, body) {
        const p = this.peers.get(from);
        if (!p || !this.allowed(p)) return;
        let m;
        try { m = JSON.parse(body); } catch (e) { return; }
        if (!m || typeof m !== 'object') return;
        p.fast = Date.now();
        if (m.t === 'hello') {
            // Die Gegenseite bittet um ein Angebot: neu anfangen, außer es läuft gerade ein frischer Versuch oder der Kanal steht
            if (p.state === 'open') this.probe(p, 1500);   // drüben ist die Verbindung weg, hier sieht sie noch gut aus: kurz nachfragen
            else if (this.id < p.id && !(p.state === 'connecting' && p.pc)) { clearTimeout(p.retry); p.retry = null; this.offer(p); this.emit('state'); }
        } else if (m.t === 'offer' && typeof m.sdp === 'string' && typeof m.s === 'string') {
            if (this.id < p.id && p.state === 'connecting' && p.pc) return;   // eigenes Angebot läuft schon
            clearTimeout(p.retry);
            p.retry = null;
            const pc = this.newPc(p, m.s, !!m.stun);
            pc.ondatachannel = e => { if (p.pc === pc) this.wire(p, e.channel); };
            p.chain = p.chain.then(async () => {
                await pc.setRemoteDescription({ type: 'offer', sdp: m.sdp });
                p.remote = true;
                await pc.setLocalDescription(await pc.createAnswer());
                if (p.pc !== pc) return;
                this.signal(p.id, { t: 'answer', s: m.s, sdp: pc.localDescription.sdp });
                for (const c of p.ice.splice(0)) await pc.addIceCandidate(c).catch(() => { /* egal */ });
            }).catch(() => { if (p.pc === pc) this.lost(p); });
            this.emit('state');
        } else if (m.t === 'answer' && typeof m.sdp === 'string' && p.pc && m.s === p.s) {
            const pc = p.pc;
            p.chain = p.chain.then(async () => {
                if (p.pc !== pc || pc.signalingState !== 'have-local-offer') return;
                await pc.setRemoteDescription({ type: 'answer', sdp: m.sdp });
                p.remote = true;
                // Die Antwort ist da. Steht die Verbindung im eigenen Netz nicht nach ein paar Sekunden, noch einmal mit STUN anbieten.
                if (!p.viaStun) setTimeout(() => { if (p.pc === pc && p.state === 'connecting' && !this.stopped) { p.stun = true; this.offer(p); } }, LOCAL_FIRST);
                for (const c of p.ice.splice(0)) await pc.addIceCandidate(c).catch(() => { /* egal */ });
            }).catch(() => { if (p.pc === pc) this.lost(p); });
        } else if (m.t === 'ice' && m.c && p.pc && m.s === p.s) {
            if (p.diag) this.note(p.diag.there, m.c.candidate);
            if (p.remote) p.pc.addIceCandidate(m.c).catch(() => { /* egal */ });
            else if (p.ice.length < 60) p.ice.push(m.c);
        }
    }

    wire(p, ch) {
        p.ch = ch;
        ch.binaryType = 'arraybuffer';
        ch.bufferedAmountLowThreshold = BUF_LOW;
        const open = () => {
            if (p.ch !== ch || p.state === 'open') return;
            p.state = 'open';
            p.tries = 0;
            p.parts = {};
            this.ctl(p, { t: 'hi', name: this.name, dev: this.dev });
            this.emit('state');
        };
        ch.onopen = open;
        ch.onclose = () => { if (p.ch === ch) this.lost(p); };
        ch.onerror = () => { /* onclose folgt */ };
        ch.onmessage = e => { if (p.ch === ch) this.onMsg(p, e.data); };
        if (ch.readyState === 'open') open();
    }

    /** Leben die offenen Kanäle noch? Nach Display-Sperre oder Netzwechsel ist ein Kanal oft tot, ohne dass der Browser es gleich meldet. */
    check() {
        for (const p of [...this.peers.values()]) this.probe(p, PING_TIMEOUT);
    }

    /** Ein Gerät fragen, ob es noch da ist. Kommt in ms Millisekunden gar nichts zurück, gilt die Verbindung als verloren. */
    probe(p, ms) {
        if (p.state !== 'open' || p.ping) return;
        const k = p.ping = CF.uid();
        if (!this.ctl(p, { t: 'ping', k })) { p.ping = null; this.lost(p); return; }
        setTimeout(() => {
            if (p.ping !== k) return;
            p.ping = null;
            if (this.peers.get(p.id) === p && p.state === 'open') this.lost(p);
        }, ms);
    }

    /** Verbindung zu einem Gerät kappen und alles beenden, was darüber lief */
    sever(p) {
        this.closePc(p);
        p.att = (p.att || 0) + 1;
        p.hi = false;
        p.rx = null;
        p.ping = null;
        p.outQ = [];
        for (const t of this.transfers.values()) {
            if (t.peer !== p.id) continue;
            if (t.state === 'active' || t.state === 'waiting' || t.state === 'queued' || t.state === 'ask' || t.state === 'finishing') this.end(t, 'lost');
        }
    }

    /** Verbindung weg oder nicht zustande gekommen: laufende Übertragungen beenden, ein paar Mal neu versuchen */
    lost(p) {
        const wasOpen = p.state === 'open';
        if (!wasOpen && p.diag) p.why = { here: [...p.diag.here].sort().join(', '), there: [...p.diag.there].sort().join(', ') };
        this.sever(p);
        if (this.stopped || this.peers.get(p.id) !== p) return;
        if (!wasOpen) { p.tries++; p.stun = true; }   // im eigenen Netz hat es nicht geklappt: ab jetzt mit Rückfallnetz
        if (!p.listed) { this.peers.delete(p.id); this.emit('state'); return; }
        if (p.tries > 3) p.state = 'failed';
        else {
            p.state = 'new';
            clearTimeout(p.retry);
            p.retry = setTimeout(() => this.tryConnect(p), wasOpen ? 600 : 1500 * p.tries);
        }
        this.emit('state');
    }

    retry(id) {
        const p = this.peers.get(id);
        if (!p || p.state !== 'failed') return;
        p.state = 'new';
        p.tries = 0;
        this.tryConnect(p);
    }

    /* ----- Steuernachrichten ----- */

    ctl(p, obj) {
        const ch = p.ch;
        if (!ch || ch.readyState !== 'open') return false;
        const s = JSON.stringify(obj);
        try {
            if (s.length <= CTL_MAX) { ch.send(s); return true; }
            // Lange Nachricht stückeln. Nie zwischen den beiden Hälften eines Zeichens trennen (Emojis), sonst käme es verstümmelt an.
            const cuts = [];
            for (let i = 0; i < s.length;) {
                let j = Math.min(s.length, i + CTL_MAX);
                const c = s.charCodeAt(j - 1);
                if (j < s.length && c >= 0xD800 && c <= 0xDBFF) j--;
                cuts.push(s.slice(i, j));
                i = j;
            }
            const k = CF.uid();
            cuts.forEach((d, i) => ch.send(JSON.stringify({ t: 'part', k, i, n: cuts.length, d })));
            return true;
        } catch (e) { return false; }
    }

    onMsg(p, data) {
        p.ping = null;   // irgendetwas kam an: der Kanal lebt
        if (typeof data !== 'string') { this.onChunk(p, data); return; }
        let m;
        try { m = JSON.parse(data); } catch (e) { return; }
        if (!m || typeof m !== 'object') return;
        if (m.t === 'part') {
            if (typeof m.k !== 'string' || typeof m.d !== 'string' || !(m.n > 0 && m.n <= 400)) return;
            const a = p.parts[m.k] || (Object.keys(p.parts).length < 8 ? (p.parts[m.k] = []) : null);
            if (!a || m.i !== a.length) return;
            a.push(m.d);
            if (a.length < m.n) return;
            delete p.parts[m.k];
            try { m = JSON.parse(a.join('')); } catch (e) { return; }
            if (!m || typeof m !== 'object' || m.t === 'part') return;
        }
        const t = typeof m.id === 'string' ? this.transfers.get(p.id + '|' + m.id) : null;
        switch (m.t) {
        case 'ping':
            this.ctl(p, { t: 'pong', k: m.k });
            break;
        case 'pong':
            break;
        case 'bye':
            // Die Gegenseite schließt oder lädt neu: gleich beim Server nachsehen, ob sie weg ist oder mit neuem Kennzeichen wiederkommt
            this.lost(p);
            this.kick(300);
            break;
        case 'hi':
            p.hi = true;
            p.name = cleanLabel(m.name);
            if (m.dev) p.dev = cleanLabel(m.dev);
            this.emit('state');
            break;
        case 'text':
            if (typeof m.text === 'string' && m.text !== '') this.emit('text', { peer: p.id, name: p.name || p.dev, text: m.text.slice(0, TEXT_MAX), at: Date.now() });
            break;
        case 'offer': {
            if (typeof m.id !== 'string' || t || !Array.isArray(m.files) || !m.files.length || m.files.length > FILES_MAX) return;
            const files = [];
            for (const f of m.files) {
                if (!f || !(Number.isFinite(f.size) && f.size >= 0)) return;
                files.push({ name: cleanName(f.name, 200) || 'datei', size: Math.floor(f.size), type: /^[\w.+-]+\/[\w.+-]+$/.test(f.type || '') ? f.type : '' });
            }
            const nt = { id: m.id, key: p.id + '|' + m.id, peer: p.id, name: p.name || p.dev, dir: 'in', files, total: files.reduce((a, f) => a + f.size, 0),
                         bytes: 0, written: 0, lastAck: 0, state: 'ask', results: [], idx: -1, chain: Promise.resolve(), at: Date.now() };
            this.transfers.set(nt.key, nt);
            this.emit('transfer', nt);
            if (this.o.autoAccept) this.accept(nt, this.o.autoZip ? { zip: true } : null);
            break;
        }
        case 'accept':
            if (t && t.dir === 'out' && t.state === 'waiting') { t.state = 'queued'; p.outQ.push(t); this.emit('transfer', t); this.pump(p); }
            break;
        case 'decline':
            if (t && t.dir === 'out' && t.state === 'waiting') this.end(t, 'declined');
            break;
        case 'cancel':
            if (t && !t.over) this.end(t, 'canceled');
            break;
        case 'ack':
            if (t && t.dir === 'out' && Number.isFinite(m.n)) { t.bytes = Math.min(t.total, Math.max(t.bytes, m.n)); this.wake(t); }
            break;
        case 'fin':
            if (t && t.dir === 'out' && !t.over) { t.bytes = t.total; this.end(t, 'done'); }
            break;
        case 'file':
            if (t && t.dir === 'in' && t.state === 'active' && Number.isInteger(m.i) && m.i === t.idx + 1 && m.i < t.files.length) {
                t.idx = m.i;
                t.fileGot = 0;
                t.crc = 0xFFFFFFFF;
                t.sink = this.makeSink(t, m.i);
                p.rx = t;
            }
            break;
        case 'eof':
            if (t && t.dir === 'in' && t.state === 'active' && p.rx === t && m.i === t.idx) {
                p.rx = null;
                const f = t.files[t.idx], sink = t.sink, i = t.idx, crc = (t.crc ^ 0xFFFFFFFF) >>> 0;
                t.sink = null;
                if (t.fileGot !== f.size) { sink.abort(); this.cancel(t, 'error'); return; }
                t.chain = t.chain.then(() => sink.close()).then(r => {
                    t.results[i] = Object.assign({ name: f.name, size: f.size, crc }, r);
                    this.emit('transfer', t);
                }).catch(() => this.cancel(t, 'error'));
            }
            break;
        case 'done':
            if (t && t.dir === 'in' && t.state === 'active') {
                t.state = 'finishing';
                t.chain = t.chain.then(() => {
                    if (t.over) return;
                    // Im Arbeitsspeicher gesammelt: eine Übertragung wird als Ganzes gespeichert, mehrere Dateien als ein ZIP
                    const got = t.results.filter(r => r && r.blob);
                    if (t.zip && got.length > 1) t.bundle = { name: zipName(new Date()), blob: makeZip(got), zip: true };
                    else if (got.length === 1) t.bundle = { name: got[0].name, blob: got[0].blob };
                    this.ctl(p, { t: 'fin', id: t.id });
                    this.end(t, 'done');
                });
            }
            break;
        default:
        }
    }

    /* ----- Empfangen ----- */

    makeSink(t, i) {
        const f = t.files[i];
        if (t.dirHandle) return diskSink(() => freeHandle(t.dirHandle, f.name));
        return memorySink(f.type);
    }

    onChunk(p, data) {
        const t = p.rx;
        if (!t || t.state !== 'active' || !t.sink) return;
        const len = data.byteLength;
        this.stats.chunks++;
        if (len > this.stats.maxChunk) this.stats.maxChunk = len;
        t.fileGot += len;
        t.bytes += len;
        if (t.zip) t.crc = crcUpdate(t.crc, new Uint8Array(data));
        if (t.fileGot > t.files[t.idx].size) { this.cancel(t, 'error'); return; }
        const done = () => {
            t.written += len;
            if (t.written - t.lastAck >= ACK_EVERY || t.written === t.total) { t.lastAck = t.written; this.ctl(p, { t: 'ack', id: t.id, n: t.written }); }
        };
        const w = t.sink.write(data);
        if (w) w.then(() => { if (!t.over) done(); }, () => this.cancel(t, 'error'));
        else done();
    }

    /** Anfrage annehmen. where: { dirHandle } = direkt in diesen Ordner, sonst in den Arbeitsspeicher ({ zip: true } = mehrere Dateien als ein ZIP). */
    accept(t, where) {
        const p = this.peers.get(t.peer);
        if (!p || t.state !== 'ask') return;
        Object.assign(t, where || {});
        t.disk = !!t.dirHandle;
        if (t.disk || t.files.length < 2 || !zipFits(t.files)) t.zip = false;
        t.state = 'active';
        t.started = Date.now();
        if (!this.ctl(p, { t: 'accept', id: t.id })) { this.end(t, 'lost'); return; }
        this.emit('transfer', t);
    }

    decline(t) {
        const p = this.peers.get(t.peer);
        if (t.state !== 'ask') return;
        if (p) this.ctl(p, { t: 'decline', id: t.id });
        this.end(t, 'declined');
    }

    /* ----- Senden ----- */

    sendText(peerId, text) {
        const p = this.peers.get(peerId);
        text = String(text || '').slice(0, TEXT_MAX);
        if (!p || p.state !== 'open' || text === '') return false;
        return this.ctl(p, { t: 'text', id: CF.uid(), text });
    }

    /** Dateien anbieten. Gesendet wird erst, wenn die Gegenseite annimmt. */
    sendFiles(peerId, files) {
        const p = this.peers.get(peerId);
        files = Array.from(files || []).slice(0, FILES_MAX);
        if (!p || p.state !== 'open' || !files.length) return null;
        const id = CF.uid();
        const t = { id, key: p.id + '|' + id, peer: p.id, name: p.name || p.dev, dir: 'out', src: files,
                    files: files.map(f => ({ name: cleanName(f.name, 200) || 'datei', size: f.size, type: f.type || '' })),
                    total: files.reduce((a, f) => a + f.size, 0), bytes: 0, sent: 0, state: 'waiting', at: Date.now() };
        this.transfers.set(t.key, t);
        if (!this.ctl(p, { t: 'offer', id, files: t.files })) { this.end(t, 'lost'); return t; }
        this.emit('transfer', t);
        return t;
    }

    async pump(p) {
        if (p.pumping) return;
        p.pumping = true;
        while (p.outQ.length) {
            const t = p.outQ.shift();
            if (t.over) continue;
            try { await this.sendOne(p, t); } catch (e) { if (!t.over) this.cancel(t, 'error'); }
        }
        p.pumping = false;
    }

    async sendOne(p, t) {
        const ch = p.ch;
        const alive = () => !t.over && p.ch === ch && ch.readyState === 'open';
        t.state = 'active';
        t.started = Date.now();
        this.emit('transfer', t);
        for (let i = 0; i < t.src.length; i++) {
            const file = t.src[i];
            if (!alive()) return;
            this.ctl(p, { t: 'file', id: t.id, i });
            for (let off = 0; off < file.size;) {
                const block = new Uint8Array(await file.slice(off, off + BLOCK).arrayBuffer());
                if (!block.length) throw new Error('read');
                for (let o = 0; o < block.length; o += CHUNK) {
                    // Gegendruck: erst weiter, wenn der Kanal Platz hat und die Gegenseite mit dem Schreiben nachkommt
                    while (alive() && ch.bufferedAmount > BUF_HIGH) await this.drain(ch);
                    while (alive() && t.sent - t.bytes > WINDOW) await this.waitAck(t);
                    if (!alive()) return;
                    const piece = block.subarray(o, Math.min(block.length, o + CHUNK));
                    ch.send(piece);
                    t.sent += piece.length;
                }
                off += block.length;
            }
            if (!alive()) return;
            this.ctl(p, { t: 'eof', id: t.id, i });
        }
        this.ctl(p, { t: 'done', id: t.id });
        t.state = 'finishing';
        this.emit('transfer', t);
        // Fertig ist es erst, wenn die Gegenseite alles gespeichert und bestätigt hat
        const until = Date.now() + 120000;
        while (alive() && Date.now() < until) await this.waitAck(t);
    }

    /** Warten, bis der Sendepuffer des Kanals wieder leer genug ist („bufferedamountlow“), zur Sicherheit mit Zeitgrenze */
    drain(ch) {
        return new Promise(res => {
            let tm = null;
            const fin = () => { clearTimeout(tm); ch.removeEventListener('bufferedamountlow', fin); ch.removeEventListener('close', fin); res(); };
            ch.addEventListener('bufferedamountlow', fin);
            ch.addEventListener('close', fin);
            tm = setTimeout(fin, 1000);
        });
    }

    waitAck(t) {
        return new Promise(res => {
            const tm = setTimeout(() => { t.wakeFn = null; res(); }, 1000);
            t.wakeFn = () => { clearTimeout(tm); t.wakeFn = null; res(); };
        });
    }

    wake(t) { if (t.wakeFn) t.wakeFn(); }

    /** Übertragung selbst abbrechen (oder nach einem Fehler) und der Gegenseite Bescheid sagen */
    cancel(t, how) {
        if (t.over) return;
        const p = this.peers.get(t.peer);
        if (p) this.ctl(p, { t: 'cancel', id: t.id });
        this.end(t, how || 'canceled');
    }

    end(t, state) {
        if (t.over) return;
        t.over = true;
        t.state = state;
        t.ended = Date.now();
        const p = this.peers.get(t.peer);
        if (p && p.rx === t) p.rx = null;
        if (t.sink && state !== 'done') { t.sink.abort(); t.sink = null; }
        if (state !== 'done' && t.results) t.results = t.results.filter(r => r && r.saved);   // halbe Sachen nicht im Speicher halten
        t.src = null;
        this.wake(t);
        this.emit('transfer', t);
    }

    forget(t) { this.transfers.delete(t.key); }
}

/* ---------- 3. Oberfläche ---------- */

function describe(t) {
    return t.files.length === 1 ? t.files[0].name + ' (' + fmtSize(t.total) + ')' : T('%s Dateien (%s)', t.files.length, fmtSize(t.total));
}

function app(root, params) {
    if (!window.RTCPeerConnection) {
        fill(root, msg('danger', T('Dieser Browser kann keine Direktverbindungen aufbauen (WebRTC fehlt oder ist abgeschaltet).')));
        return null;
    }
    // Token und Name bleiben dauerhaft im Browser (localStorage). Wo der gesperrt ist, wenigstens für diesen Tab oder diesen Besuch.
    const mem = {};
    const store = {
        get(k) {
            for (const st of ['localStorage', 'sessionStorage']) { try { const v = window[st].getItem('sm.drop.' + k); if (v != null) return JSON.parse(v); } catch (e) { /* weiter */ } }
            return k in mem ? mem[k] : null;
        },
        set(k, v) {
            mem[k] = v;
            for (const st of ['localStorage', 'sessionStorage']) { try { window[st].setItem('sm.drop.' + k, JSON.stringify(v)); return; } catch (e) { /* weiter */ } }
        },
    };
    // Name: mit Konto der Kontoname (den kann sich niemand ausdenken), sonst ein eigener. Beim ersten Besuch ein zufälliger, er lässt sich ändern.
    const account = CF.boot.user && CF.boot.user.name ? String(CF.boot.user.name) : '';
    let nick = account || cleanLabel(store.get('nick') || '');
    if (!nick) { nick = randomNick(); store.set('nick', nick); }
    let tok = store.get('tok');
    if (!/^[a-f0-9]{32,64}$/.test(tok || '')) { tok = newToken(); store.set('tok', tok); }
    const dev = detectDev();
    const cards = new Map();   // Übertragung → Karte

    const eng = new Engine({ name: nick, dev, tok, on: (type, data) => {
        if (type === 'state') { drawMe(); drawPeers(); }
        else if (type === 'transfer') { drawTransfer(data); syncWake(); }
        else if (type === 'text') addText(data);
    } });
    const running = () => { for (const t of eng.transfers.values()) if (t.state === 'active' || t.state === 'finishing') return true; return false; };

    /* --- Gerüst --- */
    const statusLine = el('p', { class: 'drop-status muted small' });
    const grid = el('div', { class: 'drop-grid' });
    const list = el('div', { class: 'drop-list' });
    const listWrap = el('section', { class: 'drop-sec', hidden: true }, el('h2', { text: T('Übertragungen') }), list);
    const meBox = el('div', { class: 'card tight drop-me' });
    const saveBox = el('div', { class: 'card tight drop-save', hidden: true });
    const note = el('p', { class: 'muted small drop-note', text: T('Dateien und Texte gehen verschlüsselt direkt von Gerät zu Gerät. Der Server hilft nur ein paar Sekunden beim Verbinden und speichert nichts davon.') });
    const tip = CF.touch ? null : el('p', { class: 'muted small drop-note', text: T('Tipp: Dateien einfach auf ein Gerät ziehen. Einfügen (Strg+V) schickt Text oder Bild aus der Zwischenablage.') });
    const picker = el('input', { type: 'file', multiple: true, hidden: true });
    let pickFor = '';
    picker.addEventListener('change', () => { if (picker.files.length && pickFor) send(pickFor, picker.files); picker.value = ''; });
    const wrap = el('div', { class: 'dropapp' },
        el('div', { class: 'drop-main' }, el('section', { class: 'drop-sec' }, el('h2', { text: T('Geräte') }), statusLine, grid), listWrap),
        el('aside', { class: 'drop-side' }, meBox, saveBox, note, tip), picker);
    fill(root, wrap);

    /* --- Dieses Gerät --- */
    function rename() {
        const inp = input({ class: 'in', value: nick, maxlength: 40, autocomplete: 'off', 'aria-label': T('Name dieses Geräts'), autofocus: !CF.touch });
        const save = () => {
            nick = cleanLabel(inp.value) || randomNick();
            store.set('nick', nick);
            eng.setName(nick);
            drawMe();
            m.close();
        };
        inp.addEventListener('keydown', e => { if (e.key === 'Enter') save(); });
        const m = CF.modal({ title: T('Name dieses Geräts'), body: el('div', { class: 'stack' }, inp,
            el('p', { class: 'small muted', text: T('So sehen dich die anderen Geräte. Der Name bleibt in diesem Browser gespeichert.') })), actions: [btn(T('Speichern'), 'btn-primary', save, 'check')] });
    }
    let meShown = null;
    function drawMe() {
        if (account && eng.name) nick = eng.name;
        if (meShown === nick) return;
        meShown = nick;
        fill(meBox,
            el('div', { class: 'drop-me__ico', icon: isPhone(dev) || isTablet(dev) ? 'phoneDev' : 'monitor' }),
            el('div', { class: 'drop-me__txt' }, el('div', { class: 'small muted', text: T('Dieses Gerät') }), el('div', { class: 'drop-me__name', text: nick }), el('div', { class: 'small muted', text: dev })),
            account ? null : ibtn('edit', T('Name ändern'), rename));
    }

    /* --- Geräte --- */
    function send(peerId, files) {
        const t = eng.sendFiles(peerId, files);
        if (!t) CF.toast(T('Das Gerät ist nicht mehr verbunden.'), 'bad');
    }
    function sendText(p, text) {
        if (!eng.sendText(p.id, text)) { CF.toast(T('Das Gerät ist nicht mehr verbunden.'), 'bad'); return false; }
        CF.toast(T('Gesendet'));
        addText({ out: true, name: p.name || p.dev, text, at: Date.now() });
        return true;
    }
    function textDialog(p) {
        const ta = el('textarea', { class: 'in drop-ta', rows: 6, maxlength: TEXT_MAX, placeholder: T('Text, Notiz oder Link'), autofocus: !CF.touch });
        const go = () => { if (ta.value.trim() !== '' && sendText(p, ta.value)) m.close(); };
        ta.addEventListener('keydown', e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) go(); });
        const m = CF.modal({ title: T('Text an %s', p.name || p.dev), body: ta, actions: [
            navigator.clipboard && navigator.clipboard.readText ? btn(T('Einfügen'), 'btn-ghost', async () => { try { ta.value = await navigator.clipboard.readText(); } catch (e) { CF.toast(T('Zwischenablage nicht lesbar'), 'bad'); } }, 'copy') : null,
            btn(T('Senden'), 'btn-primary', go, 'upload')] });
    }
    /** Etwas ohne Ziel (auf die Seite gezogen, eingefügt): bei genau einem verbundenen Gerät geht es dorthin, sonst fragt ein Dialog */
    function toPeer(fn) {
        const open = [...eng.peers.values()].filter(p => p.state === 'open');
        if (!open.length) { CF.toast(T('Noch kein Gerät verbunden.'), 'warn'); return; }
        if (open.length === 1) { fn(open[0]); return; }
        const m = CF.modal({ title: T('An welches Gerät?'), body: el('div', { class: 'stack' }, open.map(p => btn(p.name || p.dev, 'btn-second full', () => { m.close(); fn(p); }, isPhone(p.dev) ? 'phoneDev' : 'monitor'))) });
    }
    function drawPeers() {
        const peers = [...eng.peers.values()].sort((a, b) => (a.name || a.dev).localeCompare(b.name || b.dev) || (a.id < b.id ? -1 : 1));
        if (!eng.online && eng.polls === 0 && !eng.lastError) fill(statusLine, T('Verbinde …'));
        else if (!eng.online) fill(statusLine, el('span', { class: 'drop-bad', text: T('Keine Verbindung zum Server, neuer Versuch läuft.') + (eng.lastError ? ' ' + eng.lastError : '') }));
        else fill(statusLine, T('Sichtbar für alle Geräte im selben WLAN.'));
        if (!peers.length) {
            fill(grid, el('div', { class: 'drop-empty' }, el('div', { class: 'drop-pulse', icon: 'wifi' }),
                el('div', { class: 'drop-empty__t', text: T('Noch kein anderes Gerät da') }),
                el('div', { class: 'muted small', text: T('Öffne diese Seite auf einem zweiten Gerät im selben WLAN. Es taucht hier von selbst auf.') })));
            return;
        }
        fill(grid, peers.map(p => {
            const open = p.state === 'open';
            const tile = el('div', { class: 'drop-peer ' + (open ? 'is-open' : p.state === 'failed' ? 'is-failed' : 'is-wait'), 'data-peer': p.id },
                el('div', { class: 'drop-peer__ico', icon: isPhone(p.dev) || isTablet(p.dev) ? 'phoneDev' : 'monitor' }),
                el('div', { class: 'drop-peer__name', text: p.name || p.dev || T('Gerät') }),
                p.name && p.dev ? el('div', { class: 'drop-peer__dev muted small', text: p.dev }) : null,
                open ? el('div', { class: 'drop-peer__act' },
                        btn(T('Dateien'), 'btn-primary', () => { pickFor = p.id; picker.click(); }, 'upload'),
                        btn(T('Text'), 'btn-second', () => textDialog(p), 'text'))
                    : p.state === 'failed' ? el('div', { class: 'drop-peer__fail' },
                        el('div', { class: 'small drop-bad', text: T('Keine direkte Verbindung möglich. Sind beide Geräte im selben WLAN? Gast-WLANs und manche Firmennetze trennen die Geräte voneinander.') }),
                        p.why ? el('div', { class: 'small muted drop-why', text: T('Diagnose: hier %s, dort %s', p.why.here || T('nichts'), p.why.there || T('nichts')) }) : null,
                        btn(T('Noch einmal versuchen'), 'btn-second btn-sm', () => eng.retry(p.id), 'refresh'))
                    : el('div', { class: 'drop-peer__wait muted small' }, el('span', { class: 'spinner' }), ' ' + T('Verbinde …')));
            if (open) {
                tile.addEventListener('dragover', e => { e.preventDefault(); tile.classList.add('is-over'); });
                tile.addEventListener('dragleave', () => tile.classList.remove('is-over'));
                tile.addEventListener('drop', e => {
                    e.preventDefault();
                    e.stopPropagation();
                    tile.classList.remove('is-over');
                    wrap.classList.remove('is-drag');
                    if (e.dataTransfer && e.dataTransfer.files.length) send(p.id, e.dataTransfer.files);
                });
            }
            return tile;
        }));
    }

    /* Dateien irgendwo auf die Seite ziehen oder aus der Zwischenablage einfügen */
    const hasFiles = e => e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files');
    const onOver = e => { if (hasFiles(e)) { e.preventDefault(); wrap.classList.add('is-drag'); } };
    const onLeave = e => { if (!e.relatedTarget) wrap.classList.remove('is-drag'); };
    const onDrop = e => {
        if (!hasFiles(e)) return;
        e.preventDefault();
        wrap.classList.remove('is-drag');
        const files = Array.from(e.dataTransfer.files);
        if (files.length) toPeer(p => send(p.id, files));
    };
    const onPaste = e => {
        const tg = e.target, cd = e.clipboardData;
        if (!cd || (tg && tg.closest && tg.closest('input, textarea, [contenteditable]'))) return;   // in einem Eingabefeld bleibt Einfügen, was es ist
        const files = Array.from(cd.files || []);
        const text = files.length ? '' : cd.getData('text/plain') || '';
        if (!files.length && text.trim() === '') return;
        e.preventDefault();
        toPeer(p => { if (files.length) send(p.id, files); else sendText(p, text); });
    };
    document.addEventListener('paste', onPaste);
    window.addEventListener('dragover', onOver);
    window.addEventListener('dragleave', onLeave);
    window.addEventListener('drop', onDrop);

    /* --- Übertragungen --- */
    function addCard(node) {
        list.prepend(node);
        listWrap.hidden = false;
    }
    function removeCard(node) {
        node.remove();
        listWrap.hidden = !list.children.length;
    }
    function addText(x) {
        const box = el('div', { class: 'drop-text', text: x.text });
        const url = /^https?:\/\/\S+$/i.test(x.text.trim()) ? x.text.trim() : '';
        const node = el('div', { class: 'card tight drop-item' + (x.out ? ' is-out' : ' is-new') },
            el('div', { class: 'drop-item__head' }, el('span', { class: 'drop-item__ico', icon: 'text' }),
                el('div', { class: 'drop-item__title', text: x.out ? T('Text an %s gesendet', x.name) : T('Text von %s', x.name) }),
                ibtn('x', T('Entfernen'), () => removeCard(node))),
            box,
            el('div', { class: 'row' }, btn(T('Kopieren'), x.out ? 'btn-second btn-sm' : 'btn-primary', () => CF.copy(x.text), 'copy'),
                url ? btn(T('Öffnen'), 'btn-second' + (x.out ? ' btn-sm' : ''), () => CF.openUrl(url), 'external') : null));
        addCard(node);
        if (!x.out) CF.feedback && CF.feedback();
    }

    /* Speicherort (Chrome und Edge): einmal wählen, danach landet jede Übertragung ohne Nachfrage dort */
    let saveDir = null;
    function drawSave() {
        saveBox.hidden = !canDisk();
        if (!canDisk()) return;
        const choose = async () => {
            try { saveDir = await pickDir(); } catch (e) { return; }
            await dirStore.set(saveDir);
            drawSave();
        };
        fill(saveBox, el('h3', { text: T('Speicherort') }),
            saveDir ? el('p', { class: 'small', text: T('Empfangene Dateien landen im Ordner „%s“.', saveDir.name) })
                : el('p', { class: 'small muted', text: T('Beim ersten Empfang fragt der Browser einmal nach einem Ordner. Den Ordner „Downloads“ selbst gibt der Browser nicht frei, ein Unterordner darin geht.') }),
            btn(saveDir ? T('Ordner ändern') : T('Ordner wählen'), 'btn-second btn-sm', choose, 'download'));
    }
    if (canDisk()) dirStore.get().then(h => { if (h && h.kind === 'directory') { saveDir = h; drawSave(); } });

    /**
     * Annehmen: Eine Übertragung wird immer als Ganzes gespeichert.
     * Chrome und Edge schreiben jede Datei direkt in den gemerkten Ordner (beim ersten Mal fragt der Browser danach).
     * Andere Browser sammeln im Speicher und laden am Ende einmal herunter: eine Datei direkt, mehrere als ein ZIP.
     */
    async function acceptUi(t) {
        let where = { zip: true };
        if (canDisk()) {
            try {
                if (!(await dirAllowed(saveDir, true))) {
                    saveDir = await pickDir();
                    await dirStore.set(saveDir);
                    drawSave();
                }
                where = { dirHandle: saveDir, dirName: saveDir.name };
            } catch (e) {
                if (e && e.name === 'AbortError') return;   // Auswahl abgebrochen: die Anfrage bleibt stehen
                where = { zip: true };                      // Ordner geht hier nicht (z. B. gesperrt): dann wie die anderen Browser
            }
        }
        if (t.state === 'ask') eng.accept(t, where);
    }
    /** Fertige Übertragung aus dem Speicher herunterladen (eine Datei oder das ZIP) */
    const saveBundle = t => { if (t.bundle) CF.download(t.bundle.name, t.bundle.blob); };
    function drawTransfer(t) {
        let c = cards.get(t);
        if (!c) {
            c = { node: el('div', { class: 'card tight drop-item' }), samples: [], auto: false };
            cards.set(t, c);
            addCard(c.node);
            if (t.dir === 'in') CF.feedback && CF.feedback();
        }
        const who = t.name || T('Gerät');
        const inn = t.dir === 'in';
        const head = (title, x) => el('div', { class: 'drop-item__head' }, el('span', { class: 'drop-item__ico', icon: inn ? 'download' : 'upload' }), el('div', { class: 'drop-item__title', text: title }), x || null);
        const remove = ibtn('x', T('Entfernen'), () => { eng.forget(t); cards.delete(t); removeCard(c.node); });
        const names = t.files.length > 1 ? el('div', { class: 'small muted drop-names', text: t.files.slice(0, 4).map(f => f.name).join(', ') + (t.files.length > 4 ? ' …' : '') }) : null;
        c.node.className = 'card tight drop-item is-' + t.state + (inn ? ' is-in' : ' is-out');
        c.bar = c.info = null;
        if (t.state === 'ask') {
            const limit = CF.touch ? 200 : 500;
            const warn = !canDisk() && t.total > limit * 1024 * 1024
                ? el('div', { class: 'small drop-warn', text: T('Dieser Browser sammelt die Datei im Arbeitsspeicher. Bei dieser Größe kann das scheitern. Sicher geht es mit Chrome oder Edge am Computer.') }) : null;
            const hint = canDisk() ? (saveDir ? T('Wird im Ordner „%s“ gespeichert.', saveDir.name) : T('Der Browser fragt gleich einmal, in welchen Ordner gespeichert wird.'))
                : t.files.length > 1 && zipFits(t.files) ? T('Wird als ein ZIP in den Downloads gespeichert.') : T('Wird in den Downloads gespeichert.');
            fill(c.node, head(T('%s möchte %s senden', who, describe(t))), names, warn, el('div', { class: 'small muted', text: hint }),
                el('div', { class: 'row drop-ask' }, btn(T('Annehmen'), 'btn-primary btn-lg', () => acceptUi(t), 'check'), btn(T('Ablehnen'), 'btn-second btn-lg', () => eng.decline(t), 'x')));
        } else if (t.state === 'waiting' || t.state === 'queued') {
            fill(c.node, head(T('%s an %s', describe(t), who)), names,
                el('div', { class: 'row between' }, el('span', { class: 'muted small' }, el('span', { class: 'spinner' }), ' ' + (t.state === 'queued' ? T('Wartet auf die vorige Übertragung …') : T('Wartet auf Bestätigung …'))),
                    btn(T('Abbrechen'), 'btn-ghost btn-sm', () => eng.cancel(t))));
        } else if (t.state === 'active' || t.state === 'finishing') {
            c.bar = el('div', { class: 'drop-bar__in' });
            c.info = el('div', { class: 'small muted drop-info' });
            fill(c.node, head(inn ? T('Empfange %s von %s', describe(t), who) : T('Sende %s an %s', describe(t), who)), names,
                el('div', { class: 'drop-bar', role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': 100 }, c.bar),
                el('div', { class: 'row between nw' }, c.info, btn(T('Abbrechen'), 'btn-ghost btn-sm', () => eng.cancel(t))));
            tickOne(t, c);
        } else if (t.state === 'done') {
            const secs = Math.max(0.2, ((t.ended || Date.now()) - (t.started || t.at)) / 1000);
            const sum = el('div', { class: 'small muted', text: T('%s in %s, im Schnitt %s/s', fmtSize(t.total), fmtLeft(secs), fmtSize(t.total / secs)) });
            if (inn) {
                // Gespeichert wird die Übertragung als Ganzes: im Ordner liegt schon alles, sonst startet jetzt der eine Download
                let where, again = null;
                if (t.disk) where = T('Gespeichert im Ordner „%s“.', t.dirName || '');
                else if (t.bundle) {
                    where = t.bundle.zip ? T('Download gestartet: %s (alle %s Dateien)', t.bundle.name, t.files.length) : T('Download gestartet: %s', t.bundle.name);
                    let canShare = false;
                    const file = () => new File([t.bundle.blob], t.bundle.name, { type: t.bundle.blob.type });
                    try { canShare = CF.touch && !t.bundle.zip && !!navigator.canShare && navigator.canShare({ files: [file()] }); } catch (e) { canShare = false; }
                    again = el('div', { class: 'row' }, btn(T('Noch einmal speichern'), 'btn-second btn-sm', () => saveBundle(t), 'download'),
                        canShare ? btn(T('Teilen'), 'btn-second btn-sm', () => CF.share({ files: [file()] }), 'share') : null);
                    if (!c.auto) { c.auto = true; saveBundle(t); }
                } else {
                    // Zu groß für ein ZIP: dann doch einzeln, der Browser fragt dabei einmal nach
                    const rows = t.results.filter(r => r && r.blob);
                    where = T('Download gestartet: %s Dateien', rows.length);
                    const all = () => rows.forEach((r, i) => setTimeout(() => CF.download(r.name, r.blob), 400 * i));
                    again = el('div', { class: 'row' }, btn(T('Noch einmal speichern'), 'btn-second btn-sm', all, 'download'));
                    if (!c.auto) { c.auto = true; all(); }
                }
                fill(c.node, head(T('%s von %s empfangen', describe(t), who), remove), names, el('div', { class: 'small drop-ok', text: where }), again, sum);
            } else fill(c.node, head(T('%s an %s gesendet', describe(t), who), remove), sum);
        } else {
            const why = t.state === 'declined' ? (inn ? T('Abgelehnt') : T('%s hat abgelehnt', who))
                : t.state === 'canceled' ? T('Abgebrochen')
                : t.state === 'lost' ? T('Verbindung verloren') : T('Fehler bei der Übertragung');
            fill(c.node, head(describe(t), remove), el('div', { class: 'small drop-bad', text: why }));
        }
    }
    function tickOne(t, c) {
        if (!c.bar) return;
        const now = Date.now();
        c.samples.push([now, t.bytes]);
        while (c.samples.length > 2 && now - c.samples[0][0] > 4000) c.samples.shift();
        const a = c.samples[0], dt = (now - a[0]) / 1000;
        const rate = dt > 0.4 ? (t.bytes - a[1]) / dt : 0;
        const pct = t.total ? Math.min(100, t.bytes / t.total * 100) : 100;
        c.bar.style.width = pct.toFixed(1) + '%';
        c.bar.parentNode.setAttribute('aria-valuenow', String(Math.round(pct)));
        c.info.textContent = t.state === 'finishing' ? T('Wird abgeschlossen …')
            : Math.floor(pct) + ' % · ' + fmtSize(t.bytes) + ' / ' + fmtSize(t.total) + (rate > 0 ? ' · ' + fmtSize(rate) + '/s · ' + T('noch %s', fmtLeft((t.total - t.bytes) / rate)) : '');
    }
    const ticker = setInterval(() => { for (const [t, c] of cards) if (t.state === 'active' || t.state === 'finishing') tickOne(t, c); }, 500);

    /* Bildschirm anlassen, solange etwas läuft: Geht das Handy mittendrin in die Sperre, reißt die Verbindung ab */
    let wake = null, waking = false;
    async function syncWake() {
        const want = running() && !document.hidden;
        if (!want) { if (wake) { const w = wake; wake = null; try { w.release(); } catch (e) { /* egal */ } } return; }
        if (wake || waking || !navigator.wakeLock) return;
        waking = true;
        try {
            const w = await navigator.wakeLock.request('screen');
            wake = w;
            w.addEventListener('release', () => { if (wake === w) wake = null; });
        } catch (e) { /* nicht erlaubt (Stromsparmodus): dann eben ohne */ }
        waking = false;
        if (!running()) syncWake();
    }
    document.addEventListener('visibilitychange', syncWake);

    /* Seite schließen, während etwas läuft: nachfragen */
    const onUnload = e => { if (running()) { e.preventDefault(); e.returnValue = ''; } };
    window.addEventListener('beforeunload', onUnload);
    // Kommt die Seite aus dem Zwischenspeicher des Browsers zurück („Zurück“), ist die Engine angehalten: neu laden
    const onShow = e => { if (e.persisted) location.reload(); };
    window.addEventListener('pageshow', onShow);

    /* Ein Browser, ein Gerät: Zwei Tabs hätten dieselbe Kennung und würden sich die Nachrichten wegnehmen. Der zuletzt geöffnete Tab übernimmt,
       außer im alten läuft gerade eine Übertragung. */
    let bc = null, passive = false;
    const claimed = Date.now();
    function goPassive() {
        if (passive) return;
        passive = true;
        eng.stop(false);   // nicht abmelden: der andere Tab ist dasselbe Gerät
        fill(root, el('div', { class: 'card drop-other' }, el('div', { class: 'drop-pulse', icon: 'wifi' }),
            el('div', { class: 'drop-empty__t', text: T('Drop läuft schon in einem anderen Tab') }),
            el('p', { class: 'muted small', text: T('In einem Browser ist immer nur ein Tab mit den anderen Geräten verbunden.') }),
            btn(T('Hier weitermachen'), 'btn-primary', () => location.reload(), 'refresh')));
    }
    try { bc = new BroadcastChannel('sm-drop:' + (CF.boot.base || '/')); } catch (e) { bc = null; }
    if (bc) {
        bc.onmessage = e => {
            const m = e.data || {};
            if (passive) return;
            if (m.t === 'claim') { if (running()) bc.postMessage({ t: 'busy' }); else goPassive(); }
            else if (m.t === 'busy' && Date.now() - claimed < 5000) goPassive();
        };
        bc.postMessage({ t: 'claim' });
    }

    drawMe();
    drawPeers();
    drawSave();
    // Mit anderen Tabs kurz warten, ob einer „besetzt“ meldet: Ein Lebenszeichen von hier würde dessen Übertragung abreißen lassen
    let starter = null;
    if (bc) starter = setTimeout(() => { if (!passive) eng.start(); }, 150);
    else eng.start();
    return () => {
        clearInterval(ticker);
        window.removeEventListener('dragover', onOver);
        window.removeEventListener('dragleave', onLeave);
        window.removeEventListener('drop', onDrop);
        document.removeEventListener('paste', onPaste);
        document.removeEventListener('visibilitychange', syncWake);
        window.removeEventListener('beforeunload', onUnload);
        window.removeEventListener('pageshow', onShow);
        if (bc) { bc.onmessage = null; try { bc.close(); } catch (e) { /* egal */ } }
        if (wake) { try { wake.release(); } catch (e) { /* egal */ } }
        clearTimeout(starter);
        eng.stop(true);
    };
}

/* ---------- 4. Selbsttest (?selftest=1, in der Suchmaschine ?a=tools&tool=drop&selftest=1) ---------- */

async function sha256(buf) {
    if (!(window.crypto && crypto.subtle)) return '';
    return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', buf))).map(b => b.toString(16).padStart(2, '0')).join('');
}

function selftest(root) {
    const rows = el('ol', { class: 'drop-test' });
    const sum = el('div', { class: 'drop-test__sum' }, el('span', { class: 'spinner' }), ' ' + T('Selbsttest läuft …'));
    const out = el('pre', { class: 'drop-test__json', 'data-selftest-result': true, hidden: true });
    fill(root, el('div', { class: 'stack' }, el('h2', { text: T('Selbsttest') }),
        el('p', { class: 'muted small', text: T('Zwei Geräte auf dieser Seite finden sich über die echte Vermittlung des Servers und schicken sich eine Testdatei über eine Direktverbindung.') }), sum, rows, out));
    root.setAttribute('data-selftest', 'running');
    const res = { ok: false, steps: [] };
    const step = (name, ok, detail) => {
        res.steps.push({ name, ok: !!ok, detail: detail == null ? '' : String(detail) });
        rows.append(el('li', { class: ok ? 'is-ok' : 'is-bad' }, el('b', { text: (ok ? '✓ ' : '✗ ') + name }), detail != null && detail !== '' ? el('span', { class: 'muted small', text: ' ' + detail }) : null));
        if (!ok) throw new Error(name);
    };
    const until = async (fn, ms, what) => {
        const end = Date.now() + ms;
        for (;;) {
            const v = fn();
            if (v) return v;
            if (Date.now() > end) throw new Error(T('Zeit abgelaufen: %s', what));
            await CF.sleep(50);
        }
    };
    let A = null, B = null;
    const gotB = { transfers: [], texts: [] }, gotA = { transfers: [] };
    (async () => {
        if (!window.RTCPeerConnection) step('WebRTC', false, T('Dieser Browser kann keine Direktverbindungen aufbauen (WebRTC fehlt oder ist abgeschaltet).'));
        const t0 = performance.now();
        const onA = (k, d) => { if (k === 'transfer') gotA.transfers.push(d); };
        const onB = (k, d) => { if (k === 'transfer') gotB.transfers.push(d); else if (k === 'text') gotB.texts.push(d); };
        A = new Engine({ name: 'Selbsttest A', dev: 'Test', filter: p => !!B && p.id === B.id, autoAccept: true, on: onA });
        A.start();
        await until(() => A.id, 15000, T('Gerät anmelden'));
        step(T('Vermittlung: Gerät A angemeldet'), /^[a-f0-9]{20}$/.test(A.id) && A.id !== A.tok.slice(0, 20), T('Kennung %s…', A.id.slice(0, 8)));
        B = new Engine({ name: 'Selbsttest B', dev: 'Test', filter: p => p.id === A.id, autoAccept: true, autoZip: true, on: onB });
        B.start();
        await until(() => B.id && A.peers.has(B.id) && B.peers.has(A.id), 20000, T('Geräte sehen sich'));
        step(T('Vermittlung: beide Geräte sehen sich, ohne Code und ohne Einrichten'), A.id !== B.id && A.peers.get(B.id).ep === B.ep, T('dasselbe Netzwerk'));
        await until(() => A.peers.get(B.id) && A.peers.get(B.id).state === 'open' && B.peers.get(A.id) && B.peers.get(A.id).state === 'open', 40000, T('Direktverbindung'));
        const tConn = performance.now() - t0;
        step(T('Direktverbindung steht (RTCDataChannel offen)'), true, Math.round(tConn) + ' ms, ' + T('%s Aufrufe beim Server', A.polls + B.polls));
        step(T('Verbunden über das eigene Netz, ohne fremde Server'), !A.peers.get(B.id).viaStun && !B.peers.get(A.id).viaStun);
        await until(() => B.peers.get(A.id).hi && A.peers.get(B.id).hi, 5000, 'hi');
        step(T('Namen ausgetauscht'), B.peers.get(A.id).name === A.name && A.peers.get(B.id).name === B.name, A.name + ', ' + B.name);

        // Testdatei: 2 MB Zufall, Prüfsumme vorher und nachher
        const size = 2 * 1024 * 1024;
        const data = new Uint8Array(size);
        for (let o = 0; o < size; o += 65536) crypto.getRandomValues(data.subarray(o, o + 65536));
        const hashA = await sha256(data.buffer);
        const t1 = performance.now();
        const tr = A.sendFiles(B.id, [new File([data], 'selbsttest.bin', { type: 'application/octet-stream' })]);
        step(T('Datei angeboten (2 MB Zufallsdaten)'), !!tr, hashA ? 'SHA-256 ' + hashA.slice(0, 16) + '…' : '');
        await until(() => tr.over && gotB.transfers.some(x => x.dir === 'in' && x.over), 60000, T('Übertragung'));
        const rb = gotB.transfers.find(x => x.dir === 'in' && x.over);
        const secs = (performance.now() - t1) / 1000;
        step(T('Übertragung abgeschlossen, von beiden Seiten bestätigt'), tr.state === 'done' && rb.state === 'done', fmtSize(size / secs) + '/s');
        const got = new Uint8Array(await rb.results[0].blob.arrayBuffer());
        const hashB = await sha256(got.buffer);
        let same = got.length === size;
        for (let i = 0; same && i < size; i++) if (got[i] !== data[i]) same = false;
        step(T('Prüfsumme beim Empfänger stimmt überein'), same && hashA === hashB, hashB ? 'SHA-256 ' + hashB.slice(0, 16) + '…' : T('Byte für Byte verglichen (SHA-256 gibt es nur über https)'));
        step(T('Pakete höchstens 16 KB groß'), B.stats.maxChunk === CHUNK && B.stats.chunks === size / CHUNK, T('%s Pakete, größtes %s Bytes', B.stats.chunks, B.stats.maxChunk));

        // Rückweg und Text mit Emojis (lange Texte werden gestückelt)
        const small = new Uint8Array(300000);
        crypto.getRandomValues(small.subarray(0, 65536));
        const back = B.sendFiles(A.id, [new File([small], 'zurück.bin')]);
        await until(() => back.over && gotA.transfers.some(x => x.dir === 'in' && x.over), 30000, T('Rückweg'));
        const ra = gotA.transfers.find(x => x.dir === 'in' && x.over);
        const gotBack = ra.state === 'done' ? new Uint8Array(await ra.results[0].blob.arrayBuffer()) : new Uint8Array(0);
        step(T('Rückweg: Datei von B nach A'), back.state === 'done' && gotBack.length === small.length && gotBack.every((v, i) => v === small[i]), ra.files[0].name);
        // Mehrere Dateien: im Speicher gesammelt kommen sie als ein ZIP an (so speichern Safari und Firefox eine Übertragung als Ganzes)
        const before = gotB.transfers.length;
        const m1 = new Uint8Array(70000), m2 = new Uint8Array(0), m3 = new TextEncoder().encode('Grüße aus dem Selbsttest');
        crypto.getRandomValues(m1.subarray(0, 65536));
        const multi = A.sendFiles(B.id, [new File([m1], 'eins.bin'), new File([m2], 'leer.bin'), new File([m3], 'drei äöü.txt'), new File([m3], 'drei äöü.txt')]);
        await until(() => multi.over && gotB.transfers.slice(before).some(x => x.dir === 'in' && x.over), 30000, T('mehrere Dateien'));
        const rm = gotB.transfers.slice(before).find(x => x.dir === 'in' && x.over);
        const zb = rm.bundle && rm.bundle.zip ? new Uint8Array(await rm.bundle.blob.arrayBuffer()) : new Uint8Array(0);
        const zv = new DataView(zb.buffer);
        const zipOk = zb.length > 22 && zv.getUint32(0, true) === 0x04034b50 && zv.getUint32(zb.length - 22, true) === 0x06054b50 && zv.getUint16(zb.length - 12, true) === 4
            && zv.getUint32(14, true) === ((crcUpdate(0xFFFFFFFF, m1) ^ 0xFFFFFFFF) >>> 0);
        step(T('Mehrere Dateien kommen als ein ZIP an'), multi.state === 'done' && rm.state === 'done' && rm.results.length === 4 && zipOk, rm.bundle ? rm.bundle.name + ', ' + fmtSize(zb.length) : '');

        const text = 'Grüße 👋 https://example.org/?q=ä ' + '😀x'.repeat(6000);
        A.sendText(B.id, text);
        await until(() => gotB.texts.length, 10000, 'Text');
        step(T('Text kommt unverändert an (auch lang und mit Emojis)'), gotB.texts[0].text === text, T('%s Zeichen', text.length));

        // Display-Sperre: Beim Zurückkommen fragt jedes Gerät nach, ob der Kanal noch lebt
        A.check();
        const pinged = !!A.peers.get(B.id).ping;
        await until(() => !A.peers.get(B.id).ping, PING_TIMEOUT, 'Ping');
        step(T('Lebenszeichen im Kanal (nach Display-Sperre oder App-Wechsel)'), pinged && A.peers.get(B.id).state === 'open');

        // Neu laden: dasselbe Token, also dieselbe Kennung. A sieht kein zweites Gerät und verbindet sich sofort neu.
        const oldId = B.id, oldEp = B.ep, tokB = B.tok, peersBefore = A.peers.size, t2 = performance.now();
        B.stop(false);   // wie ein Neuladen, bei dem die Abmeldung den Server nicht mehr erreicht
        B = new Engine({ name: 'Selbsttest B', dev: 'Test', tok: tokB, filter: p => p.id === A.id, autoAccept: true, autoZip: true, on: onB });
        B.start();
        await until(() => B.id && A.peers.get(B.id) && A.peers.get(B.id).ep === B.ep && A.peers.get(B.id).state === 'open' && B.peers.get(A.id) && B.peers.get(A.id).state === 'open', 40000, T('Neu verbinden'));
        step(T('Neu laden: gleiche Kennung, kein Doppelgänger, sofort wieder verbunden'), B.id === oldId && B.ep !== oldEp && A.peers.size === peersBefore, Math.round(performance.now() - t2) + ' ms');
        await until(() => !A.outbox.length && !B.outbox.length && !A.busy && !B.busy, 5000, 'Ruhe');
        step(T('Vermittlung ruht, sobald die Verbindung steht'), A.delay() >= POLL_IDLE && B.delay() >= POLL_IDLE, T('Lebenszeichen nur noch alle %s Sekunden', A.delay() / 1000));
        res.ok = true;
        res.connectMs = Math.round(tConn);
        res.bytes = size;
        res.mbPerSec = Math.round(size / secs / 1048576 * 10) / 10;
        res.sha256 = hashB;
        res.polls = A.polls + B.polls;
    })().catch(e => {
        res.ok = false;
        res.error = e.message;
        rows.append(el('li', { class: 'is-bad' }, el('b', { text: '✗ ' + e.message })));
    }).then(() => {
        if (A) A.stop(true);
        if (B) B.stop(true);
        fill(sum, CF.msg(res.ok ? 'ok' : 'danger', res.ok ? T('Selbsttest bestanden.') : T('Selbsttest fehlgeschlagen.')));
        out.textContent = JSON.stringify(res, null, 1);
        out.hidden = false;
        root.setAttribute('data-selftest', res.ok ? 'ok' : 'fail');
    });
    return () => { if (A) A.stop(true); if (B) B.stop(true); };
}

CF.views.drop = {
    mount(root, params) {
        return params.selftest ? selftest(root) : app(root, params);
    },
};
CF.Drop = { Engine, detectDev, fmtSize, makeZip, crcUpdate, CHUNK };
})();
