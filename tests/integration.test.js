import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = join(__dirname, "..");

// ---------------------------------------------------------------------------
// Import resolution tests: verify every named import in js/app.js resolves
// ---------------------------------------------------------------------------

function extractNamedImports(source, moduleSpecifier) {
  // Match: import { a, b, c } from "...moduleSpecifier...";
  const regex = new RegExp(
    `import\\s*\\{([^}]+)\\}\\s*from\\s*["']([^"']*${moduleSpecifier.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}[^"']*)["']`,
    "g"
  );
  const results = [];
  let match;
  while ((match = regex.exec(source)) !== null) {
    const names = match[1]
      .split(",")
      .map((s) => s.trim().split(/\s+/)[0])
      .filter(Boolean);
    results.push({ names, specifier: match[2] });
  }
  return results;
}

function extractExports(source) {
  const exports = new Set();
  // export function name
  for (const m of source.matchAll(/export\s+(?:async\s+)?function\s+([A-Za-z_$][A-Za-z0-9_$]*)/g)) {
    exports.add(m[1]);
  }
  // export const name
  for (const m of source.matchAll(/export\s+const\s+([A-Za-z_$][A-Za-z0-9_$]*)/g)) {
    exports.add(m[1]);
  }
  // export let name
  for (const m of source.matchAll(/export\s+let\s+([A-Za-z_$][A-Za-z0-9_$]*)/g)) {
    exports.add(m[1]);
  }
  // export class name
  for (const m of source.matchAll(/export\s+class\s+([A-Za-z_$][A-Za-z0-9_$]*)/g)) {
    exports.add(m[1]);
  }
  // export { a, b, c }
  for (const m of source.matchAll(/export\s*\{([^}]+)\}/g)) {
    for (const part of m[1].split(",")) {
      const name = part.trim().split(/\s+as\s+/).pop().trim();
      if (name) exports.add(name);
    }
  }
  return exports;
}

test("app.js: all named imports from rng.js resolve to real exports (if any)", () => {
  const appSource = readFileSync(join(rootDir, "js", "app.js"), "utf-8");
  const rngSource = readFileSync(join(rootDir, "src", "engine", "rng.js"), "utf-8");
  const exports = extractExports(rngSource);
  const imports = extractNamedImports(appSource, "rng.js");
  // app.js may not import from rng.js directly (RNG access is via microsim.js deriveRngStreams)
  for (const imp of imports) {
    for (const name of imp.names) {
      assert.ok(exports.has(name), `app.js imports '${name}' from rng.js but it is not exported`);
    }
  }
});

test("app.js: all named imports from webster.js resolve to real exports", () => {
  const appSource = readFileSync(join(rootDir, "js", "app.js"), "utf-8");
  const modSource = readFileSync(join(rootDir, "src", "engine", "webster.js"), "utf-8");
  const exports = extractExports(modSource);
  const imports = extractNamedImports(appSource, "webster.js");
  assert.ok(imports.length > 0, "no imports from webster.js found in app.js");
  for (const imp of imports) {
    for (const name of imp.names) {
      assert.ok(exports.has(name), `app.js imports '${name}' from webster.js but it is not exported`);
    }
  }
});

test("app.js: all named imports from greenwave.js resolve to real exports", () => {
  const appSource = readFileSync(join(rootDir, "js", "app.js"), "utf-8");
  const modSource = readFileSync(join(rootDir, "src", "engine", "greenwave.js"), "utf-8");
  const exports = extractExports(modSource);
  const imports = extractNamedImports(appSource, "greenwave.js");
  assert.ok(imports.length > 0, "no imports from greenwave.js found in app.js");
  for (const imp of imports) {
    for (const name of imp.names) {
      assert.ok(exports.has(name), `app.js imports '${name}' from greenwave.js but it is not exported`);
    }
  }
});

test("app.js: all named imports from microsim.js resolve to real exports", () => {
  const appSource = readFileSync(join(rootDir, "js", "app.js"), "utf-8");
  const modSource = readFileSync(join(rootDir, "src", "engine", "microsim.js"), "utf-8");
  const exports = extractExports(modSource);
  const imports = extractNamedImports(appSource, "microsim.js");
  assert.ok(imports.length > 0, "no imports from microsim.js found in app.js");
  for (const imp of imports) {
    for (const name of imp.names) {
      assert.ok(exports.has(name), `app.js imports '${name}' from microsim.js but it is not exported`);
    }
  }
});

test("app.js: all named imports from safety.js resolve to real exports", () => {
  const appSource = readFileSync(join(rootDir, "js", "app.js"), "utf-8");
  const modSource = readFileSync(join(rootDir, "src", "engine", "safety.js"), "utf-8");
  const exports = extractExports(modSource);
  const imports = extractNamedImports(appSource, "safety.js");
  assert.ok(imports.length > 0, "no imports from safety.js found in app.js");
  for (const imp of imports) {
    for (const name of imp.names) {
      assert.ok(exports.has(name), `app.js imports '${name}' from safety.js but it is not exported`);
    }
  }
});

test("app.js: all named imports from presets.js resolve to real exports", () => {
  const appSource = readFileSync(join(rootDir, "js", "app.js"), "utf-8");
  const modSource = readFileSync(join(rootDir, "src", "engine", "presets.js"), "utf-8");
  const exports = extractExports(modSource);
  const imports = extractNamedImports(appSource, "presets.js");
  assert.ok(imports.length > 0, "no imports from presets.js found in app.js");
  for (const imp of imports) {
    for (const name of imp.names) {
      assert.ok(exports.has(name), `app.js imports '${name}' from presets.js but it is not exported`);
    }
  }
});

test("app.js: all named imports from export.js resolve to real exports", () => {
  const appSource = readFileSync(join(rootDir, "js", "app.js"), "utf-8");
  const modSource = readFileSync(join(rootDir, "src", "engine", "export.js"), "utf-8");
  const exports = extractExports(modSource);
  const imports = extractNamedImports(appSource, "export.js");
  assert.ok(imports.length > 0, "no imports from export.js found in app.js");
  for (const imp of imports) {
    for (const name of imp.names) {
      assert.ok(exports.has(name), `app.js imports '${name}' from export.js but it is not exported`);
    }
  }
});

test("app.js: all named imports from verdict.js resolve to real exports", () => {
  const appSource = readFileSync(join(rootDir, "js", "app.js"), "utf-8");
  const modSource = readFileSync(join(rootDir, "src", "engine", "verdict.js"), "utf-8");
  const exports = extractExports(modSource);
  const imports = extractNamedImports(appSource, "verdict.js");
  assert.ok(imports.length > 0, "no imports from verdict.js found in app.js");
  for (const imp of imports) {
    for (const name of imp.names) {
      assert.ok(exports.has(name), `app.js imports '${name}' from verdict.js but it is not exported`);
    }
  }
});

// ---------------------------------------------------------------------------
// Cross-module import resolution (engine internal imports)
// ---------------------------------------------------------------------------

test("engine: webster.js imports from rng.js resolve", () => {
  const modSource = readFileSync(join(rootDir, "src", "engine", "webster.js"), "utf-8");
  const rngSource = readFileSync(join(rootDir, "src", "engine", "rng.js"), "utf-8");
  const exports = extractExports(rngSource);
  const imports = extractNamedImports(modSource, "rng.js");
  for (const imp of imports) {
    for (const name of imp.names) {
      assert.ok(exports.has(name), `webster.js imports '${name}' from rng.js but it is not exported`);
    }
  }
});

test("engine: greenwave.js imports from rng.js resolve", () => {
  const modSource = readFileSync(join(rootDir, "src", "engine", "greenwave.js"), "utf-8");
  const rngSource = readFileSync(join(rootDir, "src", "engine", "rng.js"), "utf-8");
  const exports = extractExports(rngSource);
  const imports = extractNamedImports(modSource, "rng.js");
  for (const imp of imports) {
    for (const name of imp.names) {
      assert.ok(exports.has(name), `greenwave.js imports '${name}' from rng.js but it is not exported`);
    }
  }
});

test("engine: microsim.js imports from rng.js resolve", () => {
  const modSource = readFileSync(join(rootDir, "src", "engine", "microsim.js"), "utf-8");
  const rngSource = readFileSync(join(rootDir, "src", "engine", "rng.js"), "utf-8");
  const exports = extractExports(rngSource);
  const imports = extractNamedImports(modSource, "rng.js");
  for (const imp of imports) {
    for (const name of imp.names) {
      assert.ok(exports.has(name), `microsim.js imports '${name}' from rng.js but it is not exported`);
    }
  }
});

test("engine: safety.js imports from rng.js resolve", () => {
  const modSource = readFileSync(join(rootDir, "src", "engine", "safety.js"), "utf-8");
  const rngSource = readFileSync(join(rootDir, "src", "engine", "rng.js"), "utf-8");
  const exports = extractExports(rngSource);
  const imports = extractNamedImports(modSource, "rng.js");
  for (const imp of imports) {
    for (const name of imp.names) {
      assert.ok(exports.has(name), `safety.js imports '${name}' from rng.js but it is not exported`);
    }
  }
});

// ---------------------------------------------------------------------------
// No Math.random anywhere in engine or app
// ---------------------------------------------------------------------------

test("no Math.random() in any engine module", () => {
  const files = ["rng.js", "webster.js", "greenwave.js", "microsim.js", "safety.js", "presets.js", "export.js", "verdict.js"];
  for (const f of files) {
    const src = readFileSync(join(rootDir, "src", "engine", f), "utf-8");
    assert.ok(!src.includes("Math.random"), `${f} contains Math.random()`);
  }
});

test("no Math.random() in js/app.js", () => {
  const src = readFileSync(join(rootDir, "js", "app.js"), "utf-8");
  assert.ok(!src.includes("Math.random"), "app.js contains Math.random()");
});

test("no Math.random() in any test file", () => {
  const files = ["rng.test.js", "webster.test.js", "greenwave.test.js", "microsim.test.js", "safety.test.js", "presets-export.test.js"];
  for (const f of files) {
    const src = readFileSync(join(rootDir, "tests", f), "utf-8");
    assert.ok(!src.includes("Math.random"), `${f} contains Math.random()`);
  }
});

// ---------------------------------------------------------------------------
// No external URLs in runtime files
// ---------------------------------------------------------------------------

test("no external URLs in index.html", () => {
  const src = readFileSync(join(rootDir, "index.html"), "utf-8");
  assert.ok(!src.includes("http://"), "index.html contains http://");
  assert.ok(!src.includes("https://"), "index.html contains https://");
  assert.ok(!src.includes("//cdn"), "index.html contains //cdn");
});

test("no external URLs in styles.css", () => {
  const src = readFileSync(join(rootDir, "styles.css"), "utf-8");
  assert.ok(!src.includes("http://"), "styles.css contains http://");
  assert.ok(!src.includes("https://"), "styles.css contains https://");
  assert.ok(!src.includes("@import"), "styles.css contains @import");
});

test("no external URLs in js/app.js", () => {
  const src = readFileSync(join(rootDir, "js", "app.js"), "utf-8");
  // Allow the SVG namespace identifier passed to createElementNS (a
  // namespace string is an identifier, not a fetched resource), mirroring
  // the allowlist in scripts/check.js.
  const cleaned = src.replace(/["']http:\/\/www\.w3\.org\/2000\/svg["']/g, "");
  assert.ok(!cleaned.includes("http://"), "app.js contains http://");
  assert.ok(!cleaned.includes("https://"), "app.js contains https://");
  assert.ok(!cleaned.includes("fetch("), "app.js contains fetch(");
  assert.ok(!cleaned.includes("XMLHttpRequest"), "app.js contains XMLHttpRequest");
});

test("no external URLs in engine modules", () => {
  const files = ["rng.js", "webster.js", "greenwave.js", "microsim.js", "safety.js", "presets.js", "export.js", "verdict.js"];
  for (const f of files) {
    const src = readFileSync(join(rootDir, "src", "engine", f), "utf-8");
    // Allow xmlns in SVG strings (not a fetched resource)
    const cleaned = src.replace(/xmlns="[^"]*"/g, "");
    assert.ok(!cleaned.includes("http://"), `${f} contains http://`);
    assert.ok(!cleaned.includes("https://"), `${f} contains https://`);
    assert.ok(!cleaned.includes("fetch("), `${f} contains fetch(`);
  }
});

// ---------------------------------------------------------------------------
// Determinism integration: full pipeline is reproducible
// ---------------------------------------------------------------------------

test("integration: full analyzePreset pipeline is byte-identical across runs", async () => {
  const { analyzePreset } = await import("../src/engine/presets.js");
  const r1 = await analyzePreset("rush-hour-bottleneck");
  const r2 = await analyzePreset("rush-hour-bottleneck");
  assert.equal(JSON.stringify(r1), JSON.stringify(r2));
});

test("integration: all four presets produce valid analyses", async () => {
  const { analyzePreset, listPresets } = await import("../src/engine/presets.js");
  for (const p of listPresets()) {
    const result = await analyzePreset(p.id);
    // Webster
    assert.ok(result.timingPlan.cycleLength >= 40 && result.timingPlan.cycleLength <= 150);
    assert.ok(["A", "B", "C", "D", "E", "F"].includes(result.timingPlan.intersectionLos));
    // Greenwave
    assert.ok(result.greenwave.optimized.bandwidth >= 0);
    assert.equal(result.greenwave.optimized.offsets.length, result.greenwave.corridor.numIntersections);
    // Microsim
    assert.ok(result.microsim.before.avgSpeedKmh >= 0);
    assert.ok(result.microsim.after.avgSpeedKmh >= 0);
    // Safety
    assert.ok(result.safety.safetyScore >= 0 && result.safety.safetyScore <= 100);
    assert.ok(result.safety.recommendations.length > 0);
  }
});

test("integration: microsim same seed gives byte-identical telemetry", async () => {
  const { createCorridor, runMicrosim } = await import("../src/engine/microsim.js");
  const cfg = {
    numCells: 150,
    signalPositions: [40, 80, 120],
    offsets: [0, 20, 40],
    greens: [30, 30, 30],
    cycleLength: 90,
    vMax: 4,
    p: 0.25,
    seed: 777,
  };
  const c1 = createCorridor(cfg);
  const c2 = createCorridor(cfg);
  const r1 = runMicrosim(c1, { steps: 300, inflowProb: 0.15, warmupSteps: 30 });
  const r2 = runMicrosim(c2, { steps: 300, inflowProb: 0.15, warmupSteps: 30 });
  assert.equal(JSON.stringify(r1.telemetry), JSON.stringify(r2.telemetry));
  assert.equal(JSON.stringify(r1.summary), JSON.stringify(r2.summary));
});

test("integration: greenwave optimization never decreases bandwidth", async () => {
  const { analyzeGreenWave } = await import("../src/engine/greenwave.js");
  const { intersectionTimingPlan } = await import("../src/engine/webster.js");
  const { PRESETS } = await import("../src/engine/presets.js");
  for (const [id, preset] of Object.entries(PRESETS)) {
    const C = intersectionTimingPlan(preset.webster).cycleLength;
    const gwCfg = {
      numIntersections: preset.greenwave.numIntersections,
      spacings: preset.greenwave.spacings,
      cruiseSpeed: preset.greenwave.cruiseSpeed,
      cycleLength: C,
    };
    const result = analyzeGreenWave(gwCfg, preset.greenwave.greens);
    assert.ok(
      result.optimized.bandwidth >= result.before.bandwidth,
      `${id}: optimized bandwidth ${result.optimized.bandwidth} < before ${result.before.bandwidth}`
    );
  }
});

test("integration: REGRESSION - optimized microsim beats baseline on speed AND stops for ALL presets", async () => {
  const { analyzePreset } = await import("../src/engine/presets.js");
  const { PRESETS } = await import("../src/engine/presets.js");
  for (const id of Object.keys(PRESETS)) {
    const a = await analyzePreset(id);
    assert.ok(
      a.microsim.after.avgSpeedKmh > a.microsim.before.avgSpeedKmh,
      `${id}: after speed ${a.microsim.after.avgSpeedKmh} <= before ${a.microsim.before.avgSpeedKmh}`
    );
    assert.ok(
      a.microsim.after.totalStops < a.microsim.before.totalStops,
      `${id}: after stops ${a.microsim.after.totalStops} >= before ${a.microsim.before.totalStops}`
    );
  }
});

test("integration: REGRESSION - before/after microsim schedules identical arrivals", async () => {
  const { analyzePreset } = await import("../src/engine/presets.js");
  const { PRESETS } = await import("../src/engine/presets.js");
  for (const id of Object.keys(PRESETS)) {
    const a = await analyzePreset(id);
    assert.equal(
      a.microsim.before.totalScheduledArrivals,
      a.microsim.after.totalScheduledArrivals,
      `${id}: scheduled arrivals differ: before=${a.microsim.before.totalScheduledArrivals} after=${a.microsim.after.totalScheduledArrivals}`
    );
  }
});

test("integration: REGRESSION - all presets share one cycle length across modules", async () => {
  const { analyzePreset } = await import("../src/engine/presets.js");
  const { PRESETS } = await import("../src/engine/presets.js");
  for (const id of Object.keys(PRESETS)) {
    const a = await analyzePreset(id);
    assert.equal(
      a.greenwave.corridor.cycleLength,
      a.timingPlan.cycleLength,
      `${id}: greenwave cycle ${a.greenwave.corridor.cycleLength} != webster cycle ${a.timingPlan.cycleLength}`
    );
    assert.equal(
      a.corridorGeometry.cycleLength,
      a.timingPlan.cycleLength,
      `${id}: microsim cycle ${a.corridorGeometry.cycleLength} != webster cycle ${a.timingPlan.cycleLength}`
    );
  }
});

test("integration: REGRESSION - Downtown and High School are NOT oversaturated", async () => {
  const { analyzePreset } = await import("../src/engine/presets.js");
  const downtown = await analyzePreset("downtown-greenwave");
  assert.equal(downtown.timingPlan.oversaturated, false, "Downtown should not be oversaturated");
  assert.ok(
    ["A", "B", "C"].includes(downtown.timingPlan.intersectionLos),
    `Downtown LOS ${downtown.timingPlan.intersectionLos} should be A-B-C`
  );
  const hs = await analyzePreset("high-school-dropoff");
  assert.equal(hs.timingPlan.oversaturated, false, "High School should not be oversaturated");
  assert.ok(
    ["A", "B", "C", "D"].includes(hs.timingPlan.intersectionLos),
    `High School LOS ${hs.timingPlan.intersectionLos} should be A-D`
  );
});

test("integration: REGRESSION - Vision Zero achieves safety score >= 85 and queue containment", async () => {
  const { analyzePreset } = await import("../src/engine/presets.js");
  const a = await analyzePreset("vision-zero");
  assert.ok(a.safety.safetyScore >= 85, `Vision Zero safety score ${a.safety.safetyScore} < 85`);
  assert.ok(a.safety.queue.contained, "Vision Zero queue should be contained");
});

test("integration: webster timing plan greens sum to effective green for all presets", async () => {
  const { intersectionTimingPlan } = await import("../src/engine/webster.js");
  const { PRESETS } = await import("../src/engine/presets.js");
  for (const [id, preset] of Object.entries(PRESETS)) {
    const plan = intersectionTimingPlan(preset.webster);
    const greenSum = plan.phases.reduce((a, p) => a + p.g, 0);
    assert.ok(
      Math.abs(greenSum - plan.effectiveGreen) < 0.5,
      `${id}: green sum ${greenSum} != effective green ${plan.effectiveGreen}`
    );
  }
});

// ---------------------------------------------------------------------------
// File existence tests
// ---------------------------------------------------------------------------

test("all required files exist", () => {
  const required = [
    "index.html",
    "styles.css",
    "js/app.js",
    "package.json",
    "src/engine/rng.js",
    "src/engine/webster.js",
    "src/engine/greenwave.js",
    "src/engine/microsim.js",
    "src/engine/safety.js",
    "src/engine/presets.js",
    "src/engine/export.js",
    "src/engine/verdict.js",
    "scripts/check.js",
  ];
  for (const f of required) {
    let exists = true;
    try {
      readFileSync(join(rootDir, f));
    } catch {
      exists = false;
    }
    assert.ok(exists, `required file missing: ${f}`);
  }
});
