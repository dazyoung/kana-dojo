// Progress storage + spaced-repetition scheduling (FSRS, js/fsrs.js).
//
// Stored in this browser (localStorage):
//   kana-dojo-progress  cards + answer log, in the format described in merge.js (this is what syncs)
//   kana-dojo-settings  settings for this device (not synced: e.g. typing on a Mac, tapping on an iPad)
//   kana-dojo-device    a random id for this browser, so answer counts from several devices add up
//   kana-dojo-v1        progress saved by the first version of the app. Copied into the keys above
//                       on first run and otherwise never changed, so it stays as a backup.
(function () {
  const M = window.KanaMerge;
  const OLD_KEY = 'kana-dojo-v1', PROG_KEY = 'kana-dojo-progress', SET_KEY = 'kana-dojo-settings', DEV_KEY = 'kana-dojo-device';
  const M_ = 60e3, H = 3600e3, D = 24 * H;
  // Scheduling is FSRS-6 (fsrs.js): each card has a stability (days) and difficulty, and the next review is
  // set so recall is likely to still be at the `retention` setting. Answers count as Good (correct) or Again.
  // New cards first get short reviews on the day they're learned: 15 min after the lesson (which counts as
  // their first Good answer), then 1 h and 4 h later. A missed card comes back an hour later. Then FSRS's waits.
  const F = window.FSRS;
  const LEARN_STEPS = [15 * M_, 1 * H, 4 * H];
  const RELEARN_STEPS = [1 * H];
  // The charts and stats group cards into stages, as the review ladder used before FSRS did: the first day's
  // steps (or a stability under a day) = Seen, then by stability: days, weeks, months.
  const STAGES = [{ name: 'New' }, { name: 'Seen' }, { name: 'Learning' }, { name: 'Familiar' }, { name: 'Mastered' }];
  const stageOf = (c) => (!c || !c.state ? 0 : c.state === 1 || c.stab < 1 ? 1 : c.stab < 7 ? 2 : c.stab < 30 ? 3 : 4);
  const DEFAULTS = {
    script: 'hiragana', sound: true, writeReviews: true, leniency: 'normal', varyFont: false, chartRomaji: true,
    drillLength: '5', // times each character is written in a drill: '3', '5' or '7'
    retention: '0.9', // FSRS desired retention: the chance of remembering a card when it comes up for review
    customSet: {},
    reviewScripts: { hiragana: true, katakana: true, kanji: true, vocab: true }, // what Review includes
    // Anonymous usage counts (js/usage.js); off from the start if the browser asks not to be tracked.
    shareUsage: !(navigator.globalPrivacyControl || navigator.doNotTrack === '1'), // characters picked for a custom set, per script: { hiragana: ['け', 'こ'] }
    kanjiLevel: 5, vocabLevel: 5, // JLPT level shown on the Kanji / Words charts
    voice: '', speechRate: '0.85', // '' = best Japanese voice available
  };
  const SETTING_KEYS = [...Object.keys(DEFAULTS), 'answerMode'];

  const read = (k) => { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } };
  const write = (k, v) => localStorage.setItem(k, JSON.stringify(v));
  const pickSettings = (s) => Object.fromEntries(SETTING_KEYS.filter((k) => s && s[k] !== undefined).map((k) => [k, s[k]]));

  let device = localStorage.getItem(DEV_KEY);
  if (!M.DEVICE.test(device || '')) {
    device = Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => (b % 36).toString(36)).join('');
    localStorage.setItem(DEV_KEY, device);
  }

  // Progress from the old format (if any) is merged in on every start. The old record itself is
  // never changed. Merging it again is harmless (newer changes win, and once progress has been
  // reset or replaced it's ignored), and it catches answers given in a tab still running the old version.
  const old = read(OLD_KEY);
  const storedProg = read(PROG_KEY);
  let prog = M.clean(storedProg, device);
  if (old && old.cards) {
    const merged = M.merge(prog, M.clean(old, device));
    if (!storedProg || !M.same(merged, prog)) { prog = merged; write(PROG_KEY, M.pack(prog)); }
  }
  let settings = { ...DEFAULTS, ...pickSettings(read(SET_KEY) || (old && old.settings)) };
  if (!localStorage.getItem(SET_KEY)) write(SET_KEY, settings);

  const save = () => { write(PROG_KEY, M.pack(prog)); if (SRS.onChange) SRS.onChange(); }; // stored packed (merge.js)
  const today = (t = Date.now()) => {
    const d = new Date(t);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };
  const dayTotal = (day) => Object.values(prog.log[day] || {}).reduce((n, e) => n + e.n, 0);
  const key = (unit, skill) => unit + '|' + skill;
  const scheduler = () => F.scheduler({
    retention: Math.min(0.97, Math.max(0.7, Number(settings.retention) || 0.9)),
    learningSteps: LEARN_STEPS, relearningSteps: RELEARN_STEPS,
  });

  const SRS = {
    STAGES, stageOf, LEARN_STEPS, RELEARN_STEPS,
    device,
    onChange: null, // set by sync.js: called after every progress change
    get settings() { return settings; },
    set(k, v) { settings[k] = v; write(SET_KEY, settings); },
    key,
    card: (unit, skill) => prog.cards[key(unit, skill)] || null,
    // Kana are learned once they have a reading card; kanji and words once they have a meaning card.
    isLearned: (unit) => !!(prog.cards[key(unit, 'read')] || prog.cards[key(unit, 'meaning')]),

    learn(unit, skills) {
      const now = Date.now();
      let changed = false;
      for (const s of skills) {
        const k = key(unit, s);
        if (!prog.cards[k]) {
          const first = scheduler().review({ state: F.LEARNING }, F.GOOD, now); // the lesson: its stability and difficulty
          prog.cards[k] = M.cleanCard({ ...first, state: F.LEARNING, step: 0, due: now + LEARN_STEPS[0], ok: 0, bad: 0, t: now, at: now });
          changed = true;
        }
      }
      if (changed) save();
    },

    // Record a scheduled review answer: correct counts as Good, wrong as Again.
    grade(unit, skill, correct) {
      const c = prog.cards[key(unit, skill)];
      if (!c) return;
      const now = Date.now();
      const next = scheduler().review(c, correct ? F.GOOD : F.AGAIN, now);
      Object.assign(c, M.cleanCard({ ...c, ...next, ok: c.ok + (correct ? 1 : 0), bad: c.bad + (correct ? 0 : 1), t: now }));
      this.logAnswer(correct);
      save();
    },

    // Extra practice: counts toward stats, doesn't move the schedule (except pulling misses forward).
    practice(unit, skill, correct) {
      const c = prog.cards[key(unit, skill)];
      if (c) {
        const now = Date.now();
        Object.assign(c, M.cleanCard({ ...c, ok: c.ok + (correct ? 1 : 0), bad: c.bad + (correct ? 0 : 1),
          due: correct ? c.due : Math.min(c.due, now + LEARN_STEPS[0]), t: now }));
      }
      this.logAnswer(correct);
      save();
    },

    logAnswer(correct) {
      const day = (prog.log[today()] ||= {});
      const e = (day[device] ||= { n: 0, ok: 0 });
      e.n++;
      if (correct) e.ok++;
    },

    // Cards due now (optionally limited to a script / skills).
    due(filter = () => true) {
      const now = Date.now();
      const out = [];
      for (const [k, c] of Object.entries(prog.cards)) {
        const [unit, skill] = k.split('|');
        if (c.due <= now && filter(unit, skill)) out.push({ unit, skill, card: c });
      }
      return out;
    },
    nextDue(filter = () => true) {
      let t = Infinity;
      for (const [k, c] of Object.entries(prog.cards)) {
        const [unit, skill] = k.split('|');
        if (filter(unit, skill)) t = Math.min(t, c.due);
      }
      return t;
    },
    all(filter = () => true) {
      return Object.entries(prog.cards)
        .map(([k, c]) => { const [unit, skill] = k.split('|'); return { unit, skill, card: c }; })
        .filter((x) => filter(x.unit, x.skill));
    },

    todayCount: () => dayTotal(today()),
    today,
    // Answers per day, all devices added up: { "2026-11-24": { n, ok } }.
    days() {
      const out = {};
      for (const [day, devs] of Object.entries(prog.log)) {
        const e = (out[day] = { n: 0, ok: 0 });
        for (const d of Object.values(devs)) { e.n += d.n; e.ok += d.ok; }
      }
      return out;
    },
    bestStreak() {
      const days = Object.keys(prog.log).filter((d) => dayTotal(d)).sort();
      let best = 0, run = 0, prev = null;
      for (const d of days) {
        const t = new Date(d + 'T12:00:00').getTime();
        run = prev !== null && Math.round((t - prev) / D) === 1 ? run + 1 : 1;
        best = Math.max(best, run);
        prev = t;
      }
      return best;
    },
    streak() {
      let n = 0;
      let t = Date.now();
      if (!dayTotal(today(t))) t -= D; // today not done yet: streak still alive from yesterday
      while (dayTotal(today(t))) { n++; t -= D; }
      return n;
    },
    stats: () => M.stats(prog),

    exportJSON: () => JSON.stringify({ app: 'kana-dojo', version: 2, exported: new Date().toISOString(), ...prog, settings }, null, 1),
    // Importing replaces progress (on every synced device too: it starts a new generation).
    importJSON(text) {
      const raw = JSON.parse(text);
      if (!raw || !(raw.cards || raw.c)) throw new Error('Not a Kana Dojo progress file');
      prog = { ...M.clean(raw, device), gen: Date.now() };
      if (raw.settings) { settings = { ...settings, ...pickSettings(raw.settings) }; write(SET_KEY, settings); }
      save();
    },
    reset() { prog = M.empty(Date.now()); save(); },

    // For words.js: My words keeps its pool, inbox and prefs in the progress record too (see merge.js).
    // read() is the live record, not a copy: change it only through edit(), which saves and syncs it.
    read: () => prog,
    edit(f) { f(prog); save(); },

    // For sync.js.
    progress: () => M.copy(prog),
    replaceProgress(p) { prog = M.clean(p, device); write(PROG_KEY, M.pack(prog)); },
  };

  window.SRS = SRS;
})();
