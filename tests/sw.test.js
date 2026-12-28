import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const rootDir = join(dirname(fileURLToPath(import.meta.url)), "..");
const sw = readFileSync(join(rootDir, "sw.js"), "utf-8");

// ---------------------------------------------------------------------------
// Cache version
// ---------------------------------------------------------------------------

test("sw.js: cache name is signalflow-v11", () => {
  const match = sw.match(/CACHE_NAME\s*=\s*"([^"]+)"/);
  assert.ok(match, "CACHE_NAME not found in sw.js");
  assert.equal(match[1], "signalflow-v11");
});

test("sw.js: no stale pre-v11 cache name literal remains", () => {
  for (const stale of ["signalflow-v8", "signalflow-v9", "signalflow-v10"]) {
    assert.ok(
      !sw.includes(`"${stale}"`),
      `stale cache name ${stale} still present in sw.js`
    );
  }
});

// ---------------------------------------------------------------------------
// Scoped cleanup and lifecycle
// ---------------------------------------------------------------------------

test("sw.js: activate deletes old caches scoped to the signalflow- prefix", () => {
  assert.ok(
    sw.includes('startsWith("signalflow-")'),
    "cleanup no longer scopes to the signalflow- prefix"
  );
  assert.ok(
    sw.includes("name !== CACHE_NAME"),
    "cleanup must exclude the current cache"
  );
  assert.ok(sw.includes("caches.delete"), "activate missing cache deletion");
});

test("sw.js: install calls self.skipWaiting() inside waitUntil lifecycle", () => {
  const installBlock = sw.slice(
    sw.indexOf('self.addEventListener("install"'),
    sw.indexOf('self.addEventListener("activate"')
  );
  assert.ok(installBlock.includes("event.waitUntil("), "install missing waitUntil");
  assert.ok(
    installBlock.includes("self.skipWaiting()"),
    "install missing self.skipWaiting()"
  );
});

test("sw.js: activate calls self.clients.claim()", () => {
  const activateBlock = sw.slice(
    sw.indexOf('self.addEventListener("activate"'),
    sw.indexOf('self.addEventListener("fetch"')
  );
  assert.ok(activateBlock.includes("event.waitUntil("), "activate missing waitUntil");
  assert.ok(
    activateBlock.includes("self.clients.claim()"),
    "activate missing self.clients.claim()"
  );
});

// ---------------------------------------------------------------------------
// Network-first strategy for app shell assets
// ---------------------------------------------------------------------------

const fetchBlock = sw.slice(sw.indexOf('self.addEventListener("fetch"'));

test("sw.js: app shell requests reach the network before the cache", () => {
  const networkIdx = fetchBlock.indexOf("fetch(event.request)");
  const cacheIdx = fetchBlock.indexOf("cache.match(event.request");
  assert.ok(networkIdx !== -1, "fetch handler never calls the network");
  assert.ok(cacheIdx !== -1, "fetch handler has no cache fallback");
  assert.ok(
    networkIdx < cacheIdx,
    "cache is consulted before the network (sticky cache-first)"
  );
});

test("sw.js: sticky cache-first short-circuit is gone", () => {
  assert.ok(
    !fetchBlock.includes("if (cached) return cached"),
    "cache-first short-circuit still present in fetch handler"
  );
});

test("sw.js: offline fallback serves the cached copy via .catch", () => {
  assert.ok(
    fetchBlock.includes(".catch(() => cache.match(event.request"),
    "app shell offline fallback to cache.match missing"
  );
});

test("sw.js: fresh network responses update the cache (chained cache.put)", () => {
  assert.ok(
    fetchBlock.includes("cache.put(event.request, clone)"),
    "network-first cache update missing"
  );
  assert.ok(
    fetchBlock.includes(".then(() => response)"),
    "cache.put not chained back to the response inside respondWith"
  );
});

test("sw.js: navigations fall back to cached index.html when offline", () => {
  assert.ok(
    fetchBlock.includes('event.request.mode === "navigate"'),
    "navigation mode check missing"
  );
  assert.ok(
    fetchBlock.includes('cache.match("./index.html"'),
    "offline fallback to ./index.html missing"
  );
});

test("sw.js: cache matching keeps ignoreSearch true", () => {
  assert.ok(sw.includes("ignoreSearch: true"), "ignoreSearch missing");
});

test("sw.js: only same-origin GET requests are intercepted", () => {
  assert.ok(
    fetchBlock.includes('event.request.method !== "GET"'),
    "GET method guard missing"
  );
  assert.ok(
    fetchBlock.includes("url.origin !== self.location.origin"),
    "same-origin guard missing"
  );
});

// ---------------------------------------------------------------------------
// Precache list
// ---------------------------------------------------------------------------

test("sw.js: precache list covers the app shell and all engine modules", () => {
  for (const asset of [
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
  ]) {
    assert.ok(
      sw.includes(`"${asset}"`),
      `${asset} missing from PRECACHE_ASSETS`
    );
  }
});
