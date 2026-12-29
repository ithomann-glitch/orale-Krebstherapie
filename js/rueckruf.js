/* ==========================================================================
   Rückruf-Tool · Besucher-Widget
   Steps: Tag wählen -> Zeitfenster wählen -> Name & Telefon -> verbindlich
   buchen -> Bestätigung (mit Verschieben / Stornieren).
   Talks only to window.RueckrufStore, so the backend can be swapped.
   ========================================================================== */
(function () {
  'use strict';

  var root = document.getElementById('rueckruf-widget');
  var store = window.RueckrufStore;
  if (!root || !store) return;

  var MINE = 'skRueckrufMine';
  var ERRORS = {
    'invalid-name': 'Bitte geben Sie Ihren Namen an.',
    'invalid-phone': 'Bitte geben Sie eine gültige Telefonnummer an.',
    'invalid-email': 'Bitte prüfen Sie Ihre E-Mail-Adresse.',
    'consent': 'Bitte bestätigen Sie die Einwilligung zur Datenverarbeitung.',
    'too-many': 'Von diesem Anschluss wurden gerade mehrere Rückrufe gebucht. Bitte rufen Sie uns direkt an: 0421 59 75 68 0.'
  };
  var state = {
    step: 'select',          // select | form | done | cancelled
    slots: [],
    day: null,
    slot: null,
    booking: null,
    rescheduling: false,
    loading: true,
    error: ''
  };

  /* ---------- tiny DOM helper (text is always set via textContent) ---------- */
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
  function remember(token) { try { if (token) localStorage.setItem(MINE, token); else localStorage.removeItem(MINE); } catch (e) {} }
  function remembered() { try { return localStorage.getItem(MINE); } catch (e) { return null; } }

  function dayLabel(date) {
    var d = store.parseDate(date);
    return {
      wd: d.toLocaleDateString('de-DE', { weekday: 'short' }).replace('.', ''),
      dm: d.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' })
    };
  }
  function longDate(date) {
    return store.parseDate(date).toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long' });
  }

  /* ---------- data ---------- */
  function loadSlots() {
    state.loading = true; render();
    return store.getFreeSlots().then(function (slots) {
      state.slots = slots;
      state.loading = false;
      var days = uniqueDays();
      if (state.day && days.indexOf(state.day) === -1) state.day = null;
      if (state.slot && !slots.some(function (s) { return s.date === state.slot.date && s.start === state.slot.start; })) state.slot = null;
      render();
    });
  }
  function uniqueDays() {
    var seen = [];
    state.slots.forEach(function (s) { if (seen.indexOf(s.date) === -1) seen.push(s.date); });
    return seen;
  }

  /* ---------- views ---------- */
  function progress() {
    var steps = ['Termin wählen', 'Ihre Daten', 'Bestätigung'];
    var active = state.step === 'select' ? 0 : state.step === 'form' ? 1 : 2;
    return h('ol', { class: 'rr-progress', 'aria-label': 'Fortschritt' }, steps.map(function (label, i) {
      return h('li', { class: i < active ? 'is-done' : i === active ? 'is-active' : '' }, [
        h('span', { class: 'rr-progress-num', text: String(i + 1) }), h('span', { text: label })
      ]);
    }));
  }

  function viewSelect() {
    var wrap = h('div', { class: 'rr-step' });
    wrap.appendChild(h('h3', { text: state.rescheduling ? 'Neuen Termin für Ihren Rückruf wählen' : 'Wann dürfen wir Sie anrufen?' }));
    wrap.appendChild(h('p', { class: 'rr-hint', text: 'Das Vorgespräch dauert etwa 30 Minuten. Es werden nur freie Zeitfenster angezeigt.' }));

    if (state.loading) { wrap.appendChild(h('p', { class: 'rr-loading', text: 'Freie Zeitfenster werden geladen …' })); return wrap; }
    var days = uniqueDays();
    if (!days.length) {
      wrap.appendChild(h('div', { class: 'rr-empty' }, [
        h('p', { text: 'Aktuell sind keine Rückruf-Termine frei. Rufen Sie uns gern direkt an oder schreiben Sie uns.' }),
        h('p', {}, [h('a', { href: 'tel:04215975680', text: '0421 59 75 68 0' }), ' · ', h('a', { href: 'mailto:onko@sk-apotheken.de', text: 'onko@sk-apotheken.de' })])
      ]));
      return wrap;
    }

    wrap.appendChild(h('p', { class: 'rr-label', text: '1. Tag wählen' }));
    wrap.appendChild(window.RueckrufCalendar(state.slots, state.day, function (date) {
      state.day = date; state.slot = null; render();
      var t = root.querySelector('.rr-slots'); if (t && t.scrollIntoView && window.innerWidth < 761) t.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }));

    if (state.day) {
      wrap.appendChild(h('p', { class: 'rr-label', text: '2. Uhrzeit wählen · ' + longDate(state.day) }));
      wrap.appendChild(h('div', { class: 'rr-slots' }, state.slots.filter(function (s) { return s.date === state.day; }).map(function (s) {
        var sel = state.slot && state.slot.date === s.date && state.slot.start === s.start;
        return h('button', {
          type: 'button', class: 'rr-slot' + (sel ? ' is-selected' : ''), 'aria-pressed': String(!!sel),
          on: { click: function () { state.slot = s; render(); } }
        }, [s.start + ' Uhr']);
      })));
    } else {
      wrap.appendChild(h('p', { class: 'rr-hint rr-pick-hint', text: 'Bitte wählen Sie zuerst einen Tag im Kalender – danach sehen Sie die freien Uhrzeiten.' }));
    }

    var actions = h('div', { class: 'rr-actions' });
    if (state.rescheduling) {
      actions.appendChild(h('button', { type: 'button', class: 'btn btn-ghost', text: 'Abbrechen', on: { click: function () { state.rescheduling = false; state.step = 'done'; render(); } } }));
      actions.appendChild(h('button', {
        type: 'button', class: 'btn btn-primary', disabled: !state.slot, text: 'Termin verschieben',
        on: { click: doReschedule }
      }));
    } else {
      actions.appendChild(h('button', {
        type: 'button', class: 'btn btn-primary', disabled: !state.slot, text: 'Weiter',
        on: { click: function () { state.step = 'form'; state.error = ''; render(); } }
      }));
    }
    wrap.appendChild(actions);
    if (state.error) wrap.appendChild(h('p', { class: 'rr-error', role: 'alert', text: state.error }));
    return wrap;
  }

  function viewForm() {
    var s = state.slot;
    var form = h('form', { class: 'rr-step rr-form', novalidate: true });
    form.appendChild(h('h3', { text: 'Wer soll zurückgerufen werden?' }));
    form.appendChild(h('div', { class: 'rr-summary' }, [
      h('span', { text: longDate(s.date) + ', ' + s.start + '–' + s.end + ' Uhr' }),
      h('button', { type: 'button', class: 'rr-link', text: 'ändern', on: { click: function () { state.step = 'select'; render(); } } })
    ]));

    function field(id, label, type, required, autocomplete, help) {
      return h('div', { class: 'rr-field' }, [
        h('label', { for: id, text: label + (required ? ' *' : ' (optional)') }),
        h('input', { id: id, name: id, type: type, required: required, autocomplete: autocomplete, inputmode: type === 'tel' ? 'tel' : null }),
        help ? h('small', { text: help }) : null
      ]);
    }
    form.appendChild(field('rr-name', 'Name', 'text', true, 'name'));
    form.appendChild(field('rr-phone', 'Telefonnummer', 'tel', true, 'tel', 'Unter dieser Nummer rufen wir Sie zum gewählten Zeitpunkt an.'));
    form.appendChild(field('rr-email', 'E-Mail', 'email', false, 'email', 'Für Ihre Bestätigung und den Link zum Verschieben oder Stornieren.'));
    // honeypot against bots: invisible for people
    form.appendChild(h('div', { class: 'rr-hp', 'aria-hidden': 'true' }, [h('label', { for: 'rr-website', text: 'Website' }), h('input', { id: 'rr-website', type: 'text', tabindex: '-1', autocomplete: 'off' })]));
    form.appendChild(h('div', { class: 'rr-consent-box' }, [h('label', { class: 'rr-consent' }, [
      h('input', { type: 'checkbox', id: 'rr-consent', required: true }),
      h('span', { text: 'Ich willige ein, dass die sk-Apotheken meine Angaben zur Vereinbarung und Durchführung des Rückrufs verarbeiten. Details in der Datenschutzerklärung. *' })
    ])]));

    form.appendChild(h('div', { class: 'rr-actions' }, [
      h('button', { type: 'button', class: 'btn btn-ghost', text: 'Zurück', on: { click: function () { state.step = 'select'; render(); } } }),
      h('button', { type: 'submit', class: 'btn btn-primary', text: 'Rückruf verbindlich vereinbaren' })
    ]));
    if (state.error) form.appendChild(h('p', { class: 'rr-error', role: 'alert', text: state.error }));

    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var name = form.querySelector('#rr-name').value.trim();
      var phone = form.querySelector('#rr-phone').value.trim();
      var email = form.querySelector('#rr-email').value.trim();
      var consent = form.querySelector('#rr-consent').checked;
      var V = window.RueckrufForm;
      // problems are marked right at the field – nothing typed gets lost
      if (name.length < 2) return V.invalid(form, form.querySelector('#rr-name'), 'Bitte geben Sie Ihren Namen an.');
      if (phone.replace(/[^\d]/g, '').length < 6) return V.invalid(form, form.querySelector('#rr-phone'), 'Bitte geben Sie eine gültige Telefonnummer an.');
      if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return V.invalid(form, form.querySelector('#rr-email'), 'Bitte prüfen Sie Ihre E-Mail-Adresse.');
      if (!consent) return V.invalid(form, form.querySelector('#rr-consent'), 'Bitte bestätigen Sie noch die Einwilligung zum Datenschutz – erst dann können wir Ihre Anfrage absenden.');
      V.clear(form); state.error = '';
      var btn = form.querySelector('[type=submit]');
      btn.disabled = true; btn.textContent = 'Wird gebucht …';
      store.book({ date: state.slot.date, start: state.slot.start, name: name, phone: phone, email: email, consent: true, website: form.querySelector('#rr-website').value }).then(function (b) {
        state.booking = b; state.step = 'done'; state.error = '';
        remember(b.token);
        document.dispatchEvent(new CustomEvent('rueckruf:booked', { detail: b }));
        render(); focusTop();
      }).catch(function (ex) {
        if (ex.code === 'taken') {
          state.error = 'Dieses Zeitfenster wurde gerade vergeben. Bitte wählen Sie ein anderes.';
          state.step = 'select'; state.slot = null;
          loadSlots();
          return;
        }
        btn.disabled = false; btn.textContent = 'Rückruf verbindlich vereinbaren';
        window.RueckrufForm.message(form, ERRORS[ex.code] || 'Das hat leider nicht geklappt. Bitte versuchen Sie es erneut oder rufen Sie uns an: 0421 59 75 68 0.', form.querySelector('.rr-actions'));
      });
    });
    return form;
  }

  function viewDone() {
    var b = state.booking;
    var wrap = h('div', { class: 'rr-step rr-done' });
    wrap.appendChild(h('span', { class: 'free-pill free-pill-block', text: 'Rückruf vereinbart' }));
    wrap.appendChild(h('h3', { text: 'Wir rufen Sie am ' + longDate(b.date) + ' um ' + b.start + ' Uhr an.' }));
    wrap.appendChild(h('dl', { class: 'rr-details' }, [
      h('dt', { text: 'Name' }), h('dd', { text: b.name }),
      h('dt', { text: 'Telefon' }), h('dd', { text: b.phone }),
      h('dt', { text: 'Dauer' }), h('dd', { text: 'ca. 30 Minuten' })
    ]));
    wrap.appendChild(h('p', { class: 'rr-hint', text: b.email
      ? 'Eine Bestätigung mit Link zum Verschieben oder Stornieren ist unterwegs an ' + b.email + '.'
      : 'Halten Sie für das Gespräch gern eine Liste Ihrer Medikamente bereit.' }));
    wrap.appendChild(h('div', { class: 'rr-actions' }, [
      h('button', { type: 'button', class: 'btn btn-ghost', text: 'Termin verschieben', on: { click: function () {
        state.rescheduling = true; state.step = 'select'; state.slot = null; state.error = ''; loadSlots();
      } } }),
      h('button', { type: 'button', class: 'rr-link rr-cancel', text: 'Rückruf stornieren', on: { click: doCancel } })
    ]));
    if (state.error) wrap.appendChild(h('p', { class: 'rr-error', role: 'alert', text: state.error }));
    return wrap;
  }

  function viewCancelled() {
    return h('div', { class: 'rr-step rr-done' }, [
      h('h3', { text: 'Ihr Rückruf wurde storniert.' }),
      h('p', { class: 'rr-hint', text: 'Das Zeitfenster ist wieder für andere frei. Sie können jederzeit einen neuen Termin buchen.' }),
      h('div', { class: 'rr-actions' }, [
        h('button', { type: 'button', class: 'btn btn-primary', text: 'Neuen Termin buchen', on: { click: function () {
          state.step = 'select'; state.slot = null; state.booking = null; loadSlots();
        } } })
      ])
    ]);
  }

  /* ---------- actions ---------- */
  function doCancel() {
    if (!state.booking) return;
    store.cancel(state.booking.token).then(function () {
      remember(null); state.step = 'cancelled'; render();
      document.dispatchEvent(new CustomEvent('rueckruf:cancelled'));
    }).catch(function () { state.error = 'Die Stornierung hat nicht geklappt. Bitte rufen Sie uns an.'; render(); });
  }
  function doReschedule() {
    store.reschedule(state.booking.token, state.slot).then(function (b) {
      state.booking = b; state.rescheduling = false; state.step = 'done'; state.error = ''; render(); focusTop();
    }).catch(function (ex) {
      state.error = ex.code === 'taken' ? 'Dieses Zeitfenster wurde gerade vergeben. Bitte wählen Sie ein anderes.' : 'Das Verschieben hat nicht geklappt.';
      state.slot = null; loadSlots();
    });
  }

  function focusTop() {
    var top = root.getBoundingClientRect().top + window.pageYOffset - 110;
    if (top < window.pageYOffset) window.scrollTo({ top: top, behavior: 'smooth' });
  }

  function render() {
    root.textContent = '';
    root.appendChild(progress());
    var view = state.step === 'form' ? viewForm()
      : state.step === 'done' ? viewDone()
      : state.step === 'cancelled' ? viewCancelled()
      : viewSelect();
    root.appendChild(view);
  }

  // Booked in the quick panel -> show the confirmation here too
  document.addEventListener('rueckruf:booked', function (e) {
    if (state.booking && state.booking.token === e.detail.token) return;
    state.booking = e.detail; state.step = 'done'; state.rescheduling = false; state.loading = false; render();
  });

  // Keep slots current when the other tab (admin) or another booking changes data.
  document.addEventListener('rueckruf:changed', function () {
    if (state.step === 'select') loadSlots();
  });

  // Returning visitor with an active booking sees it directly.
  // Link from the confirmation e-mail: ?rueckruf=<token>
  var fromLink = (location.search.match(/[?&]rueckruf=([a-z0-9]+)/i) || [])[1];
  var t = fromLink || remembered();
  if (t) {
    store.getBooking(t).then(function (b) {
      if (b && b.status === 'gebucht') { remember(b.token); state.booking = b; state.step = 'done'; state.loading = false; render(); }
      else { remember(null); loadSlots(); }
    });
  } else {
    loadSlots();
  }
})();
