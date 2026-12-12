// Service worker: lets the app open and run reviews offline. The server serves this file at the app's root
// (as /sw.js, or /kana/sw.js under --base) with VERSION stamped in, so every deploy changes the file and
// browsers install the new worker straight away. Everything it caches is for the app's own files; calls
// to api/ are never touched, so sync and look-ups fail the usual way when offline (js/sync.js handles it).
'use strict';
const VERSION = 'dev';
const CACHE = 'kana-dojo-' + VERSION;
const scope = self.registration.scope; // ends with "/", includes any --base path
const url = (p) => new URL(p, scope).href;

// Install: fetch the page and keep it and every script and stylesheet it names (they carry ?v=VERSION), so
// the app opens offline straight away. Stroke data (data/strokes-n*.js) is added as it's used.
self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    const res = await fetch(url('./'), { cache: 'reload' });
    if (!res.ok) throw new Error('index ' + res.status);
    const html = await res.clone().text();
    const files = [...html.matchAll(/(?:src|href)="([^"]+)"/g)].map((m) => new URL(m[1], scope).href)
      .filter((u) => u.startsWith(scope) && !u.startsWith(url('api/')));
    await cache.put(url('./'), res);
    await Promise.all([...new Set([...files, url('manifest.webmanifest')])].map(async (u) => {
      const r = await fetch(u, { cache: 'reload' });
      if (r.ok) await cache.put(u, r);
    }));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith('kana-dojo-') && k !== CACHE) await caches.delete(k);
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const u = new URL(req.url);
  if (!req.url.startsWith(scope) || u.href.startsWith(url('api/'))) return; // the network, as usual
  event.respondWith(req.mode === 'navigate' ? page(req) : asset(req));
});

// The page: the network when it answers (so a deploy shows up), the saved copy when it doesn't.
async function page(req) {
  const cache = await caches.open(CACHE);
  try {
    const res = await fetch(req);
    if (res.ok && new URL(req.url).pathname === new URL(scope).pathname) cache.put(url('./'), res.clone());
    return res;
  } catch (e) {
    return (await cache.match(url('./'))) || Response.error();
  }
}

// Files: the saved copy first (their ?v= changes with each version), else the network, which is then saved.
async function asset(req) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok) cache.put(req, res.clone());
  return res;
}
