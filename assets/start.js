/* Drop – startet die App im Kasten <div data-cf-app>. Wird als letztes Skript geladen. */
(function () {
'use strict';
const CF = window.CF;
const host = document.querySelector('[data-cf-app]');
if (!CF || !host || !CF.views.drop) return;
// Werte aus der Adresse: ?room=123456, ?selftest=1
const params = {};
new URLSearchParams(location.search).forEach((v, k) => { params[k] = v; });
let cleanup = null;
host.replaceChildren();
try {
    cleanup = CF.views.drop.mount(host, params) || null;
} catch (e) {
    host.replaceChildren(CF.msg('danger', CF.T('Drop konnte nicht starten: %s', e.message)));
    if (window.console) console.error(e);
}
// Beim Verlassen der Seite abmelden, damit das Gerät bei den anderen sofort verschwindet
window.addEventListener('pagehide', () => { if (typeof cleanup === 'function') { try { cleanup(); } catch (e) { /* egal */ } } });
})();
