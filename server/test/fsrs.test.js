// js/fsrs.js against py-fsrs 6.3.4's own reference values (tests/test_basic.py in
// https://github.com/open-spaced-repetition/py-fsrs), using py-fsrs's defaults: learning steps 1 and
// 10 minutes, one 10-minute relearning step, desired retention 0.9.
const test = require('node:test');
const assert = require('node:assert/strict');
const F = require('../../js/fsrs.js');

const DAY = 864e5, MIN = 60e3;
const T0 = Date.UTC(2022, 10, 29, 12, 30); // 2022-11-29 12:30 UTC, as in py-fsrs's tests
const { AGAIN, HARD, GOOD, EASY, LEARNING, REVIEW, RELEARNING } = F;
const newCard = (now = T0) => ({ state: LEARNING, step: 0, stab: 0, diff: 0, due: now, last: 0 });
const approx = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg || ''} ${a} ≉ ${b}`);

test('intervals over a run of answers match py-fsrs (test_review_card)', () => {
  const f = F.scheduler({ fuzz: false });
  const ratings = [GOOD, GOOD, GOOD, GOOD, GOOD, GOOD, AGAIN, AGAIN, GOOD, GOOD, GOOD, GOOD, GOOD];
  let card = newCard(), now = T0;
  const ivls = [];
  for (const g of ratings) {
    card = f.review(card, g, now);
    ivls.push(Math.floor((card.due - card.last) / DAY));
    now = card.due;
  }
  assert.deepEqual(ivls, [0, 2, 11, 46, 163, 498, 0, 0, 2, 4, 7, 12, 21]);
});

test('stability and difficulty match py-fsrs (test_memo_state)', () => {
  const f = F.scheduler(); // fuzz on: it changes due dates, not stability or difficulty
  let card = newCard(), now = T0;
  [[AGAIN, 0], [GOOD, 0], [GOOD, 1], [GOOD, 3], [GOOD, 8], [GOOD, 21]].forEach(([g, days]) => {
    now += days * DAY;
    card = f.review(card, g, now);
  });
  approx(card.stab, 53.62691, 1e-4, 'stability');
  approx(card.diff, 6.3574867, 1e-4, 'difficulty');
});

test('first answers set stability and difficulty from the FSRS-6 defaults', () => {
  const f = F.scheduler({ fuzz: false });
  const w = F.W;
  for (const g of [AGAIN, HARD, GOOD, EASY]) {
    const c = f.review(newCard(), g, T0);
    approx(c.stab, w[g - 1], 1e-12);
    approx(c.diff, Math.min(10, Math.max(1, w[4] - Math.exp(w[5] * (g - 1)) + 1)), 1e-12);
  }
  assert.equal(f.review(newCard(), EASY, T0).state, REVIEW); // Easy skips the learning steps
});

test('learning steps: Good moves on a step, Again goes back to the first (test_good/again_learning_steps)', () => {
  const f = F.scheduler({ fuzz: false });
  let c = f.review(newCard(), GOOD, T0);
  assert.equal(c.state, LEARNING);
  assert.equal(c.step, 1);
  assert.equal(c.due - T0, 10 * MIN);
  c = f.review(c, AGAIN, c.due);
  assert.equal(c.step, 0);
  assert.equal(c.due - c.last, 1 * MIN);
  c = f.review(c, GOOD, c.due);
  c = f.review(c, GOOD, c.due);
  assert.equal(c.state, REVIEW);
  assert.ok(c.due - c.last >= DAY);
});

test('Hard repeats a learning step (between the first two steps on the first)', () => {
  const f = F.scheduler({ fuzz: false });
  const c = f.review(newCard(), HARD, T0);
  assert.equal(c.state, LEARNING);
  assert.equal(c.step, 0);
  assert.equal(c.due - T0, 5.5 * MIN);
});

test('a miss in review goes to relearning, then back to days (test_relearning)', () => {
  const f = F.scheduler({ fuzz: false });
  let c = newCard();
  for (let i = 0; i < 3; i++) c = f.review(c, GOOD, c.due);
  assert.equal(c.state, REVIEW);
  let prev = c.due;
  c = f.review(c, AGAIN, c.due);
  assert.equal(c.state, RELEARNING);
  assert.equal(c.step, 0);
  assert.equal(Math.round((c.due - prev) / MIN), 10);
  prev = c.due;
  c = f.review(c, AGAIN, c.due);
  assert.equal(c.state, RELEARNING);
  assert.equal(Math.round((c.due - prev) / MIN), 10);
  prev = c.due;
  c = f.review(c, GOOD, c.due);
  assert.equal(c.state, REVIEW);
  assert.equal(c.step, 0);
  assert.ok(c.due - prev >= DAY);
});

test('a relearning card reviewed a day late uses long-term stability (test_long_term_stability_learning_state)', () => {
  const f = F.scheduler();
  let c = f.review(newCard(), EASY, T0);
  assert.equal(c.state, REVIEW);
  c = f.review(c, AGAIN, c.due);
  assert.equal(c.state, RELEARNING);
  c = f.review(c, GOOD, c.due + DAY);
  assert.equal(c.state, REVIEW);
});

test('ten quick Easy answers take difficulty to 1 (test_repeated_correct_reviews)', () => {
  const f = F.scheduler({ fuzz: false });
  let c = newCard();
  for (let i = 0; i < 10; i++) c = f.review(c, EASY, T0 + i);
  assert.equal(c.diff, 1);
});

test('stability never drops below 0.001 (test_stability_lower_bound)', () => {
  const f = F.scheduler();
  let c = newCard();
  for (let i = 0; i < 1000; i++) {
    c = f.review(c, AGAIN, c.due + DAY);
    assert.ok(c.stab >= 0.001);
  }
});

test('a same-day Hard answer does not lower stability (test_same_day_hard_review_does_not_decrease_stability)', () => {
  const f = F.scheduler({ learningSteps: [] });
  const t = Date.UTC(2026, 0, 1);
  const c = f.review(newCard(t), GOOD, t);
  assert.equal(f.review(c, HARD, t + MIN).stab, c.stab);
});

test('no learning steps: the first answer goes straight to review (test_no_learning_steps)', () => {
  const f = F.scheduler({ learningSteps: [] });
  const c = f.review(newCard(), AGAIN, T0);
  assert.equal(c.state, REVIEW);
  assert.ok(c.due - T0 >= DAY);
});

test('fuzz spreads a 10-day interval over 8–12 days evenly (test_fuzzed_interval_edges)', () => {
  for (const [r, days] of [[0, 8], [0.1999, 8], [0.2, 9], [0.7999, 11], [0.8, 12], [0.9999999, 12]])
    assert.equal(F.scheduler({ random: () => r }).fuzzed(10), days, `random ${r}`);
});

test('fuzz ranges (test_fuzzed_interval_stays_in_fuzz_range)', () => {
  for (const [days, lo, hi] of [[3, 2, 4], [10, 8, 12], [30, 27, 33], [100, 93, 107]]) {
    const seen = new Set();
    for (let i = 0; i <= 1000; i++) seen.add(F.scheduler({ random: () => i / 1001 }).fuzzed(days));
    assert.deepEqual([...seen].sort((a, b) => a - b), Array.from({ length: hi - lo + 1 }, (_, i) => lo + i));
  }
  assert.equal(F.scheduler({ random: () => 0.99 }).fuzzed(2), 2); // under 2.5 days: no fuzz
});

test('retrievability: 0 before the first review, 0.9 after one stability of whole days', () => {
  const f = F.scheduler();
  assert.equal(f.retrievability(newCard(), T0), 0);
  const c = { state: REVIEW, step: 0, stab: 10, diff: 5, due: T0 + 10 * DAY, last: T0 };
  approx(f.retrievability(c, T0 + 10 * DAY), 0.9, 1e-12);
  assert.equal(f.retrievability(c, T0 + 5 * 3600e3), 1); // same day
});

test('desired retention sets the interval: lower retention, longer waits', () => {
  assert.equal(F.scheduler({ retention: 0.9 }).interval(10), 10);
  assert.ok(F.scheduler({ retention: 0.8 }).interval(10) > 10);
  assert.ok(F.scheduler({ retention: 0.95 }).interval(10) < 10);
  assert.equal(F.scheduler().interval(1e9), 36500);
});
