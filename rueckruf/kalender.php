<?php
/*
 * Rückruf-Tool · Kalender-Abo (iCalendar)
 * Private Adresse: kalender.php?key=…  (wird im Verwaltungsbereich angezeigt)
 * In Outlook / Google Kalender / iPhone als „Kalender abonnieren“ hinzufügen.
 */
declare(strict_types=1);
require __DIR__ . '/lib.php';

if (!hash_equals(derived_key('calendar'), (string) ($_GET['key'] ?? ''))) {
    http_response_code(404);
    exit;
}
$rows = db()->query('SELECT * FROM bookings WHERE status = "gebucht" AND date >= date("now", "localtime", "-14 day") ORDER BY date, start')->fetchAll();
header('Content-Type: text/calendar; charset=utf-8');
header('Content-Disposition: inline; filename="rueckrufe.ics"');
header('Cache-Control: no-store');
echo ics_calendar($rows, 'Rückrufe orale Krebstherapie');
