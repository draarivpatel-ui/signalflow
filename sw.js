/* SignalFlow Service Worker - offline-first cache-first strategy.
 * Precaches all local HTML/CSS/JS assets on install.
 * Cleans up old caches on activate.
 * Zero external URLs, zero network calls beyond same-origin static assets.
 */

const CACHE_NAME = "signalflow-v9";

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
  "./src/engine/scenario.js",
  "./src/engine/cyclesweep.js",
  "./src/engine/policypareto.js",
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
  // Navigation requests: network-first with offline fallback to cached index.html.
  // This ensures the app shell loads even when offline and the specific page
  // is not in cache.
  if (event.request.mode === "navigate") {
    event.respondWith(
      fetch(event.request).catch(() =>
        caches.open(CACHE_NAME).then((cache) =>
          cache.match("./index.html", { ignoreSearch: true })
        )
      )
    );
    return;
  }

  // Cache-first for all other requests: serve from SignalFlow's own cache, fall back to network.
  // ignoreSearch: true ensures URLs with query strings still match cached entries.
  // The cache.put is chained inside respondWith (not fire-and-forget) so the
  // service worker stays alive until the put completes.
  event.respondWith(
    caches.open(CACHE_NAME).then((cache) =>
      cache.match(event.request, { ignoreSearch: true }).then((cached) => {
        if (cached) return cached;
        return fetch(event.request).then((response) => {
          // Only cache successful same-origin GET responses.
          if (
            response.ok &&
            event.request.method === "GET" &&
            new URL(event.request.url).origin === self.location.origin
          ) {
            const clone = response.clone();
            // Chain cache.put inside respondWith so it is awaited, never
            // fire-and-forget. The SW stays alive until the put resolves.
            return cache.put(event.request, clone).then(() => response);
          }
          return response;
        });
      })
    )
  );
});
