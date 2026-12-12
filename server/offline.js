// Using the app offline: the service worker the server sends at sw.js (the file sw.js with a line in front
// saying which version this is and what to keep on the device).
//
// What to keep is worked out from the files the server serves (server.js: PUBLIC_FILES and PUBLIC_DIRS), so
// a new script, stylesheet or data file is kept offline without anyone listing it here. Files matching ON_USE
// are big and only needed for some decks: they're kept once the app first loads them.
'use strict';
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const ON_USE = [/^data\/strokes-n\d+\.js$/];
const NAME = /^[\w.-]+$/; // the names publicPath serves from a folder

const hashes = new Map(); // file -> { stamp, hash }, so unchanged files aren't read again
function contentHash(file, st) {
  const stamp = `${st.size}-${st.mtimeMs}`;
  const hit = hashes.get(file);
  if (hit && hit.stamp === stamp) return hit.hash;
  const hash = crypto.createHash('sha1').update(fs.readFileSync(file)).digest('base64url').slice(0, 12);
  hashes.set(file, { stamp, hash });
  return hash;
}

// root: the app's folder; files: served paths like '/index.html'; dirs: served folders like '/js/';
// page(): the page as served (index.html with the version stamped in); version(): the app version.
function offline({ root, files, dirs, page, version }) {
  const WORKER = path.join(root, 'sw.js');

  // [{ rel: 'js/app.js', file: '/…/js/app.js', st }], sorted: every file the server serves but the page and the worker.
  function served() {
    const out = [];
    const add = (rel, file) => {
      let st;
      try { st = fs.statSync(file); } catch (e) { return; }
      if (st.isFile()) out.push({ rel, file, st });
    };
    for (const f of files) {
      const file = path.join(root, f);
      if (file !== WORKER && f !== '/index.html') add(f.slice(1), file);
    }
    for (const d of dirs) {
      let names = [];
      try { names = fs.readdirSync(path.join(root, d)); } catch (e) { /* no such folder */ }
      for (const name of names) if (NAME.test(name) && !name.startsWith('.')) add(d.slice(1) + name, path.join(root, d, name));
    }
    return out.sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0));
  }

  // { version, id, files, onUse } for the worker.
  function build() {
    const v = version();
    const html = page();
    const precache = [''];
    const onUse = {};
    const id = crypto.createHash('sha1').update(`${v}\n${html}\n${fs.readFileSync(WORKER, 'utf8')}\n`);
    for (const { rel, file, st } of served()) {
      const hash = contentHash(file, st);
      id.update(`${rel} ${hash}\n`);
      if (ON_USE.some((re) => re.test(rel))) onUse[rel] = hash;
      else precache.push(rel);
    }
    return { version: v, id: id.digest('base64url').slice(0, 16), files: precache, onUse };
  }

  const script = () => `const BUILD = ${JSON.stringify(build())};\n${fs.readFileSync(WORKER, 'utf8')}`;

  return { WORKER, build, script };
}

module.exports = { offline, ON_USE };
