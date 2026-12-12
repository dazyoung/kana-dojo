// Settings → Linked account: keep the account on this server in sync with an account on another Kana Dojo
// site, such as the public one (server/link.js does the syncing). Shown only when signed in, on a server
// that offers it (a self-hosted copy); elsewhere GET api/link is a 404 and nothing shows.
(function () {
  const Y = window.Sync;
  if (!Y || !Y.api) return;
  const DEFAULT_SITE = 'https://kanadojo.web.app';
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const ago = (t) => {
    const m = Math.round((Date.now() - t) / 60e3);
    if (m < 1) return 'just now';
    if (m < 60) return `${m} min ago`;
    const h = Math.round(m / 60);
    return h < 36 ? `${h} h ago` : `${Math.round(h / 24)} days ago`;
  };

  let slot = null;      // the element in the Settings sheet
  let offered = null;   // does this server offer linking? (null: not asked yet)
  let link = null;      // its status: { site, host, username, state, message, lastSync }
  let form = null;      // when showing the form: { site, username }
  let busy = '';        // what's being done ('sync', 'unlink'), to show on the button

  function html() {
    if (form) {
      return `<h3>${link ? 'Sign in again' : 'Link an account'}</h3>
        <form class="auth" data-link-form>
          <label>Site<input name="site" inputmode="url" autocapitalize="none" autocorrect="off" spellcheck="false" required
            value="${esc(form.site)}"></label>
          <label>Username there<input name="username" autocomplete="off" autocapitalize="none" autocorrect="off" spellcheck="false"
            required maxlength="100" value="${esc(form.username)}"></label>
          <label>Password there<input name="password" type="password" autocomplete="off" required maxlength="200"></label>
          <small class="muted">This server signs in there once and keeps only that sign-in, never the password.
            ${link ? '' : 'Progress from both accounts is combined, and from then on stays the same on both.'}</small>
          <div class="auth-err" aria-live="polite"></div>
          <div class="btns left"><button class="btn primary" type="submit">${link ? 'Sign in' : 'Link'}</button>
            <button class="btn" type="button" data-link="cancel">Cancel</button></div>
        </form>`;
    }
    if (!link) {
      return `<h3>Linked account</h3>
        <p class="muted">Keep this account in sync with your account on another Kana Dojo site, such as the public one.
          Progress then goes both ways, as if this server were one more of your devices.</p>
        <div class="btns left"><button class="btn" data-link="form">Link an account…</button></div>`;
    }
    const st = link.state;
    const synced = link.lastSync ? `synced ${ago(link.lastSync)}` : 'not synced yet';
    const detail = busy === 'sync' || link.syncing ? 'syncing…'
      : { paused: 'paused', 'signed-out': 'signed out', error: `sync problem · ${synced}` }[st] || synced;
    return `<h3>Linked account</h3>
      <div><b>${esc(link.username)}</b> on <b>${esc(link.host)}</b> <span class="muted">· ${esc(detail)}</span></div>
      ${st !== 'ok' && link.message ? `<p class="note link-note">${esc(link.message)}</p>` : ''}
      <div class="btns left">
        ${st === 'signed-out' ? '<button class="btn primary" data-link="form">Sign in again</button>'
          : `<button class="btn" data-link="sync" ${busy ? 'disabled' : ''}>Sync now</button>`}
        <button class="btn" data-link="unlink" ${busy ? 'disabled' : ''}>${busy === 'unlink' ? 'Unlinking…' : 'Unlink'}</button>
      </div>`;
  }

  function render() {
    if (!slot || !slot.isConnected) { slot = null; return; }
    slot.innerHTML = offered && Y.signedIn ? html() : '';
  }

  async function mount(el) {
    slot = el;
    form = null;
    busy = '';
    if (!Y.signedIn || offered === false) return render();
    try {
      link = (await Y.api('link')).link;
      offered = true;
    } catch (e) {
      if (e.status === 404) offered = false; // this server doesn't offer linking
    }
    render();
  }

  // The status changed on the server: show it, and fetch what the sync brought into this browser.
  function update(r) {
    link = r.link;
    form = null;
    busy = '';
    render();
    if (link && link.state === 'ok') Y.sync();
  }

  document.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-link]');
    if (!b || !slot || !slot.contains(b) || b.disabled) return;
    const act = b.dataset.link;
    if (act === 'form') {
      form = link ? { site: link.site, username: link.username } : { site: DEFAULT_SITE, username: Y.username || '' };
      render();
      const first = slot.querySelector(link ? 'input[name=password]' : 'input[name=username]');
      if (first) first.focus();
    } else if (act === 'cancel') {
      form = null;
      render();
    } else if (act === 'sync' || act === 'unlink') {
      if (act === 'unlink' && !confirm(`Stop syncing with ${link.host}? Progress stays on both, as it is now.`)) return;
      busy = act;
      render();
      try {
        update(await Y.api(act === 'sync' ? 'link/sync' : 'unlink', {}));
      } catch (ex) {
        busy = '';
        render();
        alert(ex.message);
      }
    }
  });

  document.addEventListener('submit', async (e) => {
    const f = e.target.closest('form[data-link-form]');
    if (!f) return;
    e.preventDefault();
    const err = f.querySelector('.auth-err');
    const btn = f.querySelector('button[type=submit]');
    const v = Object.fromEntries(new FormData(f));
    form = { site: v.site, username: v.username };
    err.textContent = '';
    btn.disabled = true;
    btn.textContent = 'Signing in…';
    try {
      update(await Y.api('link', { site: v.site.trim(), username: v.username.trim(), password: v.password }));
    } catch (ex) {
      err.textContent = ex.message;
      btn.disabled = false;
      btn.textContent = link ? 'Sign in' : 'Link';
    }
  });

  // Signing in or out here shows or hides the section.
  Y.on((what) => { if (what === 'account' && slot) mount(slot); });

  window.Link = { mount };
})();
