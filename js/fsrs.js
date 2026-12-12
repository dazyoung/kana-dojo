// FSRS-6, the Free Spaced Repetition Scheduler (the algorithm Anki uses), with its default parameters.
// Shared by the browser (window.FSRS) and Node (require), like merge.js. No dependencies.
//
// It follows py-fsrs 6.3.4 (https://github.com/open-spaced-repetition/py-fsrs; MIT licence,
// Copyright (c) 2022 Open Spaced Repetition) step for step, so the same answers give the same schedule;
// server/test/fsrs.test.js checks it against py-fsrs's own reference values. Times are milliseconds
// since 1970; stability and intervals are in days.
//
// A card's memory: { state, step, stab, diff, due, last }
//   state  1 learning (new, in its first-day steps), 2 review, 3 relearning (missed, in its relearning steps)
//   step   which learning or relearning step it's on (0 in review)
//   stab   stability: days until the chance of recalling it falls to 90% (0 = not answered yet)
//   diff   difficulty, 1 (easy) to 10 (hard) (0 = not answered yet)
//   due    when it's next due;  last  when it was last reviewed
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.FSRS = api;
})(typeof self !== 'undefined' ? self : this, function () {
  // FSRS-6 default parameters (w0–w20), trained by the FSRS project on many Anki users' reviews.
  const W = Object.freeze([
    0.212, 1.2931, 2.3065, 8.2956, 6.4133, 0.8334, 3.0194, 0.001, 1.8722, 0.1666, 0.796,
    1.4835, 0.0614, 0.2629, 1.6483, 0.6014, 1.8729, 0.5425, 0.0912, 0.0658, 0.1542,
  ]);
  const LEARNING = 1, REVIEW = 2, RELEARNING = 3;
  const AGAIN = 1, HARD = 2, GOOD = 3, EASY = 4;
  const DAY = 864e5, M = 60e3;
  const S_MIN = 0.001;
  // Fuzz spreads review intervals of 3 days or more by a few days, so cards learned together drift apart.
  const FUZZ_RANGES = [{ start: 2.5, end: 7, factor: 0.15 }, { start: 7, end: 20, factor: 0.1 }, { start: 20, end: Infinity, factor: 0.05 }];

  // opts: retention (desired chance of recall when a card comes due, 0.9), learningSteps and
  // relearningSteps (same-day waits in ms), maxInterval (days), fuzz (true), random (() => 0…1, for tests).
  function scheduler(opts = {}) {
    const w = opts.w || W;
    const retention = opts.retention || 0.9;
    const learningSteps = opts.learningSteps || [1 * M, 10 * M];
    const relearningSteps = opts.relearningSteps || [10 * M];
    const maxInterval = opts.maxInterval || 36500;
    const fuzz = opts.fuzz !== false;
    const random = opts.random || Math.random;
    const DECAY = -w[20], FACTOR = 0.9 ** (1 / DECAY) - 1;

    const clampS = (s) => Math.max(s, S_MIN);
    const clampD = (d) => Math.min(10, Math.max(1, d));
    const initS = (g) => clampS(w[g - 1]);
    const initD = (g) => w[4] - Math.exp(w[5] * (g - 1)) + 1;
    const nextD = (d, g) => {
      const delta = -w[6] * (g - 3);
      const damped = d + ((10 - d) * delta) / 9; // changes shrink as difficulty nears 10
      return clampD(w[7] * initD(EASY) + (1 - w[7]) * damped); // and drift slightly back towards the mean
    };
    // Reviewed again the same day.
    const shortS = (s, g) => {
      let inc = Math.exp(w[17] * (g - 3 + w[18])) * s ** -w[19];
      if (g >= HARD) inc = Math.max(inc, 1);
      return clampS(s * inc);
    };
    const recallS = (d, s, r, g) => s * (1 + Math.exp(w[8]) * (11 - d) * s ** -w[9] * (Math.exp((1 - r) * w[10]) - 1)
      * (g === HARD ? w[15] : 1) * (g === EASY ? w[16] : 1));
    const forgetS = (d, s, r) => Math.min(
      w[11] * d ** -w[12] * ((s + 1) ** w[13] - 1) * Math.exp((1 - r) * w[14]),
      s / Math.exp(w[17] * w[18]),
    );
    const nextS = (d, s, r, g) => clampS(g === AGAIN ? forgetS(d, s, r) : recallS(d, s, r, g));

    // Whole days since the last review (as py-fsrs counts them), or null if never reviewed.
    const daysSince = (card, now) => (card.last ? Math.floor((now - card.last) / DAY) : null);
    // Chance of recalling the card now.
    const retrievability = (card, now = Date.now()) => (card.stab > 0 && card.last
      ? (1 + (FACTOR * Math.max(0, daysSince(card, now))) / card.stab) ** DECAY : 0);
    // Days to wait for the chance of recall to fall to the desired retention.
    const interval = (s) => Math.min(maxInterval, Math.max(1, Math.round((s / FACTOR) * (retention ** (1 / DECAY) - 1))));
    const fuzzed = (days) => {
      if (days < 2.5) return days;
      let delta = 1;
      for (const f of FUZZ_RANGES) delta += f.factor * Math.max(Math.min(days, f.end) - f.start, 0);
      const hi = Math.min(Math.round(days + delta), maxInterval);
      const lo = Math.min(Math.max(2, Math.round(days - delta)), hi);
      return Math.min(Math.floor(random() * (hi - lo + 1)) + lo, maxInterval);
    };

    // Answer a card: g is 1 Again, 2 Hard, 3 Good or 4 Easy. Returns its new memory (the card isn't changed).
    function review(card, g, now = Date.now()) {
      const c = { state: card.state || LEARNING, step: card.step || 0, stab: card.stab || 0, diff: card.diff || 0 };
      if (!(c.stab > 0 && c.diff > 0)) {
        c.stab = initS(g);
        c.diff = clampD(initD(g));
      } else {
        const days = daysSince(card, now);
        c.stab = days !== null && days < 1 ? shortS(c.stab, g) : nextS(c.diff, c.stab, retrievability(card, now), g);
        c.diff = nextD(c.diff, g);
      }

      let wait; // ms
      const graduate = () => { c.state = REVIEW; c.step = 0; return interval(c.stab) * DAY; };
      if (c.state === REVIEW) {
        if (g === AGAIN && relearningSteps.length) { c.state = RELEARNING; c.step = 0; wait = relearningSteps[0]; }
        else wait = interval(c.stab) * DAY;
      } else {
        const steps = c.state === LEARNING ? learningSteps : relearningSteps;
        if (!steps.length || (c.step >= steps.length && g !== AGAIN)) wait = graduate();
        else if (g === AGAIN) { c.step = 0; wait = steps[0]; }
        else if (g === HARD) wait = c.step > 0 ? steps[c.step] : steps.length === 1 ? steps[0] * 1.5 : (steps[0] + steps[1]) / 2;
        else if (g === GOOD && c.step + 1 < steps.length) wait = steps[++c.step];
        else wait = graduate();
      }
      if (fuzz && c.state === REVIEW) wait = fuzzed(wait / DAY) * DAY;
      return { ...c, due: now + wait, last: now };
    }

    return { review, retrievability, interval, fuzzed, retention };
  }

  return { scheduler, W, LEARNING, REVIEW, RELEARNING, AGAIN, HARD, GOOD, EASY };
});
