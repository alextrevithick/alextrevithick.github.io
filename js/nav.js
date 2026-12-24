(function () {
  'use strict';

  window.addEventListener('load', function () {
    setTimeout(function () { document.documentElement.classList.add('is-loaded'); }, 300);
  });

  var bar = document.querySelector('[data-bar]');
  var name = document.getElementById('hero-h');
  if (bar && name) {
    var last = window.scrollY;
    var waiting = false;
    var update = function () {
      waiting = false;
      var y = Math.max(0, window.scrollY);
      bar.classList.toggle('is-past', name.getBoundingClientRect().bottom < bar.offsetHeight);
      if (y < 80) {
        bar.classList.remove('is-away');
        last = y;
      } else if (Math.abs(y - last) > 6) {
        bar.classList.toggle('is-away', y > last);
        last = y;
      }
    };
    window.addEventListener('scroll', function () {
      if (!waiting) { waiting = true; requestAnimationFrame(update); }
    }, { passive: true });
    window.addEventListener('load', function () { setTimeout(update, 0); });
    update();
  }

  var list = document.getElementById('paper-list');
  if (list) {
    var wants = function (hash) { return hash === '#papers' || hash.indexOf('#p-') === 0; };
    var arrive = function () {
      if (!wants(location.hash) || list.open) return;
      list.open = true;
      var el = document.getElementById(location.hash.slice(1));
      if (el) el.scrollIntoView();
    };
    document.addEventListener('click', function (e) {
      var a = e.target.closest && e.target.closest('a[href^="#"]');
      if (a && wants(a.hash)) list.open = true;
    });
    window.addEventListener('hashchange', arrive);
    window.addEventListener('beforeprint', function () { list.open = true; });
    arrive();
  }
})();
