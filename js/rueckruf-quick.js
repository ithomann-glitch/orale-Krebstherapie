/* ==========================================================================
   Rückruf-Tool · Schnell-Feld (scrollt mit)
   Desktop: floating button bottom right that opens a compact form.
   Mobile: opened from the sticky bar (button [data-rr-quick-open]) as a
   bottom sheet. Same store as the main widget; both stay in sync.
   ========================================================================== */
(function () {
  'use strict';

  var store = window.RueckrufStore;
  if (!store) return;
  var MINE = 'skRueckrufMine';
  var mainSection = document.getElementById('rueckruf');
  var hero = document.querySelector('.hero');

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
  function remembered() { try { return localStorage.getItem(MINE); } catch (e) { return null; } }
  function remember(t) { try { localStorage.setItem(MINE, t); } catch (e) {} }
  function dayName(date) { return store.parseDate(date).toLocaleDateString('de-DE', { weekday: 'long', day: '2-digit', month: '2-digit' }); }

  var open = false;
  var booking = null;
  var picked = { day: null, slot: null };   // keeps the choice across re-renders

  var toggle = h('button', { type: 'button', class: 'rrq-toggle', 'aria-expanded': 'false', 'aria-controls': 'rrq-panel' }, [
    h('img', { src: 'assets/img/icons/telefon.svg', alt: '', class: 'rrq-toggle-icon' }), h('span', { text: 'Jetzt Termin zum Erstgespräch buchen' })
  ]);
  var body = h('div', { class: 'rrq-body' });
  var panel = h('div', { class: 'rrq-panel', id: 'rrq-panel', role: 'dialog', 'aria-label': 'Jetzt Termin zum Erstgespräch buchen', hidden: true }, [
    h('div', { class: 'rrq-head' }, [
      h('strong', { text: 'Jetzt Termin zum Erstgespräch buchen' }),
      h('button', { type: 'button', class: 'rrq-close', 'aria-label': 'Schließen', text: '×', on: { click: function () { setOpen(false); } } })
    ]),
    body
  ]);
  var backdrop = h('div', { class: 'rrq-backdrop', hidden: true, on: { click: function () { setOpen(false); } } });
  var root = h('div', { class: 'rrq' }, [toggle, panel]);
  document.body.appendChild(backdrop);
  document.body.appendChild(root);

  function setOpen(v) {
    open = v;
    panel.hidden = !v; backdrop.hidden = !v;
    root.classList.toggle('is-open', v);
    document.documentElement.classList.toggle('rrq-sheet-open', v);
    toggle.setAttribute('aria-expanded', String(v));
    if (v) { render(); var f = panel.querySelector('.rrq-close'); if (f) setTimeout(function () { f.focus(); }, 50); }
    else toggle.focus({ preventScroll: true });
  }
  toggle.addEventListener('click', function () { setOpen(!open); });
  document.addEventListener('keydown', function (e) { if (open && e.key === 'Escape') setOpen(false); });
  Array.prototype.forEach.call(document.querySelectorAll('[data-rr-quick-open]'), function (b) {
    b.addEventListener('click', function (e) { e.preventDefault(); setOpen(true); });
  });

  function goToMain(e) {
    if (e) e.preventDefault();
    setOpen(false);
    if (mainSection) mainSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function renderBooked() {
    body.textContent = '';
    body.appendChild(h('span', { class: 'free-pill free-pill-block', text: 'Rückruf vereinbart' }));
    body.appendChild(h('p', { class: 'rrq-done', text: 'Wir rufen Sie am ' + dayName(booking.date) + ' um ' + booking.start + ' Uhr unter ' + booking.phone + ' an.' }));
    body.appendChild(h('a', { href: '#rueckruf', class: 'rr-link', text: 'Termin ansehen, verschieben oder stornieren', on: { click: goToMain } }));
  }

  function renderForm(slots, error) {
    body.textContent = '';
    if (!slots.length) {
      body.appendChild(h('p', { class: 'rr-hint', text: 'Aktuell sind keine Rückruf-Termine frei. Rufen Sie uns gern an: 0421 59 75 68 0 oder schreiben Sie an onko@sk-apotheken.de.' }));
      return;
    }
    var pick = { day: picked.day, slot: picked.slot };
    if (pick.slot && !slots.some(function (x) { return x.date + '|' + x.start === pick.slot; })) pick.slot = null;
    var timeBox = h('div', { class: 'rrq-times' });
    var hidden = h('input', { type: 'hidden', id: 'rrq-slot', value: pick.slot || '' });
    function drawTimes() {
      timeBox.textContent = '';
      if (!pick.day) { timeBox.appendChild(h('p', { class: 'rr-hint rr-pick-hint', text: 'Tag anklicken – danach Uhrzeit wählen.' })); return; }
      timeBox.appendChild(h('p', { class: 'rr-label', text: dayName(pick.day) }));
      timeBox.appendChild(h('div', { class: 'rr-slots rrq-slots' }, slots.filter(function (x) { return x.date === pick.day; }).map(function (x) {
        var v = x.date + '|' + x.start;
        return h('button', { type: 'button', class: 'rr-slot' + (pick.slot === v ? ' is-selected' : ''), 'aria-pressed': String(pick.slot === v), text: x.start, on: { click: function () {
          pick.slot = v; picked.slot = v; hidden.value = v; drawTimes();
          var g = body.querySelector('.rr-form-error'); if (g) g.parentNode.removeChild(g);
        } } });
      })));
    }
    var cal = h('div');
    function drawCal() {
      cal.textContent = '';
      cal.appendChild(window.RueckrufCalendar(slots, pick.day, function (d) {
        pick.day = d; picked.day = d; pick.slot = null; picked.slot = null; hidden.value = ''; drawCal(); drawTimes();
      }));
    }
    drawCal(); drawTimes();
    var form = h('form', { class: 'rrq-form', novalidate: true }, [
      h('p', { class: 'rr-label rrq-label', text: 'Wunschtermin (ca. 30 Min.)' }), cal, timeBox, hidden,
      h('div', { class: 'rr-field' }, [h('label', { for: 'rrq-name', text: 'Name' }), h('input', { id: 'rrq-name', type: 'text', autocomplete: 'name', required: true })]),
      h('div', { class: 'rr-field' }, [h('label', { for: 'rrq-phone', text: 'Telefonnummer' }), h('input', { id: 'rrq-phone', type: 'tel', inputmode: 'tel', autocomplete: 'tel', required: true })]),
      h('div', { class: 'rr-hp', 'aria-hidden': 'true' }, [h('input', { id: 'rrq-website', type: 'text', tabindex: '-1', autocomplete: 'off' })]),
      h('div', { class: 'rr-consent-box' }, [h('label', { class: 'rr-consent' }, [h('input', { type: 'checkbox', id: 'rrq-consent' }), h('span', { text: 'Ich willige in die Verarbeitung meiner Angaben für den Rückruf ein (Datenschutzerklärung).' })])]),
      h('button', { type: 'submit', class: 'btn btn-primary btn-block', text: 'Rückruf verbindlich vereinbaren' }),
      error ? h('p', { class: 'rr-error', role: 'alert', text: error }) : null,
      h('a', { href: '#rueckruf', class: 'rr-link rrq-more', text: 'Mehr Termine & E-Mail-Bestätigung', on: { click: goToMain } })
    ]);
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var v = hidden.value.split('|');
      var name = form.querySelector('#rrq-name').value.trim();
      var phone = form.querySelector('#rrq-phone').value.trim();
      var V = window.RueckrufForm;
      // problems are marked right at the field – nothing typed gets lost
      if (!hidden.value) { V.message(form, 'Bitte wählen Sie einen Tag und eine Uhrzeit.', timeBox.nextSibling); timeBox.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); return; }
      if (name.length < 2) return V.invalid(form, form.querySelector('#rrq-name'), 'Bitte geben Sie Ihren Namen an.');
      if (phone.replace(/[^\d]/g, '').length < 6) return V.invalid(form, form.querySelector('#rrq-phone'), 'Bitte geben Sie eine gültige Telefonnummer an.');
      if (!form.querySelector('#rrq-consent').checked) return V.invalid(form, form.querySelector('#rrq-consent'), 'Bitte bestätigen Sie noch die Einwilligung zum Datenschutz – erst dann können wir Ihre Anfrage absenden.');
      V.clear(form);
      var btn = form.querySelector('[type=submit]');
      btn.disabled = true; btn.textContent = 'Wird gebucht …';
      store.book({ date: v[0], start: v[1], name: name, phone: phone, email: '', consent: true, website: form.querySelector('#rrq-website').value })
        .then(function (b) {
          booking = b; remember(b.token);
          document.dispatchEvent(new CustomEvent('rueckruf:booked', { detail: b }));
          renderBooked();
        })
        .catch(function (ex) {
          keep(form);
          var msg = ex.code === 'taken' ? 'Dieser Termin wurde gerade vergeben. Bitte wählen Sie einen anderen.'
            : ex.code === 'too-many' ? 'Bitte rufen Sie uns direkt an: 0421 59 75 68 0.'
            : 'Das hat nicht geklappt. Bitte versuchen Sie es erneut.';
          store.getFreeSlots().then(function (s) { slots = s; renderForm(s, msg); restore(); });
        });
    });
    body.appendChild(form);
  }

  // keep typed values when the form is re-rendered with an error
  var saved = null;
  function keep(form) {
    saved = { name: form.querySelector('#rrq-name').value, phone: form.querySelector('#rrq-phone').value,
      consent: form.querySelector('#rrq-consent').checked };
  }
  function restore() {
    if (!saved) return;
    var f = body.querySelector('form'); if (!f) return;
    f.querySelector('#rrq-name').value = saved.name; f.querySelector('#rrq-phone').value = saved.phone;
    f.querySelector('#rrq-consent').checked = saved.consent;
    saved = null;
  }

  function render() {
    if (booking && booking.status === 'gebucht') { renderBooked(); return; }
    body.textContent = '';
    body.appendChild(h('p', { class: 'rr-loading', text: 'Freie Termine werden geladen …' }));
    store.getFreeSlots().then(function (s) { renderForm(s); }, function () { renderForm([], ''); });
  }

  // Booked or cancelled in the main widget -> reflect here
  document.addEventListener('rueckruf:booked', function (e) { booking = e.detail; if (open) renderBooked(); });
  document.addEventListener('rueckruf:cancelled', function () { booking = null; });

  var t = remembered();
  if (t) store.getBooking(t).then(function (b) { if (b && b.status === 'gebucht') booking = b; });

  // Floating button: visible after the hero, hidden while the full booking section is on screen
  var ticking = false;
  function update() {
    ticking = false;
    var past = hero ? window.scrollY > hero.offsetHeight - 80 : window.scrollY > 400;
    var r = mainSection ? mainSection.getBoundingClientRect() : null;
    var mainVisible = r && r.top < window.innerHeight * 0.8 && r.bottom > window.innerHeight * 0.2;
    var show = open || (past && !mainVisible);
    root.classList.toggle('is-visible', show);
  }
  window.addEventListener('scroll', function () { if (!ticking) { ticking = true; requestAnimationFrame(update); } }, { passive: true });
  window.addEventListener('resize', update);
  update();
})();
