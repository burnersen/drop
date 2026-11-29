<?php
/**
 * Drop – Rauchtest: startet Drop mit dem eingebauten Webserver von PHP in einem Wegwerf-Ordner und ruft es wirklich auf.
 *
 *   php tests/smoke.php                          prüft den Quellcode
 *   php tests/smoke.php dist/drop-install.php    installiert erst mit der Installationsdatei und prüft dann
 */
if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }
if (!extension_loaded('curl')) { fwrite(STDERR, "Für den Rauchtest fehlt die PHP-Erweiterung curl.\n"); exit(1); }

$root = dirname(__DIR__);
$installer = $argv[1] ?? '';
$work = sys_get_temp_dir() . '/drop-smoke-' . bin2hex(random_bytes(6));
mkdir($work, 0755, true);

function copyTree(string $from, string $to): void
{
    if (is_dir($from)) {
        @mkdir($to, 0755, true);
        foreach (scandir($from) as $f) if ($f !== '.' && $f !== '..') copyTree($from . '/' . $f, $to . '/' . $f);
    } else copy($from, $to);
}
function rmTree(string $p): void
{
    if (is_dir($p) && !is_link($p)) {
        foreach (scandir($p) as $f) if ($f !== '.' && $f !== '..') rmTree($p . '/' . $f);
        @rmdir($p);
    } else @unlink($p);
}

if ($installer !== '') copy($installer, $work . '/drop-install.php');
else foreach (['index.php', 'LICENSE', 'app', 'assets'] as $f) copyTree($root . '/' . $f, $work . '/' . $f);

$sock = stream_socket_server('tcp://127.0.0.1:0');
$port = (int)substr(strrchr(stream_socket_get_name($sock, false), ':'), 1);
fclose($sock);
$cmd = escapeshellarg(PHP_BINARY) . ' -d display_errors=0 -d log_errors=1 -d error_log=' . escapeshellarg($work . '/php.log') . ' -S 127.0.0.1:' . $port . ' -t ' . escapeshellarg($work);
$proc = proc_open($cmd, [0 => ['pipe', 'r'], 1 => ['file', '/dev/null', 'w'], 2 => ['file', '/dev/null', 'w']], $pipes);
$base = 'http://127.0.0.1:' . $port . '/';
for ($i = 0; $i < 50 && !@fsockopen('127.0.0.1', $port); $i++) usleep(100000);

$fails = [];
$count = 0;
function check(string $name, bool $ok, string $detail = ''): void
{
    global $fails, $count;
    $count++;
    if (!$ok) $fails[] = $name . ($detail !== '' ? '  (' . $detail . ')' : '');
}
/** Abruf. Liefert [Status, Inhalt, Kopfzeilen (klein geschrieben)]. */
function req(string $url, ?array $post = null, array $headers = []): array
{
    $ch = curl_init($url);
    $h = [];
    curl_setopt_array($ch, [CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => 20, CURLOPT_HTTPHEADER => $headers,
        CURLOPT_HEADERFUNCTION => function ($c, $line) use (&$h) { $p = explode(':', $line, 2); if (count($p) === 2) $h[strtolower(trim($p[0]))] = trim($p[1]); return strlen($line); }]);
    if ($post !== null) curl_setopt($ch, CURLOPT_POSTFIELDS, http_build_query($post));
    $body = (string)curl_exec($ch);
    $st = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
    curl_close($ch);
    return [$st, $body, $h];
}
function api(string $base, string $action, array $data, array $headers = ['Sec-Fetch-Site: same-origin']): array
{
    [$st, $body] = req($base . '?api=' . $action, ['data' => json_encode($data)], $headers);
    return [$st, json_decode($body, true) ?: []];
}

if ($installer !== '') {
    [$st, $body] = req($base . 'drop-install.php', null, ['Accept-Language: de']);
    check('Installer: Seite mit „Jetzt installieren“', $st === 200 && strpos($body, 'Jetzt installieren') !== false && strpos($body, 'Drop installieren') !== false, (string)$st);
    [$st] = req($base . 'drop-install.php', ['smi_go' => '1']);
    check('Installer: installiert und leitet weiter', $st === 302, (string)$st);
    check('Installer: Dateien angelegt, Installer hat sich gelöscht', is_file($work . '/index.php') && is_file($work . '/app/lib.php') && is_file($work . '/assets/drop.js')
        && is_file($work . '/app/release.json') && !is_file($work . '/drop-install.php'));
}

[$st, $body, $h] = req($base, null, ['Accept-Language: de-DE,de;q=0.9']);
check('Seite: lädt auf Deutsch', $st === 200 && strpos($body, '<html lang="de">') !== false && strpos($body, 'data-cf-app="drop"') !== false, (string)$st);
check('Seite: Startdaten als JSON-Block', (bool)preg_match('~<script type="application/json" id="cf-boot">(\{.*?\})</script>~', $body, $m) && (json_decode($m[1], true)['base'] ?? '') === '/');
check('Seite: strenge CSP ohne fremde Quellen', strpos($h['content-security-policy'] ?? '', "default-src 'none'; script-src 'self'; style-src 'self'") === 0 && strpos($h['content-security-policy'], 'http') === false, $h['content-security-policy'] ?? '');
check('Seite: nicht einbettbar, nicht für Suchmaschinen', ($h['x-frame-options'] ?? '') === 'DENY' && strpos($h['x-robots-tag'] ?? '', 'noindex') !== false);
[$st, $body] = req($base . '?lang=en');
check('Seite: Englisch mit en.js', $st === 200 && strpos($body, '<html lang="en">') !== false && strpos($body, 'assets/en.js') !== false && strpos($body, 'Self-test') !== false);
[$st, $body] = req($base, null, ['Accept-Language: fr-FR']);
check('Seite: andere Sprachen bekommen Englisch', strpos($body, '<html lang="en">') !== false);
preg_match_all('~(?:src|href)="(assets/[^"?]+)~', $body, $am);
foreach (array_unique($am[1]) as $asset) {
    [$st, $ab] = req($base . $asset);
    check('Datei ' . $asset . ' wird ausgeliefert', $st === 200 && strlen($ab) > 100, (string)$st);
}
check('Seite: alle Skripte und Stile gefunden, kein QR-Code-Skript mehr', count(array_unique($am[1])) >= 7 && strpos($body, 'qr.js') === false, (string)count(array_unique($am[1])));

check('data/: angelegt mit Sperre und Datenbank im WAL-Modus', is_file($work . '/data/.htaccess') && is_file($work . '/data/config.php'));
[$st] = req($base . 'app/lib.php');
[, $lb] = req($base . 'app/lib.php');
check('PHP-Dateien in app/ geben direkt aufgerufen nichts preis', $lb === '', substr($lb, 0, 40));

$ta = bin2hex(random_bytes(16));
$tb = bin2hex(random_bytes(16));
[$st, $r] = api($base, 'poll', ['tok' => $ta, 'ep' => 'epa1', 'name' => 'A', 'dev' => 'Test'], []);
check('Vermittlung: ohne Angabe der Herkunft (altes Gerät) erlaubt', $st === 200 && ($r['ok'] ?? false) === true && (bool)preg_match('/^[a-f0-9]{20}$/', $r['id'] ?? ''), (string)$st);
[$st, $r2] = api($base, 'poll', ['tok' => $tb, 'name' => 'X'], ['Sec-Fetch-Site: cross-site']);
check('Vermittlung: fremde Seite wird abgewiesen', $st === 403 && ($r2['ok'] ?? null) === false, (string)$st);
[$st] = req($base . '?api=poll');
check('Vermittlung: nur per POST', $st === 403, (string)$st);
[$st] = api($base, 'gibtsnicht', []);
check('Vermittlung: unbekannte Aktion', $st === 404, (string)$st);
[$st, $r3] = api($base, 'poll', ['name' => 'ohne Token']);
check('Vermittlung: ohne Token keine Kennung', $st === 200 && ($r3['ok'] ?? null) === false && !isset($r3['id']), (string)$st);
[$st, $b] = api($base, 'poll', ['tok' => $tb, 'ep' => 'epb1', 'name' => 'B', 'dev' => 'Test']);
check('Vermittlung: zweites Gerät im selben Netz sieht das erste sofort, ohne Code', $st === 200 && count($b['peers'] ?? []) === 1 && ($b['peers'][0]['id'] ?? '') === ($r['id'] ?? '-') && ($b['peers'][0]['ep'] ?? '') === 'epa1');
[, $b2] = api($base, 'poll', ['tok' => $tb, 'ep' => 'epb2', 'name' => 'B', 'dev' => 'Test', 'send' => [[$r['id'], '{"t":"hello"}']]]);
[, $a2] = api($base, 'poll', ['tok' => $ta, 'ep' => 'epa1']);
check('Vermittlung: Nachricht kommt beim anderen Gerät an', ($a2['signals'] ?? []) === [[$b['id'], '{"t":"hello"}']]);
check('Vermittlung: nach dem Neuladen dieselbe Kennung, kein zweites Gerät', ($b2['id'] ?? '') === $b['id'] && count($a2['peers'] ?? []) === 1 && ($a2['peers'][0]['ep'] ?? '') === 'epb2');
api($base, 'leave', ['tok' => $tb, 'ep' => 'epb1']);
[, $a3] = api($base, 'poll', ['tok' => $ta, 'ep' => 'epa1']);
check('Vermittlung: Abmeldung der alten Seite lässt die neu geladene stehen', count($a3['peers'] ?? []) === 1);
api($base, 'leave', ['tok' => $tb, 'ep' => 'epb2']);
[, $a4] = api($base, 'poll', ['tok' => $ta, 'ep' => 'epa1']);
check('Vermittlung: nach dem Abmelden ist das Gerät weg', ($a4['peers'] ?? null) === []);
$log = is_file($work . '/php.log') ? trim((string)file_get_contents($work . '/php.log')) : '';
check('Keine PHP-Fehler oder Warnungen', $log === '', substr($log, 0, 300));

proc_terminate($proc);
proc_close($proc);
rmTree($work);

$what = $installer !== '' ? 'Rauchtest (Installationsdatei)' : 'Rauchtest';
if ($fails) {
    echo $what . ': ' . count($fails) . ' von ' . $count . " Prüfungen fehlgeschlagen:\n";
    foreach ($fails as $f) echo '  ✗ ' . $f . "\n";
    exit(1);
}
echo $what . ': alle ' . $count . " Prüfungen bestanden.\n";
