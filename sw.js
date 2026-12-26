/* SignalFlow Service Worker - offline-first cache-first strategy.
 * Precaches all local HTML/CSS/JS assets on install.
 * Cleans up old caches on activate.
 * Zero external URLs, zero network calls beyond same-origin static assets.
 */

const CACHE_NAME = "signalflow-v3";

const PRECACHE_ASSETS = [
  "./",
  "./index.html",
  "./styles.css",
  "./js/app.js",
  "./src/engine/rng.js",
  "./src/engine/webster.js",
  "./src/engine/greenwave.js",
  "./src/engine/microsim.js",
  "./src/engine/safety.js",
  "./src/engine/presets.js",
  "./src/engine/export.js",
  "./src/engine/verdict.js",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(PRECACHE_ASSETS))
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((names) =>
        Promise.all(
          names
            .filter((name) => name.startsWith("signalflow-") && name !== CACHE_NAME)
            .map((name) => caches.delete(name))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  // Cache-first: serve from cache, fall back to network, cache the result.
  event.respondWith(
    caches.match(event.request).then((cached) => {
      if (cached) return cached;
      return fetch(event.request).then((response) => {
        // Only cache successful same-origin GET responses.
        if (
          response.ok &&
          event.request.method === "GET" &&
          new URL(event.request.url).origin === self.location.origin
        ) {
          const clone = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
        }
        return response;
      });
    })
  );
});
