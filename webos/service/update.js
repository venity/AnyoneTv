'use strict';
// Updates without a new .ipk: downloads the app's own files (pages, scripts, core.cjs) from the newest GitHub release
// into the service's folder. The files of the .ipk are never touched, so there is always a version to fall back to.
// This file, service.js, boot.js, Shaka and appinfo.json are not part of an update: changing them needs a new .ipk and
// a higher SHELL below (scripts/make-update.mjs copies it into update.json).
// Node 8 compatible (webOS 5).
var http = require('http');
var https = require('https');
var crypto = require('crypto');
var fs = require('fs');
var path = require('path');
var zlib = require('zlib');
var URL = require('url').URL;

var SHELL = 1;
var RELEASES = 'https://github.com/venity/AnyoneTv/releases/latest/download/';
var NOTES = 'https://api.github.com/repos/venity/AnyoneTv/releases/tags/';
var CHECK_MS = 24 * 3600 * 1000;
var MAX_BYTES = 20 * 1024 * 1024;
var MAX_TRIES = 2;            // starts without a sign of life before going back to the version before
var TYPES = { html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8',
  png: 'image/png', jpg: 'image/jpeg', svg: 'image/svg+xml', json: 'application/json' };

function verNum(v) { return String(v || '').split('.').reduce(function (a, n) { return a * 1000 + (parseInt(n, 10) || 0); }, 0); }

/** GET that follows redirects (GitHub release files redirect to their storage host); https only, except from a PC (local). */
function download(url, left, local) {
  return new Promise(function (ok, fail) {
    var u = new URL(url);
    if (u.protocol !== 'https:' && !(local && u.protocol === 'http:')) return fail(new Error('https only'));
    var req = (u.protocol === 'http:' ? http : https).get({ hostname: u.hostname, port: u.port || undefined, path: u.pathname + u.search, headers: { 'User-Agent': 'AnyoneTV' } }, function (res) {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        if (!(left > 0)) return fail(new Error('Too many redirects'));
        return ok(download(new URL(res.headers.location, url).toString(), left - 1));
      }
      if (res.statusCode !== 200) { res.resume(); return fail(new Error('Letöltés: HTTP ' + res.statusCode)); }
      var parts = [], size = 0;
      res.on('data', function (c) { size += c.length; if (size > MAX_BYTES) { req.destroy(); fail(new Error('Update too large')); } else parts.push(c); });
      res.on('aborted', function () { fail(new Error('Download interrupted')); });
      res.on('error', fail);
      res.on('end', function () { ok(Buffer.concat(parts)); });
    });
    req.setTimeout(20000, function () { req.abort(); fail(new Error('Letöltés: nincs válasz')); });
    req.on('error', fail);
  });
}

function removeDir(dir) {
  try {
    fs.readdirSync(dir).forEach(function (f) {
      var p = path.join(dir, f);
      if (fs.lstatSync(p).isDirectory()) removeDir(p); else fs.unlinkSync(p);
    });
    fs.rmdirSync(dir);
  } catch (e) {}
}
function makeDirs(dir) {
  if (fs.existsSync(dir)) return;
  makeDirs(path.dirname(dir));
  fs.mkdirSync(dir);
}

/** o: { dir: folder for the updates, bundled: version of the .ipk, log, source: address of a PC to update from instead
 *  of GitHub (--my --local-update test build only), fetch (tests only) } */
module.exports = function createUpdater(o) {
  var get = o.fetch || function (name) { return o.source ? download(o.source + name, 0, true) : download(RELEASES + name, 5); };
  var STATE = path.join(o.dir, 'state.json');
  var CHECK = path.join(o.dir, 'release.json');
  var state = { active: '', prev: '', tries: 0, ok: false };
  try { Object.assign(state, JSON.parse(fs.readFileSync(STATE, 'utf8'))); } catch (e) {}
  var release = null, busy = null;

  function save() {
    var tmp = STATE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(state));
    fs.renameSync(tmp, STATE);
  }
  function versionDir(v) { return path.join(o.dir, v); }
  function usable(v) {
    return /^\d+\.\d+\.\d+$/.test(v) && verNum(v) > verNum(o.bundled) && fs.existsSync(path.join(versionDir(v), 'service', 'core.cjs'));
  }
  function active() { return usable(state.active) ? state.active : ''; }
  function rollback(why) {
    o.log('update ' + state.active + ' dropped: ' + why);
    var bad = state.active;
    state = { active: usable(state.prev) && state.prev !== bad ? state.prev : '', prev: '', tries: 0, ok: true };
    try { save(); } catch (e) { o.log('update state cannot be saved'); }
    if (bad) removeDir(versionDir(bad));
  }
  /** The version to start now ('' = the one in the .ipk). An update that has never shown its first screen gets MAX_TRIES starts. */
  function boot() {
    if (!active()) return '';
    if (!state.ok) {
      if (state.tries >= MAX_TRIES) rollback('did not start');
      else { state.tries++; try { save(); } catch (e) {} }
    }
    return active();
  }
  /** The app has shown its first screen. */
  function confirm() {
    if (!active() || state.ok) return;
    state.ok = true; state.tries = 0;
    save();
    o.log('update ' + state.active + ' works');
  }

  function readRelease(buf) {
    var j = JSON.parse(buf.toString('utf8'));
    if (!/^\d+\.\d+\.\d+$/.test(j.version) || !/^[\w.-]+$/.test(j.file) || !/^[0-9a-f]{64}$/.test(j.sha256) || !(j.shell > 0)) throw new Error('Invalid update.json');
    return { version: j.version, file: j.file, sha256: j.sha256, shell: j.shell };
  }
  /** Newest release. GitHub is asked once a day; the answer is kept in a file, because the service stops with the app. */
  function latest(fresh) {
    if (!release) { try { release = JSON.parse(fs.readFileSync(CHECK, 'utf8')); } catch (e) {} }
    var age = release && release.info ? Date.now() - release.at : -1;
    if (!fresh && !o.source && age >= 0 && age < CHECK_MS) return Promise.resolve(release.info);
    return get('update.json').then(function (buf) {
      release = { at: Date.now(), info: readRelease(buf) };
      try { makeDirs(o.dir); fs.writeFileSync(CHECK, JSON.stringify(release)); } catch (e) {}
      return release.info;
    });
  }
  function check(running) {
    return latest(false).then(function (r) { return { version: r.version, current: running, needIpk: r.shell > SHELL }; });
  }

  /** The release's description on GitHub (Markdown), as written there. */
  function notes() {
    return latest(false).then(function (r) {
      return (o.fetch || o.source ? get('notes.json') : download(NOTES + r.version, 5)).then(function (buf) {
        return { version: r.version, text: String(JSON.parse(buf.toString('utf8')).body || '').slice(0, 20000) };
      });
    });
  }

  function unpack(buf, r) {
    if (crypto.createHash('sha256').update(buf).digest('hex') !== r.sha256) throw new Error('A letöltött fájl hibás');
    var pack = JSON.parse(zlib.gunzipSync(buf, { maxOutputLength: MAX_BYTES }).toString('utf8'));
    var names = Object.keys(pack.files || {});
    if (pack.version !== r.version || names.indexOf('app/index.html') < 0 || names.indexOf('service/core.cjs') < 0) throw new Error('A letöltött fájl hibás');
    names.forEach(function (n) {
      if (!/^(app|service)(\/[\w-][\w.-]*)+$/.test(n)) throw new Error('A letöltött fájl hibás');
    });
    var tmp = path.join(o.dir, 'new'), dir = versionDir(r.version);
    removeDir(tmp);
    try {
      names.forEach(function (n) {
        var p = path.join(tmp, n);
        makeDirs(path.dirname(p));
        fs.writeFileSync(p, Buffer.from(pack.files[n], 'base64'));
      });
      removeDir(dir);
      fs.renameSync(tmp, dir);
    } catch (e) {
      removeDir(tmp);
      o.log('update cannot be saved: ' + e.message);
      throw new Error('A TV nem engedi elmenteni a frissítést');
    }
  }
  function install(running) {
    if (busy) return busy;
    busy = latest(true).then(function (r) {
      if (r.shell > SHELL) throw new Error('Ehhez a verzióhoz új .ipk kell');
      if (verNum(r.version) <= verNum(running)) throw new Error('Nincs újabb verzió');
      return get(r.file).then(function (buf) {
        unpack(buf, r);
        var before = active(), old = state;
        state = { active: r.version, prev: before, tries: 0, ok: false };
        try { save(); } catch (e) { state = old; removeDir(versionDir(r.version)); throw new Error('A TV nem engedi elmenteni a frissítést'); }
        fs.readdirSync(o.dir).forEach(function (f) { if (/^\d+\.\d+\.\d+$/.test(f) && f !== r.version && f !== before) removeDir(versionDir(f)); });
        o.log('update ' + r.version + ' saved');
        return r.version;
      });
    });
    var clear = function () { busy = null; };
    busy.then(clear, clear);
    return busy;
  }

  /** GET /app/<version>/<file> */
  function serve(res, p) {
    var m = /^\/app\/(\d+\.\d+\.\d+)((?:\/[\w-][\w.-]*)+)$/.exec(p);
    var file = m && usable(m[1]) ? path.join(versionDir(m[1]), 'app', m[2]) : '';
    var data = null;
    try { if (file) data = fs.readFileSync(file); } catch (e) {}
    res.writeHead(data ? 200 : 404, { 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store',
      'Content-Type': (data && TYPES[p.split('.').pop()]) || 'text/plain' });
    res.end(data || '');
  }

  return { boot: boot, confirm: confirm, rollback: rollback, check: check, notes: notes, install: install, serve: serve,
    corePath: function (v) { return path.join(versionDir(v), 'service', 'core.cjs'); } };
};
module.exports.SHELL = SHELL;
