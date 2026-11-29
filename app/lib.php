<?php
/**
 * Drop – alles, was auf dem Server läuft: Einstellungen, Datenbank, Schutz, Vermittlung, Auslieferung.
 *
 * Der Server sieht nie eine Datei und nie einen Text. Er reicht nur für ein paar Sekunden die Nachrichten weiter,
 * mit denen sich zwei Browser finden (WebRTC: SDP und ICE). Alles verfällt nach DROP_TTL Sekunden.
 *
 * Aufbau:
 *   1. Einstellungen und Datenbank (data/config.php, SQLite im WAL-Modus)
 *   2. Sprache, Kopfzeilen, Schutz (gleiche Herkunft, Tempo)
 *   3. Vermittlung (Lobby, Raum, Nachrichten)
 *   4. Ablauf einer Anfrage (dropMain)
 */
defined('DROP_VERSION') || exit;

const DROP_TTL = 60;          // so lange bleibt ein Gerät ohne Lebenszeichen gespeichert, so lange wartet eine Nachricht
const DROP_FRESH = 25;        // nur wer sich in dieser Zeit gemeldet hat, wird anderen gezeigt (geschlossene Seiten verschwinden so schnell)
const DROP_MAX_LOBBY = 24;    // Geräte hinter einer Adresse
const DROP_MAX_ROOM = 12;     // Geräte in einem Raum
const DROP_MAX_PEERS = 3000;  // Geräte insgesamt
const DROP_MAX_QUEUE = 80;    // wartende Nachrichten pro Empfänger
const DROP_MAX_BODY = 6000;   // Zeichen pro Nachricht (ein Angebot hat etwa 1000)
const DROP_MAX_SEND = 24;     // Nachrichten pro Aufruf
// Tempo: [Aufrufe, Sekunden] pro Adresse. Im selben WLAN teilen sich alle Geräte eine Adresse, darum großzügig.
const DROP_RATE = ['poll' => [1800, 300], 'leave' => [120, 300]];

/** Meldung für den Benutzer (statt eines Programmfehlers) */
class DropFail extends RuntimeException {}

/* ---------- 1. Einstellungen und Datenbank ---------- */

function dropFatal(string $msg): void
{
    if (!headers_sent()) {
        http_response_code(500);
        header('Content-Type: text/plain; charset=utf-8');
    }
    exit($msg);
}

/** Einstellungen aus data/config.php. Beim ersten Aufruf entstehen der Ordner, der Name der Datenbank und ein geheimer Schlüssel. */
function dropConfig(): array
{
    static $cfg = null;
    if ($cfg !== null) return $cfg;
    $file = DROP_DATA . '/config.php';
    if (is_file($file)) {
        $c = require $file;
        if (is_array($c) && !empty($c['db']) && strlen((string)($c['secret'] ?? '')) >= 64) return $cfg = $c;
    }
    if (!is_dir(DROP_DATA) && !@mkdir(DROP_DATA, 0700, true) && !is_dir(DROP_DATA)) {
        dropFatal(dropT('Der Ordner data/ konnte nicht angelegt werden. PHP braucht Schreibrechte in diesem Verzeichnis.'));
    }
    // Nichts in data/ darf von außen abrufbar sein. Die .htaccess gilt unter Apache, der zufällige Name der Datenbank schützt überall sonst.
    if (!is_file(DROP_DATA . '/.htaccess')) {
        @file_put_contents(DROP_DATA . '/.htaccess', "# Drop: hier liegen Datenbank und Schlüssel, nichts davon darf von außen abrufbar sein.\n"
            . "<IfModule mod_authz_core.c>\n    Require all denied\n</IfModule>\n<IfModule !mod_authz_core.c>\n    Order deny,allow\n    Deny from all\n</IfModule>\n");
    }
    if (!is_file(DROP_DATA . '/index.html')) @file_put_contents(DROP_DATA . '/index.html', '');
    $c = ['db' => 'drop_' . bin2hex(random_bytes(12)) . '.sqlite', 'secret' => bin2hex(random_bytes(32))];
    $php = "<?php\n// Drop: automatisch angelegt. Nicht löschen, nicht weitergeben.\nreturn " . var_export($c, true) . ";\n";
    if (@file_put_contents($file, $php, LOCK_EX) === false) {
        dropFatal(dropT('In den Ordner data/ kann nicht geschrieben werden. Bitte die Schreibrechte prüfen.'));
    }
    return $cfg = $c;
}

function dropSecret(): string
{
    return (string)dropConfig()['secret'];
}

function dropDb(): PDO
{
    static $pdo = null;
    if ($pdo !== null) return $pdo;
    if (!extension_loaded('pdo_sqlite')) dropFatal(dropT('Die PHP-Erweiterung pdo_sqlite fehlt. Ohne sie kann Drop nichts vermitteln.'));
    try {
        $pdo = new PDO('sqlite:' . DROP_DATA . '/' . dropConfig()['db']);
        $pdo->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION);
        $pdo->setAttribute(PDO::ATTR_DEFAULT_FETCH_MODE, PDO::FETCH_ASSOC);
        $pdo->exec('PRAGMA busy_timeout = 5000');
        $pdo->exec('PRAGMA synchronous = NORMAL');
        if ((int)$pdo->query('PRAGMA user_version')->fetchColumn() < 1) {
            // WAL: mehrere Aufrufe gleichzeitig, ohne sich zu blockieren. Geht das Dateisystem nicht mit, bleibt es beim Standard.
            try { $pdo->query('PRAGMA journal_mode = WAL')->fetchAll(); } catch (Throwable $e) {}
            $pdo->beginTransaction();
            // Wer gerade da ist: lobby = Prüfsumme der Adresse mit Tages-Salz, room = Raum-Code
            $pdo->exec("CREATE TABLE IF NOT EXISTS peers (id TEXT PRIMARY KEY, lobby TEXT NOT NULL, room TEXT NOT NULL DEFAULT '', name TEXT NOT NULL DEFAULT '',
                dev TEXT NOT NULL DEFAULT '', seen INTEGER NOT NULL)");
            $pdo->exec('CREATE INDEX IF NOT EXISTS peers_lobby ON peers (lobby)');
            $pdo->exec('CREATE INDEX IF NOT EXISTS peers_room ON peers (room)');
            // Nachrichten für den Verbindungsaufbau, bis der Empfänger sie abholt
            $pdo->exec('CREATE TABLE IF NOT EXISTS signals (id INTEGER PRIMARY KEY AUTOINCREMENT, dst TEXT NOT NULL, src TEXT NOT NULL, body TEXT NOT NULL, at INTEGER NOT NULL)');
            $pdo->exec('CREATE INDEX IF NOT EXISTS signals_dst ON signals (dst)');
            // Tempo-Bremse: Zähler pro Adresse (nur als Prüfsumme) und Zeitfenster
            $pdo->exec('CREATE TABLE IF NOT EXISTS rate (k TEXT PRIMARY KEY, n INTEGER NOT NULL, at INTEGER NOT NULL)');
            $pdo->exec('PRAGMA user_version = 1');
            $pdo->commit();
        }
    } catch (PDOException $e) {
        dropFatal(dropT('Die Datenbank lässt sich nicht öffnen. Bitte die Schreibrechte im Ordner data/ prüfen.'));
    }
    return $pdo;
}

function dropQ(string $sql, array $args = []): PDOStatement
{
    $st = dropDb()->prepare($sql);
    $st->execute($args);
    return $st;
}

/* ---------- 2. Sprache, Kopfzeilen, Schutz ---------- */

/** 'de' oder 'en': ?lang=… geht vor, sonst die Sprache des Browsers */
function dropLang(): string
{
    static $l = null;
    if ($l !== null) return $l;
    $q = isset($_GET['lang']) && is_string($_GET['lang']) ? $_GET['lang'] : '';
    if ($q === 'de' || $q === 'en') return $l = $q;
    $al = strtolower(trim((string)($_SERVER['HTTP_ACCEPT_LANGUAGE'] ?? '')));
    return $l = ($al !== '' && strncmp($al, 'de', 2) !== 0) ? 'en' : 'de';
}

/** Text übersetzen: Deutsch steht im Code, Englisch in app/en.php */
function dropT(string $s, ...$args): string
{
    static $en = null;
    if (dropLang() === 'en') {
        if ($en === null) $en = require __DIR__ . '/en.php';
        $s = $en[$s] ?? $s;
    }
    return $args ? vsprintf($s, $args) : $s;
}

function dropH(string $s): string
{
    return htmlspecialchars($s, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
}

function dropIsHttps(): bool
{
    return (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off') || (string)($_SERVER['SERVER_PORT'] ?? '') === '443';
}

/** Ordner der Installation in der Adresse, z. B. "/" oder "/drop/" */
function dropBase(): string
{
    $dir = str_replace('\\', '/', dirname((string)($_SERVER['SCRIPT_NAME'] ?? '/index.php')));
    return rtrim($dir, '/') . '/';
}

/** Vollständige Adresse der Installation, z. B. "https://example.org/drop/" */
function dropOrigin(): string
{
    $host = (string)($_SERVER['HTTP_HOST'] ?? 'localhost');
    if (!preg_match('/^[A-Za-z0-9.\-:\[\]]+$/', $host)) $host = 'localhost';
    return (dropIsHttps() ? 'https' : 'http') . '://' . $host . dropBase();
}

/**
 * Kopfzeilen für jede Antwort. Die Seite lädt nur eigene Dateien (keine eingebetteten Skripte oder Stile) und spricht nur mit dem eigenen Server.
 * Direktverbindungen zwischen Browsern (WebRTC) regelt die CSP nicht, dafür gibt es in den Browsern keine wirksame Angabe.
 */
function dropHeaders(bool $html): void
{
    if (headers_sent()) return;
    header('X-Content-Type-Options: nosniff');
    header('X-Frame-Options: DENY');
    header('Referrer-Policy: no-referrer');
    header('Permissions-Policy: geolocation=(), microphone=(), camera=(), payment=(), usb=(), interest-cohort=()');
    header('Cross-Origin-Opener-Policy: same-origin');
    header('X-Robots-Tag: noindex, nofollow, noarchive');
    header('Cache-Control: no-store');
    if (dropIsHttps()) header('Strict-Transport-Security: max-age=31536000');
    header($html
        ? "Content-Security-Policy: default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; connect-src 'self'; manifest-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"
        : "Content-Security-Policy: default-src 'none'; frame-ancestors 'none'");
}

/** Kommt die Anfrage von der eigenen Seite? Fremde Seiten dürfen die Vermittlung nicht im Namen eines Besuchers benutzen. */
function dropSameOrigin(): bool
{
    $site = (string)($_SERVER['HTTP_SEC_FETCH_SITE'] ?? '');
    if ($site !== '') return $site === 'same-origin';
    $origin = (string)($_SERVER['HTTP_ORIGIN'] ?? '');
    if ($origin === '' || $origin === 'null') return true;   // ältere Browser schicken bei „no-referrer“ nichts Brauchbares
    $host = (string)parse_url($origin, PHP_URL_HOST);
    $port = parse_url($origin, PHP_URL_PORT);
    $own = (string)($_SERVER['HTTP_HOST'] ?? '');
    return $own !== '' && strcasecmp($host . ($port ? ':' . $port : ''), $own) === 0;
}

function dropClientIp(): string
{
    return (string)($_SERVER['REMOTE_ADDR'] ?? '');
}

/**
 * Tempo-Bremse: höchstens $max Aufrufe in $sec Sekunden pro Adresse. true = erlaubt (und gezählt).
 * Gemerkt wird nur eine Prüfsumme, alte Zähler werden nebenbei gelöscht.
 */
function dropRateOk(string $bucket, int $max, int $sec, string $ip, ?int $now = null): bool
{
    $now = $now ?? time();
    $k = hash('sha256', 'rate|' . $bucket . '|' . $ip . '|' . intdiv($now, max(1, $sec)) . '|' . dropSecret());
    $row = dropQ('SELECT n FROM rate WHERE k = ?', [$k])->fetch();
    if ($row && (int)$row['n'] >= $max) return false;
    dropQ('INSERT INTO rate (k, n, at) VALUES (?, 1, ?) ON CONFLICT(k) DO UPDATE SET n = n + 1, at = excluded.at', [$k, $now]);
    if (random_int(1, 200) === 1) dropQ('DELETE FROM rate WHERE at < ?', [$now - 3600]);
    return true;
}

/** Text aus den Daten einer Anfrage: gekürzt, ohne Leerzeichen am Rand, '' wenn er fehlt */
function dropStr(array $d, string $k, int $max): string
{
    return isset($d[$k]) && (is_string($d[$k]) || is_numeric($d[$k])) ? mb_substr(trim((string)$d[$k]), 0, $max) : '';
}

/* ---------- 3. Vermittlung ---------- */

/**
 * Lobby eines Besuchers: Prüfsumme aus Adresse, Datum und dem Geheimnis der Installation. Geräte hinter demselben Anschluss landen
 * in derselben Lobby, die Adresse selbst wird nie gespeichert und die Prüfsumme gilt nur einen Tag.
 * IPv6: Jedes Gerät hat eine eigene Adresse, gemeinsam ist nur das Netz des Anschlusses (die ersten 64 Bit).
 */
function dropLobby(string $ip, ?int $now = null): string
{
    $bin = @inet_pton($ip);
    if ($bin === false) $net = 'x' . $ip;
    elseif (strlen($bin) === 16 && substr($bin, 0, 12) === str_repeat("\0", 10) . "\xff\xff") $net = '4' . substr($bin, 12);   // IPv4 in IPv6-Schreibweise
    elseif (strlen($bin) === 16) $net = '6' . substr($bin, 0, 8);
    else $net = '4' . $bin;
    return substr(hash('sha256', 'drop|' . $net . '|' . gmdate('Y-m-d', $now ?? time()) . '|' . dropSecret()), 0, 32);
}

/** Schlüssel zu einer Geräte-Kennung. Der Server merkt sich nichts dazu: Er rechnet nach, ob die Kennung von ihm stammt. */
function dropKey(string $id): string
{
    return substr(hash_hmac('sha256', 'drop-peer|' . $id, dropSecret()), 0, 32);
}

/** Raum-Code aus der Eingabe: sechs Ziffern oder '' */
function dropRoom(string $s): string
{
    $s = preg_replace('/\D+/', '', $s) ?? '';
    return strlen($s) === 6 ? $s : '';
}

/** Altes wegräumen (bei jedem Aufruf): Geräte ohne Lebenszeichen und liegen gebliebene Nachrichten */
function dropCleanup(int $now): void
{
    dropQ('DELETE FROM peers WHERE seen < ?', [$now - DROP_TTL]);
    dropQ('DELETE FROM signals WHERE at < ?', [$now - DROP_TTL]);
}

/**
 * Ein Lebenszeichen: Gerät eintragen oder auffrischen, Nachrichten abgeben, die eigenen abholen, Liste der anderen Geräte.
 * $d: id, key (leer beim ersten Mal), name, dev, room ('' = keiner, 'new' = neuen anlegen, sonst Code), send = [[to, body], …]
 */
function dropPoll(array $d, string $ip, ?int $now = null): array
{
    $now = $now ?? time();
    dropCleanup($now);
    $id = dropStr($d, 'id', 40);
    $key = dropStr($d, 'key', 40);
    $known = preg_match('/^[a-f0-9]{20}$/', $id) && hash_equals(dropKey($id), $key);
    if (!$known) {
        $id = bin2hex(random_bytes(10));
        $key = dropKey($id);
    }
    $lobby = dropLobby($ip, $now);
    $name = trim(preg_replace('/[\x00-\x1f\x7f]+/u', ' ', dropStr($d, 'name', 40)) ?? '');
    $dev = trim(preg_replace('/[\x00-\x1f\x7f]+/u', ' ', dropStr($d, 'dev', 40)) ?? '');
    $row = dropQ('SELECT room FROM peers WHERE id = ?', [$id])->fetch();
    $wish = dropStr($d, 'room', 10);
    $room = '';
    $roomErr = '';
    if ($wish === 'new') {
        // Hat das Gerät schon einen Raum (die Antwort auf „neu“ ging verloren), bleibt es dabei
        $room = $row && $row['room'] !== '' ? $row['room'] : '';
        for ($i = 0; $room === '' && $i < 20; $i++) {
            $c = (string)random_int(100000, 999999);
            if (!dropQ('SELECT 1 FROM peers WHERE room = ? LIMIT 1', [$c])->fetch()) $room = $c;
        }
    } elseif ($wish !== '') {
        $room = dropRoom($wish);
        if ($room === '') $roomErr = 'code';
        elseif ((!$row || $row['room'] !== $room) && (int)dropQ('SELECT COUNT(*) FROM peers WHERE room = ? AND id <> ?', [$room, $id])->fetchColumn() >= DROP_MAX_ROOM) {
            $room = '';
            $roomErr = 'full';
        }
    }
    if (!$row) {
        if ((int)dropQ('SELECT COUNT(*) FROM peers WHERE lobby = ?', [$lobby])->fetchColumn() >= DROP_MAX_LOBBY)
            throw new DropFail(dropT('Aus diesem Netzwerk sind gerade zu viele Geräte angemeldet. Bitte in einer Minute noch einmal versuchen.'));
        if ((int)dropQ('SELECT COUNT(*) FROM peers')->fetchColumn() >= DROP_MAX_PEERS)
            throw new DropFail(dropT('Gerade ist zu viel los. Bitte in einer Minute noch einmal versuchen.'));
    }
    dropQ('INSERT INTO peers (id, lobby, room, name, dev, seen) VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET lobby = excluded.lobby, room = excluded.room, name = excluded.name, dev = excluded.dev, seen = excluded.seen',
        [$id, $lobby, $room, $name, $dev, $now]);

    // Die anderen: gleiche Lobby (selbes Netzwerk) oder gleicher Raum, und nur wer sich vor Kurzem gemeldet hat
    $peers = [];
    $st = $room !== ''
        ? dropQ('SELECT id, lobby, room, name, dev FROM peers WHERE (lobby = ? OR room = ?) AND id <> ? AND seen >= ? ORDER BY id LIMIT 40', [$lobby, $room, $id, $now - DROP_FRESH])
        : dropQ('SELECT id, lobby, room, name, dev FROM peers WHERE lobby = ? AND id <> ? AND seen >= ? ORDER BY id LIMIT 40', [$lobby, $id, $now - DROP_FRESH]);
    foreach ($st->fetchAll() as $p) {
        $peers[$p['id']] = ['id' => $p['id'], 'name' => $p['name'], 'dev' => $p['dev'], 'via' => $p['lobby'] === $lobby ? 'lan' : 'room'];
    }

    // Nachrichten abgeben: nur an Geräte, die man auch sieht, und nur solange deren Postfach nicht voll ist
    $n = 0;
    foreach ((array)($d['send'] ?? []) as $m) {
        if (++$n > DROP_MAX_SEND) break;
        $to = is_array($m) && is_string($m[0] ?? null) ? $m[0] : '';
        $body = is_array($m) && is_string($m[1] ?? null) ? $m[1] : '';
        if (!isset($peers[$to]) || $body === '' || strlen($body) > DROP_MAX_BODY) continue;
        if ((int)dropQ('SELECT COUNT(*) FROM signals WHERE dst = ?', [$to])->fetchColumn() >= DROP_MAX_QUEUE) continue;
        dropQ('INSERT INTO signals (dst, src, body, at) VALUES (?, ?, ?, ?)', [$to, $id, $body, $now]);
    }

    // Eigene Nachrichten abholen, danach sind sie weg
    $signals = [];
    $last = 0;
    foreach (dropQ('SELECT id, src, body FROM signals WHERE dst = ? ORDER BY id LIMIT 200', [$id])->fetchAll() as $s) {
        $signals[] = [$s['src'], $s['body']];
        $last = (int)$s['id'];
    }
    if ($last > 0) dropQ('DELETE FROM signals WHERE dst = ? AND id <= ?', [$id, $last]);

    return ['id' => $id, 'key' => $key, 'room' => $room, 'roomErr' => $roomErr, 'peers' => array_values($peers), 'signals' => $signals, 'ttl' => DROP_TTL];
}

/** Abmelden: Gerät und alles, was für es oder von ihm noch wartet, sofort löschen */
function dropLeave(array $d): void
{
    $id = dropStr($d, 'id', 40);
    if (!preg_match('/^[a-f0-9]{20}$/', $id) || !hash_equals(dropKey($id), dropStr($d, 'key', 40))) return;
    dropQ('DELETE FROM peers WHERE id = ?', [$id]);
    dropQ('DELETE FROM signals WHERE dst = ? OR src = ?', [$id, $id]);
}

/* ---------- 4. Ablauf einer Anfrage ---------- */

/** Schnittstelle: POST ?api=poll oder ?api=leave mit data (JSON). Antwort immer JSON: {ok: true, …} oder {ok: false, message}. */
function dropApi(string $action): void
{
    dropHeaders(false);
    header('Content-Type: application/json; charset=utf-8');
    $send = function (array $d): void { echo json_encode($d, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_INVALID_UTF8_SUBSTITUTE); exit; };
    if (!isset(DROP_RATE[$action])) {
        http_response_code(404);
        $send(['ok' => false, 'message' => dropT('Unbekannte Aktion.')]);
    }
    if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST' || !dropSameOrigin()) {
        http_response_code(403);
        $send(['ok' => false, 'message' => dropT('Diese Anfrage kam nicht von der Seite selbst.')]);
    }
    [$max, $sec] = DROP_RATE[$action];
    if (!dropRateOk($action, $max, $sec, dropClientIp())) {
        http_response_code(429);
        $send(['ok' => false, 'message' => dropT('Das waren zu viele Anfragen in kurzer Zeit. Bitte einen Moment warten.')]);
    }
    $raw = isset($_POST['data']) && is_string($_POST['data']) ? $_POST['data'] : '{}';
    $d = strlen($raw) <= 400000 ? json_decode($raw, true) : null;
    if (!is_array($d)) $d = [];
    try {
        if ($action === 'poll') $send(['ok' => true] + dropPoll($d, dropClientIp()));
        dropLeave($d);
        $send(['ok' => true]);
    } catch (DropFail $e) {
        $send(['ok' => false, 'message' => $e->getMessage()]);
    } catch (Throwable $e) {
        error_log('Drop: ' . $e->getMessage());
        http_response_code(500);
        $send(['ok' => false, 'message' => dropT('Das hat nicht geklappt. Bitte gleich noch einmal versuchen.')]);
    }
}

function dropMain(): void
{
    $api = isset($_GET['api']) && is_string($_GET['api']) ? $_GET['api'] : '';
    if ($api !== '') dropApi($api);
    dropConfig();   // legt beim ersten Aufruf data/ an und meldet fehlende Schreibrechte gleich hier
    dropHeaders(true);
    header('Content-Type: text/html; charset=utf-8');
    require __DIR__ . '/page.php';
}
