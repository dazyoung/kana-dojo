// Using the app offline (see sw.js): registers the service worker, and moves this page on to a new version
// when one arrives.
//
// The worker keeps the app's files on the device. Each deploy makes a new worker: the browser looks for one
// when the app opens, and this file asks again when the app comes back to the front, when the connection
// returns, and every half hour. A new worker installs in the background and takes over straight away; this
// page then reloads into the new version at the next quiet moment (the home screen, nothing open). Progress
// is saved as it's made, so a reload loses nothing.
(function () {
  if (!('serviceWorker' in navigator) || !/^https?:$/.test(location.protocol)) return;
  const sw = navigator.serviceWorker;
  const VERSION = (document.querySelector('meta[name="app-version"]') || {}).content || '';
  const CHECK_EVERY = 30 * 60e3;
  const MIN_GAP = 60e3; // between update checks
  let reg = null;
  let lastCheck = 0;

  // The version of the worker that controls this page: { version, id }, or null.
  function workerVersion() {
    const w = sw.controller;
    if (!w) return Promise.resolve(null);
    return new Promise((resolve) => {
      const ch = new MessageChannel();
      const t = setTimeout(() => resolve(null), 3000);
      ch.port1.onmessage = (e) => { clearTimeout(t); resolve(e.data); };
      w.postMessage('version', [ch.port2]);
    });
  }

  // On the home screen with no dialog open: a reload interrupts nothing.
  const quiet = () => !document.hidden && !!document.querySelector('#app .home') &&
    !!document.getElementById('modal') && document.getElementById('modal').hidden;

  let reloading = false;
  function reloadWhenQuiet(to) {
    // Once per version and tab, so a server that's halfway through a deploy can't cause a loop.
    const key = 'kana-dojo-reloaded';
    const mark = `${VERSION}>${to}`;
    try { if (sessionStorage.getItem(key) === mark) return; } catch (e) { /* storage blocked: reload anyway */ }
    if (reloading) return;
    reloading = true;
    const go = () => {
      if (!quiet()) return;
      obs.disconnect();
      try { sessionStorage.setItem(key, mark); } catch (e) { /* ignore */ }
      location.reload();
    };
    const obs = new MutationObserver(go);
    obs.observe(document.getElementById('app'), { childList: true });
    const modal = document.getElementById('modal');
    if (modal) obs.observe(modal, { attributes: true, attributeFilter: ['hidden'] });
    document.addEventListener('visibilitychange', go);
    go();
  }

  // Reload if the worker in charge has a different version than this page. Only when no newer worker is on its
  // way: a page fresh from the network can be ahead of the worker until the new one takes over.
  async function compare() {
    const w = await workerVersion();
    if (w && w.version && VERSION && w.version !== VERSION && !(reg && (reg.installing || reg.waiting))) reloadWhenQuiet(w.version);
  }

  async function check() {
    if (!reg || Date.now() - lastCheck < MIN_GAP) return;
    lastCheck = Date.now();
    try { await reg.update(); } catch (e) { return; } // offline, or the server is busy: try again later
    compare();
  }

  sw.addEventListener('controllerchange', compare); // a new version took over

  sw.register('sw.js', { scope: './', updateViaCache: 'none' }).then((r) => {
    reg = r;
    lastCheck = Date.now(); // registering checks for an update by itself
  }).catch((e) => console.warn('Offline use isn’t available:', e.message));

  document.addEventListener('visibilitychange', () => { if (!document.hidden) check(); });
  window.addEventListener('online', check);
  setInterval(() => { if (!document.hidden) check(); }, CHECK_EVERY);
})();
