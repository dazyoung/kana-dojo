// Progress format 7 (js/merge.js): FSRS cards, packed for storage, and converting cards from earlier formats.
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const M = require('../../js/merge.js');
const F = require('../../js/fsrs.js');

const DAY = 864e5, H = 3600e3, MIN = 60e3;
const T = Date.UTC(2026, 11, 1, 9);
const close = (a, b, eps = 1e-4) => assert.ok(Math.abs(a - b) < eps, `${a} vs ${b}`);
const card1 = (p) => p.cards['あ|read'];
const fsrsCard = (x = {}) => ({ state: 2, step: 0, stab: 12.5, diff: 6.25, due: T + 12 * DAY, ok: 5, bad: 0, last: T, t: T, at: T - DAY, ...x });
const bytes = (o) => Buffer.byteLength(JSON.stringify(o));
const roundTrip = (p) => M.clean(JSON.parse(JSON.stringify(M.pack(p))));

describe('converting level cards', () => {
  const old = (level, extra = {}) => ({ v: 4, gen: 0, cards: { 'あ|read': { level, due: T + 5 * DAY, ok: 4, bad: 1, last: T - DAY, t: T - DAY, at: T - 9 * DAY, ...extra } }, log: {} });
  it('takes stability from the level interval and keeps the due date', () => {
    const c = card1(M.clean(old(10), 'dev'));
    assert.equal(c.stab, 30);
    assert.equal(c.state, 2);
    assert.equal(c.due, T + 5 * DAY);
    assert.equal(c.diff, 5);
    assert.deepEqual([c.ok, c.bad, c.last, c.t, c.at], [4, 1, T - DAY, T - DAY, T - 9 * DAY]);
    assert.equal(card1(M.clean(old(12), 'dev')).stab, 120);
    assert.equal(card1(M.clean(old(5), 'dev')).stab, 1);
  });
  it('treats the first-day levels as learning, carrying on from their step, and level 0 as new', () => {
    for (const level of [1, 2, 3, 4]) {
      const c = card1(M.clean(old(level), 'dev'));
      assert.equal(c.state, 1);
      assert.equal(c.step, level - 1);
    }
    close(card1(M.clean(old(2), 'dev')).stab, 1 / 24, 1e-3);
    assert.equal(card1(M.clean(old(0), 'dev')).state, 0);
  });
  it('converts the oldest formats through their level map first', () => {
    const p = old(8); p.v = 2;
    assert.equal(card1(M.clean(p, 'dev')).stab, 60); // old level 8 → level 11
  });
  it('converts level cards card by card, every time, even inside a newer record', () => {
    for (const v of [5, 6, 7]) {
      const p = M.clean({ v, gen: 0, cards: { 'あ|read': fsrsCard(), 'い|read': { level: 9, due: T, ok: 1, bad: 0, last: T, t: T } }, log: {} });
      assert.deepEqual(card1(p), fsrsCard());
      assert.equal(p.cards['い|read'].state, 2);
      assert.equal(p.cards['い|read'].stab, 14);
    }
  });
  it('bounds card values, and cleaning twice changes nothing', () => {
    const p = { v: 6, gen: 0, cards: { 'あ|read': { state: 2, stab: 12.5, diff: 99, due: T, ok: 1, bad: 0, last: T, t: T, at: T } }, log: {} };
    const c = card1(M.clean(p, 'dev'));
    assert.equal(c.stab, 12.5);
    assert.equal(c.diff, 10);
    assert.equal(c.step, 0, 'cards from before `step` start at 0');
    assert.deepEqual(M.clean(M.clean(p, 'dev'), 'dev'), M.clean(p, 'dev'));
  });
});

describe('format 5 and 6 cards (FSRS, stored unpacked at full precision)', () => {
  // As #15's pages wrote them: no `step`, full-precision numbers, a fractional due.
  const v5 = { state: 2, stab: 53.62691234, diff: 6.35748671, due: T + 53.3 * DAY + 0.8135, ok: 9, bad: 2, last: T, t: T + 5, at: T - 30 * DAY + 12345 };
  it('round to what packing keeps', () => {
    const c = M.cleanCard(v5);
    assert.equal(c.stab, 53.6, '3 significant digits');
    assert.equal(c.diff, 6.36, '2 decimals');
    assert.equal(c.due, T + Math.round(53.3 * DAY / MIN) * MIN, 'due to the minute after the last review');
    assert.equal(c.at, T - 30 * DAY, 'learned: to the minute');
    assert.equal(c.t, T + 5, 'the time of the change is kept to the millisecond, for merging');
    assert.equal(c.last, T);
    assert.equal(M.cleanCard(fsrsCard({ stab: 0.00001 })).stab, 0.001);
    assert.equal(M.cleanCard(fsrsCard({ at: 0 })).at, 0, 'learned before that was recorded');
  });
  it('convert from a format 5 record, and from one mixing every kind of card', () => {
    const five = M.clean({ v: 5, gen: 2, cards: { 'あ|read': v5 }, log: {} });
    assert.equal(five.v, M.FORMAT);
    assert.deepEqual(card1(five), M.cleanCard(v5));
    const mixed = M.clean({
      v: 7, gen: 2, log: {},
      cards: { 'あ|read': v5, 'い|read': { level: 10, due: T, ok: 3, bad: 0, last: T - 30 * DAY, t: T - 30 * DAY } },
      c: { 'う': { r: M.pack(M.clean({ v: 7, gen: 2, cards: { 'う|read': fsrsCard() }, log: {} })).c['う'].r } },
    });
    assert.deepEqual(Object.keys(mixed.cards).sort(), ['あ|read', 'い|read', 'う|read']);
    assert.equal(mixed.cards['い|read'].stab, 30);
    assert.deepEqual(mixed.cards['う|read'], fsrsCard());
  });
});

describe('packing', () => {
  const sample = () => M.clean({
    v: 6, gen: 7, log: { '2026-12-01': { abc: { n: 3, ok: 2 } } },
    cards: {
      'あ|read': fsrsCard(),
      'あ|write': fsrsCard({ state: 1, step: 2, stab: 0.775, diff: 7.39, due: T + 4 * H, ok: 2, bad: 1 }),
      '日|meaning': fsrsCard({ state: 3, stab: 0.608, due: T + H, at: 0 }),
      'w:今日:きょう|reading': fsrsCard({ t: T + 1234, ok: 0 }), // practised since the last review
      'か|listen': fsrsCard(), // a skill this version doesn't know
      '__proto__|read': fsrsCard(),
    },
    words: { 'w:今日:きょう': { src: 'jlpt', at: T, t: T, tag: 'N5' } },
    prefs: { dailyGoal: { v: 10, t: T } },
  });
  it('reads back exactly what it packed', () => {
    const p = sample();
    assert.deepEqual(roundTrip(p), p);
    assert.ok(M.same(roundTrip(p), p));
  });
  it('groups cards by unit as short arrays, leaving off zeros at the end', () => {
    const packed = M.pack(sample());
    assert.equal(packed.v, M.FORMAT);
    assert.equal(packed.cards, undefined);
    assert.deepEqual(Object.keys(packed.c['あ']), ['r', 'w']);
    assert.deepEqual(Object.keys(packed.c['w:今日:きょう']), ['y']);
    assert.deepEqual(Object.keys(packed.c['か']), ['listen']);
    assert.deepEqual(packed.c['あ'].r, [2, 12.5, 6.25, T - Date.UTC(2020, 0, 1), 12 * 1440, (T - DAY - Date.UTC(2020, 0, 1)) / MIN, 5]);
    assert.equal(packed.c['あ'].w[0], 1 + 4 * 2, 'state and step together');
    assert.deepEqual(packed.words, sample().words);
    assert.equal(Object.getPrototypeOf({}).r, undefined, 'a unit called __proto__ is just a unit');
  });
  it('takes the newer of a card found both packed and unpacked', () => {
    const p = M.pack(M.clean({ v: 7, gen: 0, cards: { 'あ|read': fsrsCard({ t: T + H, stab: 20 }) }, log: {} }));
    p.cards = { 'あ|read': fsrsCard() };
    assert.equal(card1(M.clean(p)).stab, 20);
  });
  it('keeps a learner with every JLPT card well under the limits', () => {
    // Every kana, JLPT kanji and JLPT word learned (23,097 cards), with 1,000 days of answers.
    const w = {};
    vm.createContext(w);
    w.window = w;
    for (const f of ['kana.js', 'kanji.js', 'vocab.js']) vm.runInContext(fs.readFileSync(path.join(__dirname, '../../data', f), 'utf8'), w);
    let s = 1;
    const rnd = () => ((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648);
    const cards = {}, log = {};
    const add = (unit, skills) => {
      for (const sk of skills) {
        const last = Math.round(T - rnd() * 2e10), stab = 0.5 + rnd() * rnd() * 600;
        cards[`${unit}|${sk}`] = { state: 2, step: 0, stab, diff: 1 + rnd() * 9, due: last + Math.round(stab) * DAY,
          ok: 3 + Math.floor(rnd() * 40), bad: Math.floor(rnd() * rnd() * 10), last, t: last, at: Math.round(last - rnd() * 3e10) };
      }
    };
    for (const u of Object.keys(w.KANA.info)) add(u, ['read', 'write']);
    for (const lv of Object.values(w.KANJI.levels)) for (const k of lv) add(k, ['meaning', 'reading', 'write']);
    for (const lv of Object.values(w.VOCAB)) for (const [word, reading] of lv) add(`w:${word}:${reading}`, ['meaning', 'reading']);
    for (let d = 0; d < 1000; d++) log[new Date(T - d * DAY).toISOString().slice(0, 10)] = { k3j9x0p2qa: { n: 120, ok: 100 } };
    const p = M.clean({ v: 6, gen: 1, cards, log });
    assert.equal(Object.keys(p.cards).length, 23097);
    const packed = M.pack(p);
    assert.ok(bytes(packed) < 1.5e6, `${bytes(packed)} bytes`);
    assert.ok(JSON.stringify(packed).length < 1.4e6, 'characters, as the browser stores them');
    assert.ok(bytes(p) > 2.5 * bytes(packed), 'unpacked it would be far bigger');
    assert.deepEqual(roundTrip(p), p);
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
    for (const [a, b] of [[mine, newer], [roundTrip(newer), mine]]) assert.equal(card1(M.merge(a, b)).t, T + H, 'packed or not');
  });
  it('gives the same result either way round when cards differ only in their FSRS state', () => {
    for (const diff of [{ stab: 13 }, { diff: 7 }, { state: 3 }, { state: 1, step: 1 }, { due: T + 11 * DAY }]) {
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
