// Romaji <-> kana helpers used to check typed answers.
(function () {
  const info = () => window.KANA.info;
  const SMALL_Y = 'ゃゅょャュョ';
  const VOWEL_KANA = { a: 'あ', i: 'い', u: 'う', e: 'え', o: 'お' };
  // Small vowels in loanwords (フォ fo, ティ ti, ウィ wi, シェ she) and ヴ.
  const SMALL_V = { ぁ: 'a', ぃ: 'i', ぅ: 'u', ぇ: 'e', ぉ: 'o', ァ: 'a', ィ: 'i', ゥ: 'u', ェ: 'e', ォ: 'o' };
  const VU = { ゔ: 'vu', ヴ: 'vu' };

  const MACRONS = { ā: 'aa', ī: 'ii', ū: 'uu', ē: 'ee', ō: 'oo' };
  // Lower-case, drop spaces and punctuation; a macron (ō) becomes a doubled vowel (oo).
  const clean = (s) => s.toLowerCase().normalize('NFKC').replace(/[āīūēō]/g, (c) => MACRONS[c]).replace(/[\s'’.]/g, '');

  // Split a kana word into units, keeping combos like きゃ together.
  function units(word) {
    const out = [];
    for (const ch of word) {
      if (SMALL_Y.includes(ch) && out.length) out[out.length - 1] += ch;
      else out.push(ch);
    }
    return out;
  }

  function toHiragana(s) {
    return s.replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));
  }

  // Kana word -> Hepburn romaji (ん as "n", っ doubles, ー repeats the vowel, フォ is fo).
  function kanaToRomaji(word) {
    let out = '';
    let dbl = false;
    let last = '';
    for (const u of units(word)) {
      if (u === 'っ' || u === 'ッ') { dbl = true; continue; }
      if (u === 'ー') { out += out.slice(-1); continue; }
      const v = SMALL_V[u];
      if (v && last) {
        // The small vowel replaces the one before: fu+ォ fo, te+ィ ti, shi+ェ she; u+ィ wi, i+ェ ye, ku+ァ kwa.
        const base = last === 'u' ? 'w' : last === 'i' ? 'y' : /^(fu|tsu|vu)$/.test(last) || !last.endsWith('u') || v === 'u' ? last.slice(0, -1) : last.slice(0, -1) + 'w';
        out = out.slice(0, out.length - last.length) + base + v;
        last = '';
        continue;
      }
      const r = VU[u] || (info()[u] ? info()[u].romaji[0] : v || u);
      const piece = dbl ? (r.startsWith('ch') ? 't' : r[0]) + r : r;
      out += piece;
      last = piece === r ? r : '';
      dbl = false;
    }
    return out;
  }

  // Romaji -> hiragana, IME style (greedy, handles nn / double consonants).
  let table = null;
  function buildTable() {
    table = {};
    for (const [ch, v] of Object.entries(info())) {
      if (v.script !== 'hiragana') continue;
      for (const r of v.romaji) if (!(r in table) && ch !== 'ん' && ch !== 'を') table[r] = ch;
    }
    table.wo = 'を';
  }
  function romajiToKana(s) {
    if (!table) buildTable();
    let out = '';
    let i = 0;
    while (i < s.length) {
      const c = s[i];
      const next = s[i + 1];
      if (c === '-') { out += 'ー'; i++; continue; }
      if (c === 'n') {
        if (next === 'n') { out += 'ん'; i += 2; continue; }
        if (!next || !'aiueoy'.includes(next)) { out += 'ん'; i++; continue; }
      }
      if (c === next && /[bcdfghjkmpqrstvwxz]/.test(c)) { out += 'っ'; i++; continue; }
      if (c === 't' && s.startsWith('ch', i + 1)) { out += 'っ'; i++; continue; }
      let hit = false;
      for (let len = 3; len >= 1; len--) {
        const k = s.substr(i, len);
        if (table[k]) { out += table[k]; i += len; hit = true; break; }
      }
      if (!hit) { out += c; i++; }
    }
    return out;
  }

  function normKana(word) {
    let h = toHiragana(word).replace(/ぢ/g, 'じ').replace(/づ/g, 'ず').replace(/を/g, 'お');
    let out = '';
    for (const ch of h) {
      if (ch === 'ー' && out) {
        const prev = units(out).pop();
        const r = SMALL_V[prev] || (VU[prev] || '') || (info()[prev] ? info()[prev].romaji[0] : 'a');
        out += VOWEL_KANA[r.slice(-1)] || '';
      } else out += ch;
    }
    return out;
  }

  // Long vowels are written several ways in romaji (dozo, douzo, doozo, dōzo): compare them as one.
  const shortenLong = (kana) => kanaToRomaji(kana).replace(/ou|oo/g, 'o').replace(/uu/g, 'u').replace(/ee/g, 'e');

  // Single kana / combo card.
  function checkUnit(unit, input) {
    const a = clean(input);
    return info()[unit].romaji.includes(a);
  }

  // Whole word.
  function checkWord(word, input) {
    const a = clean(input);
    if (!a) return false;
    const hep = kanaToRomaji(word);
    if (a === hep || a.replace(/-/g, '') === hep) return true;
    const want = normKana(word);
    const got = normKana(romajiToKana(a));
    return got === want || shortenLong(got) === shortenLong(want);
  }

  window.Romaji = { units, kanaToRomaji, romajiToKana, checkUnit, checkWord, clean, toHiragana, normKana };
})();
