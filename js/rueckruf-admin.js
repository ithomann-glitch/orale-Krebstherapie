/* ==========================================================================
   Rückruf-Tool · Administrationsbereich (Vorschau)
   Password check, weekly pattern for the next 21 days, per-day editing,
   bookings with cancel, notification log, reminder banner.
   In the live system login and data come from the booking backend.
   ========================================================================== */
(function () {
  'use strict';

  var store = window.RueckrufStore;
  var app = document.getElementById('admin-app');
  if (!store || !app) return;

  var WEEKDAYS = [[1, 'Montag'], [2, 'Dienstag'], [3, 'Mittwoch'], [4, 'Donnerstag'], [5, 'Freitag']];   // Mo–Fr only, no weekends
  var pattern = null;   // { weekday: [{start,end}] } being edited

  function h(tag, attrs, children) {
    var el = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      if (k === 'text') el.textContent = attrs[k];
      else if (k === 'on') Object.keys(attrs.on).forEach(function (ev) { el.addEventListener(ev, attrs.on[ev]); });
      else if (attrs[k] === true) el.setAttribute(k, '');
      else if (attrs[k] !== false && attrs[k] != null) el.setAttribute(k, attrs[k]);
    });
    (children || []).forEach(function (c) { if (c) el.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); });
    return el;
  }
  var active = false;   // logged in and dashboard shown
  function dateLabel(date) {
    var d = store.parseDate(date);
    return { wd: d.toLocaleDateString('de-DE', { weekday: 'long' }), dm: d.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' }) };
  }
  function minutes(t) { var p = t.split(':'); return +p[0] * 60 + +p[1]; }

  /* ---------- login ---------- */
  function renderLogin(error) {
    app.textContent = '';
    var form = h('form', { class: 'admin-card admin-login' }, [
      h('h2', { text: 'Anmeldung Rückruf-Verwaltung' }),
      h('p', { text: 'Bitte melden Sie sich an, um Ihre Verfügbarkeiten und gebuchten Rückrufe zu verwalten.' }),
      store.isDemo ? h('div', { class: 'demo-note', text: 'Vorschau mit Demo-Daten: Das Passwort lautet „sk-demo“.' }) : null,
      h('div', { class: 'rr-field' }, [h('label', { for: 'pw', text: 'Passwort' }), h('input', { id: 'pw', type: 'password', autocomplete: 'current-password', required: true })]),
      error ? h('p', { class: 'rr-error', role: 'alert', text: error }) : null,
      h('button', { type: 'submit', class: 'btn btn-primary btn-block', text: 'Anmelden' })
    ]);
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var btn = form.querySelector('[type=submit]');
      btn.disabled = true;
      store.admin.login(form.querySelector('#pw').value).then(function (ok) {
        if (ok) renderDashboard(); else renderLogin('Das Passwort ist nicht korrekt.');
      }, function () { renderLogin('Zu viele Versuche. Bitte warten Sie 15 Minuten.'); });
    });
    app.appendChild(form);
    form.querySelector('#pw').focus();
  }

  /* ---------- dashboard ---------- */
  function renderDashboard() {
    Promise.all([store.admin.status(), store.admin.getDays(), store.admin.listBookings(), store.admin.getLog()]).then(function (r) {
      var status = r[0], days = r[1], bookings = r[2], log = r[3];
      active = true;
      if (!pattern) pattern = derivePattern(days);
      app.textContent = '';
      app.appendChild(banner(status));
      var grid = h('div', { class: 'admin-grid' });
      grid.appendChild(h('div', {}, [patternCard(), daysCard(days)]));
      grid.appendChild(h('div', {}, [bookingsCard(bookings), status.calendarUrl ? calendarCard(status.calendarUrl) : null, logCard(log)]));
      app.appendChild(grid);
    }, function (e) {
      active = false;
      if (e && e.status === 401) renderLogin('Bitte melden Sie sich erneut an.');
      else renderLogin('Die Daten konnten nicht geladen werden. Bitte später erneut versuchen.');
    });
  }

  function banner(status) {
    var due = status.daysLeft < status.remindBefore;
    var text = !status.plannedUntil
      ? 'Es sind keine Verfügbarkeiten eingetragen. Patient:innen können aktuell keinen Rückruf buchen.'
      : due
        ? 'Ihre Verfügbarkeiten reichen nur noch bis ' + dateLabel(status.plannedUntil).dm + '. Bitte tragen Sie jetzt die nächsten drei Wochen ein.'
        : 'Verfügbarkeiten eingetragen bis ' + dateLabel(status.plannedUntil).dm + '.';
    if (status.nextReminder) {
      text += ' Alle 3 Wochen kommt eine Erinnerung mit direktem Link hierher an ' + (status.remindTo || 'onko@sk-apotheken.de')
        + ' – die nächste am ' + dateLabel(status.nextReminder).dm + '.';
    }
    return h('div', { class: 'admin-banner ' + (due || !status.plannedUntil ? 'is-due' : 'is-ok') }, [
      h('span', { text: text }),
      h('button', { type: 'button', class: 'rr-link', text: 'Abmelden', on: { click: function () { active = false; store.admin.logout().then(function () { renderLogin(); }); } } })
    ]);
  }

  // Pre-fill the weekly pattern from the first occurrence of each weekday.
  function derivePattern(days) {
    var p = {};
    days.forEach(function (d) {
      var wd = store.parseDate(d.date).getDay();
      if (!(wd in p) && d.blocks.length) p[wd] = d.blocks.map(function (b) { return { start: b.start, end: b.end }; });
    });
    return p;
  }

  function blockEditor(blocks, onChange) {
    var wrap = h('div', { class: 'pattern-blocks' });
    blocks.forEach(function (b, i) {
      var from = h('input', { type: 'time', step: 1800, value: b.start, 'aria-label': 'von' });
      var to = h('input', { type: 'time', step: 1800, value: b.end, max: store.LATEST_END, 'aria-label': 'bis' });
      function upd() {
        if (store.LATEST_END && to.value > store.LATEST_END) to.value = store.LATEST_END;
        b.start = from.value; b.end = to.value; onChange(false);
      }
      from.addEventListener('change', upd); to.addEventListener('change', upd);
      wrap.appendChild(h('span', { class: 'time-block' }, [from, '–', to,
        h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Zeitblock entfernen', text: '×', on: { click: function () { blocks.splice(i, 1); onChange(true); } } })
      ]));
    });
    wrap.appendChild(h('button', { type: 'button', class: 'add-btn', text: '+ Zeitblock', on: { click: function () {
      var last = blocks[blocks.length - 1];
      blocks.push(last ? { start: last.end, end: last.end.replace(/^(\d\d)/, function (m) { return ('0' + Math.min(+m + 2, 17)).slice(-2); }) } : { start: '09:00', end: '12:00' });
      onChange(true);
    } } }));
    return wrap;
  }

  function slotCount(p) {
    var total = 0, today = new Date(); today.setHours(0, 0, 0, 0);
    for (var i = 0; i < 21; i++) {
      var wd = new Date(today.getFullYear(), today.getMonth(), today.getDate() + i).getDay();
      (p[wd] || []).forEach(function (b) {
        if (b.start && b.end) total += Math.max(0, Math.floor((Math.min(minutes(b.end), minutes(store.LATEST_END || '23:59')) - minutes(b.start)) / store.SLOT_MINUTES));
      });
    }
    return total;
  }

  function patternCard() {
    var card = h('section', { class: 'admin-card' }, [
      h('h2', { text: 'Verfügbarkeiten für die nächsten 21 Tage' }),
      h('p', { text: 'Tragen Sie Ihre üblichen Zeitblöcke ein. Daraus entstehen automatisch buchbare Rückruf-Zeitfenster à 30 Minuten – jeweils bis spätestens 17:00 Uhr.' })
    ]);
    var rows = h('div');
    var countEl = h('small');
    function refreshCount() { countEl.textContent = 'Ergibt ' + slotCount(pattern) + ' Rückruf-Zeitfenster in den nächsten 21 Tagen.'; }
    function draw() {
      rows.textContent = '';
      WEEKDAYS.forEach(function (w) {
        var list = pattern[w[0]] = pattern[w[0]] || [];
        rows.appendChild(h('div', { class: 'pattern-row' }, [
          h('span', { class: 'pattern-day', text: w[1] }),
          blockEditor(list, function (redraw) { if (redraw) draw(); refreshCount(); })
        ]));
      });
      refreshCount();
    }
    draw();
    card.appendChild(rows);
    card.appendChild(h('div', { class: 'pattern-foot' }, [
      h('button', { type: 'button', class: 'btn btn-primary', text: 'Für die nächsten 21 Tage übernehmen', on: { click: function (e) {
        e.target.disabled = true; e.target.textContent = 'Wird übernommen …';
        store.admin.applyPattern(pattern).then(renderDashboard);
      } } }),
      countEl
    ]));
    return card;
  }

  function daysCard(days) {
    var card = h('section', { class: 'admin-card' }, [
      h('h2', { text: 'Einzelne Tage anpassen' }),
      h('p', { text: 'Für Ausnahmen wie Urlaub oder Termine: Zeitblöcke für einzelne Tage ändern oder entfernen. Gebuchte Rückrufe bleiben bestehen.' })
    ]);
    var list = h('div', { class: 'days-list' });
    days.forEach(function (d) {
      var l = dateLabel(d.date);
      var blocks = d.blocks.map(function (b) { return { start: b.start, end: b.end }; });
      var timer = null;
      var row = h('div', { class: 'day-row' + (d.blocks.length ? '' : ' is-empty') }, [
        h('div', { class: 'day-row-date' }, [l.wd.slice(0, 2) + ', ' + l.dm.slice(0, 6), h('span', { text: l.wd })]),
        blockEditor(blocks, function (redraw) {
          clearTimeout(timer);
          timer = setTimeout(function () { store.admin.setBlocks(d.date, blocks).then(renderDashboard); }, redraw ? 0 : 600);
        }),
        h('span', { class: 'day-row-stats' + (d.slots && d.booked === d.slots ? ' is-full' : ''), text: d.slots ? d.booked + '/' + d.slots + ' gebucht' : 'frei' })
      ]);
      list.appendChild(row);
    });
    card.appendChild(list);
    return card;
  }

  function bookingsCard(bookings) {
    var card = h('section', { class: 'admin-card' }, [
      h('h2', { text: 'Gebuchte Rückrufe' }),
      h('p', { text: 'Jede Buchung steht automatisch in Ihrem Kalender – mit Name und Telefonnummer.' })
    ]);
    if (!bookings.length) { card.appendChild(h('p', { class: 'empty-note', text: 'Noch keine Buchungen. Probieren Sie es auf der Landingpage aus.' })); return card; }
    var tbody = h('tbody');
    bookings.forEach(function (b) {
      tbody.appendChild(h('tr', {}, [
        h('td', {}, [h('strong', { text: store.format(b.date, b.start) })]),
        h('td', {}, [b.name, h('br'), h('a', { href: 'tel:' + b.phone.replace(/[^\d+]/g, ''), text: b.phone })]),
        h('td', {}, [h('span', { class: 'status status-' + b.status, text: b.status })]),
        h('td', {}, [b.status === 'gebucht' ? h('button', { type: 'button', class: 'rr-link', text: 'Stornieren', on: { click: function () {
          if (window.confirm('Rückruf mit ' + b.name + ' wirklich stornieren? Die Person wird per E-Mail informiert, falls sie eine Adresse angegeben hat.')) store.admin.cancel(b.token).then(renderDashboard);
        } } }) : null])
      ]));
    });
    card.appendChild(h('table', { class: 'bookings' }, [
      h('thead', {}, [h('tr', {}, [h('th', { text: 'Termin' }), h('th', { text: 'Patient:in' }), h('th', { text: 'Status' }), h('th')])]),
      tbody
    ]));
    return card;
  }

  function logCard(log) {
    return h('section', { class: 'admin-card' }, [
      h('h2', { text: 'Automatische Benachrichtigungen' }),
      h('p', { text: store.isDemo ? 'Vorschau: Diese Nachrichten verschickt das System im Live-Betrieb automatisch.' : 'Was das System zuletzt automatisch erledigt hat.' }),
      h('ul', { class: 'log' }, log.map(function (e) {
        var t = new Date(e.at);
        return h('li', {}, [h('time', { text: t.toLocaleDateString('de-DE') + ', ' + t.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' }) }), e.text]);
      })),
      store.admin.reset ? h('div', { class: 'pattern-foot' }, [
        h('button', { type: 'button', class: 'rr-link', text: 'Demo zurücksetzen', on: { click: function () { pattern = null; store.admin.reset().then(renderDashboard); } } })
      ]) : null
    ]);
  }

  function calendarCard(url) {
    var input = h('input', { type: 'text', readonly: true, value: url, 'aria-label': 'Kalender-Adresse', on: { focus: function (e) { e.target.select(); } } });
    return h('section', { class: 'admin-card' }, [
      h('h2', { text: 'Kalender abonnieren' }),
      h('p', { text: 'Einmal in Outlook, Google Kalender oder am iPhone als Kalender-Abo hinzufügen – danach erscheinen alle Rückrufe automatisch mit Name und Telefonnummer. Adresse vertraulich behandeln.' }),
      h('div', { class: 'rr-field' }, [input]),
      h('button', { type: 'button', class: 'btn btn-ghost', text: 'Adresse kopieren', on: { click: function (e) {
        input.select();
        (navigator.clipboard ? navigator.clipboard.writeText(url) : Promise.reject()).then(function () { e.target.textContent = 'Kopiert'; }, function () { document.execCommand('copy'); e.target.textContent = 'Kopiert'; });
      } } })
    ]);
  }

  document.addEventListener('rueckruf:changed', function () { if (active) renderDashboard(); });

  store.admin.me().then(function (ok) { if (ok) renderDashboard(); else renderLogin(); });
})();
