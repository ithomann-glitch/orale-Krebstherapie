<?php
/*
 * Rückruf-Tool · JSON-API für Widget und Verwaltung
 *   Öffentlich:  GET  ?action=slots | GET ?action=booking&token=…
 *                POST ?action=book | cancel | reschedule
 *   Verwaltung:  POST ?action=login | logout,  GET ?action=me | days | bookings | log | status
 *                POST ?action=setBlocks | applyPattern | adminCancel
 */
declare(strict_types=1);
require __DIR__ . '/lib.php';

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
header('X-Content-Type-Options: nosniff');
header('Referrer-Policy: no-referrer');

function out($data, int $code = 200): void
{
    http_response_code($code);
    echo json_encode($data, JSON_UNESCAPED_UNICODE);
    exit;
}
function fail(string $error, int $code = 400): void { out(['error' => $error], $code); }
function body(): array
{
    $j = json_decode((string) file_get_contents('php://input'), true);
    return is_array($j) ? $j : [];
}
function str_in(array $a, string $k, int $max): string
{
    $v = trim((string) ($a[$k] ?? ''));
    $v = preg_replace('/[\x00-\x1F\x7F]/u', '', $v) ?? '';
    return mb_substr($v, 0, $max);
}

function start_session(): void
{
    session_name('rr_admin');
    session_set_cookie_params([
        'lifetime' => 0, 'path' => dirname($_SERVER['SCRIPT_NAME']) ?: '/',
        'secure' => !empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off',
        'httponly' => true, 'samesite' => 'Strict',
    ]);
    session_start();
}
function require_admin(): void
{
    start_session();
    $idle = 60 * 60 * 2;
    if (empty($_SESSION['admin']) || ($_SESSION['seen'] ?? 0) < time() - $idle) {
        $_SESSION = [];
        fail('unauthorized', 401);
    }
    $_SESSION['seen'] = time();
}

$action = (string) ($_GET['action'] ?? '');
$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';

// Every state-changing call must come from our own pages (blocks cross-site form posts).
if ($method === 'POST' && ($_SERVER['HTTP_X_REQUESTED_WITH'] ?? '') !== 'rueckruf') fail('bad request');

try {
    switch ($action) {

        /* ---------------- public ---------------- */

        case 'slots':
            out(free_slots());

        case 'booking':
            $b = find_booking((string) ($_GET['token'] ?? ''));
            if (!$b) fail('not-found', 404);
            out(public_booking($b));

        case 'book':
            if ($method !== 'POST') fail('method', 405);
            $in = body();
            if (!empty($in['website'])) fail('bad request');               // honeypot
            if (too_many('book', 5, 3600)) fail('too-many', 429);
            $date = str_in($in, 'date', 10); $start = str_in($in, 'start', 5);
            $name = str_in($in, 'name', 80); $phone = str_in($in, 'phone', 40); $email = str_in($in, 'email', 120);
            if (!valid_date($date) || !valid_time($start)) fail('invalid-slot');
            if (mb_strlen($name) < 2) fail('invalid-name');
            if (strlen(preg_replace('/\D/', '', $phone)) < 6 || !preg_match('/^[\d\s+()\/.-]+$/', $phone)) fail('invalid-phone');
            if ($email !== '' && !filter_var($email, FILTER_VALIDATE_EMAIL)) fail('invalid-email');
            if (empty($in['consent'])) fail('consent');

            db()->exec('BEGIN IMMEDIATE');
            if (!is_free($date, $start)) { db()->exec('ROLLBACK'); fail('taken', 409); }
            $now = date('c');
            $b = [
                'token' => bin2hex(random_bytes(16)), 'date' => $date, 'start' => $start,
                'end' => to_time(to_min($start) + (int) cfg('slot_minutes')),
                'name' => $name, 'phone' => $phone, 'email' => $email,
                'status' => 'gebucht', 'created_at' => $now, 'updated_at' => $now,
            ];
            try {
                db()->prepare('INSERT INTO bookings(token, date, start, end, name, phone, email, status, created_at, updated_at)
                               VALUES(:token, :date, :start, :end, :name, :phone, :email, :status, :created_at, :updated_at)')->execute($b);
                db()->exec('COMMIT');
            } catch (PDOException $e) {
                db()->exec('ROLLBACK');
                fail('taken', 409);                                       // unique index hit
            }
            count_attempt('book');
            notify_booked($b);
            out(public_booking($b));

        case 'cancel':
            if ($method !== 'POST') fail('method', 405);
            $b = find_booking(str_in(body(), 'token', 64));
            if (!$b || $b['status'] !== 'gebucht') fail('not-found', 404);
            db()->prepare('UPDATE bookings SET status = "storniert", updated_at = ? WHERE id = ?')->execute([date('c'), $b['id']]);
            $b = find_booking($b['token']);
            notify_changed($b, 'storniert');
            out(public_booking($b));

        case 'reschedule':
            if ($method !== 'POST') fail('method', 405);
            $in = body();
            $b = find_booking(str_in($in, 'token', 64));
            if (!$b || $b['status'] !== 'gebucht') fail('not-found', 404);
            $date = str_in($in, 'date', 10); $start = str_in($in, 'start', 5);
            if (!valid_date($date) || !valid_time($start)) fail('invalid-slot');
            $old = fmt_when($b['date'], $b['start']);
            db()->exec('BEGIN IMMEDIATE');
            if (!is_free($date, $start)) { db()->exec('ROLLBACK'); fail('taken', 409); }
            try {
                db()->prepare('UPDATE bookings SET date = ?, start = ?, end = ?, updated_at = ?, reminded_staff = 0, reminded_patient = 0 WHERE id = ?')
                    ->execute([$date, $start, to_time(to_min($start) + (int) cfg('slot_minutes')), date('c'), $b['id']]);
                db()->exec('COMMIT');
            } catch (PDOException $e) {
                db()->exec('ROLLBACK');
                fail('taken', 409);
            }
            $b = find_booking($b['token']);
            notify_changed($b, 'verschoben', $old);
            out(public_booking($b));

        /* ---------------- admin ---------------- */

        case 'login':
            if ($method !== 'POST') fail('method', 405);
            if (too_many('login', 5, 900)) fail('too-many', 429);
            $hash = (string) cfg('admin_password_hash');
            if ($hash === '' || !password_verify((string) (body()['password'] ?? ''), $hash)) {
                count_attempt('login');
                usleep(400000);
                fail('wrong-password', 401);
            }
            start_session();
            session_regenerate_id(true);
            $_SESSION['admin'] = true;
            $_SESSION['seen'] = time();
            out(['ok' => true]);

        case 'logout':
            start_session();
            $_SESSION = [];
            session_destroy();
            out(['ok' => true]);

        case 'me':
            require_admin();
            out(['ok' => true]);

        case 'days':
            require_admin();
            $out = [];
            foreach (horizon_dates() as $date) {
                $slots = slots_for($date);
                $taken = array_flip(booked_starts($date));
                $out[] = [
                    'date' => $date, 'blocks' => blocks_for($date), 'slots' => count($slots),
                    'booked' => count(array_filter($slots, fn($s) => isset($taken[$s['start']]))),
                ];
            }
            out($out);

        case 'setBlocks':
            require_admin();
            $in = body();
            $date = str_in($in, 'date', 10);
            if (!valid_date($date) || !in_array($date, horizon_dates(), true)) fail('invalid-date');
            $blocks = clean_blocks($in['blocks'] ?? []);
            if ($blocks) db()->prepare('INSERT INTO availability(date, blocks) VALUES(?, ?) ON CONFLICT(date) DO UPDATE SET blocks = excluded.blocks')->execute([$date, json_encode($blocks)]);
            else db()->prepare('DELETE FROM availability WHERE date = ?')->execute([$date]);
            log_event('Verfügbarkeit für ' . date('d.m.Y', strtotime($date)) . ' geändert.');
            out(['ok' => true]);

        case 'applyPattern':
            require_admin();
            $pattern = (array) (body()['pattern'] ?? []);
            $ins = db()->prepare('INSERT INTO availability(date, blocks) VALUES(?, ?) ON CONFLICT(date) DO UPDATE SET blocks = excluded.blocks');
            $del = db()->prepare('DELETE FROM availability WHERE date = ?');
            db()->exec('BEGIN');
            foreach (horizon_dates() as $date) {
                $blocks = clean_blocks($pattern[(string) date('w', strtotime($date))] ?? []);
                if ($blocks) $ins->execute([$date, json_encode($blocks)]); else $del->execute([$date]);
            }
            db()->exec('COMMIT');
            log_event('Wochenmuster für die nächsten ' . cfg('horizon_days') . ' Tage übernommen. Neue Zeitfenster sind sofort buchbar.');
            out(['ok' => true]);

        case 'bookings':
            require_admin();
            $rows = db()->query('SELECT * FROM bookings WHERE date >= date("now", "localtime", "-7 day") ORDER BY date, start')->fetchAll();
            out(array_map('public_booking', $rows));

        case 'adminCancel':
            require_admin();
            $b = find_booking(str_in(body(), 'token', 64));
            if (!$b || $b['status'] !== 'gebucht') fail('not-found', 404);
            db()->prepare('UPDATE bookings SET status = "storniert", updated_at = ? WHERE id = ?')->execute([date('c'), $b['id']]);
            notify_changed(find_booking($b['token']), 'storniert');
            out(['ok' => true]);

        case 'log':
            require_admin();
            out(db()->query('SELECT at, text FROM log ORDER BY id DESC LIMIT 60')->fetchAll());

        case 'status':
            require_admin();
            $until = planned_until();
            $base = rtrim(cfg('site_url'), '/');
            $self = (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off' ? 'https://' : 'http://') . ($_SERVER['HTTP_HOST'] ?? '') . dirname($_SERVER['SCRIPT_NAME']);
            out([
                'plannedUntil' => $until,
                'daysLeft' => $until ? (int) round((strtotime($until) - strtotime('today')) / 86400) : -1,
                'remindBefore' => (int) cfg('availability_warn_days'),
                'remindEvery' => (int) (cfg('availability_remind_every_days') ?: 21),
                'nextReminder' => next_availability_reminder(),
                'remindTo' => (string) cfg('notify_email'),
                'calendarUrl' => rtrim($self, '/') . '/kalender.php?key=' . derived_key('calendar'),
            ]);

        default:
            fail('unknown-action', 404);
    }
} catch (Throwable $e) {
    error_log('rueckruf: ' . $e->getMessage());
    fail('server', 500);
}
