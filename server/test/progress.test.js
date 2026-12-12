// Progress format 5 (js/merge.js): FSRS cards, and converting cards from the level ladder used before.
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const M = require('../../js/merge.js');
const F = require('../../js/fsrs.js');

const DAY = 864e5, H = 3600e3;
const T = Date.UTC(2026, 11, 1, 9);
const close = (a, b, eps = 1e-4) => assert.ok(Math.abs(a - b) < eps, `${a} vs ${b}`);
const card1 = (p) => p.cards['あ|read'];
const fsrsCard = (x = {}) => ({ state: 2, step: 0, stab: 12.5, diff: 6.25, due: T + 12 * DAY, ok: 5, bad: 0, last: T, t: T, at: T - DAY, ...x });

describe('converting level cards', () => {
  const old = (level, extra = {}) => ({ v: 4, gen: 0, cards: { 'あ|read': { level, due: 123456, ok: 4, bad: 1, last: 99, t: 99, at: 50, ...extra } }, log: {} });
  it('takes stability from the level interval and keeps the due date', () => {
    const c = card1(M.clean(old(10), 'dev'));
    assert.equal(c.stab, 30);
    assert.equal(c.state, 2);
    assert.equal(c.due, 123456);
    assert.equal(c.diff, 5);
    assert.deepEqual([c.ok, c.bad, c.last, c.t, c.at], [4, 1, 99, 99, 50]);
    assert.equal(card1(M.clean(old(12), 'dev')).stab, 120);
    assert.equal(card1(M.clean(old(5), 'dev')).stab, 1);
  });
  it('treats the first-day levels as learning, carrying on from their step, and level 0 as new', () => {
    for (const level of [1, 2, 3, 4]) {
      const c = card1(M.clean(old(level), 'dev'));
      assert.equal(c.state, 1);
      assert.equal(c.step, level - 1);
    }
    close(card1(M.clean(old(2), 'dev')).stab, 1 / 24);
    assert.equal(card1(M.clean(old(0), 'dev')).state, 0);
  });
  it('converts the oldest formats through their level map first', () => {
    const p = old(8); p.v = 2;
    assert.equal(card1(M.clean(p, 'dev')).stab, 60); // old level 8 → level 11
  });
  it('converts level cards card by card, every time, even inside a format 5 record', () => {
    const p = M.clean({ v: 5, gen: 0, cards: { 'あ|read': fsrsCard(), 'い|read': { level: 9, due: T, ok: 1, bad: 0, last: T, t: T } }, log: {} });
    assert.deepEqual(card1(p), fsrsCard());
    assert.equal(p.cards['い|read'].state, 2);
    assert.equal(p.cards['い|read'].stab, 14);
  });
  it('leaves current-format cards alone and bounds their values', () => {
    const p = { v: M.FORMAT, gen: 0, cards: { 'あ|read': { state: 2, stab: 12.5, diff: 99, due: 1, ok: 1, bad: 0, last: 1, t: 1, at: 1 } }, log: {} };
    const c = card1(M.clean(p, 'dev'));
    assert.equal(c.stab, 12.5);
    assert.equal(c.diff, 10);
    assert.equal(c.step, 0, 'cards from before `step` start at 0');
    assert.deepEqual(M.clean(M.clean(p, 'dev'), 'dev'), M.clean(p, 'dev'));
  });
  it('stores stability and difficulty to 4 significant digits', () => {
    const c = M.cleanCard(fsrsCard({ stab: 53.62691234, diff: 6.35748671 }));
    assert.equal(c.stab, 53.63);
    assert.equal(c.diff, 6.357);
    assert.equal(M.cleanCard(fsrsCard({ stab: 0.00001 })).stab, 0.001);
  });
});

describe('merging FSRS cards', () => {
  const prog = (c) => M.clean({ v: 5, gen: 0, cards: { 'あ|read': c }, log: {} });
  it('keeps the newer change to a card, whichever format each side is in', () => {
    const mine = prog(fsrsCard({ stab: 40 }));
    const newer = prog({ level: 6, due: T + DAY, ok: 9, bad: 1, last: T + H, t: T + H }); // a page still on levels answered later
    const older = prog({ level: 12, due: T + DAY, ok: 9, bad: 1, last: T - H, t: T - H });
    for (const [a, b] of [[mine, newer], [newer, mine]]) {
      assert.equal(card1(M.merge(a, b)).t, T + H);
      assert.equal(card1(M.merge(a, b)).stab, 2);
    }
    for (const [a, b] of [[mine, older], [older, mine]]) assert.equal(card1(M.merge(a, b)).stab, 40);
  });
  it('gives the same result either way round when cards differ only in their FSRS state', () => {
    for (const diff of [{ stab: 13 }, { diff: 7 }, { state: 3 }, { state: 1, step: 1 }, { due: T + 1 }]) {
      const a = prog(fsrsCard()), b = prog(fsrsCard(diff));
      assert.deepEqual(M.merge(a, b), M.merge(b, a), JSON.stringify(diff));
      assert.ok(!M.same(a, b), JSON.stringify(diff));
    }
  });
});

describe('a converted card carries on under FSRS', () => {
  const f = F.scheduler({ fuzz: false, learningSteps: [15 * 60e3, H, 4 * H], relearningSteps: [H] });
  const conv = (level, x = {}) => M.cleanCard(card1(M.clean({ v: 4, gen: 0, cards: { 'あ|read': { level, due: T, ok: 3, bad: 1, last: T - 30 * DAY, t: T, ...x } }, log: {} })));
  it('recalled on time: waits longer; missed: relearns an hour later', () => {
    const mastered = conv(10);
    const good = f.review(mastered, F.GOOD, mastered.due);
    assert.ok(good.due - good.last > 30 * DAY);
    const again = f.review(mastered, F.AGAIN, mastered.due);
    assert.equal(again.state, 3);
    assert.equal(again.due - again.last, H);
  });
  it('a first-day card finishes its steps, then goes to days', () => {
    const seen = conv(3, { last: T - 4 * H }); // its third step (4 h)
    const next = f.review(seen, F.GOOD, T);
    assert.equal(next.state, 2);
    assert.ok(next.due - next.last >= DAY);
  });
});
