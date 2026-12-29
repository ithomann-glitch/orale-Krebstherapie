<?php
/*
 * Rückruf-Tool · zeitgesteuerte Aufgaben – alle 5 bis 15 Minuten aufrufen:
 *   Kommandozeile:  php /pfad/zu/rueckruf/cron.php
 *   oder per URL:   https://…/rueckruf/cron.php?key=…   (Schlüssel im Verwaltungsbereich nicht sichtbar,
 *                   erzeugen mit: php cron.php --show-key)
 * Aufgaben: Erinnerungen ans Team und an Patient:innen, Erinnerung an neue Verfügbarkeiten,
 *           automatische Löschung alter Buchungen.
 */
declare(strict_types=1);
require __DIR__ . '/lib.php';

$cli = PHP_SAPI === 'cli';
if ($cli && in_array('--show-key', $argv ?? [], true)) { echo derived_key('cron'), "\n"; exit; }
if (!$cli && !hash_equals(derived_key('cron'), (string) ($_GET['key'] ?? ''))) { http_response_code(404); exit; }
header('Content-Type: text/plain; charset=utf-8');

$now = time();
$done = [];

// 1) Reminder to the team shortly before each callback
$min = (int) cfg('remind_staff_minutes');
if ($min > 0) {
    foreach (db()->query('SELECT * FROM bookings WHERE status = "gebucht" AND reminded_staff = 0')->fetchAll() as $b) {
        $t = strtotime($b['date'] . ' ' . $b['start']);
        if ($t - $now <= $min * 60 && $t > $now - 1800) {
            send_mail((string) cfg('notify_email'), 'Gleich: Rückruf ' . $b['start'] . ' Uhr – ' . $b['name'],
                "In Kürze steht ein Rückruf an.\n\nTermin: " . fmt_when($b['date'], $b['start']) . "\nName: {$b['name']}\nTelefon: {$b['phone']}");
            db()->prepare('UPDATE bookings SET reminded_staff = 1 WHERE id = ?')->execute([$b['id']]);
            $done[] = 'Team-Erinnerung ' . $b['name'];
        }
    }
}

// 2) Reminder to the patient the day before (only with e-mail)
$hours = (int) cfg('remind_patient_hours');
if ($hours > 0) {
    foreach (db()->query('SELECT * FROM bookings WHERE status = "gebucht" AND reminded_patient = 0 AND email != ""')->fetchAll() as $b) {
        $t = strtotime($b['date'] . ' ' . $b['start']);
        // no reminder for bookings made only a couple of hours ago (they just got their confirmation)
        if ($t - $now <= $hours * 3600 && $t > $now && $now - strtotime($b['updated_at']) > 2 * 3600) {
            send_mail($b['email'], 'Erinnerung: Ihr Rückruf am ' . fmt_when($b['date'], $b['start']),
                "Guten Tag {$b['name']},\n\nwir erinnern Sie an Ihren Rückruf am " . fmt_when($b['date'], $b['start'])
                . ". Wir rufen Sie unter {$b['phone']} an.\n\nTermin verschieben oder stornieren:\n" . manage_link($b) . "\n\nIhre sk-Apotheken");
            log_event('Erinnerung an ' . $b['name'] . ' gesendet (Rückruf ' . fmt_when($b['date'], $b['start']) . ').');
            $done[] = 'Patienten-Erinnerung ' . $b['name'];
        }
        if ($t - $now <= $hours * 3600) db()->prepare('UPDATE bookings SET reminded_patient = 1 WHERE id = ?')->execute([$b['id']]);
    }
}

// 3) Every three weeks: reminder to enter the times for the next three weeks, with a direct link
$every = max(1, (int) (cfg('availability_remind_every_days') ?: 21));
$last = (int) (meta_get('availability_reminded') ?: 0);
if ($now - $last >= $every * 86400 - 1800) {   // small tolerance, cron does not run to the second
    $until = planned_until();
    send_mail((string) cfg('notify_email'), 'Erinnerung: Rückruf-Zeiten für die nächsten 3 Wochen eintragen',
        "Guten Tag,\n\nbitte tragen Sie die Rückruf-Zeiten für die nächsten drei Wochen ein.\n\n"
        . ($until ? 'Aktuell sind Zeiten bis ' . date('d.m.Y', strtotime($until)) . ' eingetragen.'
                  : 'Aktuell sind keine Zeiten eingetragen – Patient:innen können keinen Rückruf buchen.')
        . "\n\nDirekt zur Rückruf-Verwaltung:\n" . admin_link()
        . "\n\nDiese Erinnerung kommt automatisch alle " . ($every % 7 ? $every . ' Tage' : ($every / 7) . ' Wochen') . '.');
    meta_set('availability_reminded', (string) $now);
    log_event('Erinnerung an ' . cfg('notify_email') . ' gesendet: Zeiten für die nächsten 3 Wochen eintragen.');
    $done[] = 'Verfügbarkeits-Erinnerung';
}

// 4) Data protection: delete old bookings and old availability
$keep = (int) cfg('retention_days');
$n = db()->prepare('DELETE FROM bookings WHERE date < date("now", "localtime", ?)');
$n->execute(['-' . $keep . ' day']);
if ($n->rowCount()) { log_event($n->rowCount() . ' alte Buchung(en) automatisch gelöscht.'); $done[] = 'gelöscht: ' . $n->rowCount(); }
db()->exec('DELETE FROM availability WHERE date < date("now", "localtime")');

echo $done ? implode("\n", $done) . "\n" : "ok\n";
