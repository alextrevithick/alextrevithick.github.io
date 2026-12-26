(function () {
  'use strict';

  var doc = document;
  var root = doc.documentElement;
  root.classList.add('js');

  var reduce = false;
  try {
    reduce = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  } catch (e) {
    reduce = false;
  }

  function byId(id) { return doc.getElementById(id); }
  function all(sel, ctx) { return Array.prototype.slice.call((ctx || doc).querySelectorAll(sel)); }
  function setText(el, t) { if (el && el.textContent !== t) el.textContent = t; }
  function safe(fn) { try { fn(); } catch (e) { /* keep the static state */ } }
  function say(msg) { var el = byId('sr-status'); if (el) el.textContent = msg; }

  function setRange(el, v) {
    if (!el) return;
    var min = parseFloat(el.min) || 0;
    var max = parseFloat(el.max);
    if (!isFinite(max)) max = 100;
    el.value = v;
    el.style.setProperty('--p', (max > min ? ((v - min) / (max - min)) * 100 : 0) + '%');
  }

  function framed(fn) {
    var queued = false;
    function run() { queued = false; fn(); }
    return function () {
      if (queued) return;
      queued = true;
      if (typeof window.requestAnimationFrame === 'function') window.requestAnimationFrame(run);
      else setTimeout(run, 16);
    };
  }

  var saver = false;
  try {
    saver = !!(navigator.connection && navigator.connection.saveData);
  } catch (e) {
    saver = false;
  }
  var noAuto = reduce || saver;
  var held = false; /* set by the Pause motion buttons */
  var narrow = null;
  try {
    narrow = window.matchMedia('(max-width: 759px)');
  } catch (e) {
    narrow = null;
  }
  var hasMap = typeof Map === 'function';
  var videos = all('video[data-auto], video[data-card]');
  var followers = all('video[data-follow]');
  var mine = videos.concat(followers);         /* every video this file may touch */
  var ratios = hasMap ? new Map() : null;      /* box -> share of it on screen */
  var since = hasMap ? new Map() : null;       /* box -> when it came on screen */
  var played = hasMap ? new Map() : null;      /* video -> when it last started */
  var followersOf = hasMap ? new Map() : null; /* leader -> its followers */
  var hoverClip = null;
  var io = null;
  var panRefresh = []; /* one job per strip: sets its controls for the current mode and width */

  function isMine(v) {
    return !!v && v.tagName === 'VIDEO' &&
      (v.hasAttribute('data-auto') || v.hasAttribute('data-card') || v.hasAttribute('data-follow'));
  }

  function boxOf(v) {
    if (!v._box) v._box = v.closest('.pan__view') || v.closest('.clip') || v;
    return v._box;
  }
  function ratioOf(v) { return ratios.get(boxOf(v)) || 0; }
  function maxPlaying() { return (narrow && narrow.matches) ? 2 : 4; }

  function attach(v) {
    if (!v.getAttribute('src') && v.getAttribute('data-src')) v.setAttribute('src', v.getAttribute('data-src'));
  }
  function autoPause(v) {
    if (v.paused) return;
    v._autoAt = Date.now();
    try { v.pause(); } catch (e) { /* nothing to do */ }
  }
  function detach(v) {
    autoPause(v);
    if (!v.getAttribute('src')) return;
    v.removeAttribute('src');
    v.classList.remove('has-frame');
    try { v.load(); } catch (e) { /* nothing to do */ }
  }

  safe(function () {
    doc.addEventListener('loadeddata', function (ev) {
      if (!isMine(ev.target)) return;
      ev.target.classList.add('has-frame');
      ev.target._tries = 0;
    }, true);
    doc.addEventListener('emptied', function (ev) {
      if (isMine(ev.target)) ev.target.classList.remove('has-frame');
    }, true);
  });

  safe(function () {
    doc.addEventListener('error', function (ev) {
      var v = ev.target;
      if (!isMine(v) || !v.error || !v.getAttribute('src')) return;
      if (v._bad !== v.getAttribute('src')) { v._bad = v.getAttribute('src'); v._tries = 0; }
      v._tries++;
      detach(v);
      v._wait = v._tries > 3 ? Infinity : Date.now() + 5000;
      if (v._tries > 3) return;
      setTimeout(function () {
        v._wait = 0;
        var l = v.hasAttribute('data-follow') ? byId(v.getAttribute('data-follow')) : null;
        if (noAuto || held) attach(v);
        else if (l && !l.paused) { attach(v); tryPlay(v); }
        syncVideos();
      }, 5000);
    }, true);
  });

  window.addEventListener('online', function () {
    mine.forEach(function (v) { v._tries = 0; v._wait = 0; });
    syncVideos();
  });

  function groupSeen(v) {
    var h = window.innerHeight || root.clientHeight || 0;
    return (followersOf.get(v) || []).some(function (f) {
      var r = boxOf(f).getBoundingClientRect();
      return r.height > 0 && Math.min(r.bottom, h) - Math.max(r.top, 0) >= 0.25 * r.height;
    });
  }

  function playable(v) {
    if (doc.hidden || held || ratioOf(v) < 0.25) return false;
    if (v.closest('[data-inactive]') || v.hasAttribute('data-user-paused')) return false;
    if (v._wait && Date.now() < v._wait) return false;
    if (v === hoverClip) return true;
    var t = since.get(boxOf(v));
    return !!t && (Date.now() - t) >= 350;
  }

  function goManual() {
    if (noAuto) return;
    noAuto = true;
    root.classList.remove('autoplay');
    mine.forEach(attach);
    videos.forEach(function (v) { v.setAttribute('controls', ''); });
    panRefresh.forEach(function (job) { safe(job); });
  }
  function tryPlay(v) {
    if (played) played.set(v, Date.now());
    function refused(err) {
      if (!err || err.name !== 'NotAllowedError') return;
      if (!noAuto) goManual();
      else if (!v.hasAttribute('data-follow')) v.setAttribute('controls', '');
    }
    try {
      var p = v.play();
      if (p && typeof p.catch === 'function') p.catch(refused);
    } catch (e) {
      refused(e);
    }
  }

  function calm() { return !window.Stills || window.Stills.settled(); }
  function whole(v) {
    var b = v.buffered;
    return v.duration > 0 && b.length > 0 && b.start(0) < 0.5 && b.end(b.length - 1) >= v.duration - 0.5;
  }
  function fetching(v) {
    return !!v.getAttribute('src') && !v.paused && v.readyState < 4 && !whole(v) &&
      Date.now() - (played.get(v) || 0) < 12000;
  }
  function yieldLine() {
    videos.forEach(function (v) {
      if (!v.paused || !v.getAttribute('src') || ratioOf(v) > 0 || whole(v)) return;
      detach(v);
      (followersOf.get(v) || []).forEach(detach);
    });
  }

  function releaseIdle() {
    if (noAuto || !played) return;
    var keep = (narrow && narrow.matches) ? 3 : 6;
    var idle = videos.filter(function (v) {
      return v.paused && v.getAttribute('src') && played.get(v) && ratioOf(v) === 0;
    });
    if (idle.length <= keep) return;
    idle.sort(function (a, b) { return played.get(b) - played.get(a); });
    idle.slice(keep).forEach(function (v) {
      detach(v);
      (followersOf.get(v) || []).forEach(detach);
    });
  }

  var syncVideos = framed(function () {
    if (!ratios || !io) return;
    var want = [];
    if (!noAuto) {
      var mid = (window.innerHeight || root.clientHeight || 0) / 2;
      var budget = maxPlaying();
      videos.filter(playable).map(function (v, i) {
        var r = boxOf(v).getBoundingClientRect();
        var d = Math.abs((r.top + r.bottom) / 2 - mid) / (mid || 1);
        if (!v.paused) d -= 0.3;
        if (v === hoverClip) d = -9;
        return { v: v, i: i, d: d };
      }).sort(function (a, b) {
        return (a.d - b.d) || (a.i - b.i);
      }).forEach(function (o) {
        var own = parseInt(o.v.getAttribute('data-cost'), 10);
        var cost = own > 0 ? own : 1 + (followersOf.get(o.v) || []).filter(function (f) {
          return f.offsetParent !== null;
        }).length;
        if (!want.length || cost <= budget) {
          want.push(o.v);
          budget -= cost;
        }
      });
    }
    var ready = calm();
    if (!ready && !noAuto) window.Stills.then(syncVideos);
    var line = want.some(fetching);   /* a clip on screen is still loading */
    want.forEach(function (v) {       /* nearest first */
      if (!v.paused) return;
      if (v.readyState < 3) {
        if (!ready) return;
        if (line) { setTimeout(syncVideos, 400); return; }
        line = true;
      }
      attach(v);
      tryPlay(v);
    });
    videos.forEach(function (v) {
      if (ratioOf(v) === 0 && v.hasAttribute('data-user-paused')) v.removeAttribute('data-user-paused');
      if (want.indexOf(v) !== -1) {
        return;
      } else if (held && ratioOf(v) > 0) {
        if (v.hasAttribute('controls')) attach(v);
      } else if (!v.paused && (!noAuto || !playable(v)) && !(v._tapAt && Date.now() - v._tapAt < 1000) && !(noAuto && !doc.hidden && !held && groupSeen(v))) {
        autoPause(v);
      }
    });
    if (!ready && !noAuto) yieldLine();
    releaseIdle();
  });

  function onIntersect(entries) {
    entries.forEach(function (en) {
      var t = en.target;
      var r = en.isIntersecting ? en.intersectionRatio : 0;
      ratios.set(t, r);
      if (r >= 0.25) {
        if (!since.get(t)) {
          since.set(t, Date.now());
          setTimeout(syncVideos, 380);
        }
      } else {
        since.delete(t);
      }
    });
    syncVideos();
  }

  safe(function () {
    mine.forEach(function (v) {
      if (!v.getAttribute('data-src') && v.getAttribute('src')) v.setAttribute('data-src', v.getAttribute('src'));
    });
    followers.forEach(function (f) { f.removeAttribute('controls'); });
    if (ratios && 'IntersectionObserver' in window) {
      io = new IntersectionObserver(onIntersect, { threshold: [0, 0.15, 0.25, 0.3, 0.45, 0.6, 0.8, 1] });
      videos.forEach(function (v) {
        var box = boxOf(v);
        if (box._watched) return;
        box._watched = true;
        io.observe(box);
      });
      doc.addEventListener('visibilitychange', function () {
        if (doc.hidden) mine.forEach(autoPause);
        else syncVideos();
      });
      window.addEventListener('scroll', syncVideos, { passive: true });
    }
    if (io && !noAuto) {
      root.classList.add('autoplay');
      videos.forEach(function (v) {
        if (!v.hasAttribute('data-keep-controls')) {
          v.removeAttribute('controls');
          return;
        }
        v.addEventListener('pause', function () {
          if (v._autoAt && Date.now() - v._autoAt < 600) return;
          if (!doc.hidden && !v.ended && !v.seeking) v.setAttribute('data-user-paused', '');
        });
        v.addEventListener('play', function () { v.removeAttribute('data-user-paused'); });
      });
    }
  });

  var resizeJobs = [];
  function onResize(el, fn) {
    if (!el) return;
    var last = el.clientWidth;
    resizeJobs.push(function () {
      var w = el.clientWidth;
      if (w && w !== last) { last = w; safe(fn); }
    });
  }
  var runResize = framed(function () { resizeJobs.forEach(function (job) { job(); }); });
  window.addEventListener('resize', runResize);

  safe(function () {
    followers.forEach(function (f) {
      var l = byId(f.getAttribute('data-follow'));
      if (!l) return;
      if (followersOf) followersOf.set(l, (followersOf.get(l) || []).concat([f]));
      l.addEventListener('play', function () {
        if (f.offsetParent === null) return;
        attach(f);
        tryPlay(f);
      });
      l.addEventListener('pause', function () { autoPause(f); });
      l.addEventListener('emptied', function () { autoPause(f); });
      l.addEventListener('timeupdate', function () {
        if (f.paused || f.seeking || f.readyState < 1 || l.readyState < 1) return;
        if (Math.abs(f.currentTime - l.currentTime) > 0.25) {
          try { f.currentTime = l.currentTime; } catch (e) { /* not seekable yet */ }
        }
      });
      l.addEventListener('seeked', function () {
        if (!l.paused || f.readyState < 1) return;
        try { f.currentTime = l.currentTime; } catch (e) { /* not seekable yet */ }
      });
    });
  });

  safe(function () {
    videos.forEach(function (l) {
      var fs = followersOf ? (followersOf.get(l) || []) : [];
      var group = l.closest('.trio, .duo');
      if (!fs.length || !group) return;
      var b = doc.createElement('button');
      b.type = 'button';
      b.className = 'btn group__play';
      b.textContent = 'Play';
      b.addEventListener('click', function () {
        if (!l.paused) { autoPause(l); return; }
        l._tapAt = Date.now();
        [l].concat(fs).forEach(function (v) {
          if (v.offsetParent === null) return;
          attach(v);
          tryPlay(v);
        });
      });
      l.addEventListener('play', function () { setText(b, 'Pause'); });
      l.addEventListener('pause', function () { setText(b, 'Play'); });
      l.addEventListener('emptied', function () { setText(b, 'Play'); });
      group.parentNode.insertBefore(b, group.nextSibling);
      function noControls() {
        if (!root.classList.contains('autoplay') && !l.hasAttribute('data-keep-controls')) l.removeAttribute('controls');
      }
      noControls();
      panRefresh.push(noControls);
    });
  });

  safe(function () {
    var fine = false;
    try {
      fine = window.matchMedia('(hover: hover) and (pointer: fine)').matches;
    } catch (e) {
      fine = false;
    }
    if (!fine) return;
    all('.card').forEach(function (card) {
      var v = card.querySelector('video[data-auto], video[data-card]');
      if (!v) return;
      card.addEventListener('pointerenter', function () { hoverClip = v; syncVideos(); });
      card.addEventListener('pointerleave', function () {
        if (hoverClip === v) hoverClip = null;
        syncVideos();
      });
    });
  });

  function swapClip(v, src, poster, label, small) {
    if (!v || !src) return;
    var img = v.parentNode ? v.parentNode.querySelector('img') : null;
    detach(v);
    v.setAttribute('data-src', src);
    v._wait = 0;
    if (img && poster && img.getAttribute('src') !== poster) {
      if (small) img.style.backgroundImage = 'url("' + small + '")';
      img.removeAttribute('src');
      img.setAttribute('src', poster);
    }
    if (label) v.setAttribute('aria-label', label);
    if (noAuto || !io || held) v.setAttribute('src', src);
  }

  function sizeClip(v, w, h) {
    w = parseInt(w, 10);
    h = parseInt(h, 10);
    if (!v || !(w > 0) || !(h > 0)) return;
    var box = v.closest('.clip');
    var img = v.parentNode ? v.parentNode.querySelector('img') : null;
    if (box) {
      box.style.setProperty('--w', w + 'px');
      box.style.setProperty('--ar', w + ' / ' + h);
    }
    [v, img].forEach(function (el) {
      if (!el) return;
      el.setAttribute('width', String(w));
      el.setAttribute('height', String(h));
    });
  }

  safe(function () {
    all('[data-sw]').forEach(function (sw) {
      var v = sw.querySelector('video[data-auto], video[data-card]') || sw.querySelector('video');
      var f = sw.querySelector('video[data-follow]');
      var btns = all('button[data-src]', sw);
      var cap = sw.querySelector('[data-sw-cap]');
      if (!v || !btns.length) return;
      btns.forEach(function (b) {
        b.addEventListener('click', function () {
          if (b.getAttribute('aria-pressed') === 'true') return;
          btns.forEach(function (x) { x.setAttribute('aria-pressed', x === b ? 'true' : 'false'); });
          v.removeAttribute('data-user-paused');
          var pic = b.querySelector('img');
          swapClip(v, b.getAttribute('data-src'), b.getAttribute('data-poster'), b.getAttribute('data-label'),
            pic && pic.complete && pic.naturalWidth ? pic.currentSrc : '');
          sizeClip(v, b.getAttribute('data-w'), b.getAttribute('data-h'));
          if (f && f !== v && b.getAttribute('data-src2')) {
            swapClip(f, b.getAttribute('data-src2'), b.getAttribute('data-poster2'), b.getAttribute('data-label2'));
          }
          if (cap && b.getAttribute('data-cap')) setText(cap, b.getAttribute('data-cap'));
          say(b.getAttribute('data-label') || '');
          syncVideos();
        });
      });
    });
  });

  safe(function () {
    var phone = null;
    try {
      phone = window.matchMedia('(max-width: 759px)');
    } catch (e) {
      phone = null;
    }
    all('.pan').forEach(function (pan) {
      var view = pan.querySelector('.pan__view');
      var btns = all('.pan__nav button', pan);
      if (!view || !btns.length) return;
      var start = parseInt(pan.getAttribute('data-start'), 10) || 0;
      function mark() {
        var i = view.clientWidth ? Math.round(view.scrollLeft / view.clientWidth) : 0;
        if (view.scrollWidth > view.clientWidth + 1) start = i;
        btns.forEach(function (b, j) { b.setAttribute('aria-pressed', j === i ? 'true' : 'false'); });
      }
      function place() {
        if (view.scrollWidth > view.clientWidth + 1) {
          view.scrollLeft = start * view.clientWidth;
          mark();
        }
      }
      btns.forEach(function (b, j) {
        b.addEventListener('click', function () {
          var left = j * view.clientWidth;
          if (view.scrollTo && !reduce) view.scrollTo({ left: left, behavior: 'smooth' });
          else view.scrollLeft = left;
        });
      });
      view.addEventListener('scroll', framed(mark), { passive: true });
      place();
      onResize(view, place);

      var pv = pan.querySelector('video');
      if (!pv || !phone) return;
      var pb = doc.createElement('button');
      pb.type = 'button';
      pb.className = 'btn pan__play';
      pb.textContent = 'Play';
      pb.addEventListener('click', function () {
        if (pv.paused) { attach(pv); tryPlay(pv); }
        else autoPause(pv);
      });
      pv.addEventListener('play', function () { setText(pb, 'Pause'); });
      pv.addEventListener('pause', function () { setText(pb, 'Play'); });
      pv.addEventListener('emptied', function () { setText(pb, 'Play'); });
      view.parentNode.insertBefore(pb, view.nextSibling);
      function panControls() {
        if (root.classList.contains('autoplay')) return;
        if (phone.matches) pv.removeAttribute('controls');
        else pv.setAttribute('controls', '');
      }
      panControls();
      if (phone.addEventListener) phone.addEventListener('change', panControls);
      panRefresh.push(panControls);
    });
  });

  safe(function () {
    all('.scrollx').forEach(function (el) {
      function tabStop() {
        if (el.scrollWidth > el.clientWidth + 1) el.setAttribute('tabindex', '0');
        else el.removeAttribute('tabindex');
      }
      tabStop();
      onResize(el, tabStop);
    });
  });

  function emitMotion() {
    try {
      doc.dispatchEvent(new CustomEvent('td:motion', { detail: { held: held } }));
    } catch (e) { /* no CustomEvent: the class html.motion-held still says it */ }
  }
  safe(function () {
    var motionBtns = all('[data-motion]');
    motionBtns.forEach(function (b) {
      b.addEventListener('click', function () {
        held = !held;
        root.classList.toggle('motion-held', held);
        emitMotion();
        motionBtns.forEach(function (x) { setText(x, held ? 'Play motion' : 'Pause motion'); });
        if (held) mine.forEach(autoPause);
        syncVideos();
        say(held ? 'Motion paused.' : 'Motion playing.');
      });
    });
    var started = false;
    function start() {
      if (started) return;
      started = true;
      emitMotion();
    }
    if (doc.readyState === 'complete') {
      setTimeout(start, 0);
    } else {
      doc.addEventListener('DOMContentLoaded', start);
      window.addEventListener('load', start);
    }
  });

  window.TD = {
    reduce: reduce,
    saver: saver,
    held: function () { return held; },
    say: say,
    setRange: setRange,
    swap: swapClip,
    sync: syncVideos
  };
})();
