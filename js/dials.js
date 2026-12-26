(function () {
  'use strict';

  var doc = document;
  var html = doc.documentElement;
  var SVG = 'http://www.w3.org/2000/svg';

  function all(sel, ctx) { return Array.prototype.slice.call((ctx || doc).querySelectorAll(sel)); }
  function num(v, d) { v = parseFloat(v); return isFinite(v) ? v : d; }
  function setText(el, t) { if (el && el.textContent !== t) el.textContent = t; }
  function safe(fn) { try { fn(); } catch (e) { /* keep the state written in the HTML */ } }
  function once(el, type, fn) { el.addEventListener(type, fn, { once: true }); }
  function query(q) {
    try { return window.matchMedia ? window.matchMedia(q) : null; } catch (e) { return null; }
  }
  function raf(fn) {
    return window.requestAnimationFrame ? window.requestAnimationFrame(fn) : setTimeout(fn, 16);
  }

  var reduceQ = query('(prefers-reduced-motion: reduce)');
  var narrowQ = query('(max-width: 759px)');
  var slimQ = query('(max-width: 490px)'); /* the strip of Dial 01 is at most 1278 px wide */
  var hasIO = 'IntersectionObserver' in window;
  var saver = false;
  try {
    saver = !!(navigator.connection && navigator.connection.saveData);
  } catch (e) {
    saver = false;
  }
  var held = html.classList.contains('motion-held'); /* Pause motion is on */
  var refused = false;                               /* the browser refused a play() */
  var dials = [];

  function reduced() { return !!(reduceQ && reduceQ.matches); }
  function narrow() { return !!(narrowQ && narrowQ.matches); }
  function slim() { return !!(slimQ && slimQ.matches); }
  function quiet() { return held || refused || saver || !hasIO || reduced(); }
  function syncAll() { dials.forEach(function (d) { safe(d.sync); }); }

  function makeDial(el) {
    var stage = el.querySelector('.dial__stage');
    var range = el.querySelector('.dial__slider .range');
    if (!stage || !range) return null;

    var seek = el.getAttribute('data-dial') === 'seek';
    var keepTime = el.hasAttribute('data-keep-time');
    var autoMs = num(el.getAttribute('data-auto-ms'), 0);
    var autoEnded = el.hasAttribute('data-auto-ended');
    var readEl = el.querySelector('.dial__read');
    var timeEl = el.querySelector('[data-dial-time]');
    var playBtn = el.querySelector('[data-dial-play]');
    var layers = el.querySelector('[data-layers]');
    var videos = all('video', stage);
    var reads = all('[data-at]', el);
    var marks = all('[data-stop]', el);
    var picks = all('[data-pick]', el);
    var chips = all('[data-set-scene]', el);
    var min = num(range.min, 0);
    var max = num(range.max, 100);

    var value = num(range.value, max);
    var scene = '';
    var seen = !hasIO;       /* some of the stage is on screen */
    var onScreen = false;    /* at least 40% of the stage is on screen */
    var userPaused = false;  /* seek: the visitor dragged the slider or pressed Pause */
    var userPlay = false;    /* the visitor started the clip while nothing starts by itself */
    var shown = null;        /* steps: the clip on show */
    var run = autoMs > 0 ? 'ready' : 'off'; /* the walk on first view: ready, on, off */
    var armed = -1;          /* the stop the walk is waiting on */
    var timer = 0;
    var turn = 0;            /* counts the walk's waits, so a late timer or 'ended' is ignored */
    var swaps = 0;           /* counts stop and scene changes, so a late swap is ignored */
    var want = null;         /* seek: a time still to be applied to the video */
    var started = false;     /* seek: the video has been sent to the slider's start value */
    var said = null;         /* the sentence last written to aria-valuetext */
    var frame = 0;

    function stopOf(n) {
      var h = n.closest('[data-stop]');
      return h ? num(h.getAttribute('data-stop'), -1) : -1;
    }
    function sceneOf(n) {
      var h = n.closest('[data-scene]');
      return h ? h.getAttribute('data-scene') : '';
    }
    marks.forEach(function (m) { m._stop = stopOf(m); });
    videos.forEach(function (v) {
      v._stop = stopOf(v);
      v._scene = sceneOf(v);
      v.muted = true;
      var small = v.getAttribute('data-src-narrow');
      if (small && slim()) v.setAttribute('src', small);
    });
    chips.forEach(function (c) {
      if (c.getAttribute('aria-pressed') === 'true') scene = c.getAttribute('data-set-scene');
    });

    function stop() { return Math.round(value); }

    function pick() {
      if (seek) return videos[0] || null;
      var k = stop();
      for (var i = 0; i < videos.length; i++) {
        if (videos[i]._stop === k && (!videos[i]._scene || videos[i]._scene === scene)) return videos[i];
      }
      return null;
    }
    function current() { return seek ? (videos[0] || null) : shown; }

    function sentence() {
      var out = '';
      reads.forEach(function (r) {
        if (num(r.getAttribute('data-at'), 0) > value + 0.001) return;
        out = (scene && r.getAttribute('data-read-' + scene)) || r.getAttribute('data-read') || r.textContent;
      });
      return out.replace(/\s+/g, ' ').replace(/^ | $/g, '');
    }
    function clock(t) {
      t = Math.floor(t + 0.001);
      return Math.floor(t / 60) + ':' + ('0' + (t % 60)).slice(-2);
    }
    function setMark(m, k) {
      m.classList.toggle('is-on', m._stop === k);
      m.classList.toggle('is-past', m._stop < k);
      m.classList.toggle('is-next', m._stop > k);
    }
    function paint(tell) {
      var text = sentence();
      var full = text;
      range.style.setProperty('--p', (max > min ? ((value - min) / (max - min)) * 100 : 0) + '%');
      setText(readEl, text);
      if (timeEl) {
        var t = clock(value) + ' of ' + clock(max);
        setText(timeEl, t);
        full = text ? t + '. ' + text : t;
      }
      if (tell || text !== said) {
        range.setAttribute('aria-valuetext', full);
        said = text;
      }
      if (seek) return;
      var k = stop();
      marks.forEach(function (m) { if (!layers || !layers.contains(m)) setMark(m, k); });
      picks.forEach(function (b) { b.setAttribute('aria-pressed', stopOf(b) === k ? 'true' : 'false'); });
    }

    function prime(v, light) {
      var level = light ? 1 : 2;
      if (!v || v.readyState > 0 || (v._primed || 0) >= level) return;
      v._primed = level;
      v.preload = light ? 'metadata' : 'auto';
      safe(function () { v.load(); });
    }
    function pause(v) {
      if (!v || v.paused) return;
      v._ours = true;
      safe(function () { v.pause(); });
    }
    function play(v) {
      if (!v || !v.paused) return;
      v._primed = 2;
      if (v.error) safe(function () { v.load(); });
      var p;
      try { p = v.play(); } catch (e) { return; }
      if (p && typeof p.catch === 'function') {
        p.catch(function (err) {
          if (!err || err.name !== 'NotAllowedError' || userPlay) return;
          refused = true;
          dials.forEach(function (d) { safe(d.rest); });
          syncAll();
        });
      }
    }

    function seekTo(t) {
      var v = videos[0];
      if (!v) return;
      want = t;
      if (v.error) { v._primed = 0; safe(function () { v.load(); }); }   /* the time waits in `want` until the file is back */
      if (v.readyState < 1) { prime(v, saver); return; }
      if (v.seeking) return;
      want = null;
      var end = (isFinite(v.duration) && v.duration > 0 ? v.duration : max) - 0.05;
      safe(function () { v.currentTime = Math.max(0, Math.min(t, end)); });
    }
    function onReady() { if (want !== null) seekTo(want); }

    function follow() {
      frame = 0;
      var v = videos[0];
      if (!v || v.paused) return;
      if (want === null && !v.seeking) {
        value = Math.max(min, Math.min(max, v.currentTime));
        range.value = String(value);
        paint(false);
      }
      frame = raf(follow);
    }

    function disarm() {
      clearTimeout(timer);
      armed = -1;
      turn++;
    }
    function endRun() {
      run = 'off';
      disarm();
      videos.forEach(function (v) { v.loop = true; });
    }
    function touch() { if (run !== 'off') endRun(); }
    function arm() {
      if (stop() >= max) { endRun(); return; }
      if (armed === stop()) return;
      armed = stop();
      clearTimeout(timer);
      var mine = ++turn;
      var v = shown;
      function next() {
        if (mine !== turn || run !== 'on') return;
        disarm();
        go(stop() + 1, false);
      }
      timer = setTimeout(next, autoMs);
      if (autoEnded && v) {
        v.loop = false;
        once(v, 'ended', next);
      }
    }

    function sync() {
      var v = current();
      var q = quiet();
      var may = !doc.hidden && ((userPlay && seen) || (onScreen && !q && !userPaused));
      videos.forEach(function (x) {
        if (x !== v) pause(x);
        if (q && !playBtn && x === v) x.setAttribute('controls', '');
        else x.removeAttribute('controls');
      });
      if (!v) return;
      if (!may) {
        pause(v);
        if (run === 'on') disarm();
        if (seek && onScreen && !saver) prime(v, true);
        return;
      }
      if (!userPlay && v.readyState < 2 && window.Stills && !window.Stills.settled()) {
        window.Stills.then(sync);
        return;
      }
      if (run === 'ready' && !userPlay) {
        run = 'on';
        go(min, false); /* ends in sync(), which then plays and arms the first stop */
        return;
      }
      if (seek && !started) {
        started = true;
        seekTo(value); /* start where the slider and the still are */
      }
      play(v);
      if (keepTime) {
        videos.forEach(function (x) { if (x !== v && x._scene === v._scene) prime(x, narrow()); });
      }
      if (run === 'on') arm();
    }

    function land(inc) {
      var k = stop();
      shown = inc;
      if (layers) marks.forEach(function (m) { if (layers.contains(m)) setMark(m, k); });
      sync();
    }
    function turnTo() {
      var inc = pick();
      var out = shown;
      var no = ++swaps;
      var done = false;
      if (!inc || inc === out) { land(inc); return; }
      if (!keepTime || !out || out.readyState < 1 || out._scene !== inc._scene || (quiet() && !userPlay)) {
        if (!keepTime && inc.readyState >= 1) safe(function () { inc.currentTime = 0; });
        land(inc);
        return;
      }
      function show() {
        if (done || no !== swaps) return;
        done = true;
        land(inc);
      }
      function match() {
        if (no !== swaps) return;
        once(inc, 'seeked', show);
        safe(function () { inc.currentTime = out.currentTime; });
      }
      setTimeout(show, 300);
      if (inc.readyState >= 1) match();
      else { once(inc, 'loadedmetadata', match); prime(inc); }
    }

    function go(v, user, fromInput) {
      value = Math.max(min, Math.min(max, v));
      if (!fromInput) range.value = String(value);
      if (user) touch();
      paint(user);
      if (!seek) { turnTo(); return; }
      if (user) {
        userPaused = true;
        userPlay = false;
        pause(videos[0]);
      }
      seekTo(value);
      sync();
    }

    function rest() {
      if (run !== 'on') return;
      endRun();
      go(max, false);
    }

    function setScene(name) {
      if (!name || name === scene) return;
      touch();
      scene = name;
      swaps++;
      chips.forEach(function (c) {
        c.setAttribute('aria-pressed', c.getAttribute('data-set-scene') === name ? 'true' : 'false');
      });
      all('[data-scene]', el).forEach(function (n) { n.hidden = n.getAttribute('data-scene') !== name; });
      var inc = pick();
      if (inc && inc.readyState >= 1) safe(function () { inc.currentTime = 0; });
      paint(true);
      land(inc);
    }

    range.addEventListener('input', function () { go(num(range.value, value), true, true); });
    range.addEventListener('pointerdown', touch);
    stage.addEventListener('click', touch);

    picks.forEach(function (b) {
      b.addEventListener('click', function () { go(stopOf(b), true); });
    });
    chips.forEach(function (c) {
      c.addEventListener('click', function () { setScene(c.getAttribute('data-set-scene')); });
    });
    if (playBtn) {
      playBtn.addEventListener('click', function () {
        var v = videos[0];
        if (!v) return;
        touch();
        userPlay = v.paused;
        userPaused = !v.paused;
        if (userPlay) seen = true; /* the button is on screen, so the dial is */
        sync();
      });
    }

    videos.forEach(function (v) {
      v.addEventListener('play', function () {
        if (seek) {
          setText(playBtn, 'Pause');
          if (!frame) frame = raf(follow);
        } else if (quiet() && v === shown) {
          userPlay = true; /* started with the clip's own controls */
        }
      });
      v.addEventListener('pause', function () {
        var ours = v._ours;
        v._ours = false;
        if (seek) {
          setText(playBtn, 'Play');
          paint(true); /* aria-valuetext gets the time the video stopped at */
        } else if (!ours && !v.ended && v === shown) userPlay = false; /* paused with the clip's own controls */
      });
      v.addEventListener('error', function () {
        v._primed = 0;
        started = false;
        pause(v);
      });
      if (seek) {
        v.addEventListener('loadedmetadata', onReady);
        v.addEventListener('seeked', onReady);
      }
    });

    shown = seek ? null : pick();
    el.classList.add('is-live');
    paint(true);
    sync();

    return {
      stage: stage,
      sync: sync,
      screen: function (some, enough) {
        seen = some;
        onScreen = enough;
        if (!some) userPlay = false;
        sync();
      },
      hold: function () { userPlay = false; },
      rest: rest
    };
  }

  function makeParts(box) {
    var view = box.querySelector('[data-parts-view]');
    var btns = all('[data-parts-nav] button', box);
    if (!view || !btns.length) return;
    var first = num(box.getAttribute('data-start'), 0);
    var width = view.clientWidth;
    var queued = false;
    function mark() {
      var i = view.clientWidth ? Math.round(view.scrollLeft / view.clientWidth) : 0;
      if (view.scrollWidth > view.clientWidth + 1) first = i;
      btns.forEach(function (b, j) { b.setAttribute('aria-pressed', j === i ? 'true' : 'false'); });
    }
    function place() {
      if (view.scrollWidth > view.clientWidth + 1) {
        view.scrollLeft = first * view.clientWidth;
        mark();
      }
    }
    btns.forEach(function (b, j) {
      b.addEventListener('click', function () {
        var left = j * view.clientWidth;
        if (view.scrollTo && !reduced()) view.scrollTo({ left: left, behavior: 'smooth' });
        else view.scrollLeft = left;
      });
    });
    view.addEventListener('scroll', function () {
      if (queued) return;
      queued = true;
      raf(function () { queued = false; mark(); });
    }, { passive: true });
    window.addEventListener('resize', function () {
      var w = view.clientWidth;
      if (w && w !== width) { width = w; place(); }
    });
    place();
  }

  function svgEl(name, attrs, text) {
    var n = doc.createElementNS(SVG, name);
    Object.keys(attrs || {}).forEach(function (k) { n.setAttribute(k, attrs[k]); });
    if (text !== undefined) n.textContent = text;
    return n;
  }
  function drawChart(box) {
    var table = doc.getElementById(box.getAttribute('data-chart'));
    if (!table) return;
    var series = all('tbody tr', table).map(function (tr) {
      var th = tr.querySelector('th');
      return {
        key: tr.getAttribute('data-line') || '',
        name: th ? th.textContent.replace(/\s+/g, ' ').replace(/^ | $/g, '') : '',
        v: all('td', tr).map(function (td) { return parseFloat(td.textContent); })
      };
    }).filter(function (s) {
      return s.v.length > 1 && s.v.every(function (x) { return isFinite(x); });
    });
    if (!series.length) return;

    var W = 240, H = 124;          /* drawn 1:1, so 12 units are 12 px */
    var xAxis = 34;               /* the y axis: 0, 50 and 100% to its left */
    var x0 = 42, x1 = 236;         /* first and last attempt */
    var yTop = 22, yBot = 106;     /* 100% and 0% */
    var n = series[0].v.length;
    function x(i) { return x0 + ((x1 - x0) * i) / (n - 1); }
    function y(v) { return yBot - ((yBot - yTop) * v) / 100; }
    function r1(a) { return Math.round(a * 10) / 10; }

    var svg = svgEl('svg', { viewBox: '0 0 ' + W + ' ' + H, width: W, height: H, 'aria-hidden': 'true', focusable: 'false' });
    svg.appendChild(svgEl('path', { 'class': 'solved__axis', d: 'M' + (xAxis + 0.5) + ' ' + (yTop + 0.5) + 'V' + (yBot + 0.5) + 'H' + x1 }));
    [0, 50, 100].forEach(function (v) {
      svg.appendChild(svgEl('line', { 'class': 'solved__axis', x1: xAxis - 3, x2: xAxis, y1: y(v) + 0.5, y2: y(v) + 0.5 }));
      svg.appendChild(svgEl('text', { 'class': 'solved__tick solved__tick--end', x: xAxis - 6, y: y(v) + 4 }, v === 100 ? '100%' : String(v)));
    });
    svg.appendChild(svgEl('text', { 'class': 'solved__tick', x: x0, y: H - 4 }, '1'));
    svg.appendChild(svgEl('text', { 'class': 'solved__tick solved__tick--end', x: x1, y: H - 4 }, n + ' attempts'));

    function reach(s) {
      var left = x1 - 2 - (s.name.length * 6 + 2) - (x1 - x0) / (n - 1);
      var top = Infinity, bottom = -Infinity;
      s.v.forEach(function (v, i) {
        if (x(i) < left) return;
        top = Math.min(top, y(v));
        bottom = Math.max(bottom, y(v));
      });
      return { top: top, bottom: bottom };
    }

    var order = series.slice().sort(function (a, b) { return b.v[n - 1] - a.v[n - 1]; });
    order.forEach(function (s, i) {
      var r = reach(s);
      s.nameY = i === 0 ? r.top - 6 : r.bottom + 12;
    });
    order.slice().reverse().forEach(function (s) {
      var end = y(s.v[n - 1]);
      var g = svgEl('g', { 'class': 'solved__s' + (s.key ? ' solved__s--' + s.key : '') });
      g.appendChild(svgEl('polyline', {
        'class': 'solved__line',
        points: s.v.map(function (v, i) { return r1(x(i)) + ',' + r1(y(v)); }).join(' ')
      }));
      g.appendChild(svgEl('circle', { 'class': 'solved__dot', cx: x1, cy: r1(end), r: 2.5 }));
      g.appendChild(svgEl('text', { 'class': 'solved__name', x: x1 - 2, y: r1(s.nameY) }, s.name));
      svg.appendChild(g);
    });

    box.textContent = '';
    box.appendChild(svg);
  }

  function start() {
    all('[data-chart]').forEach(function (box) { safe(function () { drawChart(box); }); });
    all('[data-parts]').forEach(function (box) { safe(function () { makeParts(box); }); });
    all('.dial').forEach(function (el) {
      safe(function () {
        var d = makeDial(el);
        if (d) dials.push(d);
      });
    });
    if (!dials.length) return;

    if (hasIO) {
      var io = new IntersectionObserver(function (entries) {
        entries.forEach(function (en) {
          dials.forEach(function (d) {
            if (d.stage !== en.target) return;
            var some = en.isIntersecting;
            safe(function () { d.screen(some, some && en.intersectionRatio >= 0.4); });
          });
        });
      }, { threshold: [0, 0.2, 0.4, 0.6, 0.8] });
      dials.forEach(function (d) { io.observe(d.stage); });
    }

    doc.addEventListener('td:motion', function (ev) {
      held = !!(ev.detail && ev.detail.held);
      if (held) dials.forEach(function (d) { d.hold(); });
      syncAll();
    });
    doc.addEventListener('visibilitychange', syncAll);
    if (reduceQ && reduceQ.addEventListener) {
      reduceQ.addEventListener('change', function () {
        if (reduced()) dials.forEach(function (d) { safe(d.rest); });
        syncAll();
      });
    }
  }

  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', start);
  else start();
})();
