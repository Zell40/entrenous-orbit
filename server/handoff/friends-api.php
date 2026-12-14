<?php
/**
 * Orbit friends bridge — same-origin API for the Amis panel.
 *
 *   GET  /app/accounts/api/friends/
 *   GET  /app/accounts/api/friends/?q=har
 *   POST /app/accounts/api/friends/  { "action": "add"|"remove"|"block", "nick": "…" }
 *
 * Auth: orbit_en_resume cookie → mint Bearer JWT → Django /compte/amis/orbit.json
 * Secrets: chat-resume.local.php (same jwt_secret as handoff / oauthbearer).
 */
declare(strict_types=1);

header('Content-Type: application/json; charset=UTF-8');
header('Cache-Control: no-store');

$method = strtoupper((string)($_SERVER['REQUEST_METHOD'] ?? 'GET'));
if ($method !== 'GET' && $method !== 'POST') {
    http_response_code(405);
    echo json_encode(['ok' => false, 'error' => 'method']);
    exit;
}

$local = __DIR__ . '/chat-resume.local.php';
if (!is_readable($local)) {
    // Deployed next to chat-resume.php at WEBROOT.
    $local = __DIR__ . '/../chat-resume.local.php';
}
if (!is_readable($local) && isset($_SERVER['DOCUMENT_ROOT'])) {
    $local = rtrim((string)$_SERVER['DOCUMENT_ROOT'], '/') . '/chat-resume.local.php';
}
// When rewritten to WEBROOT/friends-api.php, local sits beside it.
if (!is_readable($local)) {
    $local = dirname(__FILE__) . '/chat-resume.local.php';
}
if (!is_readable($local)) {
    http_response_code(503);
    echo json_encode(['ok' => false, 'error' => 'not_configured']);
    exit;
}
/** @var array{jwt_secret:string,issuer?:string,ttl?:int,friends_url?:string} $cfg */
$cfg = require $local;
$secret = (string)($cfg['jwt_secret'] ?? '');
$issuer = (string)($cfg['issuer'] ?? 'EntreNous');
$ttl = (int)($cfg['ttl'] ?? 3600);
$friendsUrl = (string)($cfg['friends_url'] ?? 'https://ieg.entrenous.chat/compte/amis/orbit.json');
if ($secret === '' || $ttl < 60) {
    http_response_code(503);
    echo json_encode(['ok' => false, 'error' => 'not_configured']);
    exit;
}

function friends_b64url_decode(string $s): string {
    $b = strtr($s, '-_', '+/');
    $pad = strlen($b) % 4;
    if ($pad) {
        $b .= str_repeat('=', 4 - $pad);
    }
    $out = base64_decode($b, true);
    return $out === false ? '' : $out;
}

function friends_b64url_encode(string $bin): string {
    return rtrim(strtr(base64_encode($bin), '+/', '-_'), '=');
}

function friends_resume_cookie_values(): array {
    $out = [];
    $hdr = (string)($_SERVER['HTTP_COOKIE'] ?? '');
    foreach (explode(';', $hdr) as $part) {
        $part = trim($part);
        $eq = strpos($part, '=');
        if ($eq === false) {
            continue;
        }
        if (trim(substr($part, 0, $eq)) !== 'orbit_en_resume') {
            continue;
        }
        $val = rawurldecode(trim(substr($part, $eq + 1)));
        if ($val !== '') {
            $out[] = $val;
        }
    }
    if (!$out && !empty($_COOKIE['orbit_en_resume'])) {
        $out[] = (string)$_COOKIE['orbit_en_resume'];
    }
    return array_values(array_unique($out));
}

function friends_parse_resume(string $raw, string $secret): ?array {
    $decoded = friends_b64url_decode($raw);
    $parts = explode("\n", $decoded);
    $n = count($parts);
    if ($n !== 4 && $n !== 5) {
        return null;
    }
    $nick = $parts[0];
    $account = $parts[1];
    $expStr = $parts[2];
    if ($n === 5) {
        $realname = $parts[3];
        $sig = $parts[4];
        $payload = $nick . "\n" . $account . "\n" . $expStr . "\n" . $realname;
    } else {
        $sig = $parts[3];
        $payload = $nick . "\n" . $account . "\n" . $expStr;
    }
    $exp = (int)$expStr;
    $expect = hash_hmac('sha256', $payload, $secret);
    if (!hash_equals($expect, $sig) || $exp < time() || $nick === '' || $account === '') {
        return null;
    }
    return ['nick' => $nick, 'account' => $account];
}

$parsed = null;
foreach (friends_resume_cookie_values() as $raw) {
    $parsed = friends_parse_resume($raw, $secret);
    if ($parsed !== null) {
        break;
    }
}
if ($parsed === null) {
    echo json_encode(['ok' => false, 'error' => 'no_session']);
    exit;
}

$header = friends_b64url_encode(json_encode(['alg' => 'HS256', 'typ' => 'JWT'], JSON_UNESCAPED_SLASHES));
$body = friends_b64url_encode(json_encode([
    'sub' => $parsed['account'],
    'iss' => $issuer,
    'exp' => time() + $ttl,
], JSON_UNESCAPED_SLASHES));
$sigJwt = friends_b64url_encode(hash_hmac('sha256', $header . '.' . $body, $secret, true));
$jwt = $header . '.' . $body . '.' . $sigJwt;

$url = $friendsUrl;
if ($method === 'GET') {
    $q = isset($_GET['q']) ? trim((string)$_GET['q']) : '';
    if ($q !== '') {
        $url .= (strpos($url, '?') === false ? '?' : '&') . 'q=' . rawurlencode($q);
    }
}

$opts = [
    'http' => [
        'method' => $method,
        'header' => "Accept: application/json\r\nAuthorization: Bearer {$jwt}\r\n",
        'timeout' => 6,
        'ignore_errors' => true,
    ],
];
if ($method === 'POST') {
    $rawBody = file_get_contents('php://input');
    if ($rawBody === false || $rawBody === '') {
        $rawBody = json_encode([
            'action' => (string)($_POST['action'] ?? ''),
            'nick' => (string)($_POST['nick'] ?? ''),
        ], JSON_UNESCAPED_UNICODE);
    }
    $opts['http']['header'] .= "Content-Type: application/json\r\n";
    $opts['http']['content'] = $rawBody;
}

$ctx = stream_context_create($opts);
$resp = @file_get_contents($url, false, $ctx);
$status = 502;
if (isset($http_response_header) && is_array($http_response_header)) {
    foreach ($http_response_header as $line) {
        if (preg_match('#^HTTP/\S+\s+(\d+)#', $line, $m)) {
            $status = (int)$m[1];
            break;
        }
    }
}
if ($resp === false) {
    http_response_code(502);
    echo json_encode(['ok' => false, 'error' => 'upstream']);
    exit;
}
http_response_code($status >= 100 ? $status : 502);
echo $resp;
