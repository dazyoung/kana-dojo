const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const F = require('../../js/fsrs');
const M = require('../../js/merge');

const close = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} vs ${b}`);

describe('fsrs', () => {
  it('recall is 90% at one stability, falling over time', () => {
    close(F.retrievability(0, 5), 1);
    close(F.retrievability(5, 5), 0.9);
    assert.ok(F.retrievability(10, 5) < F.retrievability(5, 5));
  });
  it('interval equals stability at 90% and grows with higher desired retention', () => {
    assert.equal(F.interval(10, 0.9), 10);
    assert.ok(F.interval(10, 0.8) > 10);
    assert.ok(F.interval(10, 0.95) < 10);
    assert.equal(F.interval(0.01, 0.9), 1);
    assert.equal(F.interval(1e9, 0.9), F.MAX_INTERVAL);
  });
  it('starts from the default first-answer stability and difficulty', () => {
    const c = F.first(F.GOOD);
    close(c.stab, 3.173);
    assert.ok(c.diff > 1 && c.diff < 10);
    assert.ok(F.initDiff(F.AGAIN) > F.initDiff(F.GOOD));
  });
  it('a correct answer on time raises stability; a late one raises it more', () => {
    const c = { state: 2, stab: 10, diff: 5 };
    const onTime = F.review(c, F.GOOD, 10), late = F.review(c, F.GOOD, 30);
    assert.ok(onTime.stab > 10);
    assert.ok(late.stab > onTime.stab);
    assert.equal(onTime.state, 2);
  });
  it('harder cards grow more slowly', () => {
    const easy = F.review({ state: 2, stab: 10, diff: 2 }, F.GOOD, 10);
    const hard = F.review({ state: 2, stab: 10, diff: 9 }, F.GOOD, 10);
    assert.ok(easy.stab > hard.stab);
  });
  it('a miss lowers stability, raises difficulty and relearns', () => {
    const c = { state: 2, stab: 30, diff: 5 };
    const r = F.review(c, F.AGAIN, 30);
    assert.ok(r.stab < 30);
    assert.ok(r.diff > 5);
    assert.equal(r.state, 3);
    assert.ok(r.diff <= 10 && r.stab >= F.MIN_STAB);
  });
  it('a first-day card graduates to review on a correct answer', () => {
    const r = F.review({ state: 1, stab: 3.173, diff: 5 }, F.GOOD, 0.01);
    assert.equal(r.state, 2);
    close(r.stab, 3.173);
  });
});

describe('converting level cards', () => {
  const old = (level, extra = {}) => ({ v: 4, gen: 0, cards: { 'あ|read': { level, due: 123456, ok: 4, bad: 1, last: 99, t: 99, at: 50, ...extra } }, log: {} });
  it('takes stability from the level interval and keeps the due date', () => {
    const c = M.clean(old(10), 'dev').cards['あ|read'];
    assert.equal(c.stab, 30);
    assert.equal(c.state, 2);
    assert.equal(c.due, 123456);
    assert.equal(c.diff, 5);
    assert.deepEqual([c.ok, c.bad, c.last, c.t, c.at], [4, 1, 99, 99, 50]);
    assert.equal(M.clean(old(12), 'dev').cards['あ|read'].stab, 120);
    assert.equal(M.clean(old(5), 'dev').cards['あ|read'].stab, 1);
  });
  it('treats the first-day levels as learning and level 0 as new', () => {
    const c = M.clean(old(2), 'dev').cards['あ|read'];
    assert.equal(c.state, 1);
    close(c.stab, 1 / 24);
    assert.equal(M.clean(old(0), 'dev').cards['あ|read'].state, 0);
  });
  it('converts the oldest formats through their level map first', () => {
    const p = old(8); p.v = 2;
    assert.equal(M.clean(p, 'dev').cards['あ|read'].stab, 60); // old level 8 → level 11
  });
  it('leaves current-format cards alone and bounds their values', () => {
    const p = { v: M.FORMAT, gen: 0, cards: { 'あ|read': { state: 2, stab: 12.5, diff: 99, due: 1, ok: 1, bad: 0, last: 1, t: 1, at: 1 } }, log: {} };
    const c = M.clean(p, 'dev').cards['あ|read'];
    assert.equal(c.stab, 12.5);
    assert.equal(c.diff, 10);
    assert.deepEqual(M.clean(M.clean(p, 'dev'), 'dev'), M.clean(p, 'dev'));
  });
});
