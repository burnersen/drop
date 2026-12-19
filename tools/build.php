<?php
/**
 * Drop – aus dem Quellcode die Release-Dateien bauen (nur Kommandozeile, Nutzer brauchen das nie)
 *
 *   php tools/build.php                prüfen, testen, bauen
 *   php tools/build.php --skip-tests   ohne die Tests (schneller, nur zum Ausprobieren)
 *
 * Ergebnis im Ordner dist/:
 *   drop-install.php      DIE eine Datei für Nutzer: hochladen, im Browser aufrufen, fertig
 *   drop-<Version>.zip    dieselben Dateien zum Entpacken von Hand
 *   SHA256SUMS            Prüfsummen, damit jeder seinen Nachbau mit dem Release vergleichen kann
 *
 * Die Schritte:
 *   1. Version aus index.php lesen (define('DROP_VERSION', …)).
 *   2. Dateiliste: index.php, LICENSE und alles unter app/ und assets/, nach Namen sortiert. Dazu app/release.json (die Liste selbst, für spätere Updates).
 *   3. Jede PHP-Datei mit „php -l“ auf Syntaxfehler prüfen.
 *   4. Tests: tests/run.php (Funktionen) und tests/smoke.php (Drop wirklich starten und aufrufen).
 *   5. Installer = tools/installer-template.php + nach __halt_compiler(); eine Zeile pro Datei: „Pfad TAB SHA-256 TAB Base64“.
 *   6. Den fertigen Installer zurücklesen, jede Prüfsumme kontrollieren und ihn mit tests/smoke.php echt installieren.
 *   7. ZIP und SHA256SUMS schreiben.
 *
 * Der Bau ist wiederholbar: Gleicher Quellcode ergibt Byte für Byte denselben Installer (keine Zeitstempel, feste Reihenfolge).
 * Nur das ZIP enthält Dateidaten und kann darum abweichen.
 */

if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit;
}

$skipTests = in_array('--skip-tests', array_slice($argv, 1), true);
$root = dirname(__DIR__);
$dist = $root . '/dist';

function step(string $msg): void { echo "\n▸ " . $msg . "\n"; }
function fail(string $msg): void { fwrite(STDERR, "\n✗ " . $msg . "\n"); exit(1); }
function run(string $cmd): void
{
    passthru($cmd, $code);
    if ($code !== 0) fail('Fehlgeschlagen: ' . $cmd);
}

// 1. Version
$index = (string)file_get_contents($root . '/index.php');
if (!preg_match("~define\\('DROP_VERSION',\\s*'([0-9][0-9A-Za-z.\\-]*)'\\)~", $index, $m)) fail('DROP_VERSION nicht in index.php gefunden.');
$version = $m[1];
echo "Drop $version bauen\n";

// 2. Dateiliste
$files = ['index.php', 'LICENSE'];
foreach (['app', 'assets'] as $sub) {
    $it = new RecursiveIteratorIterator(new RecursiveDirectoryIterator($root . '/' . $sub, FilesystemIterator::SKIP_DOTS));
    foreach ($it as $f) {
        if ($f->isFile()) $files[] = str_replace('\\', '/', substr($f->getPathname(), strlen($root) + 1));
    }
}
// Liste der Dateien dieses Releases: kommt als app/release.json mit in den Installer (steht nicht im Quellcode).
// Daran erkennt das nächste Update, was es wegräumen darf.
if (in_array('app/release.json', $files, true)) fail('app/release.json entsteht beim Bauen und darf nicht im Quellcode liegen.');
$files[] = 'app/release.json';
sort($files, SORT_STRING);
$generated = ['app/release.json' => json_encode(['version' => $version, 'files' => array_values(array_filter($files, function ($p) { return $p !== 'index.php' && $p !== 'LICENSE'; }))],
    JSON_UNESCAPED_SLASHES | JSON_PRETTY_PRINT) . "\n"];
foreach ($files as $path) {
    if (!preg_match('~^[A-Za-z0-9._\-]+(/[A-Za-z0-9._\-]+)*$~', $path)) fail("Ungültiger Dateiname (nur Buchstaben, Ziffern, . _ -): $path");
}

// 3. Syntax
step('Syntax prüfen (php -l)');
$n = 0;
foreach (array_merge($files, ['tools/installer-template.php', 'tools/build.php', 'tests/run.php', 'tests/smoke.php']) as $path) {
    if (substr($path, -4) !== '.php') continue;
    $out = [];
    exec(escapeshellarg(PHP_BINARY) . ' -l ' . escapeshellarg($root . '/' . $path) . ' 2>&1', $out, $code);
    if ($code !== 0) fail("Syntaxfehler in $path:\n" . implode("\n", $out));
    $n++;
}
echo "  $n Dateien ohne Fehler\n";

// 4. Tests
if ($skipTests) {
    step('Tests übersprungen (--skip-tests)');
} else {
    step('Tests: Funktionen');
    run(escapeshellarg(PHP_BINARY) . ' ' . escapeshellarg($root . '/tests/run.php'));
    step('Tests: Drop starten und aufrufen');
    run(escapeshellarg(PHP_BINARY) . ' ' . escapeshellarg($root . '/tests/smoke.php'));
}

// 5. Installer zusammensetzen
step('Installer bauen');
if (!is_dir($dist) && !mkdir($dist, 0755, true)) fail('dist/ konnte nicht angelegt werden.');
$tpl = (string)file_get_contents(__DIR__ . '/installer-template.php');
if (substr_count($tpl, '__halt_compiler();') !== 1) fail('Die Installer-Vorlage muss genau einmal mit __halt_compiler(); enden.');
$out = str_replace('@@VERSION@@', $version, rtrim($tpl)) . "\n";
$sums = [];
foreach ($files as $path) {
    $bin = $generated[$path] ?? (string)file_get_contents($root . '/' . $path);
    $sums[$path] = hash('sha256', $bin);
    $out .= $path . "\t" . $sums[$path] . "\t" . base64_encode($bin) . "\n";
}
$installer = $dist . '/drop-install.php';
file_put_contents($installer, $out);
printf("  dist/drop-install.php  (%d Dateien, %d KB)\n", count($files), (int)round(strlen($out) / 1024));

// 6. Zurücklesen und kontrollieren: genau die Dateien, genau die Inhalte
$raw = (string)file_get_contents($installer);
$back = [];
foreach (explode("\n", substr($raw, strpos($raw, "\n__halt_compiler();") + strlen("\n__halt_compiler();"))) as $line) {
    if (trim($line) === '') continue;
    [$p, $h, $b] = explode("\t", trim($line));
    $bin = base64_decode($b, true);
    if ($bin === false || hash('sha256', $bin) !== $h || ($sums[$p] ?? '') !== $h) fail("Installer kaputt bei $p");
    $back[] = $p;
}
if ($back !== $files) fail('Im Installer fehlen Dateien oder es sind zu viele.');
echo "  zurückgelesen, alle Prüfsummen stimmen\n";
if (!$skipTests) {
    step('Tests: die fertige Installationsdatei wirklich installieren');
    run(escapeshellarg(PHP_BINARY) . ' ' . escapeshellarg($root . '/tests/smoke.php') . ' ' . escapeshellarg($installer));
}

// 7. ZIP zum Entpacken von Hand, alles in einem Ordner drop/
step('ZIP und Prüfsummen');
$zipName = 'drop-' . $version . '.zip';
foreach ((array)glob($dist . '/drop-*.zip') as $old) @unlink($old);
if (class_exists('ZipArchive')) {
    $zip = new ZipArchive();
    if ($zip->open($dist . '/' . $zipName, ZipArchive::CREATE) !== true) fail('ZIP konnte nicht angelegt werden.');
    foreach (array_merge($files, ['README.md', 'ANLEITUNG.md']) as $path) {
        if (isset($generated[$path])) $zip->addFromString('drop/' . $path, $generated[$path]);
        elseif (is_file($root . '/' . $path)) $zip->addFile($root . '/' . $path, 'drop/' . $path);
    }
    $zip->close();
    printf("  dist/%s  (%d KB)\n", $zipName, (int)round(filesize($dist . '/' . $zipName) / 1024));
} else {
    echo "  Hinweis: PHP-Erweiterung zip fehlt, das ZIP wurde ausgelassen.\n";
}
$list = '';
foreach (['drop-install.php', $zipName] as $f) {
    if (is_file($dist . '/' . $f)) $list .= hash_file('sha256', $dist . '/' . $f) . '  ' . $f . "\n";
}
file_put_contents($dist . '/SHA256SUMS', $list);
echo "  dist/SHA256SUMS\n";
echo "\nFertig. Für Nutzer zählt nur: dist/drop-install.php\n";
