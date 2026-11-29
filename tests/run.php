<?php
/**
 * Drop – Tests der Funktionen auf dem Server (ohne Browser, ohne Netz). Die Datenbank liegt in einem Wegwerf-Ordner.
 *
 *   php tests/run.php
 *
 * Geprüft wird die Vermittlung: Lobby (IPv4, IPv6 /64, Tages-Salz), Raum, Nachrichten, Grenzen gegen Fluten, Aufräumen, Tempo,
 * dazu dass jeder Text der App eine englische Fassung hat.
 */
if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }

$root = dirname(__DIR__);
$tmp = sys_get_temp_dir() . '/drop-test-' . bin2hex(random_bytes(6));
mkdir($tmp, 0700, true);
define('DROP_VERSION', 'test');
define('DROP_ROOT', $root);
define('DROP_DATA', $tmp . '/data');
$_GET['lang'] = 'de';
require $root . '/app/lib.php';

$fails = [];
$count = 0;
function check(string $name, bool $ok, string $detail = ''): void
{
    global $fails, $count;
    $count++;
    if (!$ok) $fails[] = $name . ($detail !== '' ? '  (' . $detail . ')' : '');
}
function same(string $name, $want, $got): void
{
    check($name, $want === $got, 'erwartet ' . json_encode($want, JSON_UNESCAPED_UNICODE) . ', bekommen ' . json_encode($got, JSON_UNESCAPED_UNICODE));
}

/* ---------- Einrichtung ---------- */
$cfg = dropConfig();
check('Einrichtung: data/ mit Sperre, zufälligem Namen der Datenbank und Schlüssel', is_file(DROP_DATA . '/.htaccess') && is_file(DROP_DATA . '/config.php')
    && (bool)preg_match('/^drop_[a-f0-9]{24}\.sqlite$/', $cfg['db']) && strlen($cfg['secret']) === 64);
dropDb();
same('Datenbank: WAL-Modus', 'wal', strtolower((string)dropDb()->query('PRAGMA journal_mode')->fetchColumn()));

/* ---------- Lobby ---------- */
$t0 = 1800000000;
check('Gleiche IPv4-Adresse, gleiche Lobby, andere Adresse, andere Lobby', dropLobby('203.0.113.7', $t0) === dropLobby('203.0.113.7', $t0) && dropLobby('203.0.113.7', $t0) !== dropLobby('203.0.113.8', $t0));
check('IPv6 zählt das Netz des Anschlusses (/64), nicht das einzelne Gerät', dropLobby('2001:db8:1:2:aaaa::1', $t0) === dropLobby('2001:db8:1:2:ffff:1:2:3', $t0) && dropLobby('2001:db8:1:2::1', $t0) !== dropLobby('2001:db8:1:3::1', $t0));
check('IPv4 in IPv6-Schreibweise ist dieselbe Lobby', dropLobby('::ffff:203.0.113.7', $t0) === dropLobby('203.0.113.7', $t0));
check('Lobby wechselt jeden Tag und enthält die Adresse nicht', dropLobby('203.0.113.7', $t0) !== dropLobby('203.0.113.7', $t0 + 86400) && strlen(dropLobby('203.0.113.7', $t0)) === 32
    && strpos((string)file_get_contents(DROP_DATA . '/' . $cfg['db']), '203.0.113') === false);

/* ---------- Vermittlung ---------- */
$a = dropPoll(['name' => "Anna\x07", 'dev' => 'iPhone / Safari', 'room' => 'new'], '203.0.113.7', $t0);
check('Erstes Lebenszeichen gibt Kennung, Schlüssel und Raum', (bool)preg_match('/^[a-f0-9]{20}$/', $a['id']) && $a['key'] === dropKey($a['id']) && (bool)preg_match('/^\d{6}$/', $a['room']) && $a['peers'] === []);
$b = dropPoll(['name' => 'Ben', 'dev' => 'Windows PC / Chrome'], '203.0.113.7', $t0 + 1);
same('Zweites Gerät hinter derselben Adresse sieht das erste (ohne Steuerzeichen im Namen)', [['id' => $a['id'], 'name' => 'Anna', 'dev' => 'iPhone / Safari', 'via' => 'lan']], $b['peers']);
$c = dropPoll(['name' => 'Cem'], '198.51.100.9', $t0 + 1);
check('Fremde Adresse sieht niemanden', $c['peers'] === []);
$c = dropPoll(['id' => $c['id'], 'key' => $c['key'], 'name' => 'Cem', 'room' => $a['room']], '198.51.100.9', $t0 + 2);
same('Mit Raum-Code sieht das fremde Gerät den Raum, aber nicht die Lobby', [$a['id'] => 'room'], array_column($c['peers'], 'via', 'id'));
same('Falscher Raum-Code', 'code', dropPoll(['id' => $c['id'], 'key' => $c['key'], 'room' => '12ab'], '198.51.100.9', $t0 + 2)['roomErr']);
$forged = dropPoll(['id' => $a['id'], 'key' => str_repeat('0', 32)], '192.0.2.99', $t0 + 2);
check('Gefälschter Schlüssel: neue Kennung statt der fremden', $forged['id'] !== $a['id']);
dropPoll(['id' => $c['id'], 'key' => $c['key'], 'name' => 'Cem', 'room' => $a['room'], 'send' => [[$a['id'], '{"t":"offer"}'], [$b['id'], 'nicht sichtbar'], [$a['id'], str_repeat('x', DROP_MAX_BODY + 1)]]], '198.51.100.9', $t0 + 3);
$a2 = dropPoll(['id' => $a['id'], 'key' => $a['key'], 'name' => 'Anna', 'room' => $a['room']], '203.0.113.7', $t0 + 4);
same('Nachricht kommt an, aber nur bei sichtbaren Geräten und nicht zu groß', [[$c['id'], '{"t":"offer"}']], $a2['signals']);
check('Abgeholt ist gelöscht', dropPoll(['id' => $a['id'], 'key' => $a['key'], 'room' => $a['room']], '203.0.113.7', $t0 + 5)['signals'] === [] && (int)dropQ('SELECT COUNT(*) FROM signals')->fetchColumn() === 0);
for ($i = 0; $i < DROP_MAX_QUEUE + 20; $i++) dropPoll(['id' => $c['id'], 'key' => $c['key'], 'room' => $a['room'], 'send' => [[$a['id'], 'x']]], '198.51.100.9', $t0 + 6);
same('Postfach eines Geräts läuft nicht über', DROP_MAX_QUEUE, (int)dropQ('SELECT COUNT(*) FROM signals WHERE dst = ?', [$a['id']])->fetchColumn());
$full = '';
try { for ($i = 0; $i < DROP_MAX_LOBBY + 5; $i++) dropPoll([], '192.0.2.50', $t0 + 6); } catch (DropFail $e) { $full = $e->getMessage(); }
check('Eine Adresse kann die Lobby nicht fluten', $full !== '' && (int)dropQ('SELECT COUNT(*) FROM peers WHERE lobby = ?', [dropLobby('192.0.2.50', $t0)])->fetchColumn() === DROP_MAX_LOBBY);
check('Wer sich 25 Sekunden nicht meldet (Seite zu), wird nicht mehr gezeigt', dropPoll(['id' => $b['id'], 'key' => $b['key']], '203.0.113.7', $t0 + 5 + DROP_FRESH)['peers'] !== []
    && dropPoll(['id' => $b['id'], 'key' => $b['key']], '203.0.113.7', $t0 + 7 + DROP_FRESH)['peers'] === []);
dropLeave(['id' => $c['id'], 'key' => 'falsch']);
check('Abmelden nur mit Schlüssel', (bool)dropQ('SELECT 1 FROM peers WHERE id = ?', [$c['id']])->fetch());
dropLeave(['id' => $c['id'], 'key' => $c['key']]);
check('Abmelden löscht Gerät und seine Nachrichten', !dropQ('SELECT 1 FROM peers WHERE id = ?', [$c['id']])->fetch() && !dropQ('SELECT 1 FROM signals WHERE src = ?', [$c['id']])->fetch());
dropCleanup($t0 + 40 + DROP_FRESH + DROP_TTL);
check('Nach 60 Sekunden ohne Lebenszeichen ist alles weg', (int)dropQ('SELECT COUNT(*) FROM peers')->fetchColumn() === 0 && (int)dropQ('SELECT COUNT(*) FROM signals')->fetchColumn() === 0);

/* ---------- Tempo ---------- */
$okN = 0;
for ($i = 0; $i < 7; $i++) if (dropRateOk('test', 5, 60, '203.0.113.7', $t0)) $okN++;
same('Tempo: nach 5 Aufrufen ist Schluss', 5, $okN);
check('Tempo: andere Adresse und nächstes Zeitfenster sind frei', dropRateOk('test', 5, 60, '203.0.113.8', $t0) && dropRateOk('test', 5, 60, '203.0.113.7', $t0 + 60));
check('Tempo: die Adresse steht nicht in der Datenbank', (bool)preg_match('/^[a-f0-9]{64}$/', (string)dropQ('SELECT k FROM rate LIMIT 1')->fetchColumn()));

/* ---------- Herkunft ---------- */
$_SERVER['HTTP_SEC_FETCH_SITE'] = 'cross-site';
check('Fremde Seite darf die Vermittlung nicht benutzen', !dropSameOrigin());
$_SERVER['HTTP_SEC_FETCH_SITE'] = 'same-origin';
check('Eigene Seite darf', dropSameOrigin());
unset($_SERVER['HTTP_SEC_FETCH_SITE']);
$_SERVER['HTTP_HOST'] = 'drop.example.org';
$_SERVER['HTTP_ORIGIN'] = 'https://boese.example.net';
check('Ohne Sec-Fetch-Site zählt Origin', !dropSameOrigin());
$_SERVER['HTTP_ORIGIN'] = 'https://drop.example.org';
check('Origin der eigenen Adresse passt', dropSameOrigin());

/* ---------- Texte: alles hat eine englische Fassung ---------- */
$en = require $root . '/app/en.php';
$miss = [];
foreach (['app/lib.php', 'app/page.php'] as $f) {
    preg_match_all("~dropT\\('((?:[^'\\\\]|\\\\.)*)'~", (string)file_get_contents($root . '/' . $f), $m);
    foreach ($m[1] as $s) if (!isset($en[stripcslashes($s)])) $miss[] = $s;
}
check('Server: jeder Text hat eine englische Fassung', !$miss, implode(' | ', array_slice($miss, 0, 3)));
$keys = [];
foreach (['assets/en.js', 'assets/ui.js'] as $f) {
    preg_match_all("~'((?:[^'\\\\]|\\\\.)*)'\\s*:\\s*'~", (string)file_get_contents($root . '/' . $f), $m);
    foreach ($m[1] as $k) $keys[stripcslashes($k)] = true;
}
$miss = [];
foreach (['assets/drop.js', 'assets/ui.js', 'assets/start.js'] as $f) {
    preg_match_all("~\\bT\\(\\s*'((?:[^'\\\\]|\\\\.)*)'~", (string)file_get_contents($root . '/' . $f), $m);
    foreach ($m[1] as $s) if (!isset($keys[stripcslashes($s)]) && preg_match('/[a-zäöüß]/i', $s)) $miss[] = $s;
}
check('App: jeder Text hat eine englische Fassung', !$miss, implode(' | ', array_slice($miss, 0, 3)));

/* ---------- Sicherheit: die Seite lädt nichts von fremden Servern, die App baut kein HTML aus fremden Texten ---------- */
$page = (string)file_get_contents($root . '/app/page.php');
check('Seite: keine eingebetteten Skripte oder Stile', !preg_match('~<script(?![^>]*(src=|type="application/json"))|<style|\sstyle=|\son[a-z]+=~i', $page));
check('App: innerHTML nur für eigene SVGs', substr_count((string)file_get_contents($root . '/assets/drop.js'), 'innerHTML') === 1);

// Aufräumen
foreach ((array)glob(DROP_DATA . '/{,.}[!.]*', GLOB_BRACE) as $f) @unlink($f);
@rmdir(DROP_DATA);
@rmdir($tmp);

if ($fails) {
    echo count($fails) . ' von ' . $count . " Prüfungen fehlgeschlagen:\n";
    foreach ($fails as $f) echo '  ✗ ' . $f . "\n";
    exit(1);
}
echo 'Alle ' . $count . " Prüfungen bestanden.\n";
