/* Chooses which version of the app runs: the one in the .ipk, or a newer one the background service has downloaded.
 * The downloaded page is written into this same document, so it keeps the origin (sign-in, favourites) and the TV's
 * service bridge. Its own boot.js then only loads the scripts. Not part of an update (see webos/service/update.js). */
(function () {
  'use strict';
  var APP = ['i18n.js', 'app.js', 'guide.js'];
  var SERVICE = 'luna://io.github.venity.anyonetv.service/start';
  function script(src, ok, fail) {
    var s = document.createElement('script');
    s.src = src; s.async = false;
    if (ok) s.onload = ok;
    if (fail) s.onerror = fail;
    document.body.appendChild(s);
  }
  function run() { APP.forEach(function (f) { script(f); }); }
  if (window.APP_BOOTED) return run();        // the downloaded page
  window.APP_BOOTED = true;

  var wait = 2, version = '';
  function ready() { if (--wait === 0) { if (version) load(); else run(); } }
  script('lib/shaka-player.dash.js', ready, ready);
  if (typeof window.PalmServiceBridge === 'undefined') return ready();

  function call(params, cb) {
    var done = false;
    var end = function (r) { if (!done) { done = true; cb(r); } };
    var b = new PalmServiceBridge();
    b.onservicecallback = function (msg) { var r = {}; try { r = JSON.parse(msg); } catch (e) {} end(r); };
    b.call(SERVICE, JSON.stringify(params));
    setTimeout(function () { end({}); }, 15000);
    return b;
  }
  // kept for the life of the page: the service runs while this subscription is alive
  window.bootBridge = call({ subscribe: true, boot: true }, function (r) { version = r.app || ''; ready(); });

  function load() {
    var base = 'http://127.0.0.1:47800/app/' + version + '/';
    fetch(base + 'index.html').then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.text();
    }).then(function (html) {
      if (html.indexOf('<head>') < 0) throw new Error('bad page');
      document.open();
      document.write(html.replace('<head>', '<head>\n<base href="' + base + '">'));
      document.close();
    }).catch(function () {
      window.bootBridge2 = call({ failed: version }, run);   // back to the version before; now the one in the .ipk
    });
  }
})();
