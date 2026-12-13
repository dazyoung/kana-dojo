// Dictionary look-up for My words: JMdict, shortened by tools/build_dictionary.py into server/dict/jmdict.txt.
// Look up by kanji, kana or romaji, or by an English meaning; each result is a word and reading to learn, with its
// meanings.
//
// The file stays in memory as it was read (a Buffer, ~18 MB). On first use an index of every kanji form and
// reading (katakana as hiragana) is built: one string of sorted keys plus offsets, ~10 MB, in about half a
// second. A look-up is then a binary search for the exact key and the keys that start with it. Looking up by meaning
// uses a second index, of the English words in each entry's senses, built the first time it's needed (~1 s).
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..');
const FILE = path.join(__dirname, 'dict', 'jmdict.txt');
const MAX_QUERY = 40;

// The browser's kana tables and romaji converter (data/kana.js, js/romaji.js) and JLPT word list (data/vocab.js),
// run in a sandbox of their own.
function browserScripts(files) {
  const sandbox = { window: {} };
  vm.createContext(sandbox);
  for (const f of files) vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), sandbox, { filename: f });
  return sandbox.window;
}

const R = browserScripts(['data/kana.js', 'js/romaji.js']).Romaji;
const hira = (s) => s.replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));
// The vowel each kana ends in, so a long-vowel mark can be compared as that vowel: こーひー as こおひい.
const VOWEL = { ぁ: 'あ', ぃ: 'い', ぅ: 'う', ぇ: 'え', ぉ: 'お', ゃ: 'あ', ゅ: 'う', ょ: 'お', ゎ: 'あ' };
for (const ch of 'あいうえおかきくけこがぎぐげごさしすせそざじずぜぞたちつてとだぢづでどなにぬねのはひふへほばびぶべぼぱぴぷぺぽまみむめもやゆよらりるれろわを') {
  VOWEL[ch] = { a: 'あ', i: 'い', u: 'う', e: 'え', o: 'お' }[R.kanaToRomaji(ch).slice(-1)];
}
const longVowels = (s) => (s.includes('ー') ? s.replace(/(.)ー/g, (m, c) => c + (VOWEL[c] || 'ー')).replace(/(.)ー/g, (m, c) => c + (VOWEL[c] || 'ー')) : s);
// What a form or a query is compared as: full-width letters as ASCII, lower case, katakana as hiragana, long-vowel
// marks as the vowel, no spaces or ～ placeholders.
const keyOf = (s) => longVowels(hira(String(s).normalize('NFKC').toLowerCase().replace(/[\s～〜~・]/g, '')));
const strip = (f) => f.replace(/^[~=]/, '').replace(/[#@].*$/, '');

// One line of the file (see tools/build_dictionary.py) →
//   { rank, uk, kanji: [{ form, odd, hidden, rank }], readings: [{ form, odd, hidden, rank, only: [kanji numbers] | null, none }], pos, senses }
function parseEntry(line) {
  const [rank, flags, kanji, readings, pos, senses] = line.split('\t');
  const mark = (f) => {
    const own = /#(\d+)/.exec(f);
    return { form: strip(f), odd: f[0] === '~' || f[0] === '=', hidden: f[0] === '=', rank: own ? Number(own[1]) : Number(rank) };
  };
  return {
    rank: Number(rank),
    uk: flags.includes('u'),
    kanji: kanji ? kanji.split(';').map(mark) : [],
    readings: readings.split(';').map((r) => {
      const [f, restr] = r.split('@');
      return { ...mark(f), none: restr === '', only: restr ? restr.split(',').map(Number) : null };
    }),
    pos: pos ? pos.split(',') : [],
    senses: senses.split('|'),
  };
}

function openDictionary({ file = FILE } = {}) {
  let data = null;
  let jlpt = null;

  function load() {
    if (data) return data;
    const t0 = Date.now();
    const buf = fs.readFileSync(file);
    const starts = [];
    const pairs = []; // [key, entry number]
    let pos = 0;
    while (pos < buf.length) {
      let end = buf.indexOf(10, pos);
      if (end < 0) end = buf.length;
      if (buf[pos] !== 35) { // "#": a comment
        const n = starts.length;
        starts.push(pos);
        // Only the kanji forms and readings (the 3rd and 4th fields) are needed for the index.
        const t1 = buf.indexOf(9, pos), t2 = buf.indexOf(9, t1 + 1), t3 = buf.indexOf(9, t2 + 1), t4 = buf.indexOf(9, t3 + 1);
        const forms = buf.toString('utf8', t2 + 1, t4).replace('\t', ';').split(';');
        const seen = new Set();
        for (const f of forms) {
          const k = f && keyOf(strip(f));
          if (k && !seen.has(k)) { seen.add(k); pairs.push([k, n]); }
        }
      }
      pos = end + 1;
    }
    pairs.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] - b[1]));
    const keyStarts = new Uint32Array(pairs.length + 1);
    const ids = new Uint32Array(pairs.length);
    let at = 0;
    pairs.forEach(([k, n], i) => { keyStarts[i] = at; at += k.length; ids[i] = n; });
    keyStarts[pairs.length] = at;
    const keys = pairs.map((p) => p[0]).join('');
    const V = browserScripts(['data/vocab.js']).VOCAB;
    jlpt = new Map();
    for (const lv of [5, 4, 3, 2, 1]) for (const [w, r] of V[lv] || []) if (!jlpt.has(`${w}|${r}`)) jlpt.set(`${w}|${r}`, lv);
    data = { buf, starts: Uint32Array.from(starts), keys, keyStarts, ids, count: ids.length, ms: Date.now() - t0 };
    return data;
  }

  const keyAt = (d, i) => d.keys.slice(d.keyStarts[i], d.keyStarts[i + 1]);
  // The first index whose key is >= k.
  function lowerBound(d, k) {
    let lo = 0, hi = d.count;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (keyAt(d, mid) < k) lo = mid + 1; else hi = mid;
    }
    return lo;
  }
  function entry(d, n) {
    const s = d.starts[n];
    let e = d.buf.indexOf(10, s);
    if (e < 0) e = d.buf.length;
    return parseEntry(d.buf.toString('utf8', s, e));
  }

  // Romaji typed without its long vowels (tokyo for とうきょう, ramen for ラーメン): the readings it could be, at
  // most MAX_VARIANTS. After each kana its vowel may be long: written あ い う え/い お/う (ー counts as the vowel).
  const LONG = { あ: ['あ'], い: ['い'], う: ['う'], え: ['い', 'え'], お: ['う', 'お'] };
  const MAX_VARIANTS = 200;
  function longVowelVariants(kana) {
    let out = [''];
    for (let i = 0; i < kana.length; i++) {
      const c = kana[i], v = VOWEL[c];
      const adds = v && !LONG[v].includes(kana[i + 1]) ? ['', ...LONG[v]] : [''];
      if (out.length * adds.length > MAX_VARIANTS) { out = out.map((s) => s + c); continue; }
      out = out.flatMap((s) => adds.map((a) => s + c + a));
    }
    return out;
  }

  // What was typed → { key: what to look up, romaji: whether it was romaji, starts: the keys words may start with }.
  // Romaji still being typed ("tab") ends in a consonant: words may start with たば, たび, たぶ, たべ or たぼ.
  function readQuery(q) {
    const raw = String(q || '').normalize('NFKC').trim().slice(0, MAX_QUERY);
    if (/^[a-z'’.\-\s āīūēō]+$/i.test(raw)) {
      const typed = R.clean(raw); // a dash is a long vowel: ra-men → らーめん
      const kana = keyOf(R.romajiToKana(typed));
      if (!/[a-z]$/.test(kana)) return { key: kana, romaji: true, starts: [kana] };
      const starts = [...new Set([...'aiueo'].map((v) => keyOf(R.romajiToKana(typed + v))).filter((k) => !/[a-z]/.test(k)))];
      return { key: '', romaji: true, starts };
    }
    const key = keyOf(raw);
    return { key, romaji: false, starts: [key] };
  }

  // The words an entry offers for a key that matched it (the whole key, or its start):
  // { rank: how common the matched form is, choices: [{ word, reading }] most likely first }.
  function choicesFor(e, matched) {
    const plainK = e.kanji.map((k, i) => ({ ...k, i })).filter((k) => !k.odd);
    const readsFor = (ki) => e.readings.filter((r) => !r.none && (!r.only || r.only.includes(ki)));
    const out = [];
    const add = (word, reading) => { if (!out.some((c) => c.word === word && c.reading === reading)) out.push({ word, reading }); };
    const hits = (forms) => {
      const same = forms.filter((f) => keyOf(f.form) === matched);
      return same.length ? same : forms.filter((f) => keyOf(f.form).startsWith(matched));
    };
    const hitK = hits(e.kanji.map((k, i) => ({ ...k, i })));
    const hitR = hits(e.readings);
    if (hitK.length && !hitR.length) {
      // Typed in kanji: that form (or the usual one, if it's an odd spelling) with each of its readings.
      const k = hitK.find((x) => !x.odd) || plainK[0] || hitK[0];
      const rs = readsFor(k.i);
      const plainRs = rs.filter((r) => !r.odd);
      for (const r of (plainRs.length ? plainRs : rs).slice(0, 3)) add(k.form, r.form);
      return { rank: Math.min(...hitK.map((x) => x.rank)), choices: out };
    }
    // Typed in kana: the reading, written the usual way (kana alone if that's how it's usually written).
    const r = hitR.find((x) => !x.hidden) || e.readings.find((x) => !x.odd) || hitR[0];
    if (!r) return { rank: 99, choices: out };
    const ks = r.none ? [] : plainK.filter((k) => !r.only || r.only.includes(k.i));
    if (e.uk || !ks.length) add(r.form, r.form);
    if (ks.length) add(ks[0].form, r.form);
    return { rank: r.rank, choices: out };
  }

  // Line up with the JLPT word list, so a word learned there or here is the same card.
  function jlptOf(e, c, fromKana) {
    const hit = jlpt.get(`${c.word}|${c.reading}`);
    if (hit) return { ...c, jlpt: hit };
    if (!fromKana) return c;
    for (const w of [c.reading, ...e.kanji.map((k) => k.form)]) {
      const lv = jlpt.get(`${w}|${c.reading}`);
      if (lv) return { word: w, reading: c.reading, jlpt: lv };
    }
    return c;
  }

  // The word an entry is usually written as, with its usual reading (for a match on its meaning).
  function usualOf(e) {
    const plainK = e.kanji.map((k, i) => ({ ...k, i })).filter((k) => !k.odd);
    const plainR = e.readings.filter((r) => !r.odd);
    const rs = plainR.length ? plainR : e.readings;
    if (e.uk || !plainK.length) return { word: rs[0].form, reading: rs[0].form };
    const k = plainK[0];
    const r = rs.find((x) => !x.none && (!x.only || x.only.includes(k.i))) || rs[0];
    return { word: k.form, reading: r.form };
  }

  const result = (e, c) => ({
    word: c.word, reading: c.reading, meanings: e.senses, pos: e.pos, common: e.rank < 99, ...(c.jlpt ? { jlpt: c.jlpt } : {}),
    forms: e.kanji.filter((x) => !x.odd && x.form !== c.word).map((x) => x.form).slice(0, 3),
  });

  // ---------- by English meaning ----------
  // The index holds each entry's English words, outside brackets and without little words like "to" and "the":
  // every distinct word once, sorted and joined into one string with offsets, and for each word the entries that
  // use it (ascending). A look-up takes the entries of its rarest word and checks the whole phrase in their senses.
  const STOP = new Set(['a', 'an', 'the', 'to', 'of', 'or', 'and', 'etc', 'e', 'g', 'esp', 'i']);
  const unbracket = (s) => { let t = s, u; while ((u = t.replace(/\([^()]*\)/g, ' ')) !== t) t = u; return t; }; // nested too
  const enText = (s) => unbracket(s.toLowerCase()).replace(/[^a-z0-9' ]+/g, ' ').replace(/\s+/g, ' ').trim();
  // A meaning as it's compared: lower case, no brackets or punctuation, and no "to", "a" or "the" in front.
  const enKey = (s) => enText(s).replace(/^(to|a|an|the) /, '');
  const enWords = (s) => [...new Set(enText(s).split(' ').filter((w) => w && !STOP.has(w)))];
  // A sense's glosses: split at commas that aren't inside brackets.
  const glosses = (sense) => sense.split(/,\s(?![^(]*\))/);
  let en = null;
  function loadEnglish() {
    if (en) return en;
    const d = load();
    const t0 = Date.now();
    const byWord = new Map();
    for (let n = 0; n < d.starts.length; n++) {
      const s = d.starts[n];
      let e = d.buf.indexOf(10, s);
      if (e < 0) e = d.buf.length;
      const t = d.buf.lastIndexOf(9, e); // the senses are the last field
      for (const w of enWords(d.buf.toString('utf8', t + 1, e).replace(/\|/g, ' '))) {
        const list = byWord.get(w);
        if (list) list.push(n); else byWord.set(w, [n]);
      }
    }
    const words = [...byWord.keys()].sort();
    const wordStarts = new Uint32Array(words.length + 1), listStarts = new Uint32Array(words.length + 1);
    let at = 0, total = 0;
    words.forEach((w, i) => { wordStarts[i] = at; at += w.length; listStarts[i] = total; total += byWord.get(w).length; });
    wordStarts[words.length] = at;
    listStarts[words.length] = total;
    const ids = new Uint32Array(total);
    words.forEach((w, i) => ids.set(byWord.get(w), listStarts[i]));
    en = { text: words.join(''), wordStarts, listStarts, ids, count: words.length, ms: Date.now() - t0 };
    return en;
  }
  // The entries whose senses use this English word.
  function entriesWith(x, w) {
    let lo = 0, hi = x.count;
    const at = (i) => x.text.slice(x.wordStarts[i], x.wordStarts[i + 1]);
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (at(mid) < w) lo = mid + 1; else hi = mid;
    }
    return lo < x.count && at(lo) === w ? x.ids.subarray(x.listStarts[lo], x.listStarts[lo + 1]) : new Uint32Array(0);
  }

  // Japanese words with this English meaning, best first. A gloss that is just the meaning ("water") or has it as a
  // whole word or phrase among a few others ("hot water") comes before one where it's lost in a longer gloss, and
  // common words before uncommon ones. Then: the closer gloss, a match in the entry's first sense, and the more
  // useful word: JLPT words first, N5 first, then other common words, most common first.
  // With `exactOnly`, only words with a gloss that is just the meaning (for romaji that's also a whole word: "sake").
  function lookupEnglish(q, { limit = 20, exactOnly = false } = {}) {
    const key = enKey(String(q || '').normalize('NFKC').slice(0, MAX_QUERY));
    const words = enWords(key);
    if (!words.length || key.replace(/[^a-z0-9]/g, '').length < 2) return [];
    const d = load();
    const x = loadEnglish();
    const lists = words.map((w) => entriesWith(x, w));
    if (lists.some((l) => !l.length)) return [];
    const base = lists.reduce((a, b) => (b.length < a.length ? b : a));
    const phrase = new RegExp(`(^| )${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}( |$)`);
    const size = key.split(' ').length;
    const hits = [];
    for (const n of base) {
      const e = entry(d, n);
      let best = null;
      e.senses.forEach((sense, si) => {
        for (const g of glosses(sense)) {
          const gk = enKey(g);
          if (!phrase.test(gk)) continue;
          const tier = gk === key ? 0 : gk.split(' ').length <= size + 2 ? 1 : 2;
          const later = si ? 1 : 0;
          if (!best || tier < best.tier || (tier === best.tier && later < best.later)) best = { tier, later };
        }
      });
      if (!best || (exactOnly && best.tier)) continue;
      const c = jlptOf(e, usualOf(e), true);
      const r = c.jlpt ? 6 - c.jlpt : 5 + e.rank; // N5 1 … N1 5, then by JMdict's rank (99: not common)
      hits.push({ n, e, c, ...best, r, group: best.tier === 2 ? 2 : r < 99 ? 0 : 1 });
    }
    hits.sort((a, b) => a.group - b.group || a.tier - b.tier || a.later - b.later || a.r - b.r || a.n - b.n);
    const out = [];
    for (const { e, c } of hits) {
      if (out.length >= limit) break;
      if (!out.some((r) => r.word === c.word && r.reading === c.reading)) out.push(result(e, c));
    }
    return out;
  }

  // Look up what was typed. Returns { key, results: [{ word, reading, meanings: [sense…], pos, common, jlpt?, forms }],
  // exact, english }: in results, exact matches first (most common first), then words starting with it; exact is
  // whether there were any exact matches. Something typed in Latin letters may also be English: english holds the
  // words with that meaning (lookupEnglish), leaving out any already in results.
  function lookup(q, { limit = 20 } = {}) {
    const d = load();
    const { key, romaji, starts } = readQuery(q);
    if (!key && !starts.length) return { key, results: [], exact: false, english: romaji ? lookupEnglish(q, { limit }) : [] };
    // entry number → { m: what it matched (the key, or the start of one), k: the key }
    const exact = new Map(), prefix = new Map();
    const tryExact = (k, guess) => {
      for (let i = lowerBound(d, k); i < d.count && keyAt(d, i) === k; i++) if (!exact.has(d.ids[i])) exact.set(d.ids[i], { m: k, k, guess });
    };
    if (key) {
      tryExact(key);
      if (romaji) longVowelVariants(key).slice(1).forEach((k) => tryExact(k, true));
    }
    for (const s of starts) {
      if ([...s].length < 2) continue; // words starting with one kana: too many to be useful
      let i = lowerBound(d, s);
      for (let seen = 0; i < d.count && seen < 3000; i++, seen++) {
        const k = keyAt(d, i);
        if (!k.startsWith(s)) break;
        if (!exact.has(d.ids[i]) && !prefix.has(d.ids[i])) prefix.set(d.ids[i], { m: s, k });
      }
    }
    // Most common first, by how common the form that matched is. A word on the JLPT list counts as at least as
    // common as its level (N5 words are among the most common), and one found by guessing a long vowel as less
    // common than what was typed. Among words starting with what was typed, uncommon ones go shortest first.
    const ranked = (map, byLength) => [...map].map(([n, { m, k, guess }]) => {
      const e = entry(d, n);
      const { rank, choices } = choicesFor(e, m);
      const fromKana = /^[\u3040-\u309f]+$/.test(m);
      const cs = choices.map((c) => jlptOf(e, c, fromKana));
      const lv = Math.max(0, ...cs.map((c) => c.jlpt || 0));
      return { n, k, e, cs, r: Math.min(rank, lv ? 30 - 5 * lv : 99) + (guess ? 30 : 0) };
    }).sort((a, b) => (byLength && a.k.length !== b.k.length && Math.min(a.r, b.r) >= 50 ? a.k.length - b.k.length : 0) ||
        a.r - b.r || a.k.length - b.k.length || a.n - b.n);
    const results = [];
    for (const { e, cs } of [...ranked(exact), ...ranked(prefix, true)]) {
      if (results.length >= limit) break;
      for (const c of cs) {
        if (results.some((r) => r.word === c.word && r.reading === c.reading)) continue;
        results.push(result(e, c));
        if (results.length >= limit) break;
      }
    }
    // Romaji that is a whole word ("mizu") only finds English where a meaning is exactly that: otherwise it would
    // find every gloss that spells the Japanese out ("mizu yokan").
    const english = romaji ? lookupEnglish(q, { limit, exactOnly: exact.size > 0 })
      .filter((x) => !results.some((r) => r.word === x.word && r.reading === x.reading)) : [];
    return { key, results, exact: exact.size > 0, english };
  }

  return {
    lookup,
    lookupEnglish,
    load,
    exists: () => fs.existsSync(file),
    get loaded() { return !!data; },
    stats: () => (data ? { entries: data.starts.length, keys: data.count, ms: data.ms, english: en ? { words: en.count, ms: en.ms } : null } : null),
  };
}

module.exports = { openDictionary, parseEntry, keyOf };
