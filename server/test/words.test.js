// My words: the progress format's words, inbox and prefs (js/merge.js), the queue and daily-goal rules
// (js/words.js), syncing them through accounts.js, and the dictionary look-up (server/dictionary.js).
'use strict';
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const M = require('../../js/merge');
const W = require('../../js/words');
const { openStore } = require('../store');
const { accounts } = require('../accounts');
const { openDictionary, parseEntry } = require('../dictionary');

const card = (t) => ({ state: 2, stab: 1, diff: 5, due: t + 3600e3, ok: 1, bad: 0, last: t, t, at: t });
const prog = (extra = {}, gen = 0) => M.clean({ v: M.FORMAT, gen, cards: {}, log: {}, ...extra });
const word = (t, more = {}) => ({ src: 'typed', at: t, t, ...more });

describe('progress format: words, inbox and prefs', () => {
  it('converts format 5 and older progress, which have none of them', () => {
    const T = Date.UTC(2026, 10, 1, 9); // cards keep `at` to the minute: a real time, not 10 ms after 1970
    const p = M.clean({ v: 5, gen: 3, cards: { 'あ|read': card(T) }, log: {} });
    assert.equal(p.v, M.FORMAT);
    assert.deepEqual([p.words, p.inbox, p.prefs], [{}, {}, {}]);
    assert.deepEqual(p.cards['あ|read'], { ...card(T), step: 0 }, 'FSRS cards are kept as they are (step 0 when missing)');
    assert.equal(p.gen, 3);
    const old = M.clean({ v: 4, gen: 0, cards: { 'あ|read': { level: 6, due: 50, ok: 1, bad: 0, last: 10, t: 10, at: 10 } }, log: {} });
    assert.deepEqual([old.words, old.inbox, old.prefs], [{}, {}, {}]);
    assert.equal(old.cards['あ|read'].stab, 2, 'format 4 levels still convert to FSRS');
  });

  it('cleans what it keeps and drops what it can’t use', () => {
    const p = prog({
      words: {
        'w:紙:かみ': { src: 'captured', at: 5, t: 6, tag: ' N5 ', m: 'paper', s: '紙をください。', k: true, junk: 1 },
        'w:犬:いぬ': { src: 'somewhere', at: 7 },
        'w:猫:ねこ': { del: 1, at: 1, t: 9, m: 'cat', s: 'gone' },
        'not a word id': { src: 'typed', at: 1, t: 1 },
        [`w:${'語'.repeat(57)}:ご`]: { src: 'typed', at: 1, t: 1 }, // too long to have cards
        'w:x:y': 'not an object',
      },
      inbox: { abc123: { x: ' かみ ', at: 1, via: 'shortcut' }, def456: { x: '', at: 1, t: 1 }, BAD: { x: 'x', at: 1, t: 1 }, ghi789: { del: 1, x: 'gone', at: 1, t: 2 } },
      prefs: { dailyGoal: { v: 12.4, t: 3 }, retention: { v: 0.9, t: 1 }, theme: { v: 'dark', t: 1 }, on: { v: true, t: 1 }, obj: { v: {}, t: 1 }, 'Bad-Key': { v: 1, t: 1 } },
    });
    assert.deepEqual(p.words, {
      'w:紙:かみ': { src: 'captured', at: 5, t: 6, tag: 'N5', m: 'paper', s: '紙をください。', k: 1 },
      'w:犬:いぬ': { src: 'typed', at: 7, t: 7 },
      'w:猫:ねこ': { del: 1, at: 1, t: 9 },
    });
    assert.deepEqual(p.inbox, { abc123: { x: 'かみ', at: 1, t: 1, via: 'shortcut' }, ghi789: { del: 1, at: 1, t: 2 } });
    assert.deepEqual(p.prefs, { dailyGoal: { v: 12, t: 3 }, retention: { v: 0.9, t: 1 }, theme: { v: 'dark', t: 1 }, on: { v: true, t: 1 } });
    assert.deepEqual(prog({ prefs: { dailyGoal: { v: 500, t: 1 } } }).prefs, {}, 'a daily goal over 200 is dropped');
  });

  it('keeps live inbox items before removed ones when there are too many', () => {
    const inbox = {};
    for (let i = 0; i < 600; i++) inbox[`item${String(i).padStart(4, '0')}`] = i % 2 ? { x: 'w', at: i, t: i } : { del: 1, at: i, t: i };
    const p = prog({ inbox });
    assert.equal(Object.keys(p.inbox).length, 500);
    assert.equal(Object.values(p.inbox).filter((e) => !e.del).length, 300);
    assert.ok(p.inbox.item0598 && !p.inbox.item0000, 'the newest removed ones are kept');
  });

  it('keeps text short, so a big pool still fits', () => {
    const long = 'あ'.repeat(300);
    const p = prog({ words: { 'w:紙:かみ': word(1, { m: long, s: long, tag: long }) }, inbox: { abc123: { x: long, s: long, at: 1, t: 1 } } });
    const w = p.words['w:紙:かみ'], i = p.inbox.abc123;
    assert.deepEqual([w.m.length, w.s.length, w.tag.length, i.x.length, i.s.length], [M.TEXT.m, M.TEXT.s, M.TEXT.tag, M.TEXT.x, M.TEXT.s]);
    // 2,000 words of your own, each with a meaning, a sentence and its two cards, stay well under the server's 4 MiB.
    const words = {}, cards = {};
    const c = { state: 2, stab: 12.345678, diff: 5.28243442, due: 2e12, ok: 4, bad: 1, last: 1.8e12, t: 1.8e12, at: 1.79e12 };
    for (let n = 0; n < 2000; n++) {
      const id = `w:語${n.toString(36)}葉:ご${n.toString(36)}ば`;
      words[id] = word(1.8e12 + n, { m: 'a made-up meaning, with a second gloss', s: '昨日、駅の近くの本屋でこの言葉を初めて見かけました。' });
      cards[id + '|meaning'] = c; cards[id + '|reading'] = c;
    }
    const big = prog({ words, cards });
    assert.ok(Buffer.byteLength(JSON.stringify(big.words)) < 500e3);
    assert.ok(Buffer.byteLength(JSON.stringify(big)) < 1.2e6);
  });

  it('merges per entry, the newer change winning, in either order', () => {
    const a = prog({ words: { 'w:紙:かみ': word(10, { m: 'paper' }), 'w:犬:いぬ': word(10) }, prefs: { dailyGoal: { v: 5, t: 20 } } });
    const b = prog({ words: { 'w:紙:かみ': word(10, { t: 30, s: 'sentence' }), 'w:猫:ねこ': word(15) }, prefs: { dailyGoal: { v: 15, t: 10 } }, inbox: { abc123: { x: 'かみ', at: 1, t: 1 } } });
    const ab = M.merge(a, b), ba = M.merge(b, a);
    assert.ok(M.same(ab, ba));
    assert.deepEqual(ab.words['w:紙:かみ'], { src: 'typed', at: 10, t: 30, s: 'sentence' });
    assert.deepEqual(Object.keys(ab.words).sort(), ['w:犬:いぬ', 'w:猫:ねこ', 'w:紙:かみ']);
    assert.equal(ab.prefs.dailyGoal.v, 5);
    assert.equal(ab.inbox.abc123.x, 'かみ');
    // Same time, different contents: every device picks the same one.
    const c = prog({ words: { 'w:犬:いぬ': word(10, { m: 'dog' }) } });
    assert.ok(M.same(M.merge(a, c), M.merge(c, a)));
  });

  it('keeps everything when the other side has none of it (an older page or server)', () => {
    const mine = prog({ words: { 'w:紙:かみ': word(10) }, inbox: { abc123: { x: 'かみ', at: 1, t: 1 } }, prefs: { dailyGoal: { v: 15, t: 1 } } });
    const older = M.clean({ v: 5, gen: 0, cards: { 'あ|read': card(5) }, log: {} });
    for (const m of [M.merge(mine, older), M.merge(older, mine)]) {
      assert.ok(m.words['w:紙:かみ'] && m.inbox.abc123 && m.prefs.dailyGoal && m.cards['あ|read']);
    }
  });

  it('a removal stays removed, until the word is added again later', () => {
    const added = prog({ words: { 'w:紙:かみ': word(10, { m: 'paper' }) } });
    const removed = prog({ words: { 'w:紙:かみ': { del: 1, at: 10, t: 20 } } });
    assert.deepEqual(M.merge(added, removed).words['w:紙:かみ'], { del: 1, at: 10, t: 20 });
    assert.deepEqual(M.merge(removed, added).words['w:紙:かみ'], { del: 1, at: 10, t: 20 });
    const again = prog({ words: { 'w:紙:かみ': word(30) } });
    assert.deepEqual(M.merge(removed, again).words['w:紙:かみ'], word(30));
  });

  it('notices changes to words, inbox and prefs', () => {
    const a = prog({ words: { 'w:紙:かみ': word(10) } });
    assert.ok(M.same(a, M.copy(a)));
    assert.ok(!M.same(a, prog({ words: { 'w:紙:かみ': word(10, { s: 'x' }) } })));
    assert.ok(!M.same(a, prog({ words: { 'w:紙:かみ': word(10) }, prefs: { dailyGoal: { v: 5, t: 1 } } })));
    assert.ok(!M.same(a, prog({ words: { 'w:紙:かみ': word(10) }, inbox: { abc123: { x: 'a', at: 1, t: 1 } } })));
  });

  it('a reset (newer generation) replaces the pool too', () => {
    const a = prog({ words: { 'w:紙:かみ': word(10) } }, 0);
    const reset = prog({}, 100);
    assert.deepEqual(M.merge(a, reset).words, {});
    assert.equal(M.stats(a).words, 1);
  });
});

describe('My words rules', () => {
  const dayOf = (t) => new Date(t).toISOString().slice(0, 10);

  it('queues captured words first, then oldest first, leaving out learned and removed words', () => {
    const words = {
      'w:a:a': word(30), 'w:b:b': word(10), 'w:c:c': word(50, { src: 'captured' }), 'w:d:d': word(5),
      'w:e:e': { del: 1, at: 1, t: 2 }, 'w:f:f': word(40, { src: 'captured' }),
    };
    assert.deepEqual(W.queue(words, (id) => id === 'w:d:d'), ['w:f:f', 'w:c:c', 'w:b:b', 'w:a:a']);
  });

  it('counts the words first learned on a day', () => {
    const day = Date.UTC(2026, 11, 12, 10);
    const cards = {
      'w:紙:かみ|meaning': card(day), 'w:紙:かみ|reading': card(day), 'w:犬:いぬ|meaning': card(day - 86400e3),
      '日|meaning': card(day), 'あ|read': card(day), 'w:猫:ねこ|meaning': { ...card(day), at: 0 },
    };
    assert.equal(W.learnedOn(cards, '2026-12-12', dayOf), 1);
    assert.equal(W.learnedOn(cards, '2026-12-11', dayOf), 1);
  });

  it('lets new words start only when reviews are done and the goal isn’t met', () => {
    const base = { goal: 10, doneToday: 3, dueNow: 0, dueDay: 40, queued: 20 };
    assert.deepEqual(W.gate(base), { state: 'ready', n: W.BATCH });
    assert.deepEqual(W.gate({ ...base, doneToday: 8 }), { state: 'ready', n: 2 });
    assert.deepEqual(W.gate({ ...base, queued: 1 }), { state: 'ready', n: 1 });
    assert.equal(W.gate({ ...base, dueNow: 4 }).state, 'reviews');
    assert.equal(W.gate({ ...base, dueDay: W.pileLimit(10) + 1 }).state, 'piled');
    assert.equal(W.gate({ ...base, doneToday: 10 }).state, 'done');
    assert.equal(W.gate({ ...base, queued: 0 }).state, 'empty');
    assert.equal(W.gate({ ...base, goal: 0 }).state, 'off');
    assert.equal(W.goalOf({}), W.DEFAULT_GOAL);
    assert.equal(W.goalOf({ dailyGoal: { v: 0, t: 1 } }), 0);
  });

  it('estimates minutes a day for each goal', () => {
    assert.deepEqual(W.GOALS.map(W.minutesFor), [10, 21, 31, 42]);
  });

  it('works out how long each JLPT level takes, each counting the ones before it', () => {
    const left = [{ level: 5, n: 100 }, { level: 4, n: 0 }, { level: 3, n: 1000 }, { level: 2, n: 7 }];
    assert.deepEqual(W.levelDays(left, 0, 10), [10, 0, 110, 111], 'a level with nothing left is done (0)');
    assert.deepEqual(W.levelDays(left, 20, 10), [12, 0, 112, 113], 'own words queued first push every level back');
    assert.deepEqual(W.levelDays(left, 0, 15), [7, 0, 74, 74], 'part days round up');
    assert.deepEqual(W.levelDays(left, 5, 0), [null, null, null, null], 'no goal, no end');
  });

  it('says a number of days briefly', () => {
    assert.deepEqual([1, 2, 13, 14, 60, 61, 300, 700, 730, 913, 3650].map(W.spanText),
      ['1 day', '2 days', '13 days', '2 wk', '9 wk', '2 mo', '10 mo', '23 mo', '2 yr', '2.5 yr', '10 yr']);
  });

  it('fits a dictionary meaning into the space a word keeps', () => {
    assert.equal(W.fitMeaning(['paper'], 200), 'paper');
    assert.equal(W.fitMeaning(['to eat', 'to live on'], 200), 'to eat; to live on');
    assert.equal(W.fitMeaning(['to eat', 'x'.repeat(200)], 200), 'to eat', 'whole senses only');
    assert.equal(W.fitMeaning(['to adopt (a method, proposal, etc.), to take (a measure, etc.)'], 40), 'to adopt (a method, proposal, etc.)…');
    assert.equal(W.fitMeaning(['x'.repeat(300)], 200).length, 200);
    assert.equal(W.fitMeaning([], 200), '');
  });
});

describe('syncing My words through an account', () => {
  it('keeps the pool, removals and the goal across devices, old and new', async () => {
    let t = Date.UTC(2026, 11, 12, 9);
    const store = openStore({ kind: 'sqlite', file: path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'kana-words-')), 'test.db') });
    const a = accounts(store, { now: () => t });
    const { id } = await a.createUser('words', 'password123');
    // Device 1 adds two words and sets a goal.
    await a.syncProgress(id, prog({ words: { 'w:紙:かみ': word(t, { s: '紙をください。' }), 'w:犬:いぬ': word(t) }, prefs: { dailyGoal: { v: 15, t } } }));
    // Progress in format 5, from before My words, arrives: nothing is lost.
    t += 1000;
    let got = await a.syncProgress(id, { v: 5, gen: 0, cards: { 'あ|read': card(t) }, log: {} });
    assert.deepEqual(Object.keys(got.words).sort(), ['w:犬:いぬ', 'w:紙:かみ']);
    assert.equal(got.prefs.dailyGoal.v, 15);
    // Device 2 removes 犬; device 1, which still has it, syncs again: it stays removed.
    t += 1000;
    await a.syncProgress(id, prog({ words: { 'w:犬:いぬ': { del: 1, at: t - 2000, t } } }));
    got = await a.syncProgress(id, prog({ words: { 'w:紙:かみ': word(t - 2000, { s: '紙をください。' }), 'w:犬:いぬ': word(t - 2000) } }));
    assert.equal(got.words['w:犬:いぬ'].del, 1);
    assert.equal(M.stats(got).words, 1);
    // A pool with no cards yet is still worth a snapshot before a reset.
    t += 86400e3;
    await a.syncProgress(id, prog({}, t));
    assert.ok((await a.listSnapshots(id)).length >= 1);
    await store.close();
  });
});

describe('dictionary look-up', () => {
  const d = openDictionary();
  const first = (q) => d.lookup(q).results[0];
  const has = (q, w, r) => d.lookup(q).results.some((x) => x.word === w && x.reading === r);

  it('finds words by kanji, kana and romaji', () => {
    assert.deepEqual(first('紙'), { word: '紙', reading: 'かみ', meanings: ['paper'], pos: ['n'], common: true, jlpt: 5, forms: [] });
    for (const [w] of [['紙'], ['髪'], ['神']]) assert.ok(has('かみ', w, 'かみ'), w);
    assert.equal(first('taberu').word, '食べる');
    assert.equal(first('TABERU').word, '食べる');
    assert.equal(first('ｔａｂｅｒｕ').word, '食べる');
  });

  it('finds words written in katakana either way', () => {
    assert.equal(first('コーヒー').word, 'コーヒー');
    assert.equal(first('こーひー').word, 'コーヒー');
    assert.equal(first('koohii').word, 'コーヒー');
  });

  it('finds romaji typed without long vowels, and words still being typed', () => {
    assert.ok(has('tokyo', '東京', 'とうきょう'));
    assert.equal(first('ramen').word, 'ラーメン');
    assert.equal(first('ra-men').word, 'ラーメン');
    assert.equal(first('kohi').word, 'コーヒー');
    assert.equal(first('hon').word, '本', 'what was typed comes before a guessed long vowel (保温 ほおん)');
    assert.ok(d.lookup('tabe').results.some((x) => x.word === '食べる'));
    assert.ok(d.lookup('tab').results.some((x) => x.reading.startsWith('たべ') || x.reading.startsWith('たび')));
  });

  it('uses the usual spelling and reading, and the JLPT list’s where it has the word', () => {
    assert.deepEqual([first('今日').word, first('今日').reading, first('今日').jlpt], ['今日', 'きょう', 5]);
    assert.equal(first('ありがとう').word, 'ありがとう'); // usually written in kana
    assert.equal(first('koko').word, 'ここ', 'here, not 九’s rare reading ここ');
    const k = first('kakaru');
    assert.equal(W.wordId(k.word, k.reading), 'w:かかる:かかる'); // the JLPT list's card
  });

  it('finds the Japanese for an English word, most useful first', () => {
    const en = (q) => d.lookup(q).english.map((x) => x.word);
    assert.deepEqual(d.lookup('water').english[0], { word: '水', reading: 'みず', meanings: d.lookup('water').english[0].meanings,
      pos: ['n'], common: true, jlpt: 5, forms: [] });
    assert.equal(en('eat')[0], '食べる');
    assert.equal(en('to eat')[0], '食べる', '"to" in front of a verb is fine');
    assert.equal(en('TO EAT')[0], '食べる');
    assert.equal(en('book')[0], '本', 'a JLPT N5 word before less common ones meaning the same');
    assert.equal(en('dog')[0], '犬', 'brackets inside a meaning, even nested, don’t get in the way');
    assert.equal(en('teacher')[0], '先生', 'English that isn’t romaji at all');
    assert.ok(en('hot water').includes('湯'), 'phrases');
    assert.equal(en('living room')[0], '居間');
  });

  it('answers romaji and English together, without repeating a word', () => {
    const r = d.lookup('sake');
    assert.equal(r.exact, true);
    assert.equal(r.results[0].word, '酒', 'romaji: さけ');
    assert.ok(r.english.some((x) => x.word === 'お酒'), 'English: the drink');
    assert.ok(!r.english.some((x) => x.word === '酒' && x.reading === 'さけ'), 'already among the romaji results');
    assert.equal(d.lookup('water').exact, false);
    assert.deepEqual(d.lookup('mizu').english, [], 'whole-word romaji: not every gloss that spells it out (mizu yokan)');
    assert.equal(d.lookup('go').english[0].word, '行く', 'but a meaning that is exactly it still counts');
    assert.deepEqual(d.lookup('食べる').english, [], 'Japanese typed in isn’t looked up as English');
    assert.deepEqual(d.lookup('xqzw').english, []);
    assert.deepEqual(d.lookup('to').english, [], 'little words alone find nothing');
  });

  it('answers nothing for nothing', () => {
    assert.deepEqual(d.lookup('').results, []);
    assert.deepEqual(d.lookup('   ').results, []);
    assert.deepEqual(d.lookup('zzzzqqqq').results, []);
    assert.ok(d.lookup('あ'.repeat(100)).results.length === 0);
  });

  it('reads the file’s entry lines', () => {
    const e = parseEntry('50\tu\t~明かん;=開かん#99\tあかん;アカン@;かい#60@1\texp\tuseless, no good|cannot');
    assert.equal(e.rank, 50);
    assert.ok(e.uk);
    assert.deepEqual(e.kanji, [{ form: '明かん', odd: true, hidden: false, rank: 50 }, { form: '開かん', odd: true, hidden: true, rank: 99 }]);
    assert.deepEqual(e.readings.map((r) => [r.form, r.rank, r.none, r.only]), [['あかん', 50, false, null], ['アカン', 50, true, null], ['かい', 60, false, [1]]]);
    assert.deepEqual(e.senses, ['useless, no good', 'cannot']);
  });
});
