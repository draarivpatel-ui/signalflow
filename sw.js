/* SignalFlow Service Worker - network-first with cache update and offline fallback.
 * Precaches all local HTML/CSS/JS assets on install.
 * App shell assets (navigations, .html, .js, .css) are fetched network-first so
 * returning visitors immediately get the latest version when online; the cache
 * is updated with each fresh response, and the cached copy is served when
 * offline. Cleans up old signalflow- caches on activate.
 * Zero external URLs, zero network calls beyond same-origin static assets.
 */

const CACHE_NAME = "signalflow-v11";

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
  "./src/engine/preemption.js",
];

// True for app shell assets: navigations plus same-origin .html/.js/.css and
// directory URLs. Everything else is left to the browser default.
function isAppShellRequest(request) {
  if (request.mode === "navigate") return true;
  const path = new URL(request.url).pathname;
  return /\.(html|js|css)$/.test(path) || path.endsWith("/");
}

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
  if (event.request.method !== "GET") return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;

  // Navigation requests: network-first with offline fallback to cached index.html.
  // Fresh responses update the cached app shell so the next offline reload
  // still works with the latest version.
  if (event.request.mode === "navigate") {
    event.respondWith(
      fetch(event.request)
        .then((response) => {
          if (response.ok) {
            const clone = response.clone();
            return caches.open(CACHE_NAME).then((cache) =>
              cache.put("./index.html", clone).then(() => response)
            );
          }
          return response;
        })
        .catch(() =>
          caches.open(CACHE_NAME).then((cache) =>
            cache.match("./index.html", { ignoreSearch: true })
          )
        )
    );
    return;
  }

  // App shell assets (.js, .css, .html): network-first, then update the cache
  // with the fresh response, and fall back to the cached copy when offline.
  // This replaces the old sticky cache-first strategy that served stale assets
  // to returning visitors indefinitely.
  // ignoreSearch: true ensures URLs with query strings still match cached entries.
  // The cache.put is chained inside respondWith (not fire-and-forget) so the
  // service worker stays alive until the put completes.
  if (isAppShellRequest(event.request)) {
    event.respondWith(
      caches.open(CACHE_NAME).then((cache) =>
        fetch(event.request)
          .then((response) => {
            if (response.ok) {
              const clone = response.clone();
              return cache.put(event.request, clone).then(() => response);
            }
            return response;
          })
          .catch(() => cache.match(event.request, { ignoreSearch: true }))
      )
    );
  }
});
