// Linked accounts: an account here kept in sync, both ways, with an account on another Kana Dojo site
// (usually the public one). Only on the SQLite store, i.e. a self-hosted copy: server.js turns it on there.
//
// This server signs in to the other site once and keeps only that sign-in's token (never the password),
// in its own table. It then syncs the account's progress there as if it were one more device, through
// the other site's ordinary /api/sync, merging with js/merge.js:
//   1. pull: send an empty progress and get back the other site's progress and its progress format;
//   2. only if both sites use the same format (merge.js FORMAT): merge the two, send the result if the
//      other site lacks anything, and store it here too, so browsers here pick it up on their next sync.
// If the formats differ, syncing pauses (nothing is sent, so nothing is lost) and the status says which
// copy needs updating. It starts again by itself once they match.
//
// The first sync after linking combines the two accounts, even if one was reset or imported (they have
// different generations); after that, resets and imports on either side apply to both.
//
// When: shortly after progress changes here, when a browser here syncs and the other site wasn't checked
// for a couple of minutes, every few minutes while the account is in use, every half hour when it isn't,
// and at start-up.
'use strict';
const crypto = require('node:crypto');
const M = require('../js/merge');
const { appVersion } = require('./version');

const DEFAULT_SITE = 'https://kanadojo.web.app';
const MIN = 60e3;
const TIMING = {
  afterChange: 15e3,  // sync this long after a change here (further changes meanwhile go with it)
  recheck: 2 * MIN,   // a browser here syncing makes this server check the other site, if it's been this long
  every: 5 * MIN,     // while the account is in use (a change on either side, or a browser here syncing)…
  activeFor: 30 * MIN, // …within this long
  idle: 30 * MIN,     // otherwise, and while paused
  retry: 5 * MIN,     // after an error (the other site can't be reached, …)
  busy: 15 * MIN,     // after the other site said "too many"
  startup: 3e3,       // first sync after start-up (one link after another, this far apart)
  timeout: 30e3,      // for each request to the other site
};

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS links (
    user_id       INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    id            TEXT NOT NULL,          -- new for each link, so a sync that ends after an unlink changes nothing
    site          TEXT NOT NULL,          -- the other site, e.g. https://kanadojo.web.app
    username      TEXT NOT NULL,          -- the account there
    token         TEXT,                   -- the sign-in there (NULL once it stops working); never the password
    joined        INTEGER NOT NULL,       -- 1 once the two accounts' progress has been combined
    state         TEXT NOT NULL,          -- ok | paused | signed-out | error
    message       TEXT NOT NULL,
    local_updated INTEGER,                -- this account's progress 'updated' when it was last synced
    last_sync     INTEGER,                -- the last sync that worked
    last_try      INTEGER,
    created       INTEGER NOT NULL
  );`;

const str = (v) => (typeof v === 'string' ? v : '');
const hostOf = (site) => { try { return new URL(site).host; } catch (e) { return site; } };

// opts: { sqlite (the store's DatabaseSync), store, accounts, authUser, HttpError, readJSON, tooMany (from server.js),
//         fetch, timing, log }
function createLink(opts) {
  const { sqlite, store, accounts, authUser, HttpError, readJSON, tooMany } = opts;
  const fetchFn = opts.fetch || fetch;
  const T = { ...TIMING, ...(opts.timing || {}) };
  const log = opts.log || ((...a) => console.log(new Date().toISOString(), ...a));
  const userAgent = `Kana Dojo/${appVersion().version} (linked account)`;

  sqlite.exec(SCHEMA);
  const q = {
    get: sqlite.prepare('SELECT * FROM links WHERE user_id = ?'),
    all: sqlite.prepare('SELECT user_id FROM links WHERE token IS NOT NULL ORDER BY user_id'),
    put: sqlite.prepare(`INSERT INTO links (user_id, id, site, username, token, joined, state, message, created)
      VALUES (?, ?, ?, ?, ?, ?, 'ok', '', ?)
      ON CONFLICT(user_id) DO UPDATE SET id = excluded.id, site = excluded.site, username = excluded.username,
        token = excluded.token, joined = excluded.joined, state = 'ok', message = '', last_try = NULL,
        last_sync = CASE WHEN excluded.joined THEN last_sync END`),
    worked: sqlite.prepare(`UPDATE links SET state = 'ok', message = '', last_sync = ?, last_try = ?, local_updated = ?,
      joined = 1 WHERE user_id = ? AND id = ?`),
    failed: sqlite.prepare('UPDATE links SET state = ?, message = ?, last_try = ? WHERE user_id = ? AND id = ?'),
    signedOut: sqlite.prepare(`UPDATE links SET token = NULL, state = 'signed-out', message = ?, last_try = ?
      WHERE user_id = ? AND id = ?`),
    del: sqlite.prepare('DELETE FROM links WHERE user_id = ?'),
    updated: sqlite.prepare('SELECT updated FROM progress WHERE user_id = ?'), // without reading the progress itself
  };
  const row = (userId) => q.get.get(Number(userId)) || null;

  // ---------- talking to the other site ----------
  class LinkError extends Error {
    constructor(state, message, status) { super(message); this.state = state; this.status = status; }
  }

  // POST to the other site's API. Returns its JSON, or throws a LinkError.
  async function call(site, path, body, token) {
    const host = hostOf(site);
    let res;
    try {
      res = await fetchFn(`${site}/api/${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'User-Agent': userAgent, ...(token ? { Authorization: 'Bearer ' + token } : {}) },
        body: JSON.stringify(body),
        redirect: 'manual', // never follow the other site elsewhere
        signal: AbortSignal.timeout(T.timeout),
      });
    } catch (e) {
      throw new LinkError('error', `Can’t reach ${host}${e.name === 'TimeoutError' ? ' (no answer)' : ''}. Trying again later.`);
    }
    let json = null;
    try { json = await res.json(); } catch (e) { /* not JSON */ }
    if (res.status >= 300 && res.status < 400) {
      const to = res.headers.get('location');
      throw new LinkError('error', `${host} sends this to another address${to ? ` (${String(to).slice(0, 100)})` : ''}. Link with that one instead.`, res.status);
    }
    if (!res.ok || !json || typeof json !== 'object') {
      const said = json && typeof json.error === 'string' ? json.error.slice(0, 200) : '';
      const msg = res.status === 404 ? `There’s no Kana Dojo with accounts at ${site}.`
        : said ? `${host}: ${said}` : `${host} answered with an error (${res.status}).`;
      throw new LinkError('error', msg, res.ok ? 502 : res.status);
    }
    return json;
  }

  // The other site's progress from a /api/sync reply, once it's known to be in this copy's format.
  function theirProgress(r, site) {
    const p = r && r.progress;
    const format = Math.max(Number(r && r.format) || 0, Number(p && p.v) || 0);
    if (!p || typeof p !== 'object' || !format) throw new LinkError('error', `${site} doesn’t look like a Kana Dojo site.`);
    if (format > M.FORMAT) throw newerThere(site);
    if (format < M.FORMAT) {
      throw new LinkError('paused', `${hostOf(site)} needs updating: it runs an older version of Kana Dojo than this copy. ` +
        'Syncing is paused until it’s updated, and nothing is lost meanwhile.');
    }
    return M.clean(p);
  }
  const newerThere = (site) => new LinkError('paused', `This copy needs updating: ${hostOf(site)} runs a newer version of Kana Dojo. ` +
    'Syncing is paused until this copy is updated, and nothing is lost meanwhile.');

  async function exchange(l, progress) {
    try {
      return theirProgress(await call(l.site, 'sync', { client: M.FORMAT, progress: M.pack(progress) }, l.token), l.site);
    } catch (e) {
      // The other site refuses a client older than itself (server.js, POST /api/sync).
      if (e.status === 409) throw newerThere(l.site);
      if (e.status === 401) {
        throw new LinkError('signed-out', `The sign-in to ${hostOf(l.site)} stopped working (it expired, or the password was ` +
          'changed there). Sign in again to keep syncing.', 401);
      }
      throw e;
    }
  }

  // ---------- one sync ----------
  // Returns true if either side's progress changed.
  async function syncLink(userId, l) {
    const remote = await exchange(l, M.empty()); // sends nothing: the other site keeps what it has
    const cur = await store.getProgress(userId);
    const local = M.clean(cur && cur.progress);
    let merged;
    if (l.joined) merged = M.merge(remote, local);
    else {
      // Combining two accounts for the first time: everything from both, in the newer generation.
      const gen = Math.max(remote.gen, local.gen);
      merged = M.merge({ ...remote, gen }, { ...local, gen });
    }
    const sent = !M.same(merged, remote);
    const after = sent ? await exchange(l, merged) : remote;
    let updated = cur ? cur.updated : null;
    const stored = !M.same(after, local);
    if (stored) {
      await accounts.syncProgress(userId, after); // merged with whatever reached this server meanwhile
      const now = await store.getProgress(userId);
      updated = now ? now.updated : null;
    }
    q.worked.run(Date.now(), Date.now(), updated, Number(userId), l.id);
    return sent || stored;
  }

  // ---------- when to sync ----------
  const timers = new Map();  // userId -> { timer, at }
  const running = new Map(); // userId -> promise
  const again = new Set();   // asked to sync while one was running
  const lastUse = new Map(); // userId -> when a browser here last synced
  const lastChange = new Map(); // userId -> when a sync last changed something
  let stopped = false;

  // Sync within `ms`, unless one is already due sooner.
  function schedule(userId, ms) {
    if (stopped) return;
    const t = timers.get(userId);
    if (t && t.at <= Date.now() + ms) return;
    if (t) clearTimeout(t.timer);
    const timer = setTimeout(() => { timers.delete(userId); sync(userId); }, ms);
    if (timer.unref) timer.unref();
    timers.set(userId, { timer, at: Date.now() + ms });
  }
  function cancel(userId) {
    const t = timers.get(userId);
    if (t) clearTimeout(t.timer);
    timers.delete(userId);
  }

  // Sync one account now. Never throws: the outcome is in the link's status.
  function sync(userId) {
    userId = String(userId);
    if (running.has(userId)) { again.add(userId); return running.get(userId); }
    const p = (async () => {
      const l = row(userId);
      if (!l || !l.token) return;
      let wait;
      try {
        if (await syncLink(userId, l)) lastChange.set(userId, Date.now());
        const recent = Math.max(lastChange.get(userId) || 0, lastUse.get(userId) || 0);
        wait = Date.now() - recent < T.activeFor ? T.every : T.idle;
        if (l.state !== 'ok') log(`link: user ${userId} ↔ ${hostOf(l.site)} syncing again`);
      } catch (e) {
        if (!(e instanceof LinkError)) {
          log(`link: user ${userId} ↔ ${hostOf(l.site)} failed:`, e);
          e = new LinkError('error', e.code === 'TOO_BIG' ? 'Too much progress to store here.' : 'Syncing failed here. Trying again later.');
        }
        if (e.state === 'signed-out') q.signedOut.run(e.message, Date.now(), Number(userId), l.id);
        else q.failed.run(e.state, e.message, Date.now(), Number(userId), l.id);
        if (e.state !== l.state || e.message !== l.message) log(`link: user ${userId} ↔ ${hostOf(l.site)} ${e.state}: ${e.message}`);
        wait = e.state === 'signed-out' ? null : e.state === 'paused' ? T.idle : e.status === 429 ? T.busy : T.retry;
      }
      if (wait != null) schedule(userId, wait);
    })().catch((e) => {
      log(`link: user ${userId}: syncing failed:`, e); // this server's database, say: try again later
      schedule(userId, T.retry);
    }).finally(() => {
      running.delete(userId);
      if (again.delete(userId)) schedule(userId, 1e3);
    });
    running.set(userId, p);
    return p;
  }

  // A browser here synced this account (server.js calls this after POST /api/sync).
  async function touched(userId) {
    userId = String(userId);
    lastUse.set(userId, Date.now());
    const l = row(userId);
    if (!l || !l.token || l.state !== 'ok') return; // paused and failed links retry on their own timer
    const cur = q.updated.get(Number(userId));
    const changedHere = !!cur && cur.updated !== l.local_updated;
    if (changedHere || Date.now() - (l.last_try || 0) > T.recheck) schedule(userId, T.afterChange);
  }

  function status(userId) {
    const l = row(userId);
    if (!l) return null;
    return {
      site: l.site, host: hostOf(l.site), username: l.username, state: l.state, message: l.message,
      lastSync: l.last_sync || 0, lastTry: l.last_try || 0, syncing: running.has(String(userId)),
    };
  }

  // ---------- linking ----------
  // A site address as typed → "https://host[:port][/path]". Plain http only for this machine (tests, a
  // second copy on the same computer): passwords must not cross a network unencrypted.
  function siteOf(v) {
    let s = str(v).trim() || DEFAULT_SITE;
    if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) s = 'https://' + s;
    let u;
    try { u = new URL(s); } catch (e) { throw new HttpError(400, 'That isn’t a web address, like https://kanadojo.web.app'); }
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname);
    if (!(u.protocol === 'https:' || (u.protocol === 'http:' && local))) throw new HttpError(400, 'The site’s address must start with https://');
    if (u.username || u.password || u.search || u.hash) throw new HttpError(400, 'That isn’t a web address, like https://kanadojo.web.app');
    return (u.origin + u.pathname).replace(/\/+$/, '');
  }

  // Sign in there and keep the sign-in. Signing in again to the same account there (after its sign-in
  // stopped working) carries on where it left off; another account is combined like a new link.
  async function link(userId, siteInput, username, password) {
    const site = siteOf(siteInput);
    if (!username || !password) throw new HttpError(400, 'Enter the username and password of your account there');
    if (username.length > 100 || password.length > 200) throw new HttpError(400, 'That username or password is too long');
    let r;
    try {
      r = await call(site, 'login', { username, password });
    } catch (e) {
      if (e.status === 401) throw new HttpError(400, `Wrong username or password for ${hostOf(site)}`);
      throw new HttpError(e.status === 429 ? 429 : 502, e.message);
    }
    if (typeof r.token !== 'string' || typeof r.username !== 'string') throw new HttpError(502, `${site} doesn’t look like a Kana Dojo site.`);
    cancel(String(userId));
    await running.get(String(userId)); // a sync of the previous link finishes first
    const prev = row(userId);
    const same = !!prev && prev.site === site && prev.username.toLowerCase() === r.username.toLowerCase();
    if (prev && prev.token) call(prev.site, 'logout', {}, prev.token).catch(() => {});
    q.put.run(Number(userId), crypto.randomBytes(9).toString('base64url'), site, r.username, r.token, same ? prev.joined : 0, Date.now());
    log(`link: user ${userId} linked to ${hostOf(site)}`);
    await sync(userId);
  }

  async function unlink(userId) {
    const l = row(userId);
    if (!l) return;
    q.del.run(Number(userId));
    cancel(String(userId));
    if (l.token) await call(l.site, 'logout', {}, l.token).catch(() => {}); // ends the sign-in there too
    log(`link: user ${userId} unlinked from ${hostOf(l.site)}`);
  }

  const routes = {
    // { link: null } when not linked, else its status. (A 404 means this server doesn't offer linking.)
    'GET /api/link': async (req) => {
      const { user } = await authUser(req);
      return { link: status(user.id) };
    },
    'POST /api/link': async (req) => {
      const { user } = await authUser(req);
      if (tooMany('link:' + user.id, 10, 15 * MIN)) throw new HttpError(429, 'Too many attempts. Try again in a few minutes.');
      const body = await readJSON(req, 8 * 1024);
      await link(user.id, body.site, str(body.username).trim(), str(body.password));
      return { link: status(user.id) };
    },
    'POST /api/link/sync': async (req) => {
      const { user } = await authUser(req);
      if (!row(user.id)) throw new HttpError(404, 'This account isn’t linked');
      if (tooMany('link-sync:' + user.id, 6, MIN)) throw new HttpError(429, 'Syncing too often. Try again in a minute.');
      await sync(user.id);
      return { link: status(user.id) };
    },
    'POST /api/unlink': async (req) => {
      const { user } = await authUser(req);
      await unlink(user.id);
      return { link: null };
    },
  };

  return {
    routes,
    touched,
    sync,
    status,
    siteOf,
    // Sync every link soon after start-up, one after another.
    start() {
      q.all.all().forEach((r, i) => schedule(String(r.user_id), T.startup * (i + 1)));
    },
    stop() {
      stopped = true;
      for (const t of timers.values()) clearTimeout(t.timer);
      timers.clear();
    },
    // Resolves once no sync is running (tests).
    async idle() { while (running.size) await Promise.all([...running.values()]); },
  };
}

module.exports = { createLink, DEFAULT_SITE, TIMING };
