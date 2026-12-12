// Registers the service worker (js/sw.js, served as sw.js at the app's root) so the app works offline and
// installs from Safari/Chrome. Only on http(s): a page opened from disk has no service worker.
(() => {
  if (!('serviceWorker' in navigator) || !/^https?:$/.test(location.protocol)) return;
  const hadController = !!navigator.serviceWorker.controller;
  let reloading = false;
  // A new version took over: load it, so the page never stays on the old one. (Progress is saved in the
  // browser as it changes, so nothing is lost.) The first install isn't an update.
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || reloading) return;
    reloading = true;
    location.reload();
  });
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then((reg) => {
    const check = () => reg.update().catch(() => {}); // offline: keeps the current version
    document.addEventListener('visibilitychange', () => { if (!document.hidden) check(); });
    setInterval(check, 30 * 60e3);
  }).catch(() => {}); // no service worker (private mode, blocked): the app still works online
})();
