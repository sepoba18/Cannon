const CACHE_SHELL = "cannon-shell-v11";
const CACHE_DATA = "cannon-data-v1";

const SHELL_URLS = [
  "/",
  "/manifest.webmanifest",
  "/static/styles.css?v=11",
  "/static/app.js?v=11",
  "/static/vendor/zxing/index.js",
  "/static/vendor/zxing/zxing_reader.wasm",
  "/static/icon.svg",
  "/static/icon-192.png",
  "/static/icon-512.png"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_SHELL).then((cache) => cache.addAll(SHELL_URLS)).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((k) => k !== CACHE_SHELL && k !== CACHE_DATA)
          .map((k) => caches.delete(k))
      )
    ).then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== "GET") return;
  if (url.origin !== self.location.origin) return;

  // Catálogo: network-first con respaldo offline en Cache API
  if (url.pathname === "/api/catalogo") {
    event.respondWith(
      fetch(event.request)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE_DATA).then((c) => c.put(event.request, copy));
          }
          return res;
        })
        .catch(() => caches.match(event.request))
    );
    return;
  }

  // Rutas API, carteles y fichas públicas nunca se interceptan en SW
  if (
    url.pathname.startsWith("/api/") ||
    url.pathname === "/carteles" ||
    url.pathname.startsWith("/p/")
  ) return;

  // Shell estático: stale-while-revalidate
  event.respondWith(
    caches.match(event.request).then((cached) => {
      const networkFetch = fetch(event.request)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE_SHELL).then((c) => c.put(event.request, copy));
          }
          return res;
        })
        .catch(() => cached);
      return cached || networkFetch;
    })
  );
});
