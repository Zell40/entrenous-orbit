<?php
/**
 * Same-origin ASL lookup for Orbit (WP profile = source of truth).
 *
 *   GET /app/accounts/api/profile_gecos/?account=Zell
 *   GET /accounts/api/profile_gecos/?account=Zell
 *   → { "ok": true, "exists": true, "realname": "40 - Homme - Paris", "display_name": … }
 *
 * Proxies the public EntreNous profile, so the browser never needs CORS
 * to ieg.entrenous.chat.
 */
declare(strict_types=1);

header('Content-Type: application/json; charset=UTF-8');
header('Cache-Control: no-store');

if (($_SERVER['REQUEST_METHOD'] ?? '') === 'OPTIONS') {
    http_response_code(204);
    exit;
}
if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'GET') {
    http_response_code(405);
    echo json_encode(['ok' => false, 'error' => 'method']);
    exit;
}

$WP_PROFILE_URL = 'https://ieg.entrenous.chat/compte/profil.json';
$HTTP_TIMEOUT = 2.5;
$local = __DIR__ . '/chat-resume.local.php';
/** @var array{wp_profile_url?:string,listen_cookie_domain?:string} $cfg */
$cfg = [];
if (is_readable($local)) {
    $loaded = require $local;
    if (is_array($loaded)) {
        $cfg = $loaded;
    }
    if (!empty($cfg['wp_profile_url']) && is_string($cfg['wp_profile_url'])) {
        $WP_PROFILE_URL = $cfg['wp_profile_url'];
    }
}

require __DIR__ . '/wp-profile-gecos.inc.php';

$account = isset($_GET['account']) ? trim((string) $_GET['account']) : '';
if ($account === '') {
    http_response_code(400);
    echo json_encode(['ok' => false, 'error' => 'missing_account']);
    exit;
}

$data = entrenous_fetch_wp_profile($account, $WP_PROFILE_URL, $HTTP_TIMEOUT);
if ($data === null) {
    echo json_encode(['ok' => true, 'realname' => null, 'exists' => false], JSON_UNESCAPED_SLASHES);
    exit;
}
$realname = entrenous_build_gecos_from_profile($data);
$exists = !empty($data['exists']);

// Side effect: refresh Apache websocket listen cookie (cp|reg) from WP age so
// Orbit join-form reconnects don't stay on Websocket-CP after a leftover cookie.
// Skip when age is unknown — forcing `reg` wiped minors' `cp` on reconnect.
$age = entrenous_age_from_profile_or_gecos($data, $realname);
$listen = null;
if ($age !== null || strcasecmp($account, 'harry') === 0 || strcasecmp($account, 'lucas') === 0) {
    $listen = entrenous_listen_from_age($age, $account);
    $listenDomain = isset($cfg['listen_cookie_domain']) && is_string($cfg['listen_cookie_domain'])
        ? $cfg['listen_cookie_domain']
        : '.entrenous.chat';
    $listenOpts = $listenDomain !== '' ? ['domain' => $listenDomain] : [];
    entrenous_set_listen_cookie($listen, $listenOpts);
}

echo json_encode([
    'ok'           => true,
    'exists'       => $exists,
    'realname'     => $realname !== '' ? $realname : null,
    'login'        => $data['login'] ?? $data['account'] ?? null,
    'display_name' => $data['display_name'] ?? null,
    'age'          => $data['age'] ?? null,
    'sexe'         => $data['sexe'] ?? $data['gender'] ?? null,
    'ville'        => $data['ville'] ?? $data['city'] ?? null,
    'avatar'       => $data['avatar'] ?? null,
    'cover'        => $data['cover'] ?? null,
    'about'        => $data['about'] ?? null,
    'friends'      => $data['friends'] ?? null,
    'gender_label' => $data['gender_label'] ?? null,
    'profile_url'  => $data['profile_url'] ?? null,
    'registered'   => $data['registered'] ?? null,
    'listen'       => $listen,
], JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
