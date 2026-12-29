<?php
/*
 * Rückruf-Tool · Konfiguration
 * Kopieren Sie diese Datei nach config.php und tragen Sie die Werte ein.
 * config.php gehört NICHT ins Git-Repository (enthält Passwort-Hash und Geheimnis).
 */
if (realpath((string) ($_SERVER['SCRIPT_FILENAME'] ?? '')) === __FILE__) { http_response_code(404); exit; }

return [
    // Zeitzone für alle Termine
    'timezone' => 'Europe/Berlin',

    // Öffentliche Adresse der Landingpage (für Links in E-Mails), mit abschließendem /
    'site_url' => 'https://www.sk-apotheken.de/orale-krebstherapie/',

    // Admin-Passwort als Hash. Erzeugen mit:
    //   php -r 'echo password_hash("IHR-PASSWORT", PASSWORD_DEFAULT), "\n";'
    'admin_password_hash' => '',

    // Langer Zufallswert (mind. 32 Zeichen) für Kalender- und Cron-Adresse. Erzeugen mit:
    //   php -r 'echo bin2hex(random_bytes(24)), "\n";'
    'secret' => '',

    // Wohin Buchungs-Benachrichtigungen und Erinnerungen gehen
    'notify_email' => 'onko@sk-apotheken.de',

    // Absender aller E-Mails (sollte eine Adresse der eigenen Domain sein)
    'mail_from' => 'onko@sk-apotheken.de',
    'mail_from_name' => 'sk-Apotheken',

    // Optional: Versand über SMTP statt über PHP mail(). Leer lassen = mail().
    'smtp' => [
        'host' => '',          // z. B. smtp.ionos.de
        'port' => 587,
        'secure' => 'tls',     // 'tls' (STARTTLS, Port 587) oder 'ssl' (Port 465)
        'user' => '',
        'pass' => '',
    ],

    // Ablage der Datenbank. Am besten ein Ordner AUSSERHALB des Web-Verzeichnisses.
    'data_dir' => __DIR__ . '/data',

    // Buchungsregeln
    'slot_minutes' => 30,           // Dauer eines Rückruf-Zeitfensters
    'horizon_days' => 21,           // so weit im Voraus buchbar / planbar
    'lead_minutes' => 120,          // frühestens so viele Minuten vor dem Termin buchbar
    'latest_end' => '17:00',        // kein Rückruf-Zeitfenster endet später als diese Uhrzeit

    // Automatische Erinnerungen
    'remind_staff_minutes' => 15,   // E-Mail ans Team X Minuten vor jedem Rückruf (0 = aus)
    'remind_patient_hours' => 24,   // E-Mail an Patient:in X Stunden vorher (nur wenn E-Mail angegeben)
    'availability_remind_every_days' => 21, // alle X Tage E-Mail an notify_email: neue Zeiten eintragen (mit Link zur Verwaltung)
    'availability_warn_days' => 5,  // Hinweis in der Verwaltung, wenn die Zeiten nur noch so viele Tage reichen

    // Datenschutz: Buchungen X Tage nach dem Termin automatisch löschen
    'retention_days' => 28,
];
