// Using the app offline and installing it: what the server sends (the worker with its list of files, the
// manifest, the icons, the page's tags), and what the worker does with requests (sw.js, run here against a
// pretend cache and network).
//
//   npm test
'use strict';
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { offline } = require('../offline');

const ROOT = path.resolve(__dirname, '..', '..');
const SERVED_DIRS = ['/css/', '/js/', '/data/', '/icons/'];

// ---------------------------------------------------------------------------
// The list of files, worked out from what's served
// ---------------------------------------------------------------------------
function tempApp() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kana-offline-'));
  const put = (rel, body) => {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), body);
  };
  put('index.html', '<html></html>');
  put('icon.png', 'png');
  put('sw.js', fs.readFileSync(path.join(ROOT, 'sw.js')));
  put('manifest.webmanifest', '{}');
  put('css/style.css', 'body{}');
  put('js/app.js', 'app');
  put('js/.hidden.js', 'not served');
  put('js/notes~', 'not served');
  put('data/kana.js', 'kana');
  put('data/strokes-n5.js', 'strokes 5');
  put('data/strokes-n1.js', 'strokes 1');
  put('icons/icon-192.png', 'png');
  put('server/server.js', 'not served');
  return { root, put };
}
const make = (root, v = '1.0.0') => offline({
  root, files: new Set(['/index.html', '/icon.png', '/manifest.webmanifest', '/sw.js']), dirs: SERVED_DIRS,
  page: () => fs.readFileSync(path.join(root, 'index.html'), 'utf8').replace('</html>', `<meta content="${v}"></html>`),
  version: () => v,
});

describe('offline: what the worker keeps', () => {
  it('lists every file the server serves, the page as "", big stroke files as kept on use', () => {
    const { root } = tempApp();
    const b = make(root).build();
    assert.equal(b.version, '1.0.0');
    assert.deepEqual(b.files, ['', 'css/style.css', 'data/kana.js', 'icon.png', 'icons/icon-192.png', 'js/app.js', 'manifest.webmanifest']);
    assert.deepEqual(Object.keys(b.onUse).sort(), ['data/strokes-n1.js', 'data/strokes-n5.js']);
    assert.match(b.onUse['data/strokes-n1.js'], /^[\w-]{12}$/);
  });

  it('picks up a new file without anyone listing it', () => {
    const { root, put } = tempApp();
    const o = make(root);
    const before1 = o.build();
    put('js/words.js', 'words');
    put('css/more.css', 'more');
    const after1 = o.build();
    assert.ok(after1.files.includes('js/words.js') && after1.files.includes('css/more.css'));
    assert.notEqual(after1.id, before1.id);
  });

  it('is the same worker for the same files and version, and a new one when either changes', () => {
    const { root, put } = tempApp();
    const a = make(root).script();
    assert.equal(make(root).script(), a, 'two servers with the same files send the same worker');
    assert.notEqual(make(root, '1.0.1').script(), a, 'a new version is a new worker');
    put('js/app.js', 'app, changed');
    assert.notEqual(make(root).build().id, JSON.parse(a.split('\n')[0].slice('const BUILD = '.length, -1)).id);
    const s = make(root).build();
    put('data/strokes-n1.js', 'strokes 1, changed');
    const t = make(root).build();
    assert.notEqual(t.onUse['data/strokes-n1.js'], s.onUse['data/strokes-n1.js']);
    assert.equal(t.onUse['data/strokes-n5.js'], s.onUse['data/strokes-n5.js']);
  });

  it('starts with the BUILD line, then sw.js', () => {
    const { root } = tempApp();
    const lines = make(root).script().split('\n');
    assert.match(lines[0], /^const BUILD = \{.*\};$/);
    assert.equal(lines.slice(1).join('\n'), fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8'));
  });
});

// ---------------------------------------------------------------------------
// The worker (sw.js) against a pretend cache and network
// ---------------------------------------------------------------------------
const ORIGIN = 'https://kana.example';

function fakeCaches() {
  const store = new Map(); // name -> Map(url -> Response)
  const key = (r) => (typeof r === 'string' ? r : r.url);
  const same = (a, b, ignoreSearch) => {
    if (!ignoreSearch) return a === b;
    const x = new URL(a), y = new URL(b);
    return x.origin === y.origin && x.pathname === y.pathname;
  };
  const cache = (m) => ({
    async match(r, opts = {}) {
      for (const [k, res] of m) if (same(k, key(r), opts.ignoreSearch)) return res.clone();
      return undefined;
    },
    async put(r, res) { m.set(key(r), res); },
    async addAll(reqs) {
      const got = [];
      for (const r of reqs) {
        const res = await globalFetch(r);
        if (!res.ok) throw new TypeError(`${r.url}: ${res.status}`);
        got.push([r.url, res]);
      }
      for (const [k, res] of got) m.set(k, res);
    },
    async keys() { return [...m.keys()].map((u) => new Request(u)); },
    async delete(r) { return m.delete(key(r)); },
  });
  let globalFetch;
  return {
    store,
    setFetch(f) { globalFetch = f; },
    api: {
      async open(name) { if (!store.has(name)) store.set(name, new Map()); return cache(store.get(name)); },
      async keys() { return [...store.keys()]; },
      async delete(name) { return store.delete(name); },
    },
  };
}

// A network serving `files` ({ '/kana/js/app.js': 'body' }); `online` can be switched off.
function fakeNetwork(files) {
  const n = {
    online: true, files, seen: [],
    async fetch(r) {
      const url = typeof r === 'string' ? r : r.url;
      n.seen.push(url);
      if (!n.online) throw new TypeError('Failed to fetch');
      const p = new URL(url).pathname;
      if (!(p in n.files)) return new Response('Not found', { status: 404 });
      const body = n.files[p];
      return typeof body === 'number' ? new Response('down', { status: body }) : new Response(body, { status: 200 });
    },
  };
  return n;
}

// Loads the worker as the server would send it, at ORIGIN + scope + 'sw.js'.
function worker(build, { scope = '/kana/', caches = fakeCaches(), network }) {
  const listeners = {};
  caches.setFetch(network.fetch);
  const self = {
    location: new URL(`${ORIGIN}${scope}sw.js`),
    addEventListener: (type, f) => { listeners[type] = f; },
    skipWaiting: async () => {},
    clients: { claim: async () => {} },
  };
  const ctx = vm.createContext({ self, caches: caches.api, fetch: network.fetch, Request, Response, URL, setTimeout, clearTimeout, console });
  vm.runInContext(`const BUILD = ${JSON.stringify(build)};\n${fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8')}`, ctx);
  const life = async (type) => {
    let p;
    listeners[type]({ waitUntil: (x) => { p = x; } });
    await p;
  };
  return {
    caches,
    install: () => life('install'),
    activate: () => life('activate'),
    // Returns the response, or null when the worker leaves the request to the network.
    async fetch(url, { method = 'GET', mode = 'no-cors' } = {}) {
      let answer = null;
      const waits = [];
      listeners.fetch({
        request: { url: new URL(url, `${ORIGIN}${scope}`).href, method, mode },
        respondWith: (p) => { answer = p; },
        waitUntil: (p) => waits.push(p),
      });
      if (!answer) return null;
      const res = await answer;
      await Promise.all(waits);
      return res;
    },
    version() {
      return new Promise((resolve) => listeners.message({ data: 'version', ports: [{ postMessage: resolve }] }));
    },
  };
}

const BUILD1 = { version: '1.0.0', id: 'build-one', files: ['', 'js/app.js', 'css/style.css', 'icon.png'], onUse: { 'data/strokes-n1.js': 'h1', 'data/strokes-n5.js': 'h5' } };
const SITE1 = {
  '/kana/': 'page 1', '/kana/js/app.js': 'app 1', '/kana/css/style.css': 'css 1', '/kana/icon.png': 'png',
  '/kana/data/strokes-n1.js': 'n1 strokes', '/kana/data/strokes-n5.js': 'n5 strokes', '/kana/api/health': '{"ok":true}',
};

describe('offline: the worker', () => {
  let w, network;
  before(async () => {
    network = fakeNetwork({ ...SITE1 });
    w = worker(BUILD1, { network });
    await w.install();
    await w.activate();
  });

  it('keeps every listed file when it installs, fetched past the browser cache', async () => {
    const app = w.caches.store.get('kana-dojo:/kana/:app:build-one');
    assert.deepEqual([...app.keys()].sort(), [`${ORIGIN}/kana/`, `${ORIGIN}/kana/css/style.css`, `${ORIGIN}/kana/icon.png`, `${ORIGIN}/kana/js/app.js`]);
  });

  it('never answers the API: it goes to the network as if there were no worker', async () => {
    for (const url of ['api/health', 'api/sync', 'api/lookup?q=%E3%81%8B', 'api']) {
      assert.equal(await w.fetch(url), null, url);
      assert.equal(await w.fetch(url, { method: 'POST' }), null, url);
    }
    assert.equal(await w.fetch(`${ORIGIN}/api/health`), null, 'outside the scope');
    assert.equal(await w.fetch('https://elsewhere.example/kana/js/app.js'), null, 'another site');
    assert.ok(!network.seen.some((u) => u.includes('/api')), 'the worker never fetched the API itself');
    for (const [name, m] of w.caches.store) for (const k of m.keys()) assert.ok(!k.includes('/api'), `${name} holds ${k}`);
  });

  it("serves this version's files from the device, even when the network has changed", async () => {
    network.files['/kana/js/app.js'] = 'app 2';
    assert.equal(await (await w.fetch('js/app.js?v=1.0.0')).text(), 'app 1');
    assert.equal(await (await w.fetch('icon.png')).text(), 'png');
  });

  it("gets a newer page's files from the network, or the kept copy when offline", async () => {
    assert.equal(await (await w.fetch('js/app.js?v=1.0.1')).text(), 'app 2');
    network.online = false;
    try {
      assert.equal(await (await w.fetch('js/app.js?v=1.0.1')).text(), 'app 1');
    } finally { network.online = true; }
    network.files['/kana/js/app.js'] = 'app 1';
  });

  it('opens the page from the network when online, and the kept page offline or when the server fails', async () => {
    network.files['/kana/'] = 'page 2';
    assert.equal(await (await w.fetch('./', { mode: 'navigate' })).text(), 'page 2', 'online: the latest page');
    network.online = false;
    try {
      assert.equal(await (await w.fetch('./', { mode: 'navigate' })).text(), 'page 1');
      assert.equal(await (await w.fetch('index.html', { mode: 'navigate' })).text(), 'page 1');
      assert.equal(await (await w.fetch('./?from=home-screen', { mode: 'navigate' })).text(), 'page 1');
    } finally { network.online = true; }
    network.files['/kana/'] = 503;
    assert.equal(await (await w.fetch('./', { mode: 'navigate' })).text(), 'page 1');
    network.files['/kana/'] = 'page 1';
  });

  it('keeps stroke data the first time it is used, and serves it offline after that', async () => {
    network.online = false;
    try {
      await assert.rejects(w.fetch('data/strokes-n1.js?v=1.0.0'), 'not kept before it is used');
    } finally { network.online = true; }
    assert.equal(await (await w.fetch('data/strokes-n1.js?v=1.0.0')).text(), 'n1 strokes');
    network.online = false;
    try {
      assert.equal(await (await w.fetch('data/strokes-n1.js?v=1.0.0')).text(), 'n1 strokes');
    } finally { network.online = true; }
  });

  it("leaves files it doesn't know to the network", async () => {
    assert.equal(await w.fetch('js/unknown.js'), null);
    assert.equal(await w.fetch('sw.js'), null);
  });

  it('tells the page its version', async () => {
    assert.deepEqual({ ...(await w.version()) }, { version: '1.0.0', id: 'build-one' }); // (made in the worker's realm)
  });

  it('a new version replaces the old files, keeps unchanged stroke data, and leaves the app at another path alone', async () => {
    const caches = w.caches;
    // The app at / on the same site has caches of its own.
    const other = worker({ ...BUILD1, id: 'root-build' }, { scope: '/', caches, network: fakeNetwork({ '/': 'root page', '/js/app.js': 'a', '/css/style.css': 'c', '/icon.png': 'p' }) });
    await other.install();
    await other.activate();
    // A cache left by the first offline version (kana-dojo-<version>, one per site).
    await caches.api.open('kana-dojo-0.9.1+dev.abc1234');
    // n5 is used too, then a deploy changes n1's strokes but not n5's.
    await w.fetch('data/strokes-n5.js?v=1.0.0');
    network.files['/kana/js/app.js'] = 'app 2';
    const w2 = worker({ ...BUILD1, version: '1.0.1', id: 'build-two', onUse: { 'data/strokes-n1.js': 'h1b', 'data/strokes-n5.js': 'h5' } }, { caches, network });
    await w2.install();
    await w2.activate();
    assert.deepEqual([...caches.store.keys()].sort(),
      ['kana-dojo:/:app:root-build', 'kana-dojo:/:data', 'kana-dojo:/kana/:app:build-two', 'kana-dojo:/kana/:data']);
    assert.deepEqual([...caches.store.get('kana-dojo:/kana/:data').keys()], [`${ORIGIN}/kana/data/strokes-n5.js?h=h5`]);
    assert.equal(await (await w2.fetch('js/app.js?v=1.0.1')).text(), 'app 2');
  });

  it('a failed install keeps the version already there', async () => {
    const caches = fakeCaches();
    const n = fakeNetwork({ ...SITE1 });
    const a = worker(BUILD1, { caches, network: n });
    await a.install();
    await a.activate();
    delete n.files['/kana/css/style.css'];
    const b = worker({ ...BUILD1, version: '1.0.1', id: 'build-two' }, { caches, network: n });
    await assert.rejects(b.install());
    assert.ok(caches.store.has('kana-dojo:/kana/:app:build-one'));
    assert.equal(caches.store.get('kana-dojo:/kana/:app:build-two').size, 0, 'nothing half-kept');
  });
});

// ---------------------------------------------------------------------------
// What the server sends
// ---------------------------------------------------------------------------
async function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
    s.on('error', reject);
  });
}

// Starts server/server.js with a throwaway database; resolves with { url, stop }.
async function startServer({ version, base = '' }) {
  const port = await freePort();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kana-offline-server-'));
  const args = [path.join(ROOT, 'server', 'server.js'), '--port', String(port), '--host', '127.0.0.1',
    '--store', 'sqlite', '--db', path.join(dir, 'test.db'), ...(base ? ['--base', base] : [])];
  const child = spawn(process.execPath, args, { env: { ...process.env, APP_VERSION: version, KANA_BASE: '' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`server didn't start:\n${out}`)), 15000);
    const look = (d) => { out += d; if (out.includes(' on http://localhost:')) { clearTimeout(t); resolve(); } };
    child.stdout.on('data', look);
    child.stderr.on('data', (d) => { out += d; });
    child.on('exit', (code) => { clearTimeout(t); reject(new Error(`server exited (${code}):\n${out}`)); });
  });
  return {
    url: `http://127.0.0.1:${port}${base}/`,
    stop: () => new Promise((resolve) => { child.removeAllListeners('exit'); child.on('exit', resolve); child.kill('SIGTERM'); }),
  };
}
const buildOf = (js) => JSON.parse(js.split('\n')[0].slice('const BUILD = '.length, -1));
const pngSize = (buf) => [buf.readUInt32BE(16), buf.readUInt32BE(20)];

for (const base of ['', '/kana']) {
  describe(`offline: the server${base ? ` under --base ${base}` : ''}`, () => {
    let s;
    before(async () => { s = await startServer({ version: '9.9.9-test.1', base }); });
    after(() => s && s.stop());

    it('sends the worker, never stored, with this version and every served file', async () => {
      const r = await fetch(s.url + 'sw.js');
      assert.equal(r.status, 200);
      assert.equal(r.headers.get('content-type'), 'text/javascript; charset=utf-8');
      assert.equal(r.headers.get('cache-control'), 'no-store');
      const js = await r.text();
      const b = buildOf(js);
      assert.equal(b.version, '9.9.9-test.1');
      assert.ok(b.files.includes(''), 'the page');
      for (const f of ['index.html', 'sw.js']) assert.ok(!b.files.includes(f), f);
      assert.ok(!b.files.some((f) => f.startsWith('api')), 'nothing from the API');
      // Every file in the served folders is kept: at install, or (stroke data) on first use.
      for (const d of SERVED_DIRS) {
        for (const name of fs.readdirSync(path.join(ROOT, d))) {
          if (name.startsWith('.')) continue;
          const rel = d.slice(1) + name;
          if (/^data\/strokes-n\d\.js$/.test(rel)) assert.ok(rel in b.onUse && !b.files.includes(rel), `${rel}: kept on use`);
          else assert.ok(b.files.includes(rel), `${rel}: kept at install`);
        }
      }
      for (const f of ['icon.png', 'manifest.webmanifest', 'js/offline.js', 'js/app.js', 'css/style.css', 'icons/apple-touch-icon.png']) {
        assert.ok(b.files.includes(f), f);
      }
      assert.equal(await (await fetch(s.url + 'sw.js')).text(), js, 'the same worker each time');
    });

    it('serves every file the worker keeps', async () => {
      const b = buildOf(await (await fetch(s.url + 'sw.js')).text());
      for (const f of [...b.files, ...Object.keys(b.onUse)]) {
        const r = await fetch(s.url + f, { method: 'HEAD' });
        assert.equal(r.status, 200, f || '(the page)');
        assert.equal(r.headers.get('cache-control'), 'no-cache', f);
      }
    });

    it('sends a manifest whose addresses work under any base path', async () => {
      const r = await fetch(s.url + 'manifest.webmanifest');
      assert.equal(r.status, 200);
      assert.equal(r.headers.get('content-type'), 'application/manifest+json');
      const m = await r.json();
      assert.equal(m.name, 'Kana Dojo');
      assert.equal(m.display, 'standalone');
      for (const k of ['id', 'start_url', 'scope']) assert.equal(m[k], './', k);
      const sizes = new Set();
      for (const icon of m.icons) {
        assert.ok(!icon.src.startsWith('/'), `${icon.src} is relative`);
        const ir = await fetch(new URL(icon.src, s.url + 'manifest.webmanifest'));
        assert.equal(ir.status, 200, icon.src);
        assert.equal(ir.headers.get('content-type'), 'image/png');
        const [w, h] = pngSize(Buffer.from(await ir.arrayBuffer()));
        assert.equal(`${w}x${h}`, icon.sizes, icon.src);
        sizes.add(icon.sizes);
      }
      assert.ok(sizes.has('192x192') && sizes.has('512x512'));
      assert.ok(m.icons.some((i) => i.purpose === 'maskable'));
    });

    it('links the manifest, the iOS icon and the worker from the page', async () => {
      const html = await (await fetch(s.url)).text();
      assert.match(html, /<link rel="manifest" href="manifest\.webmanifest">/);
      assert.match(html, /<meta name="apple-mobile-web-app-capable" content="yes">/);
      assert.match(html, /<meta name="apple-mobile-web-app-title" content="Kana Dojo">/);
      assert.match(html, /<script src="js\/offline\.js\?v=9\.9\.9-test\.1"><\/script>/);
      const touch = /<link rel="apple-touch-icon" href="([^"]+)">/.exec(html);
      assert.ok(touch);
      const r = await fetch(s.url + touch[1]);
      assert.equal(r.status, 200);
      assert.deepEqual(pngSize(Buffer.from(await r.arrayBuffer())), [180, 180]);
    });

    it('still never stores the API', async () => {
      const r = await fetch(s.url + 'api/health');
      assert.equal(r.status, 200);
      assert.equal(r.headers.get('cache-control'), 'no-store');
    });
  });
}

describe('offline: a new version is a new worker', () => {
  it('changes the worker when the server restarts with a new version', async () => {
    const a = await startServer({ version: '9.9.9-test.1', base: '/kana' });
    let b1;
    try { b1 = buildOf(await (await fetch(a.url + 'sw.js')).text()); } finally { await a.stop(); }
    const b = await startServer({ version: '9.9.9-test.2', base: '/kana' });
    let b2;
    try { b2 = buildOf(await (await fetch(b.url + 'sw.js')).text()); } finally { await b.stop(); }
    assert.equal(b2.version, '9.9.9-test.2');
    assert.notEqual(b2.id, b1.id);
    assert.deepEqual(b2.files, b1.files);
    assert.deepEqual(b2.onUse, b1.onUse, 'unchanged stroke data keeps its code, so devices keep it');
  });
});
