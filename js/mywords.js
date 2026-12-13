// My words screens: the card on the Words tab, the Add sheet (dictionary look-up and the JLPT lists), and the
// My words list with the daily goal. The data and its rules are in words.js; lessons, modals and the home
// screen belong to app.js (window.KanaDojo), which calls homeHTML() and the detail hooks below.
(function () {
  const W = window.Words, S = window.SRS, K = window.KANA, D = window.Decks, T = window.KanaMerge.TEXT;
  const $ = (s, r = document) => r.querySelector(s);
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const app = () => window.KanaDojo;
  const DAY = 24 * 3600e3;
  const STAGE_NAMES = ['New', 'Seen', 'Learning', 'Familiar', 'Mastered'];
  const POS = [[/^v1/, 'verb'], [/^v5/, 'verb'], [/^vk/, 'verb'], [/^vs/, 'する verb'], [/^adj-i/, 'い-adjective'],
    [/^adj-na/, 'な-adjective'], [/^adj/, 'adjective'], [/^adv/, 'adverb'], [/^n($|-)/, 'noun'], [/^exp/, 'expression'],
    [/^int/, 'interjection'], [/^prt/, 'particle'], [/^ctr/, 'counter'], [/^pn/, 'pronoun'], [/^conj/, 'conjunction'],
    [/^suf/, 'suffix'], [/^pref/, 'prefix'], [/^aux/, 'auxiliary']];
  const posName = (codes) => { for (const c of codes || []) for (const [re, name] of POS) if (re.test(c)) return name; return ''; };
  const fmtMin = (n) => (n < 1 ? 'under a minute' : `about ${n >= 10 ? Math.round(n / 5) * 5 : n} min`);
  const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;

  // Reviews due now and in the next day, among what Review includes (app.js's filter).
  function dueCounts(filter) {
    const soon = Date.now() + DAY;
    let now = 0, day = 0;
    for (const x of S.all(filter)) {
      if (x.card.due <= soon) day++;
      if (x.card.due <= Date.now()) now++;
    }
    return { now, day };
  }

  // ---------- the card on the Words tab ----------
  function homeHTML(filter) {
    const due = dueCounts(filter);
    const g = W.gate(due.now, due.day);
    const goal = W.goal(), done = W.doneToday(), q = W.queued();
    const pct = goal ? Math.min(100, (100 * done) / goal) : 0;
    const nextWords = q.slice(0, g.n || W.BATCH).map((id) => esc(K.info[id] ? K.info[id].word : W.parseId(id).word)).join('・');
    const lv = Number(S.settings.vocabLevel) || 5;
    let sub = '', learn = '';
    if (g.state === 'ready') {
      learn = `<button class="btn primary" data-act="mw-learn">Learn ${plural(g.n, 'new word')}</button>`;
      sub = `<span class="kana">${nextWords}</span>${q.length > g.n ? ` <span class="muted">· ${q.length} queued</span>` : ''}`;
    } else if (g.state === 'reviews') {
      learn = '<button class="btn" disabled>Learn new words</button>';
      sub = `New words come after your reviews: <b>${g.due}</b> due now.`;
    } else if (g.state === 'piled') {
      learn = '<button class="btn" disabled>Learn new words</button>';
      sub = `Paused while reviews catch up: ${g.due} due in the next day. New words come back under ${g.limit}.`;
    } else if (g.state === 'done') {
      learn = q.length ? `<button class="btn" data-act="mw-learn" data-more="1">Learn ${Math.min(W.BATCH, q.length)} more</button>` : '';
      sub = `Today’s new words are done ✓${q.length ? ` <span class="muted">· ${q.length} queued for tomorrow</span>` : ''}`;
    } else if (g.state === 'empty') {
      learn = `<button class="btn" data-act="mw-jlpt" data-l="${lv}" data-n="10">Queue the next 10 N${lv} words</button>`;
      sub = 'Your queue is empty. Add words you meet, or take them from a JLPT list.';
    } else {
      sub = 'New words are off (daily goal 0).';
    }
    return `
        <div class="action mywords">
          <div class="mw-head">
            <span class="a-title">My words</span>
            <button class="pill btn-pill" data-act="mw-list" data-goal="1" title="Daily goal for new words">${done} / ${goal} new today</button>
          </div>
          <div class="mw-bar" aria-hidden="true"><i style="width:${pct}%"></i></div>
          <span class="a-sub">${sub}</span>
          <div class="a-row">
            ${learn}
            <button class="btn" data-act="mw-add">＋ Add words</button>
            <button class="btn" data-act="mw-list">My words <small>${W.all().length}</small></button>
          </div>
        </div>`;
  }

  // ---------- lessons ----------
  async function startLesson(ids, label) {
    const units = W.lessonUnits(ids);
    await D.loadStrokes(units);
    app().startLesson({ id: 'mywords', script: 'vocab', label, kana: units, write: units.some(D.isKanji) });
  }
  function learnNext(more) {
    const g = W.gate(0, 0);
    const q = W.queued();
    const n = more ? Math.min(W.BATCH, q.length) : g.n;
    if (!n) return;
    startLesson(q.slice(0, n), n === 1 ? 'New word' : 'New words');
  }
  const learnNow = (id) => startLesson([id], 'New word');

  // ---------- Add words ----------
  let look = { q: '', results: [], groups: [], seq: 0, error: '', busy: false };
  let lookTimer = null;
  let alsoKanji = false;

  function openAdd(prefill = '') {
    look = { q: '', results: [], groups: [], seq: look.seq + 1, error: '', busy: false };
    const lv = Number(S.settings.vocabLevel) || 5;
    app().modal(`
      <h2>Add words</h2>
      <p class="muted">Look up a word you met, in kanji, kana or romaji, or type it in English to find the Japanese for it,
        and pick the right entry. It joins your queue, and new words come a few at a time, up to your daily goal.</p>
      <form class="mw-search" autocomplete="off">
        <input id="mw-q" type="search" placeholder="食べる, たべる, taberu or eat" aria-label="Word to look up, in Japanese or English"
          autocapitalize="none" autocorrect="off" spellcheck="false" enterkeyhint="search" value="${esc(prefill)}">
      </form>
      <details class="mw-more">
        <summary>Sentence you met it in, and its kanji</summary>
        <label class="mw-field"><span>Sentence <small class="muted">(optional, shown on the word’s cards)</small></span>
          <textarea id="mw-sentence" rows="2" maxlength="${T.s}" placeholder="この紙に名前を書いてください。"></textarea></label>
        <label class="srow"><span>Also learn its kanji<small>Its JLPT kanji you haven’t learned yet join the word’s lesson</small></span>
          <input type="checkbox" id="mw-kanji" ${alsoKanji ? 'checked' : ''}></label>
      </details>
      <div id="mw-results" class="mw-results" aria-live="polite"></div>
      <h3>From the JLPT lists</h3>
      <div class="mw-jlpt">
        <span>Queue the next</span>
        <select id="mw-jn" aria-label="How many">${[5, 10, 20, 50].map((n) => `<option ${n === 10 ? 'selected' : ''}>${n}</option>`).join('')}</select>
        <select id="mw-jl" aria-label="JLPT level">${D.LEVELS.map((l) => `<option value="${l}" ${l === lv ? 'selected' : ''}>N${l} words</option>`).join('')}</select>
        <button class="btn" data-act="mw-jlpt">Queue</button>
      </div>
      <p class="muted small-note" id="mw-jnext"></p>
      <p class="credit">Dictionary: <a href="https://www.edrdg.org/wiki/index.php/JMdict-EDICT_Dictionary_Project" target="_blank" rel="noopener">JMdict</a>
        (EDRDG, CC BY-SA 4.0).</p>`, 'mw-sheet');
    const input = $('#mw-q');
    input.addEventListener('input', () => { clearTimeout(lookTimer); lookTimer = setTimeout(() => lookUp(input.value), 250); });
    $('.mw-search').addEventListener('submit', (e) => { e.preventDefault(); clearTimeout(lookTimer); lookUp(input.value); });
    $('#mw-kanji').addEventListener('change', (e) => { alsoKanji = e.target.checked; });
    $('#mw-jl').addEventListener('change', paintJlpt);
    $('#mw-jn').addEventListener('change', paintJlpt);
    paintJlpt();
    paintResults();
    input.focus();
    if (prefill) lookUp(prefill);
    else fetch('api/dict?q=', { cache: 'no-store' }).catch(() => {}); // gets the server's dictionary ready
  }

  function paintJlpt() {
    const el = $('#mw-jnext');
    if (!el) return;
    const lv = Number($('#mw-jl').value), n = Number($('#mw-jn').value);
    const ids = W.nextJlpt(lv, n);
    const left = W.nextJlpt(lv, 1e6).length;
    el.innerHTML = ids.length
      ? `Next: <span class="kana">${ids.slice(0, 12).map((id) => esc(K.info[id].word)).join('・')}${ids.length > 12 ? ' …' : ''}</span> · ${left} of ${D.byLevel.vocab[lv].length} N${lv} words not yet learned or queued`
      : `Every N${lv} word is learned or queued.`;
  }

  async function lookUp(q) {
    q = q.trim();
    const seq = ++look.seq;
    if (!q) { look = { ...look, q, results: [], groups: [], error: '', busy: false }; return paintResults(); }
    look.busy = true;
    paintResults();
    try {
      const res = await fetch('api/dict?q=' + encodeURIComponent(q), { cache: 'no-store' });
      const json = await res.json().catch(() => ({}));
      if (seq !== look.seq) return;
      if (!res.ok) throw new Error(json.error || `Server error (${res.status})`);
      look = { ...look, q, ...groupResults(q, json), error: '', busy: false };
    } catch (e) {
      if (seq !== look.seq) return;
      look = { ...look, q, results: [], groups: [], busy: false,
        error: e instanceof TypeError ? 'Can’t reach the server to look words up. Check your connection.' : e.message };
    }
    paintResults();
  }

  // Latin letters may be romaji or English, so the server answers both: words read that way (results) and words with
  // that meaning (english). Whole-word romaji matches come first ("sake" is 酒); otherwise the meanings do ("water").
  // Next to English, the romaji list keeps its first few: the rest only start that way, and would bury the meanings.
  function groupResults(q, json) {
    const jp = json.results || [], en = json.english || [];
    if (!en.length) return { results: jp, groups: [{ title: '', n: jp.length }] };
    const asRomaji = { title: `“${q}” as romaji`, list: jp.slice(0, 5) };
    const asEnglish = { title: `Japanese for “${q}”`, list: en };
    const order = (json.exact ? [asRomaji, asEnglish] : [asEnglish, asRomaji]).filter((g) => g.list.length);
    return { results: order.flatMap((g) => g.list), groups: order.map((g) => ({ title: g.title, n: g.list.length })) };
  }

  function resultHTML(r, i) {
    const id = W.wordId(r.word, r.reading);
    const state = S.isLearned(id) && !W.removed(id) ? 'Learned' : W.entry(id) ? 'Queued' : '';
    const pos = posName(r.pos);
    return `
      <li class="mw-res">
        <div class="mw-w"><span class="kana mw-word">${esc(r.word)}</span>${r.reading !== r.word ? `<span class="kana muted">${esc(r.reading)}</span>` : ''}</div>
        <div class="mw-m">${r.meanings.map((m, j) => `<span>${r.meanings.length > 1 ? `<b>${j + 1}</b> ` : ''}${esc(m)}</span>`).join(' ')}
          <div class="muted mw-tags">${[pos, r.jlpt ? `JLPT N${r.jlpt}` : '', r.common ? 'common' : '', r.forms.length ? `also ${r.forms.map(esc).join('、')}` : ''].filter(Boolean).join(' · ')}</div></div>
        <div class="mw-acts">${state ? `<span class="mw-state">${state} ✓</span>`
    : `<button class="btn primary" data-act="mw-pick" data-i="${i}">Add</button><button class="btn ghost" data-act="mw-pick" data-i="${i}" data-now="1">Learn now</button>`}</div>
      </li>`;
  }
  function paintResults() {
    const el = $('#mw-results');
    if (!el) return;
    if (look.error) { el.innerHTML = `<p class="mw-msg bad">${esc(look.error)}</p>`; return; }
    if (!look.q) { el.innerHTML = ''; return; }
    if (!look.results.length) { el.innerHTML = look.busy ? '<p class="mw-msg muted">Looking up…</p>' : `<p class="mw-msg muted">Nothing found for “${esc(look.q)}”.</p>`; return; }
    let at = 0;
    el.innerHTML = look.groups.map((g) => {
      const from = at;
      at += g.n;
      return `${g.title ? `<h4 class="mw-group">${esc(g.title)}</h4>` : ''}
        <ul class="mw-reslist${look.busy ? ' busy' : ''}">${look.results.slice(from, at).map((r, j) => resultHTML(r, from + j)).join('')}</ul>`;
    }).join('');
  }

  function pick(i, now) {
    const r = look.results[i];
    if (!r) return;
    const id = W.wordId(r.word, r.reading);
    const listed = !!K.info[id] && !K.info[id].mine;
    const s = ($('#mw-sentence') || {}).value || '';
    try {
      W.add(r.word, r.reading, { src: 'typed', m: listed ? '' : W.fitMeaning(r.meanings, T.m), s: s.trim(), k: alsoKanji });
    } catch (e) { alert(e.message); return; }
    if (now) { learnNow(id); return; }
    if ($('#mw-sentence')) $('#mw-sentence').value = '';
    paintResults();
    paintJlpt();
    const input = $('#mw-q');
    if (input) { input.select(); input.focus(); }
  }

  // ---------- My words list ----------
  const view = { src: 'all', stage: 'all', text: '', limit: 200, editing: null };

  function openList({ goal = false, find = '', edit = null } = {}) {
    view.text = find;
    view.editing = edit;
    view.limit = 200;
    app().modal(`
      <h2>My words</h2>
      <section class="mw-goal" id="mw-goal"></section>
      <div class="mw-filters">
        <input id="mw-find" type="search" placeholder="Find a word, reading or meaning" aria-label="Find" value="${esc(find)}"
          autocapitalize="none" autocorrect="off" spellcheck="false">
        <select id="mw-src" aria-label="Source"><option value="all">Every source</option>${Object.entries(W.SOURCE_NAMES).map(([k, v]) => `<option value="${k}" ${view.src === k ? 'selected' : ''}>${v}</option>`).join('')}</select>
        <select id="mw-stage" aria-label="Stage"><option value="all">Every stage</option>${STAGE_NAMES.map((n, i) => `<option value="${i}" ${String(view.stage) === String(i) ? 'selected' : ''}>${i ? n : 'New (queued)'}</option>`).join('')}</select>
      </div>
      <div id="mw-list"></div>
      <div class="btns left"><button class="btn primary" data-act="mw-add">＋ Add words</button></div>`, 'mw-sheet');
    paintGoal();
    paintList();
    $('#mw-find').addEventListener('input', (e) => { view.text = e.target.value; view.limit = 200; paintList(); });
    $('#mw-src').addEventListener('change', (e) => { view.src = e.target.value; paintList(); });
    $('#mw-stage').addEventListener('change', (e) => { view.stage = e.target.value; paintList(); });
    if (goal) $('#mw-goal').scrollIntoView({ block: 'nearest' });
  }

  function paintGoal() {
    const el = $('#mw-goal');
    if (!el) return;
    const goal = W.goal();
    const custom = !W.GOALS.includes(goal);
    el.innerHTML = `
      <div class="mw-goal-head"><b>New words a day</b> <span class="muted">${W.doneToday()} learned today · ${W.queued().length} queued</span></div>
      <div class="mw-goals" role="radiogroup" aria-label="New words a day">
        ${W.GOALS.map((n) => `<button class="mw-g${n === goal ? ' on' : ''}" role="radio" aria-checked="${n === goal}" data-act="mw-goal" data-n="${n}">
          <b>${n}</b><small>${fmtMin(W.minutesFor(n))}</small></button>`).join('')}
        <label class="mw-g${custom ? ' on' : ''}"><input type="number" id="mw-custom" min="0" max="${W.MAX_GOAL}" inputmode="numeric"
          value="${custom ? goal : ''}" placeholder="Other" aria-label="Another number of new words a day"><small>${custom ? fmtMin(W.minutesFor(goal)) : 'a day'}</small></label>
      </div>
      <p class="muted small-note">Minutes a day once reviews settle, at about 10 reviews for each new word a day. New words come
        after the day’s reviews, and pause when reviews pile up. Synced to your account.</p>
      <div id="mw-eta"></div>`;
    const inp = $('#mw-custom');
    const left = W.levelsLeft();
    paintEta(left, goal);
    // A number being typed shows its minutes and its column straight away; it's saved on change.
    inp.addEventListener('input', () => {
      const v = inp.value.trim(), n = Math.min(W.MAX_GOAL, Math.round(Number(v)));
      const typed = v !== '' && Number.isFinite(n) && n >= 0 ? n : null;
      inp.nextElementSibling.textContent = typed ? fmtMin(W.minutesFor(typed)) : custom ? fmtMin(W.minutesFor(goal)) : 'a day';
      paintEta(left, typed === null ? goal : typed);
    });
    inp.addEventListener('change', () => { if (inp.value !== '') { W.setGoal(inp.value); paintGoal(); } });
  }

  // How long each JLPT level takes at each goal: the presets, plus the learner's own number when it isn't one of
  // them, with the chosen (or typed) goal's column marked. Each level counts the ones before it.
  function paintEta({ left, ahead }, sel) {
    const el = $('#mw-eta');
    if (!el) return;
    const cols = [...W.GOALS, ...(sel > 0 && !W.GOALS.includes(sel) ? [sel] : [])];
    const days = cols.map((n) => W.levelDays(left, ahead, n));
    const by = (d) => new Date(Date.now() + d * DAY).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
    const on = (n) => (n === sel ? ' class="on"' : '');
    const cell = (n, d) => `<td${on(n)}${d ? ` title="Done by about ${by(d)}"` : ''}>${d ? W.spanText(d) : '✓'}</td>`;
    el.innerHTML = `
      <div class="mw-eta">
        <table>
          <caption>Time to meet every word, level by level</caption>
          <thead><tr><th scope="col">Level</th><th scope="col">Left</th>${cols.map((n) => `<th scope="col"${on(n)}>${n}<small>/day</small></th>`).join('')}</tr></thead>
          <tbody>${left.map((l, r) => `
            <tr><th scope="row">N${l.level}</th><td>${l.n ? l.n.toLocaleString() : '✓'}</td>${cols.map((n, c) => cell(n, days[c][r])).join('')}</tr>`).join('')}
          </tbody>
        </table>
      </div>
      <p class="muted small-note">If you learn your full goal every day: N5 first, then N4 and so on${ahead ? `, after the ${plural(ahead, 'word')} of your own in the queue` : ''}.
        Each level’s time includes the levels before it. Reviews carry on after a word is met.</p>`;
  }

  const SORT_LEARNED = (id) => Math.max(...['meaning', 'reading'].map((sk) => (S.card(id, sk) || {}).at || 0));
  function paintList() {
    const el = $('#mw-list');
    if (!el) return;
    const q = W.queued();
    const pos = new Map(q.map((id, i) => [id, i]));
    const t = view.text.trim().toLowerCase();
    const all = W.all();
    let rows = all.filter((w) => (view.src === 'all' || w.src === view.src) && (view.stage === 'all' || String(w.stage) === String(view.stage)) &&
      (!t || w.word.includes(view.text.trim()) || w.reading.includes(view.text.trim()) || w.meaning.toLowerCase().includes(t)));
    rows = rows.map((w) => ({ ...w, q: pos.has(w.id) ? pos.get(w.id) : null, learnedAt: w.stage ? SORT_LEARNED(w.id) : 0 }))
      .sort((a, b) => (a.q === null) - (b.q === null) || (a.q ?? 0) - (b.q ?? 0) || b.learnedAt - a.learnedAt || b.at - a.at);
    const shown = rows.slice(0, view.limit);
    el.innerHTML = `
      <p class="muted mw-count">${rows.length === all.length ? plural(all.length, 'word') : `${rows.length} of ${plural(all.length, 'word')}`}</p>
      ${rows.length ? `<ul class="mw-reslist mw-mine">${shown.map(rowHTML).join('')}</ul>` : `<p class="mw-msg muted">${all.length ? 'No words match.' : 'No words yet. Add words you meet, or queue some from a JLPT list.'}</p>`}
      ${rows.length > shown.length ? `<div class="btns"><button class="btn ghost" data-act="mw-more">Show more (${rows.length - shown.length})</button></div>` : ''}`;
  }

  function rowHTML(w) {
    const editing = view.editing === w.id;
    const kanji = D.kanjiIn(w.id);
    return `
      <li class="mw-res${editing ? ' editing' : ''}" data-id="${esc(w.id)}">
        <div class="mw-w"><span class="kana mw-word">${esc(w.word)}</span>${w.reading !== w.word ? `<span class="kana muted">${esc(w.reading)}</span>` : ''}</div>
        <div class="mw-m"><span>${esc(w.meaning)}</span>
          ${w.s ? `<div class="mw-s kana">${esc(w.s)}</div>` : ''}
          <div class="muted mw-tags"><span class="mw-stage t${w.stage}">${w.stage ? STAGE_NAMES[w.stage] : w.q !== null ? `Queued #${w.q + 1}` : 'New'}</span>
            ${esc(W.SOURCE_NAMES[w.src] || w.src)}${w.tag ? ` · ${esc(w.tag)}` : ''}${w.k ? ' · with its kanji' : ''}</div></div>
        <div class="mw-acts">
          ${w.stage ? '' : `<button class="btn" data-act="mw-now" data-id="${esc(w.id)}">Learn now</button>`}
          <button class="btn ghost" data-act="mw-edit" data-id="${esc(w.id)}" aria-expanded="${editing}">Edit</button>
        </div>
        ${editing ? `
        <form class="mw-edit" data-id="${esc(w.id)}">
          <label class="mw-field"><span>Meaning <small class="muted">(any of these, separated by commas or semicolons, counts as right)</small></span>
            <textarea name="m" rows="2" maxlength="${T.m}">${esc(w.meaning)}</textarea></label>
          <label class="mw-field"><span>Sentence you met it in</span><textarea name="s" rows="2" maxlength="${T.s}">${esc(w.s)}</textarea></label>
          ${kanji.length ? `<label class="srow"><span>Also learn its kanji <span class="kana">${kanji.map(esc).join(' ')}</span><small>When the word is learned, so are those you haven’t learned yet</small></span>
            <input type="checkbox" name="k" ${w.k ? 'checked' : ''} ${w.stage ? 'disabled' : ''}></label>` : ''}
          <div class="btns left">
            <button class="btn primary" type="submit">Save</button>
            <button class="btn" type="button" data-act="mw-cancel">Cancel</button>
            <button class="btn danger" type="button" data-act="mw-remove" data-id="${esc(w.id)}">Remove</button>
          </div>
        </form>` : ''}
      </li>`;
  }

  function saveEdit(form) {
    const id = form.dataset.id;
    const i = K.info[id];
    const m = form.elements.m.value.trim();
    const listMeaning = i && i.listMeaning !== undefined && !i.mine ? i.listMeaning : null;
    W.update(id, {
      m: m === listMeaning ? '' : m || (i && i.mine ? i.meaning : ''), // a word outside the JLPT list keeps a meaning
      s: form.elements.s.value,
      ...(form.elements.k ? { k: form.elements.k.checked } : {}),
    });
    view.editing = null;
    paintList();
  }

  function removeWord(id) {
    const i = K.info[id];
    const learned = S.isLearned(id);
    if (!confirm(`Remove ${i ? i.word : 'this word'} from My words?${learned ? ' Its reviews stop; add it again later to carry on where you left off.' : ''}`)) return;
    W.remove(id);
    view.editing = null;
    paintList();
    paintGoal();
  }

  // ---------- hooks for app.js ----------
  // The sentence saved with a word, for its cards and lessons.
  const sentenceHTML = (u) => {
    const s = W.sentence(u);
    return s ? `<div class="mw-s kana">${esc(s)}</div>` : '';
  };
  // What the word's detail screen says about My words, with buttons to add, learn or edit it.
  function detailHTML(u) {
    if (!K.info[u] || K.info[u].script !== 'vocab') return '';
    const e = W.entry(u);
    if (e || S.isLearned(u)) {
      return `${sentenceHTML(u)}<div class="btns mw-detail">${e ? `<span class="muted">In My words · ${esc(W.SOURCE_NAMES[e.src])}</span>` : ''}
        ${S.isLearned(u) ? '' : `<button class="btn primary" data-act="mw-now" data-id="${esc(u)}">Learn now</button>`}
        <button class="btn ghost" data-act="mw-open" data-id="${esc(u)}">${e && e.s ? 'Edit' : 'Add a sentence'}</button></div>`;
    }
    return `<div class="btns mw-detail"><button class="btn" data-act="mw-queue" data-id="${esc(u)}">＋ Add to My words</button>
      <button class="btn ghost" data-act="mw-now" data-id="${esc(u)}" data-add="1">Learn now</button></div>`;
  }
  // The level line on a word's detail screen ("JLPT N5"), or its lesson (short: "N5 word").
  const levelText = (u, short) => {
    const lv = K.info[u].level;
    return !lv ? 'Your own word' : short ? `N${lv} word` : `JLPT N${lv}`;
  };

  // ---------- events ----------
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-act^="mw-"]');
    if (!b || b.disabled) return;
    const id = b.dataset.id;
    switch (b.dataset.act) {
      case 'mw-learn': learnNext(!!b.dataset.more); break;
      case 'mw-add': openAdd(); break;
      case 'mw-list': openList({ goal: !!b.dataset.goal }); break;
      case 'mw-open': openList({ find: K.info[id].word, edit: id }); break;
      case 'mw-pick': pick(Number(b.dataset.i), !!b.dataset.now); break;
      case 'mw-now':
        if (b.dataset.add) { const p = W.parseId(id); W.add(p.word, p.reading, { src: K.info[id].level ? 'jlpt' : 'typed', tag: K.info[id].level ? `N${K.info[id].level}` : '' }); }
        learnNow(id);
        break;
      case 'mw-queue': {
        const p = W.parseId(id);
        W.add(p.word, p.reading, { src: K.info[id].level ? 'jlpt' : 'typed', tag: K.info[id].level ? `N${K.info[id].level}` : '' });
        b.closest('.mw-detail').outerHTML = detailHTML(id);
        break;
      }
      case 'mw-jlpt': {
        const lv = Number(b.dataset.l || $('#mw-jl').value), n = Number(b.dataset.n || $('#mw-jn').value);
        const ids = W.addJlpt(lv, n);
        if ($('#mw-jnext')) {
          paintJlpt();
          $('#mw-jnext').insertAdjacentHTML('afterbegin', `<b class="ok-text">Queued ${plural(ids.length, `N${lv} word`)}.</b> `);
          paintResults();
        } else if ($('.home')) app().renderHome();
        break;
      }
      case 'mw-goal': W.setGoal(Number(b.dataset.n)); paintGoal(); break;
      case 'mw-edit': view.editing = view.editing === id ? null : id; paintList(); break;
      case 'mw-cancel': view.editing = null; paintList(); break;
      case 'mw-remove': removeWord(id); break;
      case 'mw-more': view.limit += 300; paintList(); break;
      default: break;
    }
  });
  document.addEventListener('submit', (e) => {
    if (!e.target.matches('.mw-edit')) return;
    e.preventDefault();
    saveEdit(e.target);
  });
  // Words that arrive from another device need their units (and meanings) set up too.
  if (window.Sync) window.Sync.on((what) => { if (what === 'progress') W.apply(); });

  window.MyWords = { homeHTML, detailHTML, sentenceHTML, levelText, openAdd, openList, learnNow };
})();
