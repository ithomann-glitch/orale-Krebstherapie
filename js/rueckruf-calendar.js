/* ==========================================================================
   Rückruf-Tool · Kalenderübersicht + Formular-Hinweise (shared by widget and quick panel)
   RueckrufCalendar(slots, selectedDate, onPick) -> element
   Month view (Monday-based) with arrows to switch between the months
   from the current month up to the month of the last bookable day.
   Days with free slots are clickable, all others are greyed out.
   ========================================================================== */
(function () {
  'use strict';

  var WD = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];

  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function iso(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function parse(s) { var p = s.split('-'); return new Date(+p[0], +p[1] - 1, +p[2]); }

  function monthLabel(y, m) { return new Date(y, m, 1).toLocaleDateString('de-DE', { month: 'long', year: 'numeric' }); }

  window.RueckrufCalendar = function (slots, selected, onPick) {
    var free = {};
    slots.forEach(function (s) { free[s.date] = (free[s.date] || 0) + 1; });
    var dates = Object.keys(free).sort();

    var today = new Date(); today.setHours(0, 0, 0, 0);
    // Hide Sunday column (and Saturday) when no slot ever falls on it.
    var useSat = dates.some(function (d) { return parse(d).getDay() === 6; });
    var useSun = dates.some(function (d) { return parse(d).getDay() === 0; });
    var cols = useSun ? 7 : useSat ? 6 : 5;

    // Navigable range: current month .. month of the last free day.
    var minM = today.getFullYear() * 12 + today.getMonth();
    var maxM = dates.length ? (function (d) { return d.getFullYear() * 12 + d.getMonth(); })(parse(dates[dates.length - 1])) : minM;
    var startFrom = selected || dates[0];
    var cur = startFrom ? (function (d) { return d.getFullYear() * 12 + d.getMonth(); })(parse(startFrom)) : minM;
    cur = Math.min(Math.max(cur, minM), maxM);

    var wrap = document.createElement('div');
    wrap.className = 'rr-cal';
    wrap.style.setProperty('--rr-cal-cols', cols);

    function navBtn(dir, text) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'rr-cal-nav rr-cal-' + (dir < 0 ? 'prev' : 'next');
      b.innerHTML = dir < 0 ? '&#8249;' : '&#8250;';
      b.setAttribute('aria-label', text);
      b.addEventListener('click', function () {
        var next = cur + dir;
        if (next < minM || next > maxM) return;
        cur = next; draw();
        var again = wrap.querySelector('.rr-cal-' + (dir < 0 ? 'prev' : 'next'));
        (again && !again.disabled ? again : wrap.querySelector('.rr-cal-nav:not([disabled])') || wrap).focus();
      });
      return b;
    }

    function draw() {
      wrap.innerHTML = '';
      var y = Math.floor(cur / 12), m = cur % 12;

      var head = document.createElement('div');
      head.className = 'rr-cal-head';
      var prev = navBtn(-1, 'Vorheriger Monat');
      var next = navBtn(1, 'Nächster Monat');
      prev.disabled = cur <= minM;
      next.disabled = cur >= maxM;
      var title = document.createElement('p');
      title.className = 'rr-cal-title';
      title.setAttribute('aria-live', 'polite');
      title.textContent = monthLabel(y, m);
      head.appendChild(prev); head.appendChild(title); head.appendChild(next);
      wrap.appendChild(head);

      var grid = document.createElement('div');
      grid.className = 'rr-cal-grid';
      WD.slice(0, cols).forEach(function (w) {
        var c = document.createElement('span'); c.className = 'rr-cal-wd'; c.textContent = w; c.setAttribute('aria-hidden', 'true');
        grid.appendChild(c);
      });

      var first = new Date(y, m, 1);
      var lastDay = new Date(y, m + 1, 0);
      var start = new Date(first); start.setDate(start.getDate() - ((start.getDay() + 6) % 7)); // Monday
      var end = new Date(lastDay); end.setDate(end.getDate() + (6 - ((end.getDay() + 6) % 7)));  // Sunday
      var anyFree = false;

      for (var d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) {
        var col = (d.getDay() + 6) % 7;
        if (col >= cols) continue;
        if (d.getMonth() !== m) {               // day of the neighbouring month: empty cell
          var gap = document.createElement('span'); gap.className = 'rr-cal-day is-out'; gap.setAttribute('aria-hidden', 'true');
          grid.appendChild(gap);
          continue;
        }
        var key = iso(d);
        var n = free[key] || 0;
        if (n) anyFree = true;
        var label = d.toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long' });
        var cell = document.createElement(n ? 'button' : 'span');
        cell.className = 'rr-cal-day' + (n ? ' is-free' : '') + (key === selected ? ' is-selected' : '') + (d < today ? ' is-past' : '') + (key === iso(today) ? ' is-today' : '');
        if (n) {
          cell.type = 'button';
          cell.setAttribute('aria-label', label + ', ' + n + (n === 1 ? ' freier Termin' : ' freie Termine'));
          cell.setAttribute('aria-pressed', String(key === selected));
          cell.addEventListener('click', (function (k) { return function () { onPick(k); }; })(key));
        } else {
          cell.setAttribute('aria-label', label + ', nicht verfügbar');
        }
        var num = document.createElement('span'); num.className = 'rr-cal-num'; num.textContent = d.getDate();
        cell.appendChild(num);
        grid.appendChild(cell);
      }
      wrap.appendChild(grid);

      var legend = document.createElement('p');
      legend.className = 'rr-cal-legend';
      legend.innerHTML = anyFree
        ? '<span class="rr-cal-dot"></span> Termine frei'
        : 'In diesem Monat sind keine freien Termine mehr – bitte blättern Sie zum nächsten Monat.';
      if (!anyFree && cur >= maxM) legend.textContent = 'In diesem Monat sind keine freien Termine.';
      wrap.appendChild(legend);
    }

    draw();
    return wrap;
  };

  /* ---------- inline validation (shared by widget and quick panel) ----------
     Marks one field as invalid without rebuilding the form, so everything
     already typed stays in place. The mark disappears as soon as the field
     is corrected. */
  function clearOne(box) {
    box.classList.remove('is-invalid');
    var inp = box.querySelector('input');
    if (inp) { inp.removeAttribute('aria-invalid'); inp.removeAttribute('aria-describedby'); }
    var msg = box.querySelector('.rr-field-error');
    if (msg) msg.parentNode.removeChild(msg);
  }
  window.RueckrufForm = {
    clear: function (form) {
      Array.prototype.forEach.call(form.querySelectorAll('.is-invalid'), clearOne);
      var g = form.querySelector('.rr-form-error'); if (g) g.parentNode.removeChild(g);
    },
    invalid: function (form, input, text) {
      this.clear(form);
      var box = input.closest('.rr-field, .rr-consent-box') || input.parentNode;
      box.classList.add('is-invalid');
      var msg = document.createElement('p');
      msg.className = 'rr-field-error';
      msg.id = input.id + '-error';
      msg.setAttribute('role', 'alert');
      msg.textContent = text;
      box.appendChild(msg);
      input.setAttribute('aria-invalid', 'true');
      input.setAttribute('aria-describedby', msg.id);
      var ev = input.type === 'checkbox' ? 'change' : 'input';
      input.addEventListener(ev, function once() { clearOne(box); input.removeEventListener(ev, once); });
      input.focus({ preventScroll: true });
      if (box.scrollIntoView) box.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    },
    // general message (e.g. server error) shown above the submit button
    message: function (form, text, before) {
      this.clear(form);
      var p = document.createElement('p');
      p.className = 'rr-error rr-form-error';
      p.setAttribute('role', 'alert');
      p.textContent = text;
      (before && before.parentNode ? before.parentNode : form).insertBefore(p, before || null);
    }
  };
})();
