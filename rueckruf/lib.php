<?php
/*
 * Rückruf-Tool · gemeinsame Funktionen (Datenbank, Zeitfenster, E-Mail, Kalender)
 */
declare(strict_types=1);

// never run on its own when requested over the web
if (realpath((string) ($_SERVER['SCRIPT_FILENAME'] ?? '')) === __FILE__) { http_response_code(404); exit; }

function cfg(?string $key = null)
{
    static $c = null;
    if ($c === null) {
        $file = getenv('RUECKRUF_CONFIG') ?: __DIR__ . '/config.php';
        if (!is_file($file)) {
            http_response_code(500);
            exit('config.php fehlt – siehe config.sample.php');
        }
        $c = require $file;
        date_default_timezone_set($c['timezone'] ?? 'Europe/Berlin');
    }
    return $key === null ? $c : ($c[$key] ?? null);
}

/* ---------------- database ---------------- */

function db(): PDO
{
    static $pdo = null;
    if ($pdo) return $pdo;
    $dir = cfg('data_dir');
    if (!is_dir($dir)) mkdir($dir, 0700, true);
    // unguessable file name: protects the data even where .htaccess is ignored (e.g. nginx)
    $pdo = new PDO('sqlite:' . $dir . '/rueckruf-' . derived_key('database') . '.sqlite');
    $pdo->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION);
    $pdo->setAttribute(PDO::ATTR_DEFAULT_FETCH_MODE, PDO::FETCH_ASSOC);
    $pdo->exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;');
    $pdo->exec('
        CREATE TABLE IF NOT EXISTS availability (date TEXT PRIMARY KEY, blocks TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS bookings (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            token TEXT NOT NULL UNIQUE,
            date TEXT NOT NULL, start TEXT NOT NULL, end TEXT NOT NULL,
            name TEXT NOT NULL, phone TEXT NOT NULL, email TEXT NOT NULL DEFAULT "",
            status TEXT NOT NULL DEFAULT "gebucht",
            created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
            reminded_staff INTEGER NOT NULL DEFAULT 0,
            reminded_patient INTEGER NOT NULL DEFAULT 0
        );
        -- the database itself rules out double bookings
        CREATE UNIQUE INDEX IF NOT EXISTS one_active_booking ON bookings(date, start) WHERE status = "gebucht";
        CREATE TABLE IF NOT EXISTS log (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, text TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS attempts (key TEXT NOT NULL, at INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    ');
    return $pdo;
}

function meta_get(string $k): ?string
{
    $s = db()->prepare('SELECT value FROM meta WHERE key = ?');
    $s->execute([$k]);
    $v = $s->fetchColumn();
    return $v === false ? null : $v;
}
function meta_set(string $k, string $v): void
{
    db()->prepare('INSERT INTO meta(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')->execute([$k, $v]);
}

function log_event(string $text): void
{
    db()->prepare('INSERT INTO log(at, text) VALUES(?, ?)')->execute([date('c'), $text]);
    db()->exec('DELETE FROM log WHERE id NOT IN (SELECT id FROM log ORDER BY id DESC LIMIT 300)');
}

/* ---------------- rate limiting ---------------- */

function client_key(string $kind): string
{
    return $kind . ':' . hash_hmac('sha256', $_SERVER['REMOTE_ADDR'] ?? 'cli', (string) cfg('secret'));
}
function too_many(string $kind, int $max, int $seconds): bool
{
    $k = client_key($kind);
    db()->prepare('DELETE FROM attempts WHERE at < ?')->execute([time() - 86400]);
    $s = db()->prepare('SELECT COUNT(*) FROM attempts WHERE key = ? AND at > ?');
    $s->execute([$k, time() - $seconds]);
    return (int) $s->fetchColumn() >= $max;
}
function count_attempt(string $kind): void
{
    db()->prepare('INSERT INTO attempts(key, at) VALUES(?, ?)')->execute([client_key($kind), time()]);
}

/* ---------------- time & slots ---------------- */

function to_min(string $t): int { [$h, $m] = array_map('intval', explode(':', $t)); return $h * 60 + $m; }
function to_time(int $m): string { return sprintf('%02d:%02d', intdiv($m, 60), $m % 60); }
function valid_date(string $d): bool { return (bool) preg_match('/^\d{4}-\d{2}-\d{2}$/', $d) && checkdate((int) substr($d, 5, 2), (int) substr($d, 8, 2), (int) substr($d, 0, 4)); }
function valid_time(string $t): bool { return (bool) preg_match('/^([01]\d|2[0-3]):[0-5]\d$/', $t); }

function horizon_dates(): array
{
    $out = [];
    $d = new DateTimeImmutable('today');
    for ($i = 0; $i < (int) cfg('horizon_days'); $i++) {
        $day = $d->modify("+$i day");
        if ((int) $day->format('N') >= 6) continue;   // no callbacks on Saturdays and Sundays
        $out[] = $day->format('Y-m-d');
    }
    return $out;
}

function blocks_for(string $date): array
{
    $s = db()->prepare('SELECT blocks FROM availability WHERE date = ?');
    $s->execute([$date]);
    $v = $s->fetchColumn();
    return $v ? json_decode($v, true) : [];
}

function clean_blocks($blocks): array
{
    $slot = (int) cfg('slot_minutes');
    $out = [];
    foreach ((array) $blocks as $b) {
        $s = (string) ($b['start'] ?? ''); $e = (string) ($b['end'] ?? '');
        $latest = (string) (cfg('latest_end') ?: '23:59');
        if (valid_time($e) && to_min($e) > to_min($latest)) $e = $latest;   // never later than e.g. 17:00
        if (valid_time($s) && valid_time($e) && to_min($e) - to_min($s) >= $slot) $out[] = ['start' => $s, 'end' => $e];
    }
    usort($out, fn($a, $b) => to_min($a['start']) <=> to_min($b['start']));
    return array_slice($out, 0, 8);
}

function slots_for(string $date): array
{
    $slot = (int) cfg('slot_minutes');
    $latest = to_min((string) (cfg('latest_end') ?: '23:59'));
    $out = [];
    foreach (blocks_for($date) as $b) {
        for ($m = to_min($b['start']); $m + $slot <= min(to_min($b['end']), $latest); $m += $slot) {
            $out[to_time($m)] = ['date' => $date, 'start' => to_time($m), 'end' => to_time($m + $slot)];
        }
    }
    ksort($out);
    return array_values($out);
}

function booked_starts(string $date): array
{
    $s = db()->prepare('SELECT start FROM bookings WHERE date = ? AND status = "gebucht"');
    $s->execute([$date]);
    return $s->fetchAll(PDO::FETCH_COLUMN);
}

function free_slots(): array
{
    $earliest = time() + 60 * (int) cfg('lead_minutes');
    $out = [];
    foreach (horizon_dates() as $date) {
        $taken = array_flip(booked_starts($date));
        foreach (slots_for($date) as $s) {
            if (!isset($taken[$s['start']]) && strtotime($s['date'] . ' ' . $s['start']) >= $earliest) $out[] = $s;
        }
    }
    return $out;
}

function is_free(string $date, string $start): bool
{
    foreach (free_slots() as $s) if ($s['date'] === $date && $s['start'] === $start) return true;
    return false;
}

function fmt_when(string $date, string $start): string
{
    $days = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];
    $ts = strtotime($date);
    return $days[(int) date('w', $ts)] . ', ' . date('d.m.Y', $ts) . ', ' . $start . ' Uhr';
}

/* ---------------- bookings ---------------- */

function find_booking(string $token): ?array
{
    if (!preg_match('/^[a-f0-9]{32}$/', $token)) return null;
    $s = db()->prepare('SELECT * FROM bookings WHERE token = ?');
    $s->execute([$token]);
    return $s->fetch() ?: null;
}

function public_booking(array $b): array
{
    return [
        'token' => $b['token'], 'date' => $b['date'], 'start' => $b['start'], 'end' => $b['end'],
        'name' => $b['name'], 'phone' => $b['phone'], 'email' => $b['email'], 'status' => $b['status'],
    ];
}

function manage_link(array $b): string
{
    return cfg('site_url') . '?rueckruf=' . $b['token'] . '#rueckruf';
}

/* ---------------- secrets ---------------- */

function derived_key(string $purpose): string
{
    $secret = (string) cfg('secret');
    if (strlen($secret) < 32) throw new RuntimeException('secret in config.php fehlt oder ist zu kurz');
    return substr(hash_hmac('sha256', $purpose, $secret), 0, 40);
}

/* ---------------- e-mail ---------------- */

function mail_header_encode(string $s): string { return '=?UTF-8?B?' . base64_encode($s) . '?='; }

/**
 * Sends a plain-text UTF-8 mail, optionally with one .ics attachment.
 * Uses SMTP when configured, PHP mail() otherwise. Never throws: failures are logged.
 */
function send_mail(string $to, string $subject, string $body, ?string $ics = null): bool
{
    if (!filter_var($to, FILTER_VALIDATE_EMAIL)) return false;
    $from = (string) cfg('mail_from');
    $fromName = (string) cfg('mail_from_name');
    $headers = [
        'From' => mail_header_encode($fromName) . ' <' . $from . '>',
        'Reply-To' => cfg('notify_email'),
        'MIME-Version' => '1.0',
        'Date' => date('r'),
        'Message-ID' => '<' . bin2hex(random_bytes(12)) . '@' . (explode('@', $from)[1] ?? 'localhost') . '>',
        'Auto-Submitted' => 'auto-generated',
    ];
    $body = str_replace(["\r\n", "\r"], "\n", $body);
    if ($ics === null) {
        $headers['Content-Type'] = 'text/plain; charset=UTF-8';
        $headers['Content-Transfer-Encoding'] = 'base64';
        $payload = chunk_split(base64_encode($body));
    } else {
        $boundary = 'rr' . bin2hex(random_bytes(8));
        $headers['Content-Type'] = 'multipart/mixed; boundary="' . $boundary . '"';
        $payload = "--$boundary\r\nContent-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n"
            . chunk_split(base64_encode($body))
            . "--$boundary\r\nContent-Type: text/calendar; charset=UTF-8; method=PUBLISH; name=\"rueckruf.ics\"\r\n"
            . "Content-Disposition: attachment; filename=\"rueckruf.ics\"\r\nContent-Transfer-Encoding: base64\r\n\r\n"
            . chunk_split(base64_encode($ics))
            . "--$boundary--\r\n";
    }

    // Test/development hook: write mails to files instead of sending them.
    if ($dir = getenv('RUECKRUF_MAIL_DIR')) {
        file_put_contents($dir . '/' . uniqid('', true) . '.txt', "To: $to\nSubject: $subject\n\n$body" . ($ics ? "\n\n[ICS]\n$ics" : ''));
        return true;
    }

    $smtp = cfg('smtp');
    try {
        $ok = !empty($smtp['host'])
            ? smtp_send($smtp, $from, $to, mail_header_encode($subject), $headers, $payload)
            : mail($to, mail_header_encode($subject), $payload, $headers, '-f' . $from);
    } catch (Throwable $e) {
        $ok = false;
    }
    if (!$ok) log_event('E-Mail an ' . $to . ' konnte nicht gesendet werden („' . $subject . '“). Bitte Mail-Einstellungen prüfen.');
    return $ok;
}

function smtp_send(array $c, string $from, string $to, string $subject, array $headers, string $payload): bool
{
    $host = ($c['secure'] === 'ssl' ? 'ssl://' : '') . $c['host'];
    $fp = @stream_socket_client($host . ':' . (int) $c['port'], $errno, $err, 15);
    if (!$fp) return false;
    stream_set_timeout($fp, 15);
    $read = function () use ($fp) {
        $data = '';
        while (($line = fgets($fp, 515)) !== false) { $data .= $line; if (isset($line[3]) && $line[3] === ' ') break; }
        return (int) substr($data, 0, 3);
    };
    $cmd = function (string $line, array $ok) use ($fp, $read) {
        fwrite($fp, $line . "\r\n");
        if (!in_array($read(), $ok, true)) throw new RuntimeException('SMTP: ' . strtok($line, ' '));
    };
    if ($read() !== 220) return false;
    $ehlo = 'EHLO ' . (gethostname() ?: 'localhost');
    $cmd($ehlo, [250]);
    if ($c['secure'] === 'tls') {
        $cmd('STARTTLS', [220]);
        if (!stream_socket_enable_crypto($fp, true, STREAM_CRYPTO_METHOD_TLSv1_2_CLIENT | STREAM_CRYPTO_METHOD_TLSv1_3_CLIENT)) return false;
        $cmd($ehlo, [250]);
    }
    if ($c['user'] !== '') {
        $cmd('AUTH LOGIN', [334]);
        $cmd(base64_encode($c['user']), [334]);
        $cmd(base64_encode($c['pass']), [235]);
    }
    $cmd('MAIL FROM:<' . $from . '>', [250]);
    $cmd('RCPT TO:<' . $to . '>', [250, 251]);
    $cmd('DATA', [354]);
    $msg = 'To: <' . $to . ">\r\nSubject: " . $subject . "\r\n";
    foreach ($headers as $k => $v) $msg .= $k . ': ' . $v . "\r\n";
    $msg .= "\r\n" . preg_replace('/^\./m', '..', $payload);
    $cmd($msg . "\r\n.", [250]);
    fwrite($fp, "QUIT\r\n");
    fclose($fp);
    return true;
}

/* ---------------- calendar (iCalendar) ---------------- */

function ics_escape(string $s): string { return str_replace(["\\", ';', ',', "\n"], ['\\\\', '\;', '\,', '\n'], $s); }
function ics_utc(string $date, string $time): string { return gmdate('Ymd\THis\Z', strtotime($date . ' ' . $time)); }
function ics_fold(string $line): string
{
    $out = '';
    while (strlen($line) > 74) { $cut = 74; while ($cut > 0 && (ord($line[$cut]) & 0xC0) === 0x80) $cut--; $out .= substr($line, 0, $cut) . "\r\n "; $line = substr($line, $cut); }
    return $out . $line;
}

function ics_event(array $b): array
{
    $host = parse_url((string) cfg('site_url'), PHP_URL_HOST) ?: 'rueckruf';
    $lines = [
        'BEGIN:VEVENT',
        'UID:' . substr(hash('sha256', $b['token']), 0, 24) . '@' . $host,
        'DTSTAMP:' . gmdate('Ymd\THis\Z', strtotime($b['updated_at'])),
        'DTSTART:' . ics_utc($b['date'], $b['start']),
        'DTEND:' . ics_utc($b['date'], $b['end']),
        'SUMMARY:' . ics_escape('Rückruf: ' . $b['name'] . ' · ' . $b['phone']),
        'DESCRIPTION:' . ics_escape("Vorgespräch orale Krebstherapie (Rückruf)\nName: {$b['name']}\nTelefon: {$b['phone']}" . ($b['email'] ? "\nE-Mail: {$b['email']}" : '')),
        'STATUS:' . ($b['status'] === 'gebucht' ? 'CONFIRMED' : 'CANCELLED'),
        'SEQUENCE:' . max(0, (int) ((strtotime($b['updated_at']) - strtotime($b['created_at'])) / 60)),
        'BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:' . ics_escape('Rückruf ' . $b['name']), 'TRIGGER:-PT10M', 'END:VALARM',
        'END:VEVENT',
    ];
    return $lines;
}

function ics_calendar(array $bookings, string $name): string
{
    $lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//sk-Apotheken//Rueckruf//DE', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
        'X-WR-CALNAME:' . ics_escape($name), 'X-PUBLISHED-TTL:PT15M', 'REFRESH-INTERVAL;VALUE=DURATION:PT15M'];
    foreach ($bookings as $b) $lines = array_merge($lines, ics_event($b));
    $lines[] = 'END:VCALENDAR';
    return implode("\r\n", array_map('ics_fold', $lines)) . "\r\n";
}

/* ---------------- notifications ---------------- */

function notify_booked(array $b): void
{
    $when = fmt_when($b['date'], $b['start']);
    send_mail((string) cfg('notify_email'), 'Neuer Rückruf: ' . $when . ' – ' . $b['name'],
        "Neuer Rückruf über die Landingpage orale Krebstherapie.\n\nTermin: $when (30 Minuten)\nName: {$b['name']}\nTelefon: {$b['phone']}\n"
        . ($b['email'] ? "E-Mail: {$b['email']}\n" : '') . "\nDer Termin steht automatisch im abonnierten Rückruf-Kalender. Die angehängte Datei können Sie zusätzlich direkt öffnen.",
        ics_calendar([$b], 'Rückruf'));
    if ($b['email']) {
        send_mail($b['email'], 'Ihr Rückruf am ' . $when,
            "Guten Tag {$b['name']},\n\nvielen Dank für Ihre Anfrage. Wir rufen Sie am $when unter der Nummer {$b['phone']} an. Das Vorgespräch dauert etwa 30 Minuten.\n\n"
            . "Termin verschieben oder stornieren:\n" . manage_link($b) . "\n\nFragen? Telefon 0421 59 75 68 0 · onko@sk-apotheken.de\n\nIhre sk-Apotheken");
    }
    log_event("Neue Buchung: {$b['name']} ({$b['phone']}) für $when. Team benachrichtigt" . ($b['email'] ? ', Bestätigung an Patient:in gesendet.' : '.'));
}

function notify_changed(array $b, string $what, ?string $oldWhen = null): void
{
    $when = fmt_when($b['date'], $b['start']);
    $subject = $what === 'storniert' ? 'Rückruf storniert: ' . $when . ' – ' . $b['name'] : 'Rückruf verschoben: ' . $when . ' – ' . $b['name'];
    $text = $what === 'storniert'
        ? "Der Rückruf am $when mit {$b['name']} ({$b['phone']}) wurde storniert. Das Zeitfenster ist wieder frei."
        : "Der Rückruf mit {$b['name']} ({$b['phone']}) wurde von $oldWhen auf $when verschoben.";
    send_mail((string) cfg('notify_email'), $subject, $text . "\n\nDer Rückruf-Kalender wird automatisch aktualisiert.", ics_calendar([$b], 'Rückruf'));
    if ($b['email']) {
        send_mail($b['email'], $what === 'storniert' ? 'Ihr Rückruf wurde storniert' : 'Ihr Rückruf wurde verschoben: ' . $when,
            "Guten Tag {$b['name']},\n\n" . ($what === 'storniert'
                ? "Ihr Rückruf am $when wurde storniert. Einen neuen Termin können Sie jederzeit auf unserer Seite vereinbaren:\n" . cfg('site_url') . "#rueckruf"
                : "Ihr Rückruf wurde auf $when verschoben. Wir rufen Sie unter {$b['phone']} an.\n\nTermin verschieben oder stornieren:\n" . manage_link($b))
            . "\n\nIhre sk-Apotheken");
    }
    log_event($what === 'storniert'
        ? "Storniert: {$b['name']} ($when). Zeitfenster wieder frei, Team benachrichtigt."
        : "Verschoben: {$b['name']} von $oldWhen auf $when. Altes Zeitfenster wieder frei, Team benachrichtigt.");
}

function planned_until(): ?string
{
    $v = db()->query('SELECT MAX(date) FROM availability')->fetchColumn();
    return $v ?: null;
}

function admin_link(): string
{
    return rtrim((string) cfg('site_url'), '/') . '/admin.html';
}

// date (Y-m-d) of the next three-weekly reminder e-mail
function next_availability_reminder(): string
{
    $every = max(1, (int) (cfg('availability_remind_every_days') ?: 21));
    $last = (int) (meta_get('availability_reminded') ?: 0);
    return date('Y-m-d', $last ? max($last + $every * 86400, time()) : time());
}

