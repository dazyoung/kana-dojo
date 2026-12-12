// FSRS (Free Spaced Repetition Scheduler, version 5), the scheduler Anki uses. Small implementation of the
// published algorithm with its default parameters; no dependencies. Shared by the browser (window.FSRS)
// and the tests (require).
//
// A card is { state, stab, diff }: state 0 new, 1 learning (first day), 2 review, 3 relearning (after a miss);
// stab = stability in days (the wait after which recall has dropped to 90%); diff = difficulty, 1–10.
// Answers are Again (1) or Good (3): a correct answer counts as Good, a wrong one as Again.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.FSRS = api;
})(typeof self !== 'undefined' ? self : this, function () {
  const W = [0.40255, 1.18385, 3.173, 15.69105, 7.1949, 0.5345, 1.4604, 0.0046, 1.54575, 0.1192,
    1.01925, 1.9395, 0.11, 0.29605, 2.2698, 0.2315, 2.9898, 0.51655, 0.6621];
  const DECAY = -0.5, FACTOR = 19 / 81;
  const AGAIN = 1, GOOD = 3;
  const MIN_STAB = 0.01, MAX_INTERVAL = 3650; // days
  const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
  const clampD = (d) => clamp(d, 1, 10);

  // Chance of remembering after `days` at stability `stab`.
  const retrievability = (days, stab) => Math.pow(1 + FACTOR * Math.max(0, days) / stab, DECAY);
  // Days until recall drops to `retention`.
  const interval = (stab, retention) => clamp(Math.round(stab / FACTOR * (Math.pow(retention, 1 / DECAY) - 1)), 1, MAX_INTERVAL);
  const initStab = (g) => Math.max(MIN_STAB, W[g - 1]);
  const initDiff = (g) => clampD(W[4] - Math.exp(W[5] * (g - 1)) + 1);
  const nextDiff = (d, g) => {
    const stepped = d + (-W[6] * (g - GOOD)) * (10 - d) / 9;
    return clampD(W[7] * initDiff(4) + (1 - W[7]) * stepped); // pulled back towards the Easy start
  };

  // First answer for a card (state 0).
  const first = (grade) => ({ state: grade === AGAIN ? 1 : 2, stab: initStab(grade), diff: initDiff(grade) });

  // Next memory state after an answer `elapsed` days after the last one.
  function review(card, grade, elapsed) {
    const { stab: s, diff: d } = card;
    const r = retrievability(elapsed, s);
    if (grade === AGAIN) {
      const lapsed = W[11] * Math.pow(d, -W[12]) * (Math.pow(s + 1, W[13]) - 1) * Math.exp(W[14] * (1 - r));
      // A miss within the first day (still being learned) is a short-term review.
      const stab = card.state === 2 ? Math.min(s, lapsed) : s * Math.exp(W[17] * (AGAIN - GOOD + W[18]));
      return { state: card.state === 2 ? 3 : 1, stab: Math.max(MIN_STAB, Math.min(s, stab)), diff: nextDiff(d, grade) };
    }
    const stab = card.state === 1 && elapsed < 1
      ? s // first-day cards graduate with the stability they started with
      : s * (1 + Math.exp(W[8]) * (11 - d) * Math.pow(s, -W[9]) * (Math.exp(W[10] * (1 - r)) - 1));
    return { state: 2, stab: Math.max(MIN_STAB, Math.max(s, stab)), diff: nextDiff(d, grade) };
  }

  return { W, AGAIN, GOOD, retrievability, interval, first, review, initStab, initDiff, MIN_STAB, MAX_INTERVAL };
});
