// Progress format + merging. Shared by the browser (window.KanaMerge) and the server (require).
//
// Progress (format 7), as the app and server work with it (clean() returns this):
//   { v: 7, gen, cards: { "あ|read": { state, step, stab, diff, due, ok, bad, last, t, at } }, log: { "2026-11-24": { <device>: { n, ok } } },
//     words: { "w:紙:かみ": { src, at, t, tag?, m?, s?, k? } }, inbox: { <id>: { x, s?, via?, at, t } }, prefs: { dailyGoal: { v, t } } }
// Stored and sent packed (pack()), with the cards grouped by unit, each one a short array:
//   { v: 7, gen, c: { "あ": { r: [...], w: [...] } }, log, words, inbox, prefs }
//   skills: r read, w write, m meaning, y reading (any other skill by its name)
//   card: [state + 4·step, stab, diff, t − 2020, (due − last) in minutes, (at − 2020) in minutes or 0, ok, bad, t − last]
//   (times in ms from 2020-01-01 UTC unless it says minutes; zeros at the end are left off)
// That keeps a learner with every JLPT card at about 1.4 MB, down from 3.9 MB, well inside the server's 4 MiB
// and the browser's storage (Safari allows an origin about 5 MB).
//
// - cards: one per character+skill. `state`, `step`, `stab` (days) and `diff` are the FSRS memory state
//   (see fsrs.js; `step` is 0 when missing). `last` is when it was last reviewed, `at` when it was learned
//   (0 if learned before that was recorded). Units are kana, kanji, or words as "w:word:reading"; `t` is
//   when the card last changed; when two devices both changed a card, the newer change wins. Cleaning rounds
//   a card to what packing keeps: stability to 3 significant digits, difficulty to 2 decimals, `due` to the
//   minute after `last`, `at` to the minute, `t` and `last` to the millisecond.
// - log: answers per day, counted separately per device so totals from several devices add up
//   correctly no matter how often they sync (each device's count only ever grows).
// - gen: bumped (set to the current time) by "Reset" and "Import". Progress from an older
//   generation is replaced, not merged, so a reset doesn't get undone by another device.
// - words: My words (js/words.js), the words the learner chose, by unit id. `src` is where it came from
//   (jlpt, typed, captured or imported), `at` when it was added, `t` when it last changed, `tag` a label for
//   the source (a JLPT level or a deck's name), `m` its meaning (for words outside the JLPT list, or the
//   learner's own wording), `s` a sentence it was met in, `k: 1` to learn its kanji with it. A word is in the
//   queue until it has cards. Removing one leaves { del: 1, at, t }, so it doesn't come back from a device that
//   still has it; adding it again later is a newer change and wins.
// - inbox: text captured to sort out later (#9): `x` the text, `s` a sentence it came with, `via` how it was
//   captured. Confirming or discarding an item leaves { del: 1, at, t }.
// - prefs: settings that belong to the account rather than the device, each { v: value, t: when set }:
//   dailyGoal (new words a day). Keys this version doesn't know are kept as they are (a number, true/false or
//   a short string), so a newer page can add one without a new format.
// - In words, inbox and prefs, the entry changed last wins when two devices both changed it.
//
// Older formats are converted when cleaned: format 1 (one answer count per day) and formats 1–2,
// whose levels were 1–8 on a slower timeline (4h, 1d, 2d, 4d, 8d, 16d, 35d, 90d). Each old level
// moves to the format 3 level with the nearest wait. Formats 1–4 scheduled with a fixed 12-level ladder:
// those cards get the stability of their level's wait and keep their due date. Ladder cards are spotted
// card by card (no `state`), every time, so one sent by a page still running an older version converts
// too, wherever it turns up. Formats 1–5 had no words, inbox or prefs: they start empty. Formats 5–6 kept
// cards unpacked, at full precision; clean() reads cards in either form, from `cards` and `c`.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.KanaMerge = api;
})(typeof self !== 'undefined' ? self : this, function () {
  const CARD_KEY = /^[^|\s]{1,60}\|[a-z]{1,16}$/; // unit (kana, kanji or "w:word:reading") | skill
  const DAY_KEY = /^\d{4}-\d{2}-\d{2}$/;
  const DEVICE = /^[a-z0-9]{3,32}$/;
  const LIMITS = { cards: 50000, days: 20000, devicesPerDay: 50, words: 10000, inbox: 500, prefs: 50 };
  // Longest text kept in a word or inbox item, in characters. Short, so a big pool stays small: progress has to fit
  // the server's limit and the browser's storage (2,000 words with a meaning and a sentence take about 0.4 MB).
  const TEXT = { tag: 40, m: 200, s: 200, x: 100, via: 24 };
  const FORMAT = 7; // 7: cards packed (pack()). 6: words, inbox and prefs (My words). 5: FSRS scheduling (state, stab, diff) instead of levels. 4: kanji and word cards
  const WORD_KEY = /^(?=[^|\s]{1,60}$)w:[^:]+:[^:]+$/; // a word's unit id, short enough for its cards (CARD_KEY)
  const INBOX_KEY = /^[a-z0-9]{6,32}$/;
  const PREF_KEY = /^[a-z][a-zA-Z0-9]{0,31}$/;
  const SOURCES = ['jlpt', 'typed', 'captured', 'imported'];
  // Prefs this version knows, and the values each may take.
  const PREFS = { dailyGoal: (v) => (typeof v === 'number' && v >= 0 && v <= 200 ? Math.round(v) : undefined) };
  const OLD_LEVELS = [0, 3, 5, 6, 7, 8, 9, 10, 11]; // format 1–2 level → format 3 level
  // The wait after reaching each level of formats 3–4 (level 0 = not learned yet), in days.
  const LEVEL_DAYS = [0, 15 / 1440, 1 / 24, 4 / 24, 8 / 24, 1, 2, 4, 7, 14, 30, 60, 120];
  const DEFAULT_DIFF = 5;
  const EPOCH = Date.UTC(2020, 0, 1), MIN = 60e3; // packed times count from here
  const SKILL_CODE = { read: 'r', write: 'w', meaning: 'm', reading: 'y' };
  const SKILL_NAME = Object.fromEntries(Object.entries(SKILL_CODE).map(([k, v]) => [v, k]));

  const isObj = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
  const num = (x, d = 0) => (typeof x === 'number' && Number.isFinite(x) ? x : d);
  const sig3 = (x) => Number(x.toPrecision(3));
  const dec2 = (x) => Math.round(x * 100) / 100;
  const int = (x, lo, hi) => Math.min(hi, Math.max(lo, Math.round(num(x))));

  const text = (x, max) => (typeof x === 'string' ? x.trim().slice(0, max) : '');
  const empty = (gen = 0) => ({ v: FORMAT, gen, cards: {}, log: {}, words: {}, inbox: {}, prefs: {} });

  // A card from a version that used levels (formats 1–4) has no `state`; `oldLevels`: formats 1–2.
  function cleanCard(c, oldLevels) {
    if (!isObj(c)) return null;
    const last = Math.round(num(c.last)), t = Math.round(num(c.t, last)), at = num(c.at);
    let state, step = 0, stab, diff;
    if (typeof c.state !== 'number') {
      let level = int(c.level, 0, 99);
      if (oldLevels) level = OLD_LEVELS[Math.min(level, OLD_LEVELS.length - 1)];
      level = Math.min(level, LEVEL_DAYS.length - 1);
      state = level === 0 ? 0 : level <= 4 ? 1 : 2; // 1–4 were the first-day steps
      if (state === 1) step = level - 1; // and carry on through them
      stab = Math.max(0.01, LEVEL_DAYS[level]);
      diff = DEFAULT_DIFF;
    } else {
      state = int(c.state, 0, 3);
      step = int(c.step, 0, 99);
      stab = Math.min(36500, Math.max(0.001, num(c.stab, 0.01)));
      diff = Math.min(10, Math.max(1, num(c.diff, DEFAULT_DIFF)));
    }
    return {
      state, step, stab: sig3(stab), diff: dec2(diff), due: last + Math.round((num(c.due) - last) / MIN) * MIN,
      ok: int(c.ok, 0, 1e9), bad: int(c.bad, 0, 1e9), last, t, at: at > 0 ? Math.max(0, EPOCH + Math.round((at - EPOCH) / MIN) * MIN) : 0,
    };
  }

  // A cleaned card as packed (see the top), and back. Unpacking cleans it too.
  function packCard(c) {
    const a = [c.state + 4 * c.step, c.stab, c.diff, c.t - EPOCH, Math.round((c.due - c.last) / MIN),
      c.at ? Math.round((c.at - EPOCH) / MIN) : 0, c.ok, c.bad, c.t - c.last];
    while (a.length && a[a.length - 1] === 0) a.pop();
    return a;
  }
  function unpackCard(a) {
    if (!Array.isArray(a)) return null;
    const n = (i) => num(a[i]);
    const sp = int(a[0], 0, 399), t = EPOCH + n(3), last = t - n(8);
    return cleanCard({
      state: sp % 4, step: Math.floor(sp / 4), stab: num(a[1], 0.01), diff: num(a[2], DEFAULT_DIFF), t, last,
      due: last + n(4) * MIN, at: n(5) ? EPOCH + n(5) * MIN : 0, ok: n(6), bad: n(7),
    }, false);
  }

  // A removed word or inbox item keeps only when it was added and removed.
  const gone = (e) => ({ del: 1, at: num(e.at), t: num(e.t) });
  function cleanWord(e) {
    if (!isObj(e)) return null;
    if (e.del) return gone(e);
    const w = { src: SOURCES.includes(e.src) ? e.src : 'typed', at: num(e.at), t: num(e.t, num(e.at)) };
    const tag = text(e.tag, TEXT.tag), m = text(e.m, TEXT.m), sentence = text(e.s, TEXT.s);
    if (tag) w.tag = tag;
    if (m) w.m = m;
    if (sentence) w.s = sentence;
    if (e.k) w.k = 1;
    return w;
  }
  function cleanInbox(e) {
    if (!isObj(e)) return null;
    if (e.del) return gone(e);
    const x = text(e.x, TEXT.x);
    if (!x) return null;
    const i = { x, at: num(e.at), t: num(e.t, num(e.at)) };
    const sentence = text(e.s, TEXT.s), via = text(e.via, TEXT.via);
    if (sentence) i.s = sentence;
    if (via) i.via = via;
    return i;
  }
  function cleanPref(k, e) {
    if (!isObj(e)) return null;
    const v = PREFS[k] ? PREFS[k](e.v)
      : typeof e.v === 'number' && Number.isFinite(e.v) || typeof e.v === 'boolean' ? e.v
        : typeof e.v === 'string' && e.v.length <= 200 ? e.v : undefined;
    return v === undefined ? null : { v, t: num(e.t) };
  }
  // Cleans each entry of a map, keeping at most `max`: live entries before removed ones, newest first.
  function cleanMap(src, keyOk, cleanOne, max) {
    const out = {};
    if (!isObj(src)) return out;
    let entries = [];
    for (const k of Object.keys(src)) {
      if (!keyOk.test(k)) continue;
      const e = cleanOne(src[k], k);
      if (e) entries.push([k, e]);
    }
    if (entries.length > max) entries = entries.sort((a, b) => (!b[1].del - !a[1].del) || b[1].t - a[1].t).slice(0, max);
    for (const [k, e] of entries) out[k] = e;
    return out;
  }

  // Validate and normalise. Also accepts the old v1 format (a log entry per day: { n, ok }),
  // crediting those day totals to `device`. Unknown or malformed entries are dropped.
  function clean(p, device = 'old') {
    const out = empty(isObj(p) ? num(p.gen) : 0);
    if (!isObj(p)) return out;
    const oldLevels = num(p.v, 1) < 3;
    let n = 0;
    const add = (k, c) => {
      if (!c || !CARD_KEY.test(k)) return;
      if (out.cards[k]) out.cards[k] = pickCard(out.cards[k], c);
      else if (n < LIMITS.cards) { out.cards[k] = c; n++; }
    };
    if (isObj(p.cards)) for (const k of Object.keys(p.cards)) add(k, cleanCard(p.cards[k], oldLevels));
    if (isObj(p.c)) {
      for (const unit of Object.keys(p.c)) {
        const g = p.c[unit];
        if (!isObj(g)) continue;
        for (const code of Object.keys(g)) add(`${unit}|${SKILL_NAME[code] || code}`, unpackCard(g[code]));
      }
    }
    if (isObj(p.log)) {
      let n = 0;
      for (const day of Object.keys(p.log)) {
        if (n >= LIMITS.days) break;
        const e = p.log[day];
        if (!DAY_KEY.test(day) || !isObj(e)) continue;
        const devs = {};
        if (typeof e.n === 'number') {
          devs[DEVICE.test(device) ? device : 'old'] = { n: int(e.n, 0, 1e9), ok: int(e.ok, 0, 1e9) };
        } else {
          let m = 0;
          for (const d of Object.keys(e)) {
            if (m >= LIMITS.devicesPerDay) break;
            if (!DEVICE.test(d) || !isObj(e[d])) continue;
            devs[d] = { n: int(e[d].n, 0, 1e9), ok: int(e[d].ok, 0, 1e9) };
            m++;
          }
        }
        if (Object.keys(devs).length) { out.log[day] = devs; n++; }
      }
    }
    out.words = cleanMap(p.words, WORD_KEY, cleanWord, LIMITS.words);
    out.inbox = cleanMap(p.inbox, INBOX_KEY, cleanInbox, LIMITS.inbox);
    out.prefs = cleanMap(p.prefs, PREF_KEY, (e, k) => cleanPref(k, e), LIMITS.prefs);
    return out;
  }

  // Of two versions of a word, inbox item or pref, the one changed last; on a tie, the same one on every device.
  function pickNewer(a, b) {
    if (a.t !== b.t) return a.t > b.t ? a : b;
    const ja = JSON.stringify(a), jb = JSON.stringify(b);
    return ja >= jb ? a : b;
  }
  function mergeMap(a, b) {
    const out = { ...(a || {}) };
    for (const [k, e] of Object.entries(b || {})) out[k] = out[k] ? pickNewer(out[k], e) : e;
    return out;
  }
  function sameMap(a, b) {
    const ka = Object.keys(a || {}), kb = Object.keys(b || {});
    if (ka.length !== kb.length) return false;
    for (const k of ka) if (!b[k] || JSON.stringify(a[k]) !== JSON.stringify(b[k])) return false;
    return true;
  }

  // Which of two versions of the same card to keep. Deterministic, so every device and the
  // server end up with the same answer whichever order they merge in.
  function pickCard(a, b) {
    if (a.t !== b.t) return a.t > b.t ? a : b;
    if (a.ok + a.bad !== b.ok + b.bad) return a.ok + a.bad > b.ok + b.bad ? a : b;
    if (a.stab !== b.stab) return a.stab > b.stab ? a : b;
    if (a.due !== b.due) return a.due > b.due ? a : b;
    if (a.diff !== b.diff) return a.diff < b.diff ? a : b;
    return a.state * 100 + a.step >= b.state * 100 + b.step ? a : b;
  }

  // Merge two cleaned progress objects. Returns a new object (inputs aren't modified).
  function merge(a, b) {
    if (a.gen !== b.gen) return copy(a.gen > b.gen ? a : b);
    const out = empty(a.gen);
    for (const [k, c] of Object.entries(a.cards)) out.cards[k] = c;
    for (const [k, c] of Object.entries(b.cards)) out.cards[k] = out.cards[k] ? pickCard(out.cards[k], c) : c;
    for (const src of [a.log, b.log]) {
      for (const [day, devs] of Object.entries(src)) {
        const o = out.log[day] || (out.log[day] = {});
        for (const [d, e] of Object.entries(devs)) {
          const cur = o[d];
          if (!cur || e.n > cur.n || (e.n === cur.n && e.ok > cur.ok)) o[d] = e;
        }
      }
    }
    // Either side may lack these (progress from before format 6): what the other side has is kept.
    out.words = mergeMap(a.words, b.words);
    out.inbox = mergeMap(a.inbox, b.inbox);
    out.prefs = mergeMap(a.prefs, b.prefs);
    return copy(out);
  }

  // True if two cleaned progress objects hold the same data.
  function same(a, b) {
    if (a.gen !== b.gen) return false;
    const ka = Object.keys(a.cards), kb = Object.keys(b.cards);
    if (ka.length !== kb.length) return false;
    for (const k of ka) {
      const x = a.cards[k], y = b.cards[k];
      if (!y || x.t !== y.t || x.state !== y.state || x.step !== y.step || x.stab !== y.stab || x.diff !== y.diff || x.due !== y.due
        || x.ok !== y.ok || x.bad !== y.bad || x.at !== y.at || x.last !== y.last) return false;
    }
    const da = Object.keys(a.log), db = Object.keys(b.log);
    if (da.length !== db.length) return false;
    for (const day of da) {
      const x = a.log[day], y = b.log[day];
      if (!y || Object.keys(x).length !== Object.keys(y).length) return false;
      for (const d of Object.keys(x)) if (!y[d] || x[d].n !== y[d].n || x[d].ok !== y[d].ok) return false;
    }
    return sameMap(a.words, b.words) && sameMap(a.inbox, b.inbox) && sameMap(a.prefs, b.prefs);
  }

  const copy = (p) => JSON.parse(JSON.stringify(p));

  // A cleaned progress object as stored and sent (see the top). clean() reads it back.
  function pack(p) {
    const units = new Map(); // not an object: a unit could be called "__proto__"
    for (const [k, c] of Object.entries(p.cards)) {
      const i = k.lastIndexOf('|'), unit = k.slice(0, i), skill = k.slice(i + 1);
      if (!units.has(unit)) units.set(unit, []);
      units.get(unit).push([SKILL_CODE[skill] || skill, packCard(c)]);
    }
    const c = Object.fromEntries([...units].map(([u, cs]) => [u, Object.fromEntries(cs)]));
    return { v: FORMAT, gen: p.gen, c, log: p.log, words: p.words, inbox: p.inbox, prefs: p.prefs };
  }
  const stats = (p) => ({
    cards: Object.keys(p.cards).length,
    words: Object.values(p.words || {}).filter((w) => !w.del).length,
    answers: Object.values(p.log).reduce((s, devs) => s + Object.values(devs).reduce((t, e) => t + e.n, 0), 0),
  });

  return { empty, clean, pack, cleanCard: (c) => cleanCard(c, false), merge, same, copy, stats, DEVICE, FORMAT, WORD_KEY, INBOX_KEY, SOURCES, PREFS, TEXT };
});
