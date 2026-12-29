/* ==========================================================================
   Rückruf-Tool · Kalenderübersicht (shared by widget and quick panel)
   RueckrufCalendar(slots, selectedDate, onPick) -> element
   Shows Monday-based weeks from the current week to the last bookable day.
   Days with free slots are clickable, all others are greyed out.
   ========================================================================== */
(function () {
  'use strict';

  var WD = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];

  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function iso(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function parse(s) { var p = s.split('-'); return new Date(+p[0], +p[1] - 1, +p[2]); }

  window.RueckrufCalendar = function (slots, selected, onPick) {
    var free = {};
    slots.forEach(function (s) { free[s.date] = (free[s.date] || 0) + 1; });
    var dates = Object.keys(free).sort();

    var today = new Date(); today.setHours(0, 0, 0, 0);
    var start = new Date(today); start.setDate(start.getDate() - ((start.getDay() + 6) % 7)); // Monday
    var last = dates.length ? parse(dates[dates.length - 1]) : new Date(today);
    var end = new Date(last); end.setDate(end.getDate() + (6 - ((end.getDay() + 6) % 7)));    // Sunday
    // Hide Sunday column (and Saturday) when no slot ever falls on it.
    var useSat = dates.some(function (d) { return parse(d).getDay() === 6; });
    var useSun = dates.some(function (d) { return parse(d).getDay() === 0; });
    var cols = useSun ? 7 : useSat ? 6 : 5;

    var wrap = document.createElement('div');
    wrap.className = 'rr-cal';
    wrap.style.setProperty('--rr-cal-cols', cols);

    var m1 = start.toLocaleDateString('de-DE', { month: 'long', year: 'numeric' });
    var m2 = end.toLocaleDateString('de-DE', { month: 'long', year: 'numeric' });
    var title = document.createElement('p');
    title.className = 'rr-cal-title';
    title.textContent = m1 === m2 ? m1 : m1.replace(' ' + start.getFullYear(), start.getFullYear() === end.getFullYear() ? '' : ' ' + start.getFullYear()) + ' – ' + m2;
    wrap.appendChild(title);

    var grid = document.createElement('div');
    grid.className = 'rr-cal-grid';
    grid.setAttribute('role', 'grid');
    WD.slice(0, cols).forEach(function (w) {
      var c = document.createElement('span'); c.className = 'rr-cal-wd'; c.textContent = w; c.setAttribute('aria-hidden', 'true');
      grid.appendChild(c);
    });

    for (var d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) {
      var col = (d.getDay() + 6) % 7;
      if (col >= cols) continue;
      var key = iso(d);
      var n = free[key] || 0;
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
      if (d.getDate() === 1 || +d === +start) {
        var mon = document.createElement('span'); mon.className = 'rr-cal-mon';
        mon.textContent = d.toLocaleDateString('de-DE', { month: 'short' }).replace('.', '');
        cell.appendChild(mon);
      }
      grid.appendChild(cell);
    }
    wrap.appendChild(grid);

    var legend = document.createElement('p');
    legend.className = 'rr-cal-legend';
    legend.innerHTML = '<span class="rr-cal-dot"></span> Termine frei';
    wrap.appendChild(legend);
    return wrap;
  };
})();
