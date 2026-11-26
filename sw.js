/* Service Worker：離線快取 + 接收從其他 App 分享進來的檔案 */
const VERSION = 'v4';
const APP_CACHE = 'app-' + VERSION;
const LIB_CACHE = 'libs-v3';
const SHELL = [
  './', 'index.html', 'style.css', 'app.js', 'audio-worker.js', 'manifest.webmanifest',
  'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png',
];
const LIBS = [
  'https://cdn.jsdelivr.net/npm/wasm-media-encoders@0.7.0/dist/umd/WasmMediaEncoder.min.js',
  'https://cdn.jsdelivr.net/npm/wasm-media-encoders@0.7.0/wasm/mp3.wasm',
  'https://cdn.jsdelivr.net/npm/mp4box@0.5.2/dist/mp4box.all.min.js',
  'https://cdn.jsdelivr.net/npm/heic-to@1.6.7/dist/iife/heic-to.js',
];

self.addEventListener('install', e => {
  e.waitUntil((async () => {
    await (await caches.open(APP_CACHE)).addAll(SHELL);
    // 轉檔元件也先存起來，之後沒網路也能用（失敗不影響安裝）
    const lib = await caches.open(LIB_CACHE);
    await Promise.all(LIBS.map(u => lib.add(u).catch(() => {})));
    self.skipWaiting();
  })());
});

self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) {
      if ((k.startsWith('app-') && k !== APP_CACHE) || (k.startsWith('libs-') && k !== LIB_CACHE)) await caches.delete(k);
    }
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);

  // 從錄音機 / 相簿「分享」過來的檔案
  if (e.request.method === 'POST' && url.pathname.endsWith('/share-target')) {
    e.respondWith((async () => {
      try {
        const form = await e.request.formData();
        const cache = await caches.open('shared-files');
        let i = 0;
        for (const f of form.getAll('files')) {
          if (!(f instanceof File)) continue;
          await cache.put(`shared/${Date.now()}-${i++}`, new Response(f, {
            headers: { 'content-type': f.type || 'application/octet-stream', 'x-file-name': encodeURIComponent(f.name) },
          }));
        }
      } catch (_) {}
      return Response.redirect('./?shared=1', 303);
    })());
    return;
  }

  if (e.request.method !== 'GET') return;

  // CDN 轉檔元件：有快取就用快取
  if (LIBS.includes(e.request.url)) {
    e.respondWith((async () => {
      const cache = await caches.open(LIB_CACHE);
      const hit = await cache.match(e.request.url);
      if (hit) return hit;
      const res = await fetch(e.request);
      if (res.ok) cache.put(e.request.url, res.clone());
      return res;
    })());
    return;
  }

  // App 本身：先試網路（拿到最新版），沒網路就用快取
  if (url.origin === location.origin) {
    e.respondWith((async () => {
      try {
        const res = await fetch(e.request);
        if (res.ok) (await caches.open(APP_CACHE)).put(e.request, res.clone());
        return res;
      } catch (_) {
        const hit = await caches.match(e.request, { ignoreSearch: true });
        return hit || Response.error();
      }
    })());
  }
});
