// Keeps a copy of the app on the device, so it opens without signal. Only the
// app itself: records are in the app's own storage, and requests to Supabase
// never pass through here.
//
// A new version downloads in the background and then waits. It takes over
// only when the person presses Update, so a half-typed form isn't lost.
// build.js fills in the version, which changes whenever any file does.
const CACHE = 'manawa-hives-e21837ea7fde';
const FILES = ["./","manifest.webmanifest","icons/icon-180.png","icons/icon-192.png","icons/icon-512.png","icons/icon-maskable-512.png"];

self.addEventListener('install', (e) => {
  // "reload" skips the browser's own cache, which could hold an older page.
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))));
});
self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    // Other apps share this web address, so remove only our own old copies.
    for (const name of await caches.keys()) if (name.startsWith('manawa-hives-') && name !== CACHE) await caches.delete(name);
    await self.clients.claim();
  })());
});
self.addEventListener('message', (e) => { if (e.data === 'update') self.skipWaiting(); });
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== self.location.origin) return;
  const want = e.request.mode === 'navigate' ? './' : e.request;
  e.respondWith(caches.open(CACHE).then((c) => c.match(want, { ignoreSearch: true })).then((hit) => hit || fetch(e.request)));
});
