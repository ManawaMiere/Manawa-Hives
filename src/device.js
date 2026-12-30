// What the phone or computer itself offers: installing the app, keeping its
// storage, and fetching new versions.

export function thisDevice(win = window) {
  const ua = win.navigator.userAgent;
  let offer = null;
  let tell = () => {};
  win.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); offer = e; tell(); });
  return {
    // iPads call themselves Macs, but Macs have no touch screen.
    ios: /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && win.navigator.maxTouchPoints > 1),
    installed: win.navigator.standalone === true || win.matchMedia('(display-mode: standalone)').matches,
    onOffer(fn) { tell = fn; if (offer) fn(); },
    async install() { await offer?.prompt(); },
    // Used on this device only: nothing here saves or sends it.
    locate: () => new Promise((ok, no) => {
      win.navigator.geolocation.getCurrentPosition(
        ({ coords }) => ok({ lat: coords.latitude, lng: coords.longitude, accuracy: coords.accuracy }), no,
        { enableHighAccuracy: true, timeout: 20000, maximumAge: 30000 },
      );
    }),
  };
}

// Asks the browser not to clear our storage when the device runs low.
export async function keepStorage(win = window) {
  try { await win.navigator.storage?.persist?.(); } catch { /* it decides for itself */ }
}

export function appUpdates(win = window) {
  let waiting = null;
  let tell = () => {};
  const sw = win.navigator.serviceWorker;
  // Not when opened as a file from a folder.
  if (sw && /^https?:$/.test(win.location.protocol)) {
    const ready = (worker) => { waiting = worker; tell(); };
    sw.register('sw.js', { updateViaCache: 'none' }).then((reg) => {
      if (reg.waiting && sw.controller) ready(reg.waiting);
      reg.addEventListener('updatefound', () => {
        const worker = reg.installing;
        // No controller means this is the first visit, not an update.
        worker.addEventListener('statechange', () => { if (worker.state === 'installed' && sw.controller) ready(worker); });
      });
      win.document.addEventListener('visibilitychange', () => { if (!win.document.hidden) reg.update().catch(() => {}); });
    }).catch((e) => console.error('Could not keep a copy of the app', e));
  }
  return {
    onReady(fn) { tell = fn; if (waiting) fn(); },
    apply() {
      sw.addEventListener('controllerchange', () => win.location.reload(), { once: true });
      waiting.postMessage('update');
    },
  };
}
