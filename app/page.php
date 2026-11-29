<?php
/**
 * Drop – die eine Seite. Die Oberfläche baut assets/drop.js im Kasten <div data-cf-app>, die Startdaten stehen als JSON daneben
 * (ein Datenblock, kein Skript: Die CSP erlaubt keine eingebetteten Skripte).
 */
defined('DROP_VERSION') || exit;
$lang = dropLang();
$v = '?v=' . rawurlencode(DROP_VERSION);
$selftest = isset($_GET['selftest']);
$boot = ['v' => DROP_VERSION, 'lang' => $lang, 'base' => dropBase(), 'origin' => dropOrigin(), 'tool' => 'drop', 'csrf' => '', 'user' => null];
$other = $lang === 'de' ? 'en' : 'de';
?><!DOCTYPE html>
<html lang="<?= $lang ?>">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="robots" content="noindex, nofollow">
<meta name="color-scheme" content="light dark">
<meta name="theme-color" content="#4f46e5">
<title>Drop · <?= dropH(dropT('Dateien senden')) ?></title>
<link rel="icon" href="assets/icon.svg" type="image/svg+xml">
<link rel="stylesheet" href="assets/base.css<?= $v ?>">
<link rel="stylesheet" href="assets/drop.css<?= $v ?>">
</head>
<body>
<header class="top">
    <a class="brand" href="./<?= isset($_GET['lang']) ? '?lang=' . $lang : '' ?>">
        <img src="assets/icon.svg" alt="" width="40" height="40">
        <span><b>Drop</b><small><?= dropH(dropT('Dateien und Texte direkt von Gerät zu Gerät, ohne Umweg über den Server')) ?></small></span>
    </a>
</header>
<main class="wrap">
    <div class="cf" data-cf-app="drop"><p class="loading"><span class="spinner"></span> <?= dropH(dropT('Wird geladen …')) ?></p></div>
    <noscript><p class="nojs"><?= dropH(dropT('Drop verbindet zwei Browser direkt miteinander. Das geht nur mit eingeschaltetem JavaScript.')) ?></p></noscript>
</main>
<footer class="foot">
    <span><?= dropH(dropT('Ohne Werbung, ohne Tracking, ohne Konto')) ?></span>
<?php if ($selftest): ?>
    <a href="./<?= isset($_GET['lang']) ? '?lang=' . $lang : '' ?>"><?= dropH(dropT('Zurück')) ?></a>
<?php else: ?>
    <a href="?selftest=1<?= isset($_GET['lang']) ? '&amp;lang=' . $lang : '' ?>"><?= dropH(dropT('Selbsttest')) ?></a>
<?php endif; ?>
    <a href="?lang=<?= $other ?>"><?= $other === 'en' ? 'English' : 'Deutsch' ?></a>
    <a href="https://github.com/burnersen/drop" rel="noopener noreferrer"><?= dropH(dropT('Quellcode')) ?></a>
    <span class="ver">Drop <?= dropH(DROP_VERSION) ?></span>
</footer>
<script type="application/json" id="cf-boot"><?= json_encode($boot, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_HEX_TAG | JSON_HEX_AMP) ?></script>
<script src="assets/ui.js<?= $v ?>"></script>
<script src="assets/qr.js<?= $v ?>"></script>
<script src="assets/render.js<?= $v ?>"></script>
<?php if ($lang === 'en'): ?>
<script src="assets/en.js<?= $v ?>"></script>
<?php endif; ?>
<script src="assets/drop.js<?= $v ?>"></script>
<script src="assets/start.js<?= $v ?>"></script>
</body>
</html>
