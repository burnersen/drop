<?php
/**
 * Drop – Dateien und Texte direkt von Gerät zu Gerät (WebRTC), mit PHP und SQLite nur für den Verbindungsaufbau.
 *
 * Diese Datei ist der einzige Einstieg. Alles Weitere liegt in app/ (PHP) und assets/ (Skripte und Stile für den Browser).
 * Der Ordner data/ entsteht beim ersten Aufruf von selbst (Datenbank und ein geheimer Schlüssel) und ist von außen gesperrt.
 *
 * Lizenz: GNU Affero General Public License v3.0, siehe Datei LICENSE.
 */

define('DROP_VERSION', '1.2.0');
define('DROP_ROOT', __DIR__);
defined('DROP_DATA') || define('DROP_DATA', __DIR__ . '/data');   // die Tests nehmen einen eigenen Ordner

if (PHP_VERSION_ID < 80000) {
    http_response_code(500);
    header('Content-Type: text/plain; charset=utf-8');
    exit('Drop braucht PHP 8.0 oder neuer. / Drop needs PHP 8.0 or newer.');
}

require __DIR__ . '/app/lib.php';
dropMain();
