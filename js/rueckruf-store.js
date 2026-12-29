/* ==========================================================================
   Rückruf-Tool · Datenmodul (DEMO)
   --------------------------------------------------------------------------
   This module is the only place that knows where availability and bookings
   live. In the preview it keeps everything in the visitor's localStorage so
   the visitor widget and the admin page can be tried out without a server.
   For the live system it is replaced by an adapter with the same async
   interface that talks to the booking backend (e.g. Cal.com API or
   Microsoft Bookings via a small serverless proxy) - the widget and the
   admin UI stay unchanged.

   Interface (all functions return Promises):
     getFreeSlots()                     -> [{ date, start, end }]
     book({ date, start, name, phone, email })  -> booking
     getBooking(token)                  -> booking | null
     cancel(token)                      -> booking
     reschedule(token, { date, start }) -> booking
     admin.getDays()                    -> [{ date, blocks:[{start,end}], slots, booked }]
     admin.setBlocks(date, blocks)
     admin.applyPattern(pattern)        // { 1:[{start,end}], 2:[...] } weekday -> blocks
     admin.listBookings()               -> [booking]
     admin.getLog()                     -> [{ at, text }]
     admin.status()                     -> { plannedUntil, daysLeft }
     admin.reset()
   ========================================================================== */
(function () {
  'use strict';

  var KEY = 'skRueckrufDemo_v1';
  var SLOT_MINUTES = 30;       // length of one callback slot
  var LATEST_END = '17:00';    // no callback ends later than this
  var HORIZON_DAYS = 21;       // availability is planned three weeks ahead
  var LEAD_MINUTES = 60;       // slots closer than this to "now" are not offered
  var REMIND_DAYS_BEFORE_END = 5;
  var REMIND_EVERY_DAYS = 21;    // e-mail to onko@sk-apotheken.de every three weeks

  /* ---------- date helpers (local time, Europe/Berlin in the real setup) ---------- */
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function isWeekend(d) { return d.getDay() === 0 || d.getDay() === 6; }   // no callbacks on weekends
  function isoDate(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function parseDate(s) { var p = s.split('-'); return new Date(+p[0], +p[1] - 1, +p[2]); }
  function addDays(d, n) { var x = new Date(d); x.setDate(x.getDate() + n); return x; }
  function toMin(t) { var p = t.split(':'); return +p[0] * 60 + +p[1]; }
  function toTime(m) { return pad(Math.floor(m / 60)) + ':' + pad(m % 60); }
  function today() { var d = new Date(); d.setHours(0, 0, 0, 0); return d; }
  function slotDate(date, start) { var d = parseDate(date); var m = toMin(start); d.setHours(Math.floor(m / 60), m % 60, 0, 0); return d; }

  /* ---------- persistence ---------- */
  var mem = null;
  function read() {
    try { var raw = localStorage.getItem(KEY); return raw ? JSON.parse(raw) : null; } catch (e) { return null; }
  }
  function write(d) {
    mem = d;
    try { localStorage.setItem(KEY, JSON.stringify(d)); } catch (e) { /* storage unavailable: keep in memory */ }
  }
  function data() {
    if (!mem) mem = read() || seed();
    return mem;
  }
  // Keep a second open tab (visitor <-> admin) in sync.
  window.addEventListener('storage', function (e) {
    if (e.key === KEY) { mem = null; document.dispatchEvent(new CustomEvent('rueckruf:changed')); }
  });

  // Demo data: the example pattern from the brief, planned for 21 days.
  var DEMO_PATTERN = {
    1: [{ start: '09:00', end: '12:00' }],
    2: [{ start: '14:00', end: '17:00' }],
    4: [{ start: '10:00', end: '13:00' }]
  };
  function seed() {
    var d = { availability: {}, bookings: [], log: [] };
    fillPattern(d, DEMO_PATTERN);
    log(d, 'Demo gestartet: Verfügbarkeiten für die nächsten 21 Tage angelegt (Mo 09–12, Di 14–17, Do 10–13 Uhr).');
    d.remindedAt = today().getTime();
    log(d, 'E-Mail an onko@sk-apotheken.de: Erinnerung, die Rückruf-Zeiten für die nächsten 3 Wochen einzutragen – mit direktem Link zur Rückruf-Verwaltung. Kommt automatisch alle 3 Wochen.');
    return d;
  }
  function fillPattern(d, pattern) {
    var start = today();
    for (var i = 0; i < HORIZON_DAYS; i++) {
      var day = addDays(start, i);
      if (isWeekend(day)) continue;
      var blocks = pattern[day.getDay()];
      var key = isoDate(day);
      if (blocks && blocks.length) d.availability[key] = blocks.map(function (b) { return { start: b.start, end: b.end }; });
      else delete d.availability[key];
    }
  }
  function log(d, text) {
    d.log.unshift({ at: new Date().toISOString(), text: text });
    d.log = d.log.slice(0, 60);
  }

  /* ---------- slot generation ---------- */
  function slotsForDay(d, date) {
    if (isWeekend(parseDate(date))) return [];
    var blocks = d.availability[date] || [];
    var out = [];
    blocks.forEach(function (b) {
      for (var m = toMin(b.start); m + SLOT_MINUTES <= Math.min(toMin(b.end), toMin(LATEST_END)); m += SLOT_MINUTES) {
        out.push({ date: date, start: toTime(m), end: toTime(m + SLOT_MINUTES) });
      }
    });
    return out;
  }
  function isBooked(d, date, start) {
    return d.bookings.some(function (b) { return b.status === 'gebucht' && b.date === date && b.start === start; });
  }
  function freeSlots(d) {
    var earliest = new Date(Date.now() + LEAD_MINUTES * 60000);
    var out = [];
    Object.keys(d.availability).sort().forEach(function (date) {
      slotsForDay(d, date).forEach(function (s) {
        if (slotDate(s.date, s.start) >= earliest && !isBooked(d, s.date, s.start)) out.push(s);
      });
    });
    return out;
  }
  function isFree(d, date, start) {
    return freeSlots(d).some(function (s) { return s.date === date && s.start === start; });
  }

  function fmt(date, start) {
    var d = parseDate(date);
    return d.toLocaleDateString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit' }) + ', ' + start + ' Uhr';
  }
  function token() {
    return Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
  }
  // Simulated network latency so the UI shows its loading states.
  function later(fn) {
    return new Promise(function (resolve, reject) {
      setTimeout(function () { try { resolve(fn()); } catch (e) { reject(e); } }, 250);
    });
  }
  function changed() { document.dispatchEvent(new CustomEvent('rueckruf:changed')); }

  /* ---------- public API ---------- */
  var api = {
    SLOT_MINUTES: SLOT_MINUTES,
    LATEST_END: LATEST_END,
    isDemo: true,
    format: fmt,
    parseDate: parseDate,

    getFreeSlots: function () { return later(function () { return freeSlots(data()); }); },

    book: function (req) {
      return later(function () {
        var d = data();
        // Double-booking guard: the slot is re-checked at the moment of booking.
        if (!isFree(d, req.date, req.start)) { var err = new Error('taken'); err.code = 'taken'; throw err; }
        var b = {
          token: token(), date: req.date, start: req.start,
          end: toTime(toMin(req.start) + SLOT_MINUTES),
          name: req.name, phone: req.phone, email: req.email || '',
          status: 'gebucht', createdAt: new Date().toISOString()
        };
        d.bookings.push(b);
        var when = fmt(b.date, b.start);
        log(d, 'Neue Buchung: ' + b.name + ' (' + b.phone + ') für ' + when + '.');
        log(d, 'E-Mail an Klaus: „Neuer Rückruf ' + when + ' – ' + b.name + ', ' + b.phone + '“.');
        log(d, 'Kalendereintrag in Klaus’ Kalender angelegt: „Rückruf ' + b.name + ' · ' + b.phone + '“.');
        if (b.email) log(d, 'Bestätigung per E-Mail an ' + b.email + ' gesendet (mit Link zum Verschieben/Stornieren).');
        log(d, 'Erinnerungen geplant: Klaus 15 Min. vorher' + (b.email ? ', Patient:in 24 Std. vorher' : '') + '.');
        write(d); changed();
        return b;
      });
    },

    getBooking: function (t) {
      return later(function () {
        return data().bookings.filter(function (b) { return b.token === t; })[0] || null;
      });
    },

    cancel: function (t) {
      return later(function () {
        var d = data();
        var b = d.bookings.filter(function (x) { return x.token === t && x.status === 'gebucht'; })[0];
        if (!b) throw new Error('not-found');
        b.status = 'storniert';
        log(d, 'Storniert: ' + b.name + ' (' + fmt(b.date, b.start) + '). Zeitfenster ist wieder frei, Kalendereintrag entfernt, Klaus informiert.');
        write(d); changed();
        return b;
      });
    },

    reschedule: function (t, slot) {
      return later(function () {
        var d = data();
        var b = d.bookings.filter(function (x) { return x.token === t && x.status === 'gebucht'; })[0];
        if (!b) throw new Error('not-found');
        if (!isFree(d, slot.date, slot.start)) { var err = new Error('taken'); err.code = 'taken'; throw err; }
        var old = fmt(b.date, b.start);
        b.date = slot.date; b.start = slot.start; b.end = toTime(toMin(slot.start) + SLOT_MINUTES);
        log(d, 'Umgebucht: ' + b.name + ' von ' + old + ' auf ' + fmt(b.date, b.start) + '. Altes Zeitfenster wieder frei, Kalender aktualisiert, Klaus informiert.');
        write(d); changed();
        return b;
      });
    },

    admin: {
      login: function (pw) {
        return later(function () {
          var ok = pw === 'sk-demo';
          try { if (ok) sessionStorage.setItem('skRueckrufAdmin', '1'); } catch (e) {}
          return ok;
        });
      },
      logout: function () { return later(function () { try { sessionStorage.removeItem('skRueckrufAdmin'); } catch (e) {} }); },
      me: function () { return later(function () { try { return sessionStorage.getItem('skRueckrufAdmin') === '1'; } catch (e) { return false; } }); },
      cancel: function (t) { return api.cancel(t); },
      getDays: function () {
        return later(function () {
          var d = data(); var out = [];
          for (var i = 0; i < HORIZON_DAYS; i++) {
            if (isWeekend(addDays(today(), i))) continue;
            var date = isoDate(addDays(today(), i));
            var slots = slotsForDay(d, date);
            out.push({
              date: date,
              blocks: (d.availability[date] || []).slice(),
              slots: slots.length,
              booked: slots.filter(function (s) { return isBooked(d, date, s.start); }).length
            });
          }
          return out;
        });
      },
      setBlocks: function (date, blocks) {
        return later(function () {
          var d = data();
          if (isWeekend(parseDate(date))) return;
          blocks.forEach(function (b) { if (b.end && toMin(b.end) > toMin(LATEST_END)) b.end = LATEST_END; });
          var clean = blocks.filter(function (b) { return b.start && b.end && toMin(b.end) - toMin(b.start) >= SLOT_MINUTES; })
            .sort(function (a, b) { return toMin(a.start) - toMin(b.start); });
          if (clean.length) d.availability[date] = clean; else delete d.availability[date];
          log(d, 'Verfügbarkeit für ' + parseDate(date).toLocaleDateString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit' }) + ' geändert.');
          write(d); changed();
        });
      },
      applyPattern: function (pattern) {
        return later(function () {
          var d = data();
          fillPattern(d, pattern);
          log(d, 'Wochenmuster für die nächsten 21 Tage übernommen. Neue Zeitfenster sind sofort buchbar.');
          write(d); changed();
        });
      },
      listBookings: function () {
        return later(function () {
          return data().bookings.slice().sort(function (a, b) {
            return (a.date + a.start).localeCompare(b.date + b.start);
          });
        });
      },
      getLog: function () { return later(function () { return data().log.slice(); }); },
      status: function () {
        return later(function () {
          var dates = Object.keys(data().availability).sort();
          var last = dates.length ? dates[dates.length - 1] : null;
          var daysLeft = last ? Math.round((parseDate(last) - today()) / 86400000) : -1;
          var d = data();
          var next = d.remindedAt ? new Date(d.remindedAt + REMIND_EVERY_DAYS * 86400000) : new Date(today().getTime() + REMIND_EVERY_DAYS * 86400000);
          return { plannedUntil: last, daysLeft: daysLeft, remindBefore: REMIND_DAYS_BEFORE_END,
            remindEvery: REMIND_EVERY_DAYS, nextReminder: isoDate(next), remindTo: 'onko@sk-apotheken.de' };
        });
      },
      reset: function () {
        return later(function () { write(seed()); changed(); });
      }
    }
  };

  window.RueckrufStore = api;
})();
