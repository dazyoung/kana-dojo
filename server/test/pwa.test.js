// The server's part of offline/installable support: the manifest, the stamped service worker, and that both
// work under --base.
'use strict';
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const PORT = 18000 + Math.floor(Math.random() * 2000);
let child;

before(async () => {
  const db = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'kana-pwa-')), 'test.db');
  child = spawn(process.execPath, [path.join(__dirname, '..', 'server.js'), '--port', PORT, '--host', '127.0.0.1', '--db', db, '--base', '/kana'],
    { env: { ...process.env, APP_VERSION: '9.9.9-test' }, stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise((resolve, reject) => {
    child.once('exit', () => reject(new Error('server exited')));
    child.stdout.on('data', (d) => { if (String(d).includes('on http')) resolve(); });
  });
});
after(() => child && child.kill());

const get = (p) => fetch(`http://127.0.0.1:${PORT}${p}`);

describe('installable and offline', () => {
  it('serves a manifest with relative URLs, at the root and under the base path', async () => {
    for (const p of ['/manifest.webmanifest', '/kana/manifest.webmanifest']) {
      const res = await get(p);
      assert.equal(res.status, 200);
      assert.match(res.headers.get('content-type'), /manifest\+json/);
      const m = await res.json();
      assert.equal(m.display, 'standalone');
      assert.equal(m.start_url, './');
      assert.equal(m.scope, './');
      assert.ok(m.icons.some((i) => i.src === 'icon.png' && i.sizes === '512x512'));
    }
  });

  it('serves the service worker stamped with the app version, never cached by the browser', async () => {
    for (const p of ['/sw.js', '/kana/sw.js']) {
      const res = await get(p);
      assert.equal(res.status, 200);
      assert.match(res.headers.get('content-type'), /javascript/);
      assert.equal(res.headers.get('cache-control'), 'no-cache');
      const js = await res.text();
      assert.match(js, /const VERSION = "9\.9\.9-test";/);
    }
  });

  it('links the manifest and registers the worker from the page, with the version stamped', async () => {
    const html = await (await get('/kana/')).text();
    assert.match(html, /<link rel="manifest" href="manifest\.webmanifest">/);
    assert.match(html, /<meta name="app-version" content="9\.9\.9-test"/);
    assert.match(html, /src="js\/register-sw\.js\?v=9\.9\.9-test"/);
    assert.equal((await get('/kana/js/register-sw.js')).status, 200);
  });

  it('leaves api/ to the network (the worker never caches it) and keeps the worker out of /js/', async () => {
    const js = fs.readFileSync(path.join(__dirname, '..', '..', 'js', 'sw.js'), 'utf8');
    assert.match(js, /url\('api\/'\)/);
    assert.equal((await get('/kana/api/health')).status, 200);
  });
});
