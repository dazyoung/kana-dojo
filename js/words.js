// My words: the learner's own pool of words, a daily goal for new ones, and the queue they come from.
// The pool, the capture inbox (#9) and the goal live in the progress record (see merge.js), so they sync and are
// backed up like cards. A word joins the pool from the JLPT lists, by typing it (dictionary look-up), by capture
// or by import; it waits in the queue until it's learned (has cards), then it's reviewed like any other word.
//
// The rules below the line are plain functions of the data, shared with the tests (server/test/words.test.js);
// window.Words applies them to this browser's progress.
(function (root, factory) {
  const core = factory();
  if (typeof module === 'object' && module.exports) module.exports = core;
  else root.Words = core.browser(root);
})(typeof self !== 'undefined' ? self : this, function () {
  const GOALS = [5, 10, 15, 20];
  const DEFAULT_GOAL = 10;
  const MAX_GOAL = 200;
  const BATCH = 5; // new words per lesson
  // Time a day for a goal of n new words: meeting each one and its first quiz (~45 s), plus the reviews, which
  // settle at about 10× the new words a day (~8 s each).
  const NEW_SECONDS = 45, REVIEW_FACTOR = 10, REVIEW_SECONDS = 8;
  const minutesFor = (n) => Math.round((n * (NEW_SECONDS + REVIEW_FACTOR * REVIEW_SECONDS)) / 60);
  // New words pause when more reviews than this are due in the next day: twice the usual load for the goal.
  const pileLimit = (goal) => Math.max(50, 2 * REVIEW_FACTOR * goal);
  const SOURCE_NAMES = { jlpt: 'JLPT list', typed: 'Typed in', captured: 'Captured', imported: 'Imported' };

  const isWordId = (id) => typeof id === 'string' && id.startsWith('w:');
  const parseId = (id) => {
    const m = /^w:([^:]+):([^:]+)$/.exec(id);
    return m ? { word: m[1], reading: m[2] } : null;
  };
  const wordId = (word, reading) => `w:${word}:${reading}`;
  // A dictionary entry's senses as one meaning of at most `max` characters: whole senses while they fit,
  // or, if even the first doesn't, the first cut after its last whole word that fits, with "…".
  function fitMeaning(senses, max) {
    let out = '';
    for (const m of senses) {
      const next = out ? `${out}; ${m}` : m;
      if (next.length > max) break;
      out = next;
    }
    if (out || !senses.length) return out;
    const cut = senses[0].slice(0, max - 1);
    const at = Math.max(cut.lastIndexOf(', '), cut.lastIndexOf(' '));
    return (at > 0 ? cut.slice(0, at) : cut).replace(/[,;\s]+$/, '') + '…';
  }
  const live = (e) => !!e && !e.del;

  // Words waiting to be learned: in the pool, not removed, no cards yet. Captured words first (they were met
  // just now, in real life), then oldest first.
  function queue(words, isLearned) {
    return Object.keys(words || {})
      .filter((id) => live(words[id]) && !isLearned(id))
      .sort((a, b) => ((words[b].src === 'captured') - (words[a].src === 'captured')) || words[a].at - words[b].at || (a < b ? -1 : 1));
  }

  // How many words were learned on `day` (a "YYYY-MM-DD" from dayOf): words with a card first learned then.
  function learnedOn(cards, day, dayOf) {
    const ids = new Set();
    for (const [k, c] of Object.entries(cards || {})) {
      const unit = k.slice(0, k.lastIndexOf('|'));
      if (isWordId(unit) && c.at && dayOf(c.at) === day) ids.add(unit);
    }
    return ids.size;
  }

  // Whether new words may start now, and if not why:
  //   off       the goal is 0
  //   reviews   reviews are due: new words come after them
  //   piled     more reviews than usual are due in the next day: new words pause until they're done
  //   done      today's goal is met
  //   empty     nothing is queued
  //   ready     n new words may start (one lesson's worth at most)
  function gate({ goal, doneToday, dueNow, dueDay, queued }) {
    if (!goal) return { state: 'off', n: 0 };
    if (dueDay > pileLimit(goal)) return { state: 'piled', n: 0, due: dueDay, limit: pileLimit(goal) };
    if (dueNow > 0) return { state: 'reviews', n: 0, due: dueNow };
    if (doneToday >= goal) return { state: 'done', n: 0 };
    if (!queued) return { state: 'empty', n: 0 };
    return { state: 'ready', n: Math.min(BATCH, goal - doneToday, queued) };
  }

  // Days until each JLPT level's words have all been met, at `goal` new words a day, every day. `left` is
  // [{ level, n }] in the order they're learned (N5 first); `ahead` words (queued, not on the lists) come first.
  // A level with nothing left is 0 (done); with no goal, every level is null.
  function levelDays(left, ahead, goal) {
    if (!(goal > 0)) return left.map(() => null);
    let total = ahead;
    return left.map(({ n }) => {
      total += n;
      return n ? Math.ceil(total / goal) : 0;
    });
  }
  // A number of days, short enough for a table cell: "1 day", "9 days", "3 wk", "5 mo", "2.5 yr".
  function spanText(days) {
    if (days <= 1) return '1 day';
    if (days < 14) return `${days} days`;
    if (days < 61) return `${Math.round(days / 7)} wk`;
    const months = days / (365.25 / 12);
    if (months < 23.5) return `${Math.round(months)} mo`;
    const years = days / 365.25;
    return `${years < 9.95 ? Math.round(years * 10) / 10 : Math.round(years)} yr`;
  }

  const goalOf = (prefs) => {
    const g = prefs && prefs.dailyGoal;
    return g && typeof g.v === 'number' ? g.v : DEFAULT_GOAL;
  };

  // ---------------------------------------------------------------------------------------------------------
  // In the browser: the rules applied to this browser's progress (window.SRS).
  function browser(win) {
    const S = win.SRS, K = win.KANA, D = win.Decks;
    const rec = () => S.read();
    const words = () => rec().words || {};
    let tick = 0;
    const now = () => Math.max(Date.now(), tick + 1); // strictly increasing, so a batch keeps its order
    const stamp = () => (tick = now());

    // Every word in the pool gets a unit in KANA.info, so its cards work like any other word's: words outside the
    // JLPT list get one of their own (level 0), and a meaning the learner wrote replaces the list's.
    const ours = new Set(); // units added here
    function apply() {
      const ws = words();
      for (const u of ours) {
        if (!live(ws[u])) { delete K.info[u]; ours.delete(u); }
      }
      for (const [u, e] of Object.entries(ws)) {
        const i = K.info[u];
        if (i && i.script === 'vocab') {
          if (i.listMeaning === undefined) i.listMeaning = i.meaning;
          i.meaning = (live(e) && e.m) || i.listMeaning;
          i.removed = !!e.del;
        } else if (!i && live(e)) {
          const p = parseId(u);
          if (!p) continue;
          K.info[u] = { script: 'vocab', level: 0, word: p.word, reading: p.reading, meaning: e.m || '', mine: true };
          ours.add(u);
        }
      }
    }

    const entry = (id) => (live(words()[id]) ? words()[id] : null);
    const learned = (id) => S.isLearned(id);
    const removed = (id) => !!(words()[id] && words()[id].del);

    function add(word, reading, opts = {}) {
      const id = wordId(word, reading);
      if (!win.KanaMerge.WORD_KEY.test(id)) throw new Error('That word is too long');
      const t = stamp();
      S.edit((p) => {
        p.words = p.words || {};
        const cur = live(p.words[id]) ? p.words[id] : null;
        const e = cur ? { ...cur, t } : { src: opts.src || 'typed', at: t, t };
        if (opts.tag && !cur) e.tag = opts.tag;
        if (opts.m) e.m = opts.m;
        if (opts.s) e.s = opts.s;
        if (opts.k) e.k = 1;
        p.words[id] = e;
      });
      apply();
      return id;
    }
    function update(id, changes) {
      const t = stamp();
      S.edit((p) => {
        const e = p.words && p.words[id];
        const base = live(e) ? { ...e } : { src: K.info[id] && K.info[id].level ? 'jlpt' : 'typed', at: t };
        for (const k of ['m', 's']) {
          if (changes[k] === undefined) continue;
          const v = String(changes[k]).trim();
          if (v) base[k] = v; else delete base[k];
        }
        if (changes.k !== undefined) { if (changes.k) base.k = 1; else delete base.k; }
        base.t = t;
        p.words[id] = base;
      });
      apply();
    }
    function remove(id) {
      const t = stamp();
      S.edit((p) => {
        const e = p.words[id];
        p.words[id] = { del: 1, at: e ? e.at || 0 : 0, t };
      });
      apply();
    }

    // The next n words of a JLPT level, in the order its lessons teach them, that aren't learned, queued or removed.
    function nextJlpt(level, n) {
      return (D.byLevel.vocab[level] || []).filter((id) => !learned(id) && !words()[id]).slice(0, n);
    }
    function addJlpt(level, n) {
      const ids = nextJlpt(level, n);
      ids.forEach((id) => { const p = parseId(id); add(p.word, p.reading, { src: 'jlpt', tag: `N${level}` }); });
      return ids;
    }

    const goal = () => goalOf(rec().prefs);
    function setGoal(n) {
      const v = Math.max(0, Math.min(MAX_GOAL, Math.round(Number(n))));
      if (!Number.isFinite(v)) return;
      S.edit((p) => { p.prefs = p.prefs || {}; p.prefs.dailyGoal = { v, t: stamp() }; });
    }

    const doneToday = () => learnedOn(rec().cards, S.today(), S.today);
    // What's left to meet: each JLPT level's words not learned or removed (N5 first), and the queued words that
    // aren't on the lists, which come before them.
    function levelsLeft() {
      const ws = words();
      const left = D.LEVELS.map((level) => ({
        level, n: (D.byLevel.vocab[level] || []).filter((id) => !learned(id) && !(ws[id] && ws[id].del)).length,
      }));
      const ahead = queue(ws, learned).filter((id) => !(K.info[id] && K.info[id].level)).length;
      return { left, ahead };
    }
    const queued = () => queue(words(), learned);

    // Every word in the pool, learned or not: pool entries plus words learned some other way (JLPT lessons).
    function all() {
      const ws = words();
      const ids = new Set(Object.keys(ws).filter((id) => live(ws[id]) && K.info[id]));
      for (const x of S.all((u) => isWordId(u))) if (!ws[x.unit] && K.info[x.unit]) ids.add(x.unit);
      return [...ids].map((id) => {
        const e = ws[id] || null;
        const i = K.info[id];
        return { id, word: i.word, reading: i.reading, meaning: i.meaning, level: i.level, src: e ? e.src : 'jlpt',
          tag: e ? e.tag || '' : i.level ? `N${i.level}` : '', at: e ? e.at : 0, s: e ? e.s || '' : '', k: !!(e && e.k), stage: stageOf(id) };
      });
    }
    // 0 = New (not learned yet), then the SRS stages of its weaker card: 1 Seen … 4 Mastered.
    function stageOf(id) {
      if (!learned(id)) return 0;
      return Math.max(1, Math.min(...['meaning', 'reading'].map((sk) => S.stageOf(S.card(id, sk)) || 1)));
    }

    // The units a lesson on these words covers: each word, then (if it asked for them) its kanji not learned yet.
    function lessonUnits(ids) {
      const out = [];
      for (const id of ids) {
        out.push(id);
        const e = entry(id);
        if (e && e.k) for (const k of D.kanjiIn(id)) if (!learned(k) && !out.includes(k)) out.push(k);
      }
      return out;
    }

    apply();
    return {
      GOALS, DEFAULT_GOAL, MAX_GOAL, BATCH, SOURCE_NAMES, minutesFor, pileLimit, levelDays, spanText, levelsLeft,
      apply, entry, removed, add, update, remove, nextJlpt, addJlpt, goal, setGoal, doneToday, queued, all, stageOf,
      lessonUnits, wordId, parseId, fitMeaning,
      sentence: (id) => (entry(id) && entry(id).s) || '',
      inPool: (id) => !!entry(id) || learned(id),
      gate: (dueNow, dueDay) => gate({ goal: goal(), doneToday: doneToday(), dueNow, dueDay, queued: queued().length }),
    };
  }

  return { GOALS, DEFAULT_GOAL, MAX_GOAL, BATCH, minutesFor, pileLimit, levelDays, spanText, queue, learnedOn, gate, goalOf, parseId, wordId, fitMeaning, browser };
});
