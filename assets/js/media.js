/* media.js: the Media Engine page (/media) only. No dependencies. */
(function () {
  'use strict';

  /* ---------- To update ----------
     Follower counts from Instagram, oldest first. Add a row and every number, the phone
     and the chart follow. For no-JavaScript visitors, media.html carries the same figures. */
  var FOLLOWERS = [
    ['2026-09-12', 370],
    ['2026-09-16', 1634],
    ['2026-10-05', 2748],
    ['2026-11-06', 4630],
    ['2026-12-10', 4750],
    ['2026-12-15', 5000],
    ['2026-12-20', 5500],
    ['2026-12-25', 5700],
    ['2026-12-28', 5900]
  ];
  /* Our reels in the phone, oldest first: assets/images/media/reels/01.webp and so on, with
     the views Instagram showed on 28 December 2026. Use real counts only, and update the date
     in the note under the slider (media.html) when they change. */
  var VIEWS = [57500, 14900, 2622, 7711, 3277, 4739, 2901, 2360, 4538, 16400, 12800, 19800, 1745, 4554, 18900];

  var $ = function (id) { return document.getElementById(id); };
  var reduced = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sept', 'Oct', 'Nov', 'Dec'];
  var DAY = 864e5;

  // ---------- Follower data ----------
  var first = new Date(FOLLOWERS[0][0] + 'T12:00:00');
  var pts = FOLLOWERS.map(function (r) { return [Math.round((new Date(r[0] + 'T12:00:00') - first) / DAY), r[1]]; });
  var lastDay = pts[pts.length - 1][0];
  var now = pts[pts.length - 1][1];
  var dateOf = function (d) { return new Date(first.getTime() + Math.round(d) * DAY); };
  var label = function (d) { var t = dateOf(d); return t.getDate() + ' ' + MONTHS[t.getMonth()]; };
  var number = function (n) { return Math.round(n).toLocaleString('en-US'); };

  function put(name, value) {
    document.querySelectorAll('.' + name).forEach(function (el) { el.textContent = value; });
  }
  put('js-now', number(now));
  put('js-x', (Math.floor(now / pts[0][1] * 10) / 10).toFixed(1));
  put('js-days', lastDay);
  put('js-last', label(lastDay));
  var y0 = first.getFullYear(), y1 = dateOf(lastDay).getFullYear();
  put('js-range', MONTHS[first.getMonth()] + (y0 === y1 ? '' : ' ' + y0) + '–' + MONTHS[dateOf(lastDay).getMonth()] + ' ' + y1);

  // Followers on day d. A monotone curve: smooth, and it never dips between two counts.
  var followersOn = (function () {
    var n = pts.length, dx = [], m = [], t = [], i;
    for (i = 0; i < n - 1; i++) { dx[i] = pts[i + 1][0] - pts[i][0]; m[i] = (pts[i + 1][1] - pts[i][1]) / dx[i]; }
    t[0] = m[0]; t[n - 1] = m[n - 2];
    for (i = 1; i < n - 1; i++) {
      t[i] = m[i - 1] * m[i] <= 0 ? 0
        : 3 * (dx[i - 1] + dx[i]) / ((2 * dx[i] + dx[i - 1]) / m[i - 1] + (dx[i] + 2 * dx[i - 1]) / m[i]);
    }
    return function (d) {
      if (d <= 0) return pts[0][1];
      if (d >= lastDay) return now;
      var k = 0;
      while (d > pts[k + 1][0]) k++;
      var h = dx[k], s = (d - pts[k][0]) / h, s2 = s * s, s3 = s2 * s;
      return (2 * s3 - 3 * s2 + 1) * pts[k][1] + (s3 - 2 * s2 + s) * h * t[k] + (3 * s2 - 2 * s3) * pts[k + 1][1] + (s3 - s2) * h * t[k + 1];
    };
  })();

  // ---------- Chart ----------
  (function () {
    var svg = $('fChart');
    if (!svg) return;
    var L = 44, R = 580, T = 34, B = 300, top = Math.ceil(now / 1000) * 1000;
    var X = function (d) { return (L + d / lastDay * (R - L)).toFixed(1); };
    var Y = function (v) { return (B - v / top * (B - T)).toFixed(1); };
    var out = '', v, d, line = '';
    for (v = 0; v <= top; v += 1000) {
      out += '<line class="c-grid" x1="' + L + '" x2="' + R + '" y1="' + Y(v) + '" y2="' + Y(v) + '"/>' +
        '<text x="' + (L - 10) + '" y="' + (+Y(v) + 4) + '" text-anchor="end">' + (v ? v / 1000 + 'K' : '0') + '</text>';
    }
    for (d = 0; d <= lastDay; d += 0.5) line += (d ? 'L' : 'M') + X(d) + ',' + Y(followersOn(d));
    out += '<path class="c-area" d="' + line + 'L' + R + ',' + B + 'L' + L + ',' + B + 'Z"/><path class="c-line" d="' + line + '"/>' +
      '<circle class="c-dot" cx="' + X(0) + '" cy="' + Y(pts[0][1]) + '" r="6"/><circle class="c-dot" cx="' + X(lastDay) + '" cy="' + Y(now) + '" r="8"/>' +
      '<text class="c-num" x="' + (L + 14) + '" y="' + (+Y(pts[0][1]) + 4) + '">' + number(pts[0][1]) + '</text>' +
      '<text class="c-num" x="' + (R - 14) + '" y="' + (+Y(now) - 10) + '" text-anchor="end">' + number(now) + '</text>' +
      '<text x="' + L + '" y="326">' + label(0) + '</text><text x="' + R + '" y="326" text-anchor="end">' + label(lastDay) + '</text>';
    for (d = 1; d < lastDay; d++) {
      if (dateOf(d).getDate() === 1 && d > 24 && lastDay - d > 20) out += '<text x="' + X(d) + '" y="326" text-anchor="middle">' + label(d) + '</text>';
    }
    svg.innerHTML = out;
    svg.setAttribute('aria-label', 'Build in El Salvador Instagram followers grew from ' + number(pts[0][1]) + ' to ' + number(now) + ' in ' + lastDay + ' days');
  })();

  // ---------- The phone ----------
  (function () {
    var demo = $('why'), grid = $('pGrid'), range = $('lRange');
    if (!demo) return;
    var total = VIEWS.length, tiles = [], shown = 0, raf = 0, i;
    var views = function (n) { return n >= 10000 ? (n / 1000).toFixed(1).replace('.0', '') + 'K' : number(n); };

    // Newest top left, like the real profile; the reels fill in from the bottom up.
    for (i = total - 1; i >= 0; i--) {
      var tile = document.createElement('div'), img = document.createElement('img'), count = document.createElement('span');
      tile.className = 'me-tile';
      img.src = 'assets/images/media/reels/' + ('0' + (i + 1)).slice(-2) + '.webp';
      img.alt = ''; img.width = 270; img.height = 360;
      count.textContent = views(VIEWS[i]);
      tile.append(img, count);
      grid.appendChild(tile);
      tiles[i] = tile;
    }
    range.max = lastDay;

    function showReels(n) {
      if (n === shown) return;
      tiles.forEach(function (t, k) { t.classList.toggle('is-on', k < n); });
      shown = n;
      // Keep the newest reel in view.
      grid.scrollTo({ top: Math.max(0, tiles[n - 1].offsetTop - 2), behavior: reduced ? 'auto' : 'smooth' });
    }
    function render(d) {
      $('pFollowers').textContent = $('lFollowers').textContent = number(followersOn(d));
      $('lDate').textContent = label(d);
      range.setAttribute('aria-valuetext', label(d) + ', ' + number(followersOn(d)) + ' followers');
      showReels(Math.max(1, Math.round(d / lastDay * total)));
    }
    function play() {
      cancelAnimationFrame(raf);
      var start = 0;
      raf = requestAnimationFrame(function step(ts) {
        start = start || ts;
        var p = Math.min(1, (ts - start) / 9000);
        var d = (p < 0.5 ? 2 * p * p : 1 - Math.pow(2 - 2 * p, 2) / 2) * lastDay;
        range.value = d;
        render(d);
        if (p < 1) raf = requestAnimationFrame(step);
      });
    }
    range.addEventListener('input', function () { cancelAnimationFrame(raf); render(+range.value); });
    $('lReplay').addEventListener('click', play);
    if (reduced || !('IntersectionObserver' in window)) { range.value = lastDay; render(lastDay); return; }
    render(0);
    var seen = new IntersectionObserver(function (e) {
      if (e[0].isIntersecting) { seen.disconnect(); play(); }
    }, { threshold: 0.25 });
    seen.observe(demo);
  })();

  // ---------- Content-day video: plays only while on screen ----------
  (function () {
    var video = $('btsVideo');
    if (!video) return;
    if (reduced || !('IntersectionObserver' in window)) { video.controls = true; return; }
    new IntersectionObserver(function (e) {
      if (e[0].isIntersecting) { var p = video.play(); if (p) p.catch(function () { video.controls = true; }); } else video.pause();
    }, { threshold: 0.2 }).observe(video);
  })();

  // ---------- Progress through the page, and the phone Apply button ----------
  (function () {
    var bar = $('progress'), cta = $('mcta'), apply = $('apply'), hero = document.querySelector('.me-hero');
    var links = Array.prototype.slice.call(bar.querySelectorAll('a'));
    // Each segment runs from its section to the next one, and the last ends at the form.
    var starts = links.map(function (a) { return document.querySelector(a.getAttribute('href')); }).concat(apply);
    var queued = false;
    function update() {
      queued = false;
      var tops = starts.map(function (el) { return el.getBoundingClientRect().top; });
      var line = window.innerHeight * 0.4, form = tops[tops.length - 1], y = window.scrollY;
      tops[0] = line - y; // the first one starts filling with the first scroll
      links.forEach(function (a, k) {
        var p = Math.min(1, Math.max(0, (line - tops[k]) / (tops[k + 1] - tops[k])));
        a.style.setProperty('--p', p.toFixed(3));
        a.classList.toggle('is-done', p === 1);
        if (p > 0 && p < 1) a.setAttribute('aria-current', 'true'); else a.removeAttribute('aria-current');
      });
      // Icons at the top, a slim bar after the first scroll, and out of the way of the form.
      bar.classList.toggle('is-mini', y > (bar.classList.contains('is-mini') ? 8 : 40));
      bar.classList.toggle('is-off', form <= line);
      cta.classList.toggle('is-on', hero.getBoundingClientRect().top < -500 && form > window.innerHeight);
    }
    function queue() { if (!queued) { queued = true; requestAnimationFrame(update); } }
    window.addEventListener('scroll', queue, { passive: true });
    window.addEventListener('resize', queue);
    update();
  })();

  // ---------- Application form ----------
  (function () {
    var form = $('mediaForm');
    if (!form) return;
    var button = form.querySelector('button[type=submit]'), formErr = $('mediaFormErr');
    var id = null; // stays the same when someone retries, so an application is saved once

    // Website and social media: you always type in the top line. The + moves what's there to a line
    // underneath (the newest first), which can still be edited or removed.
    var rows = $('mfLinkRows'), add = $('mfLinkAdd'), top = $('mfLinks'), MAX_LINKS = 5;
    var EXAMPLES = [top.placeholder, '@yourbusiness', 'tiktok.com/@yourbusiness', 'youtube.com/@yourbusiness', 'facebook.com/yourbusiness'];
    var linkFields = function () { return Array.prototype.slice.call(rows.querySelectorAll('input')); };
    // In the order they were typed: the bottom line is the first one.
    var links = function () {
      return linkFields().reverse().map(function (f) { return f.value.trim(); }).filter(function (v, i, all) { return v && all.indexOf(v) === i; });
    };
    function linksChanged() {
      var count = linkFields().length;
      add.disabled = count >= MAX_LINKS;
      top.placeholder = EXAMPLES[count - 1];
      if (top.hasAttribute('aria-invalid')) check('links');
      top.focus();
    }
    function addLink() {
      var value = top.value.trim();
      if (!value || add.disabled) { top.focus(); return; }
      var known = linkFields().slice(1).some(function (f) { return f.value.trim() === value; });
      top.value = '';
      if (!known) {
        var row = document.createElement('div'), field = top.cloneNode(), remove = add.cloneNode(true);
        row.className = 'me-link me-link-added';
        ['id', 'name', 'required', 'placeholder', 'aria-describedby', 'aria-invalid'].forEach(function (a) { field.removeAttribute(a); });
        field.value = value;
        field.setAttribute('aria-label', 'Link you added');
        remove.removeAttribute('id');
        remove.setAttribute('aria-label', 'Remove ' + value);
        remove.querySelector('path').setAttribute('d', 'M6 6l12 12M18 6L6 18');
        remove.addEventListener('click', function () { row.remove(); linksChanged(); });
        row.append(field, remove);
        rows.insertBefore(row, rows.children[1] || null);
      }
      linksChanged();
    }
    add.addEventListener('click', addLink);
    top.addEventListener('keydown', function (event) {
      if (event.key !== 'Enter' || event.isComposing || !top.value.trim() || add.disabled) return;
      event.preventDefault(); // Enter adds the link, like the +
      addLink();
    });

    // "00503 7000-0000" and "+503 7000 0000" are both fine; the server checks the same way.
    function phone(value) {
      var n = value.replace(/[\s().-]/g, '').replace(/^00/, '+');
      return /^\+[1-9]\d{6,14}$/.test(n) ? n : '';
    }
    var checks = {
      name: function (v) { return v ? '' : 'Add your name.'; },
      business: function (v) { return v ? '' : 'Add your business name.'; },
      whatsapp: function (v) { return !v ? 'Add your WhatsApp number.' : phone(v) ? '' : 'Start with your country code, for example +503 7000 0000.'; },
      // Any line will do: the top one is only where the message shows.
      links: function () { return links().length ? '' : 'Add your website or a social media link.'; },
      fit: function (v) { return v ? '' : 'Read the section and tick the box to apply.'; }
    };
    var names = Object.keys(checks);
    var valueOf = function (name) { var f = form.elements[name]; return f.type === 'checkbox' ? f.checked : f.value.trim(); };
    function check(name) {
      var field = form.elements[name], text = checks[name](valueOf(name)), err = $(field.id + 'Err');
      err.textContent = text;
      err.hidden = !text;
      if (text) field.setAttribute('aria-invalid', 'true'); else field.removeAttribute('aria-invalid');
      return !text;
    }
    names.forEach(function (name) {
      var field = form.elements[name];
      // Once a field shows an error, clear it as soon as it's right.
      field.addEventListener(field.type === 'checkbox' ? 'change' : 'input', function () { if (field.hasAttribute('aria-invalid')) check(name); });
    });

    form.addEventListener('submit', function (event) {
      event.preventDefault();
      if (button.disabled) return;
      formErr.hidden = true;
      var wrong = names.filter(function (name) { return !check(name); });
      if (wrong.length) { form.elements[wrong[0]].focus(); return; }
      id = id || crypto.randomUUID();
      var body = { id: id, website: form.elements.website.value };
      names.forEach(function (name) { body[name] = valueOf(name); });
      body.links = links();
      body.whatsapp = phone(body.whatsapp);
      button.disabled = true;
      button.textContent = 'One moment…';
      fetch('/api/media-applications', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
        .then(function (res) {
          if (!res.ok) throw new Error(String(res.status));
          return res.json();
        })
        .then(function (lead) {
          var done = $('mediaDone'), open = $('mediaOpen');
          form.hidden = true;
          done.hidden = false;
          done.focus();
          if (!lead.whatsappUrl) {
            open.hidden = true;
            $('mediaDoneText').textContent = 'Thanks! Our media team will message you on WhatsApp within a day.';
            return;
          }
          open.href = lead.whatsappUrl;
          $('mediaAlt').textContent = 'Not on your phone? Message +' + new URL(lead.whatsappUrl).pathname.slice(1).replace(/^503(\d{4})(\d{4})$/, '503\u00a0$1\u00a0$2') + ' on WhatsApp and send: “' + lead.message + '”';
          // Phones go straight to WhatsApp; the button stays for anyone who comes back.
          if (matchMedia('(pointer: coarse)').matches) location.assign(lead.whatsappUrl);
        })
        .catch(function (e) {
          formErr.textContent = e.message === '429'
            ? 'Too many tries. Wait a minute and try again.'
            : 'Your application didn’t send. Your answers are still here, so try again, or write to info@buildinelsalvador.com.';
          formErr.hidden = false;
          button.disabled = false;
          button.textContent = 'Continue on WhatsApp';
        });
    });
  })();
})();
