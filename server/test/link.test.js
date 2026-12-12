// Linked accounts (server/link.js): a self-hosted copy keeping an account in sync with one on another site.
// Real servers on spare ports, each with its own throwaway database: one acts as the public site, the
// other as the self-hosted copy. The timing (syncing after changes, every few minutes, at start-up) is
// tested with link.js on its own, with short waits, against the same "public site".
'use strict';
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const M = require('../../js/merge');
const { openStore } = require('../store');
const { accounts } = require('../accounts');
const { createLink } = require('../link');

const ROOT = path.resolve(__dirname, '../..');
const NEWER = path.join(__dirname, 'helpers', 'newer-format.js');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'kana-link-'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.unref();
    s.on('error', reject);
    s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
  });
}

// A server.js of its own. opts: { db, newer (acts as a newer version), args }
async function startServer(opts = {}) {
  const port = await freePort();
  const db = opts.db || path.join(tmp(), 'test.db');
  const args = [...(opts.newer ? ['-r', NEWER] : []), path.join(ROOT, 'server/server.js'),
    '--port', String(port), '--host', '127.0.0.1', '--store', 'sqlite', '--db', db, ...(opts.args || [])];
  const child = spawn(process.execPath, args, { cwd: ROOT, env: { ...process.env, APP_VERSION: 'test' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  child.stdout.on('data', (d) => { out += d; });
  child.stderr.on('data', (d) => { out += d; });
  const url = `http://127.0.0.1:${port}`;
  for (let i = 0; ; i++) {
    try { if ((await fetch(url + '/api/health')).ok) break; } catch (e) { /* not up yet */ }
    if (i > 100 || child.exitCode !== null) throw new Error(`server didn't start:\n${out}`);
    await sleep(100);
  }
  return {
    url, db, child,
    log: () => out,
    stop: () => new Promise((resolve) => { if (child.exitCode !== null) return resolve(); child.once('exit', resolve); child.kill('SIGTERM'); }),
  };
}

async function api(base, p, body, token) {
  const res = await fetch(`${base}/api/${p}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let json = {};
  try { json = await res.json(); } catch (e) { /* not JSON */ }
  return { status: res.status, body: json };
}
async function signup(base, username, password, format = M.FORMAT) {
  const r = await api(base, 'signup', { username, password });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return { token: r.body.token, format };
}
// What a device sends: cards, and answers per device and day; returns the merged progress. Like the app, it
// sends in the account's current generation, unless given another (a newer one is a reset).
async function deviceSync(base, who, cards = {}, log = {}, gen) {
  if (gen === undefined) gen = (await progressOf(base, who)).gen;
  const r = await api(base, 'sync', { client: who.format, progress: { v: M.FORMAT, gen, cards, log } }, who.token);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body.progress;
}
async function progressOf(base, who) {
  const r = await api(base, 'sync', { client: who.format, progress: M.empty() }, who.token);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body.progress;
}

const T0 = Date.UTC(2026, 11, 12, 9);
// A card in the current format (merge.js); `stab` (its FSRS stability, in days) tells versions of it apart.
const card = (t, stab = 2) => ({ state: 2, stab, diff: 5, due: t + stab * 86400e3, ok: 1, bad: 0, last: t, t, at: t });
const DAY = '2026-12-12';
const answers = (device, n, ok) => ({ [DAY]: { [device]: { n, ok } } });

describe('linked accounts: two servers', () => {
  let pub, home, me, there;
  const PW = 'public-password-1';

  before(async () => {
    [pub, home] = await Promise.all([startServer(), startServer()]);
    there = await signup(pub.url, 'learner', PW);
    me = await signup(home.url, 'homeuser', 'home-password-1');
    await deviceSync(pub.url, there, { 'あ|read': card(T0) }, answers('phone', 5, 4));
    await deviceSync(home.url, me, { 'い|read': card(T0 + 1) }, answers('laptop', 3, 3));
  });
  after(async () => { await Promise.all([pub && pub.stop(), home && home.stop()]); });

  it('is offered on the SQLite store, not yet linked', async () => {
    const r = await api(home.url, 'link', undefined, me.token);
    assert.equal(r.status, 200);
    assert.equal(r.body.link, null);
    assert.equal((await api(home.url, 'link')).status, 401);
  });

  it('refuses a wrong password, and plain http to another machine', async () => {
    let r = await api(home.url, 'link', { site: pub.url, username: 'learner', password: 'wrong-password' }, me.token);
    assert.equal(r.status, 400);
    assert.match(r.body.error, /Wrong username or password/);
    r = await api(home.url, 'link', { site: 'http://example.com', username: 'learner', password: PW }, me.token);
    assert.equal(r.status, 400);
    assert.match(r.body.error, /https/);
    assert.equal((await api(home.url, 'link', undefined, me.token)).body.link, null);
  });

  it('links, and combines both accounts', async () => {
    const r = await api(home.url, 'link', { site: pub.url + '/', username: 'LEARNER', password: PW }, me.token);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.link.state, 'ok');
    assert.equal(r.body.link.site, pub.url);
    assert.equal(r.body.link.username, 'learner');
    assert.ok(r.body.link.lastSync > 0);
    assert.equal(r.body.link.token, undefined); // never shown to the browser
    for (const p of [await progressOf(pub.url, there), await progressOf(home.url, me)]) {
      assert.deepEqual(Object.keys(p.cards).sort(), ['あ|read', 'い|read']);
      assert.deepEqual(p.log[DAY], { phone: { n: 5, ok: 4 }, laptop: { n: 3, ok: 3 } });
    }
    // Only the sign-in is kept, never the password.
    const db = new DatabaseSync(home.db, { readOnly: true });
    const row = db.prepare('SELECT * FROM links').get();
    db.close();
    assert.ok(row.token && row.token.length > 20);
    assert.ok(!JSON.stringify(row).includes(PW));
  });

  it('syncs both ways: the newer change to a card wins, and daily answers add up', async () => {
    // On the public site: a new card, a change to あ, more answers from the phone.
    await deviceSync(pub.url, there, { 'う|read': card(T0 + 10), 'あ|read': card(T0 + 20, 5) }, answers('phone', 9, 7));
    // Here: an older change to あ, and a newer one to い, more answers from the laptop.
    await deviceSync(home.url, me, { 'あ|read': card(T0 + 15, 3), 'い|read': card(T0 + 30, 6) }, answers('laptop', 4, 4));
    const r = await api(home.url, 'link/sync', {}, me.token);
    assert.equal(r.body.link.state, 'ok');
    const pubP = await progressOf(pub.url, there);
    const homeP = await progressOf(home.url, me);
    assert.ok(M.same(M.clean(pubP), M.clean(homeP)));
    assert.equal(homeP.cards['あ|read'].stab, 5);
    assert.equal(homeP.cards['い|read'].stab, 6);
    assert.ok(homeP.cards['う|read']);
    assert.deepEqual(homeP.log[DAY], { phone: { n: 9, ok: 7 }, laptop: { n: 4, ok: 4 } });
    // Syncing again changes nothing, and counts nothing twice.
    await api(home.url, 'link/sync', {}, me.token);
    assert.deepEqual((await progressOf(pub.url, there)).log[DAY], { phone: { n: 9, ok: 7 }, laptop: { n: 4, ok: 4 } });
  });

  it('a reset on either side applies to both', async () => {
    const gen = Date.now();
    await deviceSync(pub.url, there, { 'お|read': card(T0 + 40) }, {}, gen);
    await api(home.url, 'link/sync', {}, me.token);
    let homeP = await progressOf(home.url, me);
    assert.equal(homeP.gen, gen);
    assert.deepEqual(Object.keys(homeP.cards), ['お|read']);
    // And back: a reset here.
    await deviceSync(home.url, me, { 'か|read': card(T0 + 50) }, {}, gen + 1);
    await api(home.url, 'link/sync', {}, me.token);
    const pubP = await progressOf(pub.url, there);
    assert.equal(pubP.gen, gen + 1);
    assert.deepEqual(Object.keys(pubP.cards), ['か|read']);
    homeP = await progressOf(home.url, me);
    assert.ok(M.same(M.clean(pubP), M.clean(homeP)));
  });

  it('asks to sign in again when the sign-in stops working, then carries on', async () => {
    // Changing the password on the public site signs out its other devices, this server included.
    const NEW_PW = 'public-password-2';
    assert.equal((await api(pub.url, 'password', { password: PW, newPassword: NEW_PW }, there.token)).status, 200);
    await deviceSync(pub.url, there, { 'き|read': card(T0 + 60) });
    let r = await api(home.url, 'link/sync', {}, me.token);
    assert.equal(r.body.link.state, 'signed-out');
    assert.match(r.body.link.message, /Sign in again/);
    assert.equal((await api(home.url, 'link', undefined, me.token)).body.link.state, 'signed-out');
    assert.ok(!(await progressOf(home.url, me)).cards['き|read']);
    // Signing in again to the same account carries on (no second combining).
    r = await api(home.url, 'link', { site: pub.url, username: 'learner', password: NEW_PW }, me.token);
    assert.equal(r.body.link.state, 'ok');
    const homeP = await progressOf(home.url, me);
    assert.deepEqual(Object.keys(homeP.cards).sort(), ['か|read', 'き|read']);
  });

  it('syncs at start-up', async () => {
    await home.stop();
    await deviceSync(pub.url, there, { 'く|read': card(T0 + 70) });
    home = await startServer({ db: home.db });
    for (let i = 0; i < 100 && !(await progressOf(home.url, me)).cards['く|read']; i++) await sleep(100);
    assert.ok((await progressOf(home.url, me)).cards['く|read'], home.log());
  });

  it('unlinks, and ends the sign-in on the other site', async () => {
    const sessions = () => {
      const db = new DatabaseSync(pub.db, { readOnly: true });
      const n = db.prepare('SELECT COUNT(*) AS n FROM sessions').get().n;
      db.close();
      return n;
    };
    const before = sessions();
    const r = await api(home.url, 'unlink', {}, me.token);
    assert.equal(r.status, 200);
    assert.equal(r.body.link, null);
    assert.equal(sessions(), before - 1);
    assert.equal((await api(home.url, 'link', undefined, me.token)).body.link, null);
    assert.equal((await api(home.url, 'link/sync', {}, me.token)).status, 404);
  });
});

describe('linked accounts: different versions', () => {
  let pub, newerPub, home, newerHome;
  before(async () => {
    [pub, newerPub, home, newerHome] = await Promise.all([startServer(), startServer({ newer: true }), startServer(), startServer({ newer: true })]);
  });
  after(async () => { await Promise.all([pub, newerPub, home, newerHome].map((s) => s && s.stop())); });

  // Links `home` (an account with one card) to `site` (one with another); returns both and the link's status.
  async function linkPair(homeSrv, homeFormat, siteSrv, siteFormat, name) {
    const here = await signup(homeSrv.url, name, 'home-password-1', homeFormat);
    const there = await signup(siteSrv.url, name, 'site-password-1', siteFormat);
    await deviceSync(homeSrv.url, here, { 'あ|read': card(T0) }, answers('laptop', 2, 2));
    await deviceSync(siteSrv.url, there, { 'い|read': card(T0) }, answers('phone', 3, 1));
    const r = await api(homeSrv.url, 'link', { site: siteSrv.url, username: name, password: 'site-password-1' }, here.token);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    return { here, there, link: r.body.link };
  }
  const only = async (base, who, key) => assert.deepEqual(Object.keys((await progressOf(base, who)).cards), [key]);

  it('pauses, and says this copy needs updating, when the other site is newer', async () => {
    const { here, there, link } = await linkPair(home, M.FORMAT, newerPub, M.FORMAT + 1, 'older-here');
    assert.equal(link.state, 'paused');
    assert.match(link.message, /^This copy needs updating/);
    await only(home.url, here, 'あ|read');      // nothing was taken…
    await only(newerPub.url, there, 'い|read'); // …or sent
  });

  it('pauses, and says the other site needs updating, when it is older', async () => {
    const { here, there, link } = await linkPair(newerHome, M.FORMAT + 1, pub, M.FORMAT, 'newer-here');
    assert.equal(link.state, 'paused');
    assert.match(link.message, /needs updating: it runs an older version/);
    assert.ok(link.message.startsWith(new URL(pub.url).host));
    await only(newerHome.url, here, 'あ|read');
    await only(pub.url, there, 'い|read');
  });

  it('is not offered with --link off', async () => {
    const off = await startServer({ args: ['--link', 'off'] });
    try {
      const me = await signup(off.url, 'nolink', 'home-password-1');
      assert.equal((await api(off.url, 'link', undefined, me.token)).status, 404);
    } finally { await off.stop(); }
  });
});

describe('linked accounts: when it syncs', () => {
  let pub, store, a, link, there, userId;
  const timing = { afterChange: 50, recheck: 100, every: 300, activeFor: 10e3, idle: 300, retry: 300, startup: 20 };
  class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }
  const make = () => createLink({
    sqlite: store.db, store, accounts: a, HttpError, timing, log: () => {},
    authUser: async (req) => ({ user: { id: req.userId } }), readJSON: async (req) => req.body, tooMany: () => false,
  });
  const route = (l, name, body) => l.routes[name]({ userId, body });
  const waitFor = async (f) => { for (let i = 0; i < 100 && !(await f()); i++) await sleep(20); return f(); };
  const localCards = async () => Object.keys(((await store.getProgress(userId)) || { progress: { cards: {} } }).progress.cards).sort();

  before(async () => {
    pub = await startServer();
    there = await signup(pub.url, 'timing', 'site-password-1');
    store = openStore({ kind: 'sqlite', file: path.join(tmp(), 'home.db') });
    a = accounts(store);
    ({ id: userId } = await a.createUser('homeuser', 'home-password-1'));
    link = make();
    const r = await route(link, 'POST /api/link', { site: pub.url, username: 'timing', password: 'site-password-1' });
    assert.equal(r.link.state, 'ok');
  });
  after(async () => { link && link.stop(); await link.idle(); await store.close(); await pub.stop(); });

  it('syncs shortly after a change here', async () => {
    await a.syncProgress(userId, { v: M.FORMAT, gen: 0, cards: { 'さ|read': card(T0) }, log: {} });
    await link.touched(userId);
    assert.ok(await waitFor(async () => (await progressOf(pub.url, there)).cards['さ|read']));
  });

  it('and every few minutes, picking up changes made on the other site', async () => {
    await deviceSync(pub.url, there, { 'し|read': card(T0) });
    assert.ok(await waitFor(async () => (await localCards()).includes('し|read')));
  });

  it('and at start-up', async () => {
    link.stop();
    await link.idle();
    await deviceSync(pub.url, there, { 'す|read': card(T0) });
    await sleep(400);
    assert.ok(!(await localCards()).includes('す|read'));
    link = make();
    link.start();
    assert.ok(await waitFor(async () => (await localCards()).includes('す|read')));
  });

  it('keeps the site address tidy, and its password off the network', () => {
    assert.equal(link.siteOf(''), 'https://kanadojo.web.app');
    assert.equal(link.siteOf('kanadojo.web.app/'), 'https://kanadojo.web.app');
    assert.equal(link.siteOf('https://example.com/kana/'), 'https://example.com/kana');
    assert.equal(link.siteOf('http://localhost:8000'), 'http://localhost:8000');
    assert.throws(() => link.siteOf('http://example.com'), /https/);
    assert.throws(() => link.siteOf('ftp://example.com'), /https/);
    assert.throws(() => link.siteOf('https://user:pw@example.com'));
  });
});
