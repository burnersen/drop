/* Drop – kleine Grundlage für die Oberfläche: Startdaten, Sprache, Symbole, Bausteine, Dialoge, Meldungen, Aufruf an den Server.
   Eine schlanke Fassung der Bausteine aus der „Suchmaschine“ (gleicher Autor, AGPL), damit assets/drop.js in beiden Projekten gleich bleibt. */
(function () {
'use strict';
const CF = window.CF = window.CF || {};

/* ---------- Startdaten (app/page.php schreibt sie als JSON in die Seite) ---------- */

try { CF.boot = JSON.parse(document.getElementById('cf-boot').textContent); } catch (e) { CF.boot = {}; }
CF.lang = CF.boot.lang === 'en' ? 'en' : 'de';
/** Handy oder Tablet (Finger statt Maus) */
CF.touch = !!(window.matchMedia && matchMedia('(pointer: coarse)').matches);

/* Ebene für Dialoge und Meldungen: hängt am Ende der Seite */
CF.layer = document.createElement('div');
CF.layer.className = 'cf cf-layer';
document.body.append(CF.layer);

/* ---------- Sprache: Deutsch steht im Code, Englisch in en.js ---------- */

function T(s, ...args) {
    let r = s;
    if (CF.lang === 'en') {
        if (CF.EN && Object.prototype.hasOwnProperty.call(CF.EN, s)) r = CF.EN[s];
        else if (Object.prototype.hasOwnProperty.call(EN, s)) r = EN[s];
    }
    args.forEach(a => { r = r.replace('%s', a); });
    return r;
}
const EN = {
    'Schließen': 'Close', 'Kopiert': 'Copied', 'Kopieren nicht möglich': 'Cannot copy', 'Kopieren': 'Copy', 'Teilen': 'Share', 'Entfernen': 'Remove', 'Abbrechen': 'Cancel',
    'Link kopieren': 'Copy link', 'Text': 'Text', 'Keine Verbindung zum Server.': 'No connection to the server.',
    'Der Server hat nicht richtig geantwortet.': 'The server did not answer properly.', 'Fehler': 'Error',
    'Drop konnte nicht starten: %s': 'Drop could not start: %s', '%s Zeichen': '%s characters',
};
CF.T = T;
CF.locale = () => (CF.lang === 'en' ? 'en-GB' : 'de-DE');

/* ---------- Symbole (im Stil von Lucide, ISC-Lizenz) ---------- */

const I = {
    qr: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><path d="M14 14h3v3h-3zM20 14v.01M14 20v.01M17 20h4v-3"/>',
    x: '<path d="M18 6 6 18M6 6l12 12"/>',
    check: '<path d="M20 6 9 17l-5-5"/>',
    copy: '<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
    download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3"/>',
    upload: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12"/>',
    share: '<circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="m8.6 13.5 6.8 4M15.4 6.5l-6.8 4"/>',
    link: '<path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7"/><path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"/>',
    external: '<path d="M15 3h6v6M10 14 21 3M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
    alert: '<path d="m21.7 18-8-14a2 2 0 0 0-3.4 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.7-3Z"/><path d="M12 9v4M12 17h.01"/>',
    info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4M12 8h.01"/>',
    wifi: '<path d="M5 12.6a10 10 0 0 1 14 0M1.4 9a15 15 0 0 1 21.2 0M8.5 16.4a5 5 0 0 1 7 0M12 20h.01"/>',
    text: '<path d="M17 6.1H3M21 12.1H3M15.1 18H3"/>',
    monitor: '<rect x="2" y="3" width="20" height="14" rx="2"/><path d="M8 21h8M12 17v4"/>',
    phoneDev: '<rect x="5" y="2" width="14" height="20" rx="2.5"/><path d="M12 18h.01"/>',
    logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"/>',
    refresh: '<path d="M3 12a9 9 0 0 1 9-9 9.8 9.8 0 0 1 6.7 2.7L21 8"/><path d="M21 3v5h-5M21 12a9 9 0 0 1-9 9 9.8 9.8 0 0 1-6.7-2.7L3 16"/><path d="M8 16H3v5"/>',
};
CF.icon = (name, cls) => '<svg class="i' + (cls ? ' ' + cls : '') + '" viewBox="0 0 24 24" aria-hidden="true">' + (I[name] || I.info) + '</svg>';

/* ---------- Bausteine ---------- */

/** Baut ein Element. Fremde Texte kommen immer über „text“ oder als Kind hinein, nie als HTML. */
function el(tag, props, ...kids) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
        if (v == null || v === false) continue;
        if (k === 'class') e.className = v;
        else if (k === 'text') e.textContent = v;
        else if (k === 'icon') e.innerHTML = CF.icon(v);   // nur eigene SVGs
        else if (k === 'style' && typeof v === 'object') Object.assign(e.style, v);
        else if (k.startsWith('on') && typeof v === 'function') e.addEventListener(k.slice(2), v);
        else if (k === 'value') e.value = v;
        else e.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids.flat(3)) if (kid != null && kid !== false) e.append(kid);
    return e;
}
function fill(node, ...kids) { node.replaceChildren(...kids.flat(3).filter(k => k != null && k !== false)); return node; }
function btn(label, cls, onclick, iconName, attrs) {
    const b = el('button', Object.assign({ class: 'btn ' + (cls || 'btn-second'), type: 'button', onclick }, attrs || {}));
    if (iconName) b.insertAdjacentHTML('beforeend', CF.icon(iconName));
    if (label) b.append(el('span', { text: label }));
    return b;
}
function ibtn(name, title, onclick, cls) {
    return el('button', { class: 'ibtn' + (cls ? ' ' + cls : ''), type: 'button', title, 'aria-label': title, icon: name, onclick });
}
function input(props) { return el('input', Object.assign({ class: 'in' }, props || {})); }
function msg(kind, text, iconName) {
    const m = el('div', { class: 'msg ' + kind });
    m.insertAdjacentHTML('beforeend', CF.icon(iconName || (kind === 'ok' ? 'check' : kind === 'info' ? 'info' : 'alert')));
    m.append(typeof text === 'string' ? el('div', { text }) : text);
    return m;
}
function badge(text, kind) { return el('span', { class: 'badge' + (kind ? ' ' + kind : ''), text }); }
Object.assign(CF, { el, fill, btn, ibtn, input, msg, badge });

/* ---------- Meldungen und Dialoge ---------- */

let toastBox = null;
CF.toast = (text, kind, ms) => {
    if (!toastBox) { toastBox = el('div', { class: 'toasts', 'aria-live': 'polite' }); CF.layer.append(toastBox); }
    const t = el('div', { class: 'toast ' + (kind || 'ok') });
    t.insertAdjacentHTML('beforeend', CF.icon(kind === 'bad' || kind === 'warn' ? 'alert' : kind === 'info' ? 'info' : 'check'));
    t.append(el('span', { text }));
    toastBox.append(t);
    setTimeout(() => { t.style.transition = 'opacity .3s'; t.style.opacity = '0'; setTimeout(() => t.remove(), 320); }, ms || 2600);
};

const openDialogs = [];
CF.modal = (opts) => {
    const close = () => {
        if (!ov.isConnected) return;
        ov.remove();
        const i = openDialogs.indexOf(api);
        if (i >= 0) openDialogs.splice(i, 1);
        if (opts.onClose) opts.onClose();
    };
    const head = el('div', { class: 'dh' }, el('h3', { text: opts.title || '' }), ibtn('x', T('Schließen'), close));
    const body = el('div', { class: 'db' }, opts.body);
    const foot = opts.actions && opts.actions.length ? el('div', { class: 'df' }, opts.actions) : null;
    const dlg = el('div', { class: 'dialog', role: 'dialog', 'aria-modal': 'true' }, head, body, foot);
    const ov = el('div', { class: 'overlay', onclick: e => { if (e.target === ov) close(); } }, dlg);
    CF.layer.append(ov);
    const api = { close, body, dlg, foot };
    openDialogs.push(api);
    setTimeout(() => { const f = dlg.querySelector('[autofocus]'); if (f) f.focus(); }, 30);
    return api;
};
document.addEventListener('keydown', e => { if (e.key === 'Escape' && openDialogs.length) openDialogs[openDialogs.length - 1].close(); });

/* ---------- Kleine Helfer ---------- */

CF.uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
CF.sleep = ms => new Promise(r => setTimeout(r, ms));
CF.copy = async (text) => {
    let ok = false;
    try { await navigator.clipboard.writeText(text); ok = true; } catch (e) {
        const ta = el('textarea', { style: { position: 'fixed', top: '-1000px', opacity: '0' } });
        ta.value = text;
        document.body.append(ta);
        ta.select();
        try { ok = document.execCommand('copy'); } catch (e2) { ok = false; }
        ta.remove();
    }
    CF.toast(ok ? T('Kopiert') : T('Kopieren nicht möglich'), ok ? 'ok' : 'bad', 1400);
    return ok;
};
CF.download = (name, blob) => {
    const url = URL.createObjectURL(blob);
    const a = el('a', { href: url, download: name });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
};
CF.share = async (data) => {
    if (navigator.share) { try { await navigator.share(data); return true; } catch (e) { return false; } }
    return false;
};
/** Öffnet einen Link in neuem Tab, ohne der Zielseite etwas zu verraten */
CF.openUrl = (url) => {
    const a = el('a', { href: url, target: '_blank', rel: 'noopener noreferrer' });
    document.body.append(a);
    a.click();
    a.remove();
};
/** Kurzes Zeichen, wenn etwas ankommt (nur wo das Gerät vibrieren kann) */
CF.feedback = () => { try { if (navigator.vibrate) navigator.vibrate(40); } catch (e) { /* egal */ } };

/* ---------- Server ---------- */

/** Adresse einer Aktion der Vermittlung */
CF.apiUrl = action => (CF.boot.base || './') + '?api=' + encodeURIComponent(action);

/** Aufruf an den eigenen Server: POST ?api=<aktion> mit data (JSON). Fehler kommen als Error mit der Meldung des Servers. */
CF.api = async (action, data) => {
    const body = new URLSearchParams();
    body.set('data', JSON.stringify(data || {}));
    let res;
    try {
        res = await fetch(CF.apiUrl(action), { method: 'POST', body, credentials: 'same-origin', cache: 'no-store' });
    } catch (e) {
        const err = new Error(T('Keine Verbindung zum Server.'));
        err.offline = true;
        throw err;
    }
    let j = null;
    try { j = await res.json(); } catch (e) { /* kein JSON */ }
    if (!j) throw new Error(T('Der Server hat nicht richtig geantwortet.') + ' (' + res.status + ')');
    if (j.ok === false) throw new Error(j.message || T('Fehler'));
    return j;
};

CF.views = CF.views || {};
})();
