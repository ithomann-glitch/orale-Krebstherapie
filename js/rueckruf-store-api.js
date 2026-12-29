/* ==========================================================================
   Rückruf-Tool · Datenmodul LIVE
   Same interface as rueckruf-store.js (demo), backed by rueckruf/api.php.
   Base URL can be overridden with window.RUECKRUF_API before this script.
   ========================================================================== */
(function () {
  'use strict';

  var BASE = window.RUECKRUF_API || 'rueckruf/api.php';
  var SLOT_MINUTES = 30;

  function parseDate(s) { var p = s.split('-'); return new Date(+p[0], +p[1] - 1, +p[2]); }
  function fmt(date, start) {
    return parseDate(date).toLocaleDateString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit' }) + ', ' + start + ' Uhr';
  }

  function call(action, method, payload, query) {
    var url = BASE + '?action=' + encodeURIComponent(action) + (query || '');
    var opts = { method: method || 'GET', credentials: 'same-origin', headers: { 'X-Requested-With': 'rueckruf' } };
    if (payload) { opts.headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(payload); }
    return fetch(url, opts).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) {
        if (!res.ok) { var err = new Error(data.error || 'server'); err.code = data.error || 'server'; err.status = res.status; throw err; }
        return data;
      });
    });
  }

  window.RueckrufStore = {
    SLOT_MINUTES: SLOT_MINUTES,
    LATEST_END: '17:00',
    isDemo: false,
    format: fmt,
    parseDate: parseDate,

    getFreeSlots: function () { return call('slots'); },
    book: function (req) { return call('book', 'POST', req); },
    getBooking: function (token) {
      return call('booking', 'GET', null, '&token=' + encodeURIComponent(token)).catch(function () { return null; });
    },
    cancel: function (token) { return call('cancel', 'POST', { token: token }); },
    reschedule: function (token, slot) { return call('reschedule', 'POST', { token: token, date: slot.date, start: slot.start }); },

    admin: {
      login: function (password) {
        return call('login', 'POST', { password: password }).then(function () { return true; }, function (e) {
          if (e.code === 'too-many') throw e;
          return false;
        });
      },
      logout: function () { return call('logout', 'POST', {}); },
      me: function () { return call('me').then(function () { return true; }, function () { return false; }); },
      getDays: function () { return call('days'); },
      setBlocks: function (date, blocks) { return call('setBlocks', 'POST', { date: date, blocks: blocks }); },
      applyPattern: function (pattern) { return call('applyPattern', 'POST', { pattern: pattern }); },
      listBookings: function () { return call('bookings'); },
      cancel: function (token) { return call('adminCancel', 'POST', { token: token }); },
      getLog: function () { return call('log'); },
      status: function () { return call('status'); },
      reset: null
    }
  };
})();
