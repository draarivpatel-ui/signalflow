import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import {
  cycleSweepGrid,
  cycleSweepContext,
  cycleSweepPointAt,
  cycleLengthSweep,
  cycleSweepTakeaway,
  CYCLE_SWEEP_MIN,
  CYCLE_SWEEP_MAX,
  CYCLE_SWEEP_STEP,
} from "../src/engine/cyclesweep.js";
import { intersectionTimingPlan, websterCycle } from "../src/engine/webster.js";
import { PRESETS, getPreset } from "../src/engine/presets.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = join(__dirname, "..");

const css = readFileSync(join(rootDir, "styles.css"), "utf-8");
const html = readFileSync(join(rootDir, "index.html"), "utf-8");
const sw = readFileSync(join(rootDir, "sw.js"), "utf-8");
const appJs = readFileSync(join(rootDir, "js", "app.js"), "utf-8");

// ---------------------------------------------------------------------------
// WCAG 2.1 relative luminance and contrast ratio helpers
// ---------------------------------------------------------------------------

function channelLuminance(v) {
  const s = v / 255;
  return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

function relativeLuminance(hex) {
  const c = hex.replace("#", "");
  const r = parseInt(c.substr(0, 2), 16);
  const g = parseInt(c.substr(2, 2), 16);
  const b = parseInt(c.substr(4, 2), 16);
  return (
    0.2126 * channelLuminance(r) +
    0.7152 * channelLuminance(g) +
    0.0722 * channelLuminance(b)
  );
}

function contrastRatio(fgHex, bgHex) {
  const l1 = relativeLuminance(fgHex);
  const l2 = relativeLuminance(bgHex);
  const hi = Math.max(l1, l2);
  const lo = Math.min(l1, l2);
  return (hi + 0.05) / (lo + 0.05);
}

function extractToken(cssSrc, selector, tokenName) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const blockRegex = new RegExp(escaped + "\\s*\\{([^}]+)\\}", "m");
  const blockMatch = cssSrc.match(blockRegex);
  if (!blockMatch) return null;
  const tokenRegex = new RegExp(
    "--" + tokenName + "\\s*:\\s*(#[0-9a-fA-F]{3,8})"
  );
  const tokenMatch = blockMatch[1].match(tokenRegex);
  return tokenMatch ? tokenMatch[1] : null;
}

const THEMES = [
  [":root", "light"],
  ['[data-theme="dark"]', "dark"],
];

// ---------------------------------------------------------------------------
// Constants and grid
// ---------------------------------------------------------------------------

test("cyclesweep: sweep bounds are 35s to 120s in 5s steps", () => {
  assert.equal(CYCLE_SWEEP_MIN, 35);
  assert.equal(CYCLE_SWEEP_MAX, 120);
  assert.equal(CYCLE_SWEEP_STEP, 5);
});

test("cyclesweep: grid runs 35 to 120 inclusive in 5s steps", () => {
  const grid = cycleSweepGrid();
  assert.equal(grid[0], 35);
  assert.equal(grid[grid.length - 1], 120);
  assert.equal(grid.length, 18);
  for (let i = 1; i < grid.length; i++) {
    assert.equal(grid[i] - grid[i - 1], 5);
  }
});

// ---------------------------------------------------------------------------
// Candidate generation
// ---------------------------------------------------------------------------

test("cyclesweep: candidates include the full grid plus exact C_opt", () => {
  const preset = getPreset("downtown-greenwave");
  const ctx = cycleSweepContext(preset.webster);
  for (const c of cycleSweepGrid()) {
    assert.ok(ctx.candidates.includes(c), `grid value ${c} missing from candidates`);
  }
  const wc = websterCycle(
    preset.webster.lostTimePerPhase,
    preset.webster.phases.length,
    preset.webster.phases.reduce((a, p) => a + p.q / p.s, 0)
  );
  assert.ok(Math.abs(ctx.cycleOptExact - wc.cycleOpt) < 1e-9, "cycleOptExact mismatch");
  assert.ok(ctx.candidates.includes(ctx.cycleOptExact), "exact C_opt missing from candidates");
});

test("cyclesweep: candidates are sorted and unique", () => {
  for (const id of Object.keys(PRESETS)) {
    const ctx = cycleSweepContext(getPreset(id).webster);
    const sorted = [...ctx.candidates].sort((a, b) => a - b);
    assert.deepEqual(ctx.candidates, sorted, `${id}: candidates not sorted`);
    assert.equal(new Set(ctx.candidates).size, ctx.candidates.length, `${id}: duplicate candidates`);
  }
});

test("cyclesweep: vision-zero includes exact C_opt below the grid minimum", () => {
  const preset = getPreset("vision-zero");
  const ctx = cycleSweepContext(preset.webster);
  assert.ok(ctx.cycleOptExact < CYCLE_SWEEP_MIN, "expected C_opt below 35s for vision-zero");
  assert.ok(ctx.candidates.includes(ctx.cycleOptExact));
  assert.equal(ctx.candidates[0], ctx.cycleOptExact);
});

test("cyclesweep: oversaturated preset has no finite C_opt and active cycle appended", () => {
  const preset = getPreset("rush-hour-bottleneck");
  const ctx = cycleSweepContext(preset.webster);
  assert.equal(ctx.cycleOptExact, null);
  assert.equal(ctx.oversaturated, true);
  assert.ok(ctx.candidates.includes(ctx.activeCycleLength));
  assert.equal(ctx.activeCycleLength, 150);
});

// ---------------------------------------------------------------------------
// Engine fidelity: every number comes from intersectionTimingPlan
// ---------------------------------------------------------------------------

test("cyclesweep: each point totalDelay equals the engine plan at that fixed cycle", () => {
  for (const id of Object.keys(PRESETS)) {
    const preset = getPreset(id);
    const sweep = cycleLengthSweep(preset.webster);
    for (const p of sweep.points) {
      const plan = intersectionTimingPlan({ ...preset.webster, fixedCycleLength: p.cycleLength });
      assert.equal(
        p.totalDelay,
        plan.intersectionDelay,
        `${id} C=${p.cycleLength}: totalDelay ${p.totalDelay} != engine ${plan.intersectionDelay}`
      );
      assert.equal(p.los, plan.intersectionLos, `${id} C=${p.cycleLength}: LOS mismatch`);
    }
  }
});

test("cyclesweep: d1 + d2 matches totalDelay within rounding tolerance", () => {
  for (const id of Object.keys(PRESETS)) {
    const sweep = cycleLengthSweep(getPreset(id).webster);
    for (const p of sweep.points) {
      if (!Number.isFinite(p.totalDelay)) continue;
      const sum = p.d1 + p.d2;
      assert.ok(
        Math.abs(sum - p.totalDelay) <= 0.05,
        `${id} C=${p.cycleLength}: d1+d2=${sum} vs total=${p.totalDelay}`
      );
    }
  }
});

test("cyclesweep: point flags match context (isOptimal / isActive)", () => {
  const preset = getPreset("vision-zero");
  const ctx = cycleSweepContext(preset.webster);
  const optPoint = cycleSweepPointAt(ctx, ctx.cycleOptExact);
  assert.equal(optPoint.isOptimal, true);
  assert.equal(optPoint.isActive, false);
  const activePoint = cycleSweepPointAt(ctx, ctx.activeCycleLength);
  assert.equal(activePoint.isActive, true);
  assert.equal(activePoint.isOptimal, false);
});

// ---------------------------------------------------------------------------
// U-curve behavior: minimum around C_opt, d1/d2 trade-off
// ---------------------------------------------------------------------------

test("cyclesweep: delay at exact C_opt is within 2% of the sweep minimum", () => {
  for (const id of ["high-school-dropoff", "downtown-greenwave", "vision-zero"]) {
    const sweep = cycleLengthSweep(getPreset(id).webster);
    const opt = sweep.points.find((p) => p.isOptimal);
    assert.ok(opt, `${id}: no optimal point`);
    assert.ok(sweep.minPoint, `${id}: no finite minimum`);
    const pct = ((opt.totalDelay - sweep.minPoint.totalDelay) / sweep.minPoint.totalDelay) * 100;
    assert.ok(
      pct <= 2,
      `${id}: delay at C_opt is ${pct.toFixed(2)}% above the sweep minimum, expected <= 2%`
    );
  }
});

test("cyclesweep: C_opt beats both grid endpoints (U-shape)", () => {
  for (const id of ["high-school-dropoff", "downtown-greenwave", "vision-zero"]) {
    const sweep = cycleLengthSweep(getPreset(id).webster);
    const opt = sweep.points.find((p) => p.isOptimal);
    const lo = sweep.points.find((p) => p.cycleLength === CYCLE_SWEEP_MIN);
    const hi = sweep.points.find((p) => p.cycleLength === CYCLE_SWEEP_MAX);
    assert.ok(opt.totalDelay < lo.totalDelay, `${id}: C_opt not better than 35s`);
    assert.ok(opt.totalDelay < hi.totalDelay, `${id}: C_opt not better than 120s`);
  }
});

test("cyclesweep: d1 non-decreasing and d2 non-increasing across the grid", () => {
  for (const id of Object.keys(PRESETS)) {
    const sweep = cycleLengthSweep(getPreset(id).webster);
    const grid = sweep.points.filter((p) => cycleSweepGrid().includes(p.cycleLength));
    for (let i = 1; i < grid.length; i++) {
      assert.ok(
        grid[i].d1 >= grid[i - 1].d1 - 1e-9,
        `${id}: d1 decreased from C=${grid[i - 1].cycleLength} to C=${grid[i].cycleLength}`
      );
      assert.ok(
        grid[i].d2 <= grid[i - 1].d2 + 1e-9,
        `${id}: d2 increased from C=${grid[i - 1].cycleLength} to C=${grid[i].cycleLength}`
      );
    }
  }
});

test("cyclesweep: too-short cycles blow up d2, too-long cycles inflate d1", () => {
  for (const id of Object.keys(PRESETS)) {
    const sweep = cycleLengthSweep(getPreset(id).webster);
    const lo = sweep.points.find((p) => p.cycleLength === CYCLE_SWEEP_MIN);
    const hi = sweep.points.find((p) => p.cycleLength === CYCLE_SWEEP_MAX);
    assert.ok(lo.d2 > hi.d2, `${id}: d2 at 35s (${lo.d2}) not greater than at 120s (${hi.d2})`);
    assert.ok(hi.d1 > lo.d1, `${id}: d1 at 120s (${hi.d1}) not greater than at 35s (${lo.d1})`);
  }
});

test("cyclesweep: sweep reacts to volume scaling (workbench consistency)", () => {
  const preset = getPreset("downtown-greenwave");
  const base = cycleLengthSweep(preset.webster);
  const scaled = JSON.parse(JSON.stringify(preset.webster));
  for (const p of scaled.phases) p.q = Math.round(p.q * 1.5);
  const scaledSweep = cycleLengthSweep(scaled);
  assert.notEqual(
    base.cycleOptExact,
    scaledSweep.cycleOptExact,
    "volume scaling did not change C_opt"
  );
  assert.ok(scaledSweep.sumY > base.sumY, "volume scaling did not raise Y");
});

// ---------------------------------------------------------------------------
// Oversaturated Rush Hour handling: no NaN, no crash, honest flags
// ---------------------------------------------------------------------------

test("cyclesweep: rush hour produces no NaN in any numeric field", () => {
  const sweep = cycleLengthSweep(getPreset("rush-hour-bottleneck").webster);
  for (const p of sweep.points) {
    for (const key of ["cycleLength", "d1", "d2", "totalDelay", "maxX"]) {
      assert.ok(!Number.isNaN(p[key]), `NaN in ${key} at C=${p.cycleLength}`);
    }
  }
  assert.ok(!Number.isNaN(sweep.sumY));
});

test("cyclesweep: rush hour is LOS F with overflow-dominated delay at every candidate", () => {
  const sweep = cycleLengthSweep(getPreset("rush-hour-bottleneck").webster);
  assert.equal(sweep.oversaturated, true);
  assert.equal(sweep.points.find((p) => p.isOptimal), undefined);
  for (const p of sweep.points) {
    assert.equal(p.los, "F", `C=${p.cycleLength} LOS ${p.los}`);
    assert.equal(p.oversaturated, true);
    assert.ok(p.d2 > p.d1, `C=${p.cycleLength}: d2 ${p.d2} not > d1 ${p.d1}`);
    assert.ok(p.maxX > 1, `C=${p.cycleLength}: maxX ${p.maxX} not > 1`);
  }
});

test("cyclesweep: rush hour has exactly one active marker at the 150s clamp", () => {
  const sweep = cycleLengthSweep(getPreset("rush-hour-bottleneck").webster);
  const active = sweep.points.filter((p) => p.isActive);
  assert.equal(active.length, 1);
  assert.equal(active[0].cycleLength, 150);
});

test("cyclesweep: zero-capacity candidates degrade to unbounded without NaN", () => {
  // Lost time 20s x 2 phases = 40s total, so 35s and 40s candidates leave
  // zero effective green: the engine honestly returns unbounded delay.
  const params = {
    lostTimePerPhase: 20,
    phases: [
      { name: "A", q: 500, s: 1800 },
      { name: "B", q: 300, s: 1800 },
    ],
  };
  const sweep = cycleLengthSweep(params);
  const starved = sweep.points.filter((p) => p.cycleLength <= 40);
  assert.ok(starved.length >= 2, "expected starved candidates");
  for (const p of starved) {
    assert.equal(p.unbounded, true, `C=${p.cycleLength} not flagged unbounded`);
    assert.equal(p.totalDelay, Infinity);
    assert.equal(p.d2, Infinity);
    assert.ok(Number.isFinite(p.d1), `C=${p.cycleLength}: d1 should stay finite`);
    assert.equal(p.los, "F");
    assert.ok(!Number.isNaN(p.d1) && !Number.isNaN(p.maxX));
  }
  const healthy = sweep.points.filter((p) => Number.isFinite(p.totalDelay));
  assert.ok(healthy.length > 0, "expected some finite candidates");
  assert.ok(sweep.minPoint && Number.isFinite(sweep.minPoint.totalDelay));
  const takeaway = cycleSweepTakeaway(sweep);
  assert.ok(takeaway.length > 0 && takeaway.includes("d2"), "takeaway broke on unbounded points");
});

test("cyclesweep: zero-demand scenario gives zero delay everywhere", () => {
  const params = {
    lostTimePerPhase: 4,
    phases: [
      { name: "A", q: 0, s: 1800 },
      { name: "B", q: 0, s: 1800 },
    ],
  };
  const sweep = cycleLengthSweep(params);
  for (const p of sweep.points) {
    assert.equal(p.totalDelay, 0);
    assert.equal(p.d1, 0);
    assert.equal(p.d2, 0);
    assert.equal(p.los, "A");
  }
  assert.ok(cycleSweepTakeaway(sweep).includes("No vehicle demand"));
});

// ---------------------------------------------------------------------------
// Markers and determinism
// ---------------------------------------------------------------------------

test("cyclesweep: exactly one active marker per preset", () => {
  for (const id of Object.keys(PRESETS)) {
    const sweep = cycleLengthSweep(getPreset(id).webster);
    const active = sweep.points.filter((p) => p.isActive);
    assert.equal(active.length, 1, `${id}: expected exactly one active marker`);
    assert.equal(
      Math.round(active[0].cycleLength * 10) / 10,
      Math.round(sweep.activeCycleLength * 10) / 10,
      `${id}: active marker does not match active cycle length`
    );
  }
});

test("cyclesweep: exactly one optimal marker for undersaturated presets", () => {
  for (const id of ["high-school-dropoff", "downtown-greenwave", "vision-zero"]) {
    const sweep = cycleLengthSweep(getPreset(id).webster);
    const opt = sweep.points.filter((p) => p.isOptimal);
    assert.equal(opt.length, 1, `${id}: expected exactly one C_opt marker`);
    assert.equal(opt[0].cycleLength, sweep.cycleOptExact);
  }
});

test("cyclesweep: deterministic across repeated runs", () => {
  for (const id of Object.keys(PRESETS)) {
    const a = cycleLengthSweep(getPreset(id).webster);
    const b = cycleLengthSweep(getPreset(id).webster);
    assert.deepEqual(a, b, `${id}: sweep not deterministic`);
    assert.equal(cycleSweepTakeaway(a), cycleSweepTakeaway(b));
  }
});

// ---------------------------------------------------------------------------
// Takeaway text
// ---------------------------------------------------------------------------

test("cyclesweep: takeaway explains the d1/d2 trade-off in plain English", () => {
  const sweep = cycleLengthSweep(getPreset("downtown-greenwave").webster);
  const text = cycleSweepTakeaway(sweep);
  assert.ok(text.includes("d1"), "takeaway missing d1");
  assert.ok(text.includes("d2"), "takeaway missing d2");
  assert.ok(text.includes("C_opt"), "takeaway missing C_opt");
  assert.ok(text.includes("pedestrian"), "takeaway missing pedestrian wait mention");
  assert.ok(!/[\u2014\u2013]/.test(text), "takeaway contains an em or en dash");
});

test("cyclesweep: oversaturated takeaway says retiming cannot fix it", () => {
  const sweep = cycleLengthSweep(getPreset("rush-hour-bottleneck").webster);
  const text = cycleSweepTakeaway(sweep);
  assert.ok(text.includes("oversaturated"), "missing oversaturated wording");
  assert.ok(text.includes("demand or more capacity"), "missing honest fix wording");
  assert.ok(!/[\u2014\u2013]/.test(text), "takeaway contains an em or en dash");
});

// ---------------------------------------------------------------------------
// Service worker signalflow-v11 scope
// ---------------------------------------------------------------------------

test("sw.js: cache name is signalflow-v11", () => {
  const match = sw.match(/CACHE_NAME\s*=\s*"([^"]+)"/);
  assert.ok(match, "CACHE_NAME not found");
  assert.equal(match[1], "signalflow-v11");
});

test("sw.js: old cache cleanup stays prefix-scoped to signalflow-", () => {
  assert.ok(sw.includes('startsWith("signalflow-")'), "cleanup not prefix-scoped");
});

test("sw.js: cache matching keeps ignoreSearch true", () => {
  assert.ok(sw.includes("ignoreSearch: true"), "ignoreSearch missing");
});

test("sw.js: install and activate both use synchronous event.waitUntil", () => {
  const installBlock = sw.slice(
    sw.indexOf('self.addEventListener("install"'),
    sw.indexOf('self.addEventListener("activate"')
  );
  const activateBlock = sw.slice(
    sw.indexOf('self.addEventListener("activate"'),
    sw.indexOf('self.addEventListener("fetch"')
  );
  assert.ok(installBlock.includes("event.waitUntil("), "install missing waitUntil");
  assert.ok(activateBlock.includes("event.waitUntil("), "activate missing waitUntil");
});

test("sw.js: precache list includes the new cyclesweep module", () => {
  assert.ok(
    sw.includes('"./src/engine/cyclesweep.js"'),
    "cyclesweep.js missing from PRECACHE_ASSETS"
  );
});

// ---------------------------------------------------------------------------
// Safe DOM rendering (source scan of the v7 render section in app.js)
// ---------------------------------------------------------------------------

const renderRegion = appJs.slice(
  appJs.indexOf("Cycle-Length Sensitivity Curve (v7)"),
  appJs.indexOf("// Export handlers")
);

test("dom: v7 render region exists in app.js", () => {
  assert.ok(renderRegion.length > 1000, "render region not found or too small");
});

test("dom: v7 render region uses zero innerHTML", () => {
  assert.ok(!renderRegion.includes("innerHTML"), "innerHTML found in v7 render region");
});

test("dom: v7 render region builds SVG via createElementNS and textContent", () => {
  assert.ok(renderRegion.includes("createElementNS"), "createElementNS missing");
  assert.ok(renderRegion.includes("textContent"), "textContent missing");
  assert.ok(renderRegion.includes("replaceChildren"), "replaceChildren missing");
});

test("dom: v7 render region hardcodes zero hex colors (theme variables only)", () => {
  assert.ok(!/#[0-9a-fA-F]{6}\b/.test(renderRegion), "6-digit hex color found");
  assert.ok(!/#[0-9a-fA-F]{3}\b/.test(renderRegion), "3-digit hex color found");
  assert.ok(renderRegion.includes("var(--"), "no theme variable references found");
});

test("dom: v7 render region has no unseeded randomness", () => {
  assert.ok(!renderRegion.includes("Math." + "random"), "unseeded randomness found");
});

test("dom: v7 chart exposes data-marker hooks for verification", () => {
  assert.ok(renderRegion.includes('"data-marker"'), "data-marker hooks missing");
  assert.ok(renderRegion.includes('"data-chart"'), "data-chart hook missing");
});

test("dom: index.html contains the cycle sweep containers", () => {
  for (const id of [
    "cycle-sweep-chart",
    "cycle-sweep-table",
    "cycle-sweep-takeaway",
    "cycle-preview-slider",
    "cycle-preview-readout",
  ]) {
    assert.ok(html.includes(`id="${id}"`), `index.html missing #${id}`);
  }
});

test("dom: index.html footer and print meta carry no version tag", () => {
  assert.ok(html.includes("SignalFlow - Offline-first"), "footer missing clean wordmark");
  assert.ok(!html.includes("SignalFlow v8"), "footer still carries a stale v8 tag");
  assert.ok(appJs.includes("SignalFlow deterministic engineering workbench"), "print meta missing clean wordmark");
  assert.ok(!appJs.includes("SignalFlow v8"), "print meta still carries a stale v8 tag");
});

// ---------------------------------------------------------------------------
// WCAG contrast for every token the new curve uses (both themes)
// ---------------------------------------------------------------------------

test("a11y: SVG label tokens meet WCAG AA >= 4.5:1 on chart surfaces in both themes", () => {
  for (const [selector, name] of THEMES) {
    const textSecondary = extractToken(css, selector, "text-secondary");
    const text = extractToken(css, selector, "text");
    const surface = extractToken(css, selector, "surface");
    const surface2 = extractToken(css, selector, "surface-2");
    assert.ok(textSecondary && text && surface && surface2, `${name}: tokens missing`);
    for (const [fg, fgName] of [
      [textSecondary, "text-secondary"],
      [text, "text"],
    ]) {
      for (const [bg, bgName] of [
        [surface, "surface"],
        [surface2, "surface-2"],
      ]) {
        const ratio = contrastRatio(fg, bg);
        assert.ok(
          ratio >= 4.5,
          `${name}: --${fgName} ${fg} on --${bgName} ${bg} gives ${ratio.toFixed(2)}:1, need >= 4.5:1`
        );
      }
    }
  }
});

test("a11y: curve stroke tokens meet WCAG 1.4.11 >= 3.0:1 on chart surfaces in both themes", () => {
  for (const [selector, name] of THEMES) {
    const surface2 = extractToken(css, selector, "surface-2");
    const surface = extractToken(css, selector, "surface");
    assert.ok(surface2 && surface, `${name}: surface tokens missing`);
    for (const token of ["chart-bar-1", "yellow", "green", "accent", "text"]) {
      const fg = extractToken(css, selector, token);
      assert.ok(fg, `${name}: --${token} missing`);
      for (const [bg, bgName] of [
        [surface, "surface"],
        [surface2, "surface-2"],
      ]) {
        const ratio = contrastRatio(fg, bg);
        assert.ok(
          ratio >= 3.0,
          `${name}: --${token} ${fg} on --${bgName} ${bg} gives ${ratio.toFixed(2)}:1, need >= 3.0:1`
        );
      }
    }
  }
});

test("a11y: control border token meets WCAG 1.4.11 >= 3.0:1 in both themes", () => {
  for (const [selector, name] of THEMES) {
    const border = extractToken(css, selector, "border-control");
    const surface = extractToken(css, selector, "surface");
    const surface2 = extractToken(css, selector, "surface-2");
    assert.ok(border && surface && surface2, `${name}: tokens missing`);
    for (const [bg, bgName] of [
      [surface, "surface"],
      [surface2, "surface-2"],
    ]) {
      const ratio = contrastRatio(border, bg);
      assert.ok(
        ratio >= 3.0,
        `${name}: --border-control ${border} on --${bgName} ${bg} gives ${ratio.toFixed(2)}:1, need >= 3.0:1`
      );
    }
  }
});

test("a11y: .btn-copied green pair meets WCAG AA >= 4.5:1 in both themes", () => {
  for (const [selector, name] of THEMES) {
    const green = extractToken(css, selector, "green");
    const greenContrast = extractToken(css, selector, "green-contrast");
    assert.ok(green && greenContrast, `${name}: green tokens missing`);
    const ratio = contrastRatio(greenContrast, green);
    assert.ok(
      ratio >= 4.5,
      `${name}: --green-contrast ${greenContrast} on --green ${green} gives ${ratio.toFixed(2)}:1, need >= 4.5:1`
    );
  }
});

test("a11y: mobile media query keeps 44px touch targets including the preview slider", () => {
  const blocks = [...css.matchAll(/@media\s*\(max-width:\s*768px\)\s*\{/g)];
  assert.ok(blocks.length > 0, "no mobile media query found");
  const lastBlockStart = blocks[blocks.length - 1].index;
  const mobileCss = css.slice(lastBlockStart);
  assert.ok(mobileCss.includes("min-height: 44px"), "mobile min-height: 44px missing");
  assert.ok(
    mobileCss.includes('input[type="range"]') && mobileCss.includes("height: 44px"),
    "mobile range height: 44px missing"
  );
  assert.ok(mobileCss.includes(".cycle-preview"), "mobile cycle-preview rule missing");
});

test("a11y: app-header wraps on narrow viewports (320px horizontal overflow fix)", () => {
  const match = css.match(/\.app-header\s*\{([^}]+)\}/);
  assert.ok(match, ".app-header rule not found");
  assert.ok(
    match[1].includes("flex-wrap: wrap"),
    ".app-header lost flex-wrap: wrap (320px viewport overflow regression)"
  );
});

test("print: interactive cycle card hidden in print, condensed audit section kept", () => {
  const printBlock = css.slice(css.indexOf("@media print"));
  assert.ok(
    printBlock.includes(".cycle-sweep-card"),
    "print stylesheet does not hide .cycle-sweep-card"
  );
  assert.ok(
    appJs.includes('"cycle-sweep-print"'),
    "condensed print section builder missing from app.js"
  );
  assert.ok(
    appJs.includes('id="print-recs-heading"'),
    "print Recommendations heading anchor missing"
  );
});
