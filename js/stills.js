(function () {
  'use strict';

  var LIMIT = 10000;
  if (!('IntersectionObserver' in window)) return;
  var near = [];
  var jobs = [];
  var looked = false;   /* the observer has reported once */

  function settled() {
    if (!looked) return false;
    var now = Date.now();
    return near.every(function (im) { return im.complete || now - im._asked > LIMIT; });
  }
  function flush() {
    if (!jobs.length || !settled()) return;
    var run = jobs;
    jobs = [];
    run.forEach(function (fn) { try { fn(); } catch (e) { /* the page keeps its still */ } });
  }
  function then(fn) {
    if (settled()) { fn(); return; }
    if (jobs.indexOf(fn) === -1) jobs.push(fn);
  }

  var io = new IntersectionObserver(function (entries) {
    looked = true;
    entries.forEach(function (en) {
      var im = en.target;
      var at = near.indexOf(im);
      if (en.isIntersecting && at === -1) {
        near.push(im);
        im._asked = Date.now();
        if (im.loading === 'lazy') im.loading = 'eager';
        if (!im.complete) setTimeout(flush, LIMIT + 50);
      } else if (!en.isIntersecting && at !== -1) {
        near.splice(at, 1);
      }
    });
    flush();
  }, { rootMargin: '50% 0px 200% 0px' });

  Array.prototype.forEach.call(document.querySelectorAll('main img'), function (im) { io.observe(im); });
  document.addEventListener('load', flush, true);
  document.addEventListener('error', flush, true);

  window.Stills = { settled: settled, then: then };
})();
