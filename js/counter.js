(function () {
  'use strict';

  var doc = document;
  var root = doc.documentElement;

  function byId(id) { return doc.getElementById(id); }
  function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
  function setText(el, t) { if (el && el.textContent !== t) el.textContent = t; }
  function commas(n) { return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ','); }
  function pad(n, len) { var s = String(n); while (s.length < len) s = '0' + s; return s; }
  function safe(fn) { try { fn(); } catch (e) { /* keep the static state */ } }
  function setRange(el, v) {
    if (!el) return;
    var min = parseFloat(el.min) || 0;
    var max = parseFloat(el.max);
    if (!isFinite(max)) max = 100;
    el.value = v;
    el.style.setProperty('--p', (max > min ? ((v - min) / (max - min)) * 100 : 0) + '%');
  }

  var reduce = false;
  try {
    reduce = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  } catch (e) {
    reduce = false;
  }
  var saver = false;
  try {
    saver = !!(navigator.connection && navigator.connection.saveData);
  } catch (e) {
    saver = false;
  }
  var noAuto = reduce || saver;
  var held = root.classList.contains('motion-held'); /* Pause motion */

  var codec = {
    tok: [340, 0, 0, 0, 0, 0, 0, 7, 8, 9, 1, 0, 0, 8, 10, 7, 7, 13, 10, 11, 6, 0, 6, 9, 13, 12, 11, 7, 11, 6,
      0, 8, 12, 11, 8, 9, 11, 12, 5, 0, 11, 8, 11, 13, 10, 11, 3, 0, 1, 0, 1, 0, 0, 0, 1, 36, 36, 39, 35, 39,
      37, 8, 2, 42, 47, 45, 46, 46, 44, 42, 30, 40, 41, 27, 38, 52],
    dense: 340,
    sum: [],
    states: null,
    frames: null,
    last: 150,
    i: noAuto ? 150 : 0,
    timer: null,
    auto: false,
    touched: false,
    hold: 0,
    preloaded: false,
    resume: null,
    waited: 0,
    cache: [],
    seen: false
  };

  var codecImg = byId('codec-img');
  var codecRange = byId('codec-range');
  var codecPlay = byId('codec-play');
  var codecTime = byId('codec-time');
  var codecChipN = byId('codec-chip-n');
  var codecDenseTotal = byId('codec-dense-total');
  var codecTotal = byId('codec-total');
  var codecRatio = byId('codec-ratio');
  if (!codecImg) return;
  var box = codecImg.closest ? codecImg.closest('.counter') : null;

  function buildSums() {
    var s = 0;
    codec.sum = codec.tok.map(function (t) { s += t; return s; });
  }
  function stateOf(i) {
    var s = (codec.states && isFinite(codec.states[i])) ? codec.states[i] : Math.ceil(i / 2);
    return clamp(s, 0, codec.tok.length - 1);
  }
  function secondsOf(i) {
    if (i >= codec.last) return 20;
    var f = (codec.frames && isFinite(codec.frames[i])) ? codec.frames[i] : i * 3.2;
    return clamp(f / 24, 0, 20);
  }
  function stillSrc(i) { return 'media/seq/cup_' + pad(i, 3) + '.jpg'; }

  function setCodec(i) {
    i = clamp(Math.round(i) || 0, 0, codec.last);
    codec.i = i;
    var s = stateOf(i);
    var w = codec.tok[s];
    var dense = codec.dense * (s + 1);
    var total = codec.sum[s];
    var ratio = total > 0 ? (dense / total).toFixed(1) + 'x' : '1.0x';
    var secs = secondsOf(i).toFixed(1);
    var first = s === 0;

    var src = stillSrc(i);
    if (codecImg.getAttribute('src') !== src) codecImg.setAttribute('src', src);
    setRange(codecRange, i);
    if (codecRange) {
      codecRange.setAttribute('aria-valuetext', secs + ' seconds. ' + (first ?
        'The first frame is kept whole: ' + w + ' tokens.' :
        'Codec stored ' + w + ' tokens for these 4 frames. So far ' + commas(total) +
          ' codec tokens against ' + commas(dense) + ' for dense attention.'));
    }
    setText(codecTime, secs + ' s');
    setText(codecChipN, String(w));
    setText(codecDenseTotal, commas(dense));
    setText(codecTotal, commas(total));
    setText(codecRatio, ratio);
    if (codecRatio && codecRatio.parentNode) codecRatio.parentNode.style.visibility = first ? 'hidden' : '';
  }

  function preloadStills() {
    if (codec.preloaded) return;
    codec.preloaded = true;
    var next = 0;
    var active = 0;
    function pump() {
      if (!codec.seen && !codec.touched) { codec.resume = pump; return; }
      if (window.Stills && !window.Stills.settled()) { window.Stills.then(pump); return; }
      while (active < 4 && next <= codec.last) {
        var im = new Image();
        active++;
        im.onload = im.onerror = function () { active--; pump(); };
        im.src = stillSrc(next++);
        codec.cache.push(im);
      }
    }
    pump();
  }

  function playLabel(on) { setText(codecPlay, on ? 'Pause' : 'Play'); }

  function codecTick() {
    if (doc.hidden) return;
    if (codec.i >= codec.last) {
      if (codec.auto) {
        codec.hold++;
        if (codec.hold > 22) { codec.hold = 0; setCodec(0); }
      } else {
        codecStop();
      }
      return;
    }
    var im = codec.cache[codec.i + 1];
    if (codec.preloaded && !(im && im.complete) && codec.waited < 23) { codec.waited++; return; }
    codec.waited = 0;
    setCodec(codec.i + 1);
  }
  function codecStart() {
    if (codec.timer) return;
    if (!codec.auto && codec.i >= codec.last) setCodec(0);
    preloadStills();
    codec.timer = setInterval(codecTick, 133);
    playLabel(true);
  }
  function codecStop() {
    if (codec.timer) { clearInterval(codec.timer); codec.timer = null; }
    playLabel(false);
  }
  function codecTouch() {
    codec.touched = true;
    codec.auto = false;
    codec.hold = 0;
  }
  function codecAuto() {
    if (codec.seen && !codec.touched && !noAuto && !held) {
      codec.auto = true;
      codecStart();
    }
  }

  function loadCodecData() {
    if (!window.fetch || location.protocol === 'file:') return;
    fetch('media/data/codec_cup.json').then(function (r) {
      if (!r.ok) throw new Error('codec data: HTTP ' + r.status);
      return r.json();
    }).then(function (d) {
      if (!d || !Array.isArray(d.states) || d.states.length < 2) return;
      var tok = d.states.map(function (st) { return Number(st && st.window_tokens); });
      if (tok.some(function (t) { return !isFinite(t) || t < 0; })) return;
      codec.tok = tok;
      if (isFinite(Number(d.dense_per_window)) && Number(d.dense_per_window) > 0) codec.dense = Number(d.dense_per_window);
      buildSums();
      if (Array.isArray(d.seq) && d.seq.length > 1) {
        codec.states = d.seq.map(function (q) { return Number(q && q.state); });
        codec.frames = d.seq.map(function (q) { return Number(q && q.frame); });
        codec.last = Math.min(150, d.seq.length - 1);
        if (codecRange) codecRange.max = String(codec.last);
      }
      setCodec(codec.i);
    }).catch(function () { /* the inlined numbers stay in use */ });
  }

  safe(function () {
    buildSums();
    setCodec(codec.i);

    if (codecPlay) {
      codecPlay.addEventListener('click', function () {
        var wasRunning = !!codec.timer;
        codecTouch();
        if (wasRunning) codecStop(); else codecStart();
      });
    }
    if (codecRange) {
      codecRange.addEventListener('pointerdown', function () { codecTouch(); codecStop(); preloadStills(); });
      codecRange.addEventListener('focus', function () { codecTouch(); codecStop(); });
      codecRange.addEventListener('input', function () {
        codecTouch();
        codecStop();
        preloadStills();
        setCodec(parseInt(codecRange.value, 10));
      });
    }
    if (box) box.classList.add('is-live');

    if ('IntersectionObserver' in window) {
      var frameIO = new IntersectionObserver(function (entries) {
        entries.forEach(function (en) {
          var on = en.isIntersecting && en.intersectionRatio >= 0.4;
          if (on === codec.seen) return;
          codec.seen = on;
          if (on) {
            if (codec.resume) { var go = codec.resume; codec.resume = null; go(); }
            if (!saver) preloadStills();
            codecAuto();
          } else {
            codecStop();
          }
        });
      }, { threshold: [0, 0.4, 0.8] });
      frameIO.observe(codecImg);
    }

    doc.addEventListener('td:motion', function (ev) {
      held = !!(ev && ev.detail && ev.detail.held);
      if (held) codecStop(); else codecAuto();
    });

    loadCodecData();
  });
})();
