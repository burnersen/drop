<?php
/**
 * Drop – Tests der Funktionen auf dem Server (ohne Browser, ohne Netz). Die Datenbank liegt in einem Wegwerf-Ordner.
 *
 *   php tests/run.php
 *
 * Geprüft wird die Vermittlung: Lobby (IPv4, IPv6 /64, Tages-Salz), Kennung aus dem Token, Neuladen ohne Doppelgänger, Nachrichten, Grenzen gegen Fluten, Aufräumen, Tempo,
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
$tA = str_repeat('a1', 16);
$tB = str_repeat('b2', 16);
$tC = str_repeat('c3', 16);
$A = ['tok' => $tA, 'ep' => 'epa1', 'name' => "Anna\x07", 'dev' => 'iPhone / Safari'];
$B = ['tok' => $tB, 'ep' => 'epb1', 'name' => 'Ben', 'dev' => 'Windows PC / Chrome'];
$C = ['tok' => $tC, 'ep' => 'epc1', 'name' => 'Cem'];
$a = dropPoll($A, '203.0.113.7', $t0);
check('Erstes Lebenszeichen gibt die Kennung, errechnet aus dem Token, ohne Schlüssel und ohne Raum', (bool)preg_match('/^[a-f0-9]{20}$/', $a['id']) && $a['id'] === dropId($tA)
    && strpos($a['id'], substr($tA, 0, 8)) === false && $a['peers'] === [] && !isset($a['key']) && !isset($a['room']));
$b = dropPoll($B, '203.0.113.7', $t0 + 1);
same('Zweites Gerät hinter derselben Adresse sieht das erste sofort, ohne Code (ohne Steuerzeichen im Namen)', [['id' => $a['id'], 'name' => 'Anna', 'dev' => 'iPhone / Safari', 'ep' => 'epa1']], $b['peers']);
$c = dropPoll($C, '198.51.100.9', $t0 + 1);
check('Fremde Adresse sieht niemanden', $c['peers'] === []);
check('Räume gibt es nicht mehr, ein Raum-Code öffnet nichts', dropPoll($C + ['room' => '123456'], '198.51.100.9', $t0 + 1)['peers'] === []
    && array_column(dropPoll($A + ['room' => '123456'], '203.0.113.7', $t0 + 1)['peers'], 'id') === [$b['id']]);
$A['ep'] = 'epa2';
$a = dropPoll($A, '203.0.113.7', $t0 + 2);
same('Neu laden: gleiches Token, gleiche Kennung, nur das Kennzeichen des Seitenaufrufs ist neu', [dropId($tA) => 'epa2'], array_column(dropPoll($B, '203.0.113.7', $t0 + 2)['peers'], 'ep', 'id'));
same('Neu laden hinterlässt keinen Doppelgänger', 2, (int)dropQ('SELECT COUNT(*) FROM peers WHERE lobby = ?', [dropLobby('203.0.113.7', $t0)])->fetchColumn());
dropLeave(['tok' => $tA, 'ep' => 'epa1']);
check('Verspätete Abmeldung der alten Seite trägt die neu geladene nicht aus', (bool)dropQ('SELECT 1 FROM peers WHERE id = ?', [$a['id']])->fetch());
$refused = 0;
foreach ([[], ['tok' => 'kurz'], ['tok' => str_repeat('g', 32)], ['id' => $a['id'], 'key' => str_repeat('0', 32)]] as $bad) {
    try { dropPoll($bad, '192.0.2.99', $t0 + 2); } catch (DropFail $e) { $refused++; }
}
same('Ohne gültiges Token gibt es keine Kennung', 4, $refused);
check('Wer nur die Kennung eines Geräts kennt, kann sich nicht als dieses Gerät ausgeben', dropPoll(['tok' => $a['id'] . str_repeat('0', 12)], '203.0.113.7', $t0 + 2)['id'] !== $a['id']);
dropLeave(['tok' => $a['id'] . str_repeat('0', 12)]);
dropPoll($B + ['send' => [[$a['id'], '{"t":"offer"}'], [$c['id'], 'nicht sichtbar'], [$a['id'], str_repeat('x', DROP_MAX_BODY + 1)]]], '203.0.113.7', $t0 + 3);
$a2 = dropPoll($A, '203.0.113.7', $t0 + 4);
same('Nachricht kommt an, aber nur bei sichtbaren Geräten und nicht zu groß', [[$b['id'], '{"t":"offer"}']], $a2['signals']);
check('Gerät in einem anderen Netz bekommt nichts', dropPoll($C, '198.51.100.9', $t0 + 4)['signals'] === []);
check('Abgeholt ist gelöscht', dropPoll($A, '203.0.113.7', $t0 + 5)['signals'] === [] && (int)dropQ('SELECT COUNT(*) FROM signals')->fetchColumn() === 0);
for ($i = 0; $i < DROP_MAX_QUEUE + 20; $i++) dropPoll($B + ['send' => [[$a['id'], 'x']]], '203.0.113.7', $t0 + 6);
same('Postfach eines Geräts läuft nicht über', DROP_MAX_QUEUE, (int)dropQ('SELECT COUNT(*) FROM signals WHERE dst = ?', [$a['id']])->fetchColumn());
$full = '';
try { for ($i = 0; $i < DROP_MAX_LOBBY + 5; $i++) dropPoll(['tok' => bin2hex(random_bytes(16))], '192.0.2.50', $t0 + 6); } catch (DropFail $e) { $full = $e->getMessage(); }
check('Eine Adresse kann die Lobby nicht fluten', $full !== '' && (int)dropQ('SELECT COUNT(*) FROM peers WHERE lobby = ?', [dropLobby('192.0.2.50', $t0)])->fetchColumn() === DROP_MAX_LOBBY);
check('Wer sich 25 Sekunden nicht meldet (Seite zu), wird nicht mehr gezeigt', dropPoll($B, '203.0.113.7', $t0 + 5 + DROP_FRESH)['peers'] !== []
    && dropPoll($B, '203.0.113.7', $t0 + 7 + DROP_FRESH)['peers'] === []);
dropLeave(['tok' => 'falsch']);
dropLeave(['tok' => $b['id'] . str_repeat('0', 12)]);
check('Abmelden nur mit dem Token des Geräts', (bool)dropQ('SELECT 1 FROM peers WHERE id = ?', [$b['id']])->fetch());
dropLeave(['tok' => $tB, 'ep' => 'epb1']);
check('Abmelden löscht Gerät und seine Nachrichten', !dropQ('SELECT 1 FROM peers WHERE id = ?', [$b['id']])->fetch() && !dropQ('SELECT 1 FROM signals WHERE src = ?', [$b['id']])->fetch());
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
// Ein einzelnes ' mitten in einem Text macht die ganze Datei unlesbar, dann bliebe die App still und leise deutsch
$broken = [];
foreach (explode("\n", (string)file_get_contents($root . '/assets/en.js')) as $i => $line) {
    if (strncmp($line, "    '", 5) === 0 && !preg_match("~^    '(?:[^'\\\\]|\\\\.)*': '(?:[^'\\\\]|\\\\.)*',$~", $line)) $broken[] = 'Zeile ' . ($i + 1);
}
check('App: englische Texte sind gültiges JavaScript', $i > 50 && !$broken, implode(', ', $broken));

/* ---------- Sicherheit: die Seite lädt nichts von fremden Servern, die App baut kein HTML aus fremden Texten ---------- */
$page = (string)file_get_contents($root . '/app/page.php');
check('Seite: keine eingebetteten Skripte oder Stile', !preg_match('~<script(?![^>]*(src=|type="application/json"))|<style|\sstyle=|\son[a-z]+=~i', $page));
check('App: kein innerHTML, fremde Texte werden nie zu HTML', substr_count((string)file_get_contents($root . '/assets/drop.js'), 'innerHTML') === 0);
$all = '';
foreach (['app/lib.php', 'app/page.php', 'app/en.php', 'assets/drop.js', 'assets/en.js', 'assets/drop.css', 'assets/start.js', 'assets/ui.js'] as $f) $all .= (string)file_get_contents($root . '/' . $f);
check('Reiner WLAN-Fokus: keine Räume, Einladungslinks oder QR-Codes mehr im Code', !preg_match('~room|Raum|invite|Einladung|\\bqr\\b|QR-Code~i', $all) && !is_file($root . '/assets/qr.js'));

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
