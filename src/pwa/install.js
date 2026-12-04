/* ---------- installable app ---------- */
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => { navigator.serviceWorker.register('sw.js').catch(() => {}); });
}
let installEvent = null;
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installEvent = e; $('install').hidden = false; });
window.addEventListener('appinstalled', () => { installEvent = null; $('install').hidden = true; });
$('install').addEventListener('click', () => {
  if (!installEvent) return;
  installEvent.prompt();
  installEvent.userChoice.finally(() => { installEvent = null; $('install').hidden = true; });
});
const installed = navigator.standalone === true || matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches;
if (!installed && 'standalone' in navigator) $('ios-tip').hidden = false;
