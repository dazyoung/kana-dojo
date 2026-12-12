// Kana Dojo's service worker: keeps the app on the device so it opens and runs reviews offline.
//
// The server sends this file with one line put in front of it (server/offline.js):
//   const BUILD = { version, id, files, onUse };
// version  the app version stamped into the page (server/version.js);
// id       a code for that version and the exact files, so a new deploy is a new worker;
// files    every file the server serves for the app, kept when the worker installs ('' is the page);
// onUse    big files (stroke data) kept once the app first loads them, each with a code for its contents.
//
// A new version installs in the background, takes over straight away, and the page reloads itself into it
// at the next quiet moment (js/offline.js). Nothing under api/ is ever kept: the server's API always goes
// to the network, and the app copes when it can't be reached.
'use strict';
/* global BUILD */

const SCOPE = new URL('./', self.location).pathname; // '/' or '/lango/'
// Caches are shared by everything on this origin, so their names carry the scope: the app at / and at
// /lango/ never clear each other's.
const PREFIX = `kana-dojo:${SCOPE}:`;
const APP = `${PREFIX}app:${BUILD.id}`; // this version's files, filled once at install and never changed
const DATA = `${PREFIX}data`; // big files kept as they're used; outlives versions while unchanged
const LEGACY = 'kana-dojo-'; // the first offline version's caches (kana-dojo-<version>), cleared on activate
const FILES = new Set(BUILD.files);
const PAGE_WAIT = 4000; // how long to wait for the network before opening the kept page

const abs = (rel) => new URL(rel || './', self.location).href;
const dataKey = (rel) => abs(`${rel}?h=${BUILD.onUse[rel]}`);
const ANY = { ignoreSearch: true, ignoreVary: true };

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const cache = await caches.open(APP);
    // Straight from the server (not the browser's HTTP cache); if any file fails, the install fails and
    // the browser tries again later, keeping the version it has.
    await cache.addAll(BUILD.files.map((f) => new Request(abs(f), { cache: 'reload' })));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const name of await caches.keys()) {
      if (name.startsWith(PREFIX) ? name !== APP && name !== DATA : name.startsWith(LEGACY)) await caches.delete(name);
    }
    const data = await caches.open(DATA);
    const keep = new Set(Object.keys(BUILD.onUse).map(dataKey));
    for (const req of await data.keys()) if (!keep.has(req.url)) await data.delete(req);
    await self.clients.claim();
  })());
});

// The page asks which version this worker is, to know whether to reload into it.
self.addEventListener('message', (e) => {
  if (e.data === 'version' && e.ports[0]) e.ports[0].postMessage({ version: BUILD.version, id: BUILD.id });
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || !url.pathname.startsWith(SCOPE)) return;
  const rel = url.pathname.slice(SCOPE.length);
  if (rel === 'api' || rel.startsWith('api/')) return; // the server's API: never kept, never answered from here
  if (rel === '' || rel === 'index.html') return e.respondWith(page(req));
  if (Object.prototype.hasOwnProperty.call(BUILD.onUse, rel)) return e.respondWith(onUse(e, req, url, rel));
  if (FILES.has(rel)) return e.respondWith(appFile(req, url));
  // Anything else goes to the network as if there were no worker.
});

// A page loaded by a different version asks for its files with ?v=<its version>.
const otherVersion = (url) => url.searchParams.has('v') && url.searchParams.get('v') !== BUILD.version;

// The page: from the network when it answers in time, so an update shows on the next launch; otherwise the
// kept one, which matches the kept files. The network's copy isn't kept: this version's files stay together.
function page(req) {
  const kept = () => caches.open(APP).then((c) => c.match(abs('./'), ANY));
  return new Promise((resolve, reject) => {
    let settled = false;
    const done = (r) => { if (!settled) { settled = true; clearTimeout(timer); resolve(r); } };
    const timer = setTimeout(() => kept().then((r) => { if (r) done(r); }), PAGE_WAIT);
    fetch(req).then(
      async (r) => done(r.ok || r.type === 'opaqueredirect' ? r : (await kept()) || r),
      async (err) => { const r = await kept(); if (r) done(r); else if (!settled) { settled = true; clearTimeout(timer); reject(err); } },
    );
  });
}

// The app's own files: this version's from the cache. Files for a page of another version (a newer page
// that arrived before this worker updated) come from the network, or the kept copy when offline.
async function appFile(req, url) {
  const cache = await caches.open(APP);
  if (!otherVersion(url)) return (await cache.match(req, ANY)) || fetch(req);
  try {
    return await fetch(req);
  } catch (err) {
    const r = await cache.match(req, ANY);
    if (r) return r;
    throw err;
  }
}

// Big files (a JLPT level's stroke data): kept the first time they're loaded, under a code for their
// contents, so they last across versions until they change.
async function onUse(e, req, url, rel) {
  const cache = await caches.open(DATA);
  if (!otherVersion(url)) {
    const r = await cache.match(dataKey(rel), { ignoreVary: true });
    if (r) return r;
  }
  try {
    const r = await fetch(req);
    if (r.ok && !otherVersion(url)) e.waitUntil(cache.put(dataKey(rel), r.clone()));
    return r;
  } catch (err) {
    const r = await cache.match(req, ANY); // any kept copy beats none
    if (r) return r;
    throw err;
  }
}
