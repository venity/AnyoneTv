'use strict';
// webOS JS service: starts the background engine (core.cjs) on a local HTTP server (127.0.0.1:47800).
// The app subscribes to the "start" method; the service keeps running while the subscription is alive.
var Service = require('webos-service');
var fs = require('fs');
var path = require('path');
var createUpdater = require('./update.js');

var PORT = 47800;
var service = new Service('io.github.venity.anyonetv.service');
var config = {};
try { config = JSON.parse(fs.readFileSync(path.join(__dirname, 'config.json'), 'utf8')); } catch (e) {}

function log(m) { console.log('[onetv] ' + m); }

// The sign-in (credentials, tokens) stays in the service's own folder, which is removed with the app.
// The device ID alone is also kept outside it, because an update or reinstall empties that folder and signing in
// without the device ID takes another of the few device slots of the OneTV account. The service's jail sees only its
// own folder and /media/internal; the folder next to the apps is for a service started outside the jail.
// /tmp is cleared on reboot: only if the service folder cannot be written.
var STATE_FILE = path.join(__dirname, 'state.json');
var STATE_TMP = '/tmp/io.github.venity.anyonetv.state.json';
var DEVICE_FILES = ['/media/internal/.io.github.venity.anyonetv/state.json', '/media/developer/io.github.venity.anyonetv-data/state.json'];
// up to 0.1.x the app was called com.anyonetv.player: its device ID is taken over (read only)
var OLD_DEVICE_FILES = ['/media/internal/.com.anyonetv.player/state.json', '/media/developer/com.anyonetv.player-data/state.json'];
// private (0600), except as root: a file saved as root must stay readable if the service later runs as its jail user
var STATE_MODE = process.getuid && process.getuid() !== 0 ? 384 : 420;
var knownDeviceId = '';
function readState(p) {
  try {
    var s = JSON.parse(fs.readFileSync(p, 'utf8'));
    return s && typeof s === 'object' ? { time: fs.statSync(p).mtimeMs, state: s } : null;
  } catch (e) {
    if (e.code !== 'ENOENT') log('state not readable: ' + p + ' (' + (e.code || 'damaged') + ')');
    return null;
  }
}
function loadState() {
  var found = [STATE_FILE, STATE_TMP].map(readState).filter(Boolean).sort(function (a, b) { return b.time - a.time; });
  found.concat(DEVICE_FILES.concat(OLD_DEVICE_FILES).map(readState).filter(Boolean)).forEach(function (f) {
    if (!knownDeviceId && f.state.deviceId) knownDeviceId = f.state.deviceId;
  });
  // first start: device ID from config.json (--my build), so no new device slot is used
  if (!knownDeviceId) knownDeviceId = (config.session && config.session.deviceId) || '';
  var state = found.length ? found[0].state : {};
  if (!state.deviceId) state.deviceId = knownDeviceId;
  saveDevice();
  return state;
}
function writeFile(p, text, mode) {
  try { fs.mkdirSync(path.dirname(p)); } catch (e) {}
  var tmp = p + '.tmp';
  try {   // a new file renamed over the old one: a power cut cannot leave half a file
    fs.writeFileSync(tmp, text, { mode: mode });
    fs.renameSync(tmp, p);
  } catch (e) {
    try { fs.unlinkSync(tmp); } catch (e2) {}
    fs.writeFileSync(p, text, { mode: mode });     // no new files allowed here: overwrite the existing one
  }
}
/** Copies of the device ID, and nothing else: other apps may be able to read these places. */
function saveDevice() {
  if (!knownDeviceId) return;
  DEVICE_FILES.forEach(function (p) {
    try { writeFile(p, JSON.stringify({ deviceId: knownDeviceId }), 420); } catch (e) {}   // 0644
  });
}
function saveState(s) {
  if (s.deviceId) knownDeviceId = s.deviceId;
  else s.deviceId = knownDeviceId;                 // never save a state that forgets the device
  saveDevice();
  var text = JSON.stringify(s);
  try { writeFile(STATE_FILE, text, STATE_MODE); try { fs.unlinkSync(STATE_TMP); } catch (e) {} return; } catch (e) {}
  try { writeFile(STATE_TMP, text, 384); log('warning: state can only be saved to /tmp'); } catch (e) { log('state cannot be saved'); }
}

// --- Versions: the core.cjs of the .ipk, or of a newer version downloaded from GitHub (update.js) ---
var BUNDLED = '';
try { BUNDLED = require('./package.json').version || ''; } catch (e) {}
var updater = createUpdater({ dir: path.join(__dirname, 'update'), bundled: BUNDLED, log: log, source: config.updateFrom || '' });
var running = '';        // downloaded version in use; '' = the one in the .ipk

function updateRoutes(req, res, p) {
  function send(code, obj) {
    res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
    res.end(JSON.stringify(obj));
    return true;
  }
  var current = running || BUNDLED;
  if (req.method === 'GET' && p.indexOf('/app/') === 0) { updater.serve(res, p); return true; }
  if (req.method === 'GET' && p === '/api/update')
    return updater.check(current).then(function (r) { return send(200, r); }, function (e) { return send(200, { error: e.message, current: current }); });
  if (req.method === 'GET' && p === '/api/update/notes')
    return updater.notes().then(function (r) { return send(200, r); }, function (e) { return send(500, { error: e.message }); });
  if (req.method === 'POST' && p === '/api/update/install')
    return updater.install(current).then(function (v) { return send(200, { ok: true, version: v }); },
      function (e) { log('update error: ' + e.message); return send(500, { error: e.message }); });
  if (req.method === 'POST' && p === '/api/update/ok') {
    try { updater.confirm(); } catch (e) { log('update state cannot be saved'); }
    return send(200, { ok: true });
  }
  return false;
}

var proxy = null;
var sockets = [];
var listening = false;
var waiting = null;   // callbacks while the server is starting (listen() must not be called twice)
function started(err) {
  var cbs = waiting || [];
  waiting = null;
  if (!err) listening = true;
  cbs.forEach(function (cb) { cb(err); });
}
function loadCore() {
  if (running) {
    var file = updater.corePath(running);
    delete require.cache[file];         // the same version may have been downloaded again
    try { return require(file); }
    catch (e) { updater.rollback(e.message); running = ''; }
  }
  return require('./core.cjs');
}
function makeProxy() {
  var p = loadCore().createProxy({
    profile: config.profile || 'android',
    loadState: loadState,
    saveState: saveState,
    extraCAs: config.extraCAs || [],
    logoDir: path.join(__dirname, 'logos'),   // apart from the sign-in
    log: log,
    extraRoutes: updateRoutes,
  });
  p.server.on('connection', function (s) {
    sockets.push(s);
    s.on('close', function () { sockets = sockets.filter(function (x) { return x !== s; }); });
  });
  p.server.on('error', function (e) {
    if (p === proxy) started(e.code === 'EADDRINUSE' ? null : e); // in use: already running
  });
  return p;
}
function ensureServer(cb) {
  if (listening) return cb(null);
  if (waiting) { waiting.push(cb); return; }
  waiting = [cb];
  if (!proxy) proxy = makeProxy();
  proxy.server.listen(PORT, '127.0.0.1', function () { log('szerver fut: ' + PORT + ' (' + (running || BUNDLED) + ')'); started(null); });
}
/** Runs the given version ('' = the .ipk's) from now on; a server of another version is closed first. */
function useVersion(v, cb) {
  if (v === running || waiting) return ensureServer(cb);
  var old = proxy;
  running = v; proxy = null; listening = false;
  if (!old) return ensureServer(cb);
  old.teardown();
  old.server.close(function () { ensureServer(cb); });
  sockets.forEach(function (s) { s.destroy(); });
}

var keepAlive = null;
var subscribers = 0;

service.register('start', function (msg) {
  var q = msg.payload || {};
  if (msg.isSubscription) subscribers++;
  function respond(err) {
    if (err) return msg.respond({ returnValue: false, errorText: err.message });
    if (!keepAlive) {
      service.activityManager.create('keepAlive', function (activity) { keepAlive = activity; });
    }
    msg.respond({ returnValue: true, port: PORT, app: running, subscribed: !!msg.isSubscription });
  }
  if (q.failed) {                       // boot.js could not load the downloaded page: it goes on with the .ipk's
    if (q.failed === running) updater.rollback('page not loaded');
    useVersion('', respond);
  } else if (q.boot) useVersion(updater.boot(), respond);
  else ensureServer(respond);
}, function cancel() {
  // boot.js and app.js both subscribe; a reload may start the new page before the old one is cancelled
  subscribers = Math.max(0, subscribers - 1);
  if (subscribers) return;
  // the app was closed: tear down the DRM session, the service may stop
  if (proxy) proxy.teardown();
  if (keepAlive) {
    service.activityManager.complete(keepAlive, function () {});
    keepAlive = null;
  }
});

service.register('ping', function (msg) { msg.respond({ returnValue: true, listening: listening }); });
