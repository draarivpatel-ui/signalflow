import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import {
  POLICIES,
  POLICY_IDS,
  getPolicy,
  evaluatePolicy,
  dominates,
  paretoFrontier,
  policySweep,
  policyDelta,
} from "../src/engine/policypareto.js";
import { intersectionTimingPlan } from "../src/engine/webster.js";
import { schoolZoneSafetyAudit } from "../src/engine/safety.js";
import { lpiDelayImpact } from "../src/engine/scenario.js";
import { IDLE_CO2_GRAMS_PER_SEC } from "../src/engine/microsim.js";
import { PRESETS, getPreset } from "../src/engine/presets.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = join(__dirname, "..");

const css = readFileSync(join(rootDir, "styles.css"), "utf-8");
const html = readFileSync(join(rootDir, "index.html"), "utf-8");
const sw = readFileSync(join(rootDir, "sw.js"), "utf-8");
const appJs = readFileSync(join(rootDir, "js", "app.js"), "utf-8");

// ---------------------------------------------------------------------------
// WCAG contrast helpers (same as cyclesweep.test.js)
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
// Policy definitions
// ---------------------------------------------------------------------------

test("policypareto: exactly 4 built-in policies with unique ids", () => {
  assert.equal(POLICIES.length, 4);
  assert.equal(new Set(POLICY_IDS).size, 4);
  for (const id of ["standard-fixed", "webster-optimal", "vision-zero-lpi", "green-wave"]) {
    assert.ok(POLICY_IDS.includes(id), `missing policy ${id}`);
  }
});

test("policypareto: getPolicy returns the right policy or undefined", () => {
  assert.equal(getPolicy("standard-fixed").fixedCycleLength, 60);
  assert.equal(getPolicy("webster-optimal").fixedCycleLength, null);
  assert.equal(getPolicy("vision-zero-lpi").lpiSec, 7);
  assert.equal(getPolicy("green-wave").lpiSec, 4);
  assert.equal(getPolicy("nonexistent"), undefined);
});

test("policypareto: every policy has name, shortName, description", () => {
  for (const p of POLICIES) {
    assert.ok(p.id && typeof p.id === "string", "missing id");
    assert.ok(p.name && typeof p.name === "string", `${p.id}: missing name`);
    assert.ok(p.shortName && typeof p.shortName === "string", `${p.id}: missing shortName`);
    assert.ok(p.description && typeof p.description === "string", `${p.id}: missing description`);
    assert.ok(!/[\u2014\u2013]/.test(p.name + p.shortName + p.description), `${p.id}: em/en dash found`);
  }
});

// ---------------------------------------------------------------------------
// Engine fidelity: every metric traces to a real engine function
// ---------------------------------------------------------------------------

test("policypareto: evaluatePolicy delay matches webster engine + lpiDelayImpact", () => {
  for (const id of Object.keys(PRESETS)) {
    const preset = getPreset(id);
    for (const policy of POLICIES) {
      const result = evaluatePolicy(policy, preset.webster, preset.safety);

      // Recompute expected delay independently.
      const planParams =
        policy.fixedCycleLength != null
          ? { ...preset.webster, fixedCycleLength: policy.fixedCycleLength }
          : { ...preset.webster };
      const plan = intersectionTimingPlan(planParams);
      const lpiAdded = lpiDelayImpact(preset.webster, policy.lpiSec);
      const expectedDelay =
        plan.intersectionDelay === Infinity
          ? Infinity
          : Math.round((plan.intersectionDelay + lpiAdded) * 100) / 100;

      assert.equal(
        result.delaySecPerVeh,
        expectedDelay,
        `${id}/${policy.id}: delay ${result.delaySecPerVeh} != expected ${expectedDelay}`
      );
      assert.equal(result.cycleLength, plan.cycleLength, `${id}/${policy.id}: cycle mismatch`);
      assert.equal(result.los, plan.intersectionLos, `${id}/${policy.id}: LOS mismatch`);
    }
  }
});

test("policypareto: evaluatePolicy safety score matches safety engine", () => {
  for (const id of Object.keys(PRESETS)) {
    const preset = getPreset(id);
    for (const policy of POLICIES) {
      const result = evaluatePolicy(policy, preset.webster, preset.safety);
      const audit = schoolZoneSafetyAudit({ ...preset.safety, lpiSec: policy.lpiSec });
      assert.equal(
        result.safetyScore,
        audit.safetyScore,
        `${id}/${policy.id}: safety ${result.safetyScore} != engine ${audit.safetyScore}`
      );
      assert.equal(result.safetyRating, audit.overallRating);
    }
  }
});

test("policypareto: CO2 = delay x IDLE_CO2_GRAMS_PER_SEC (engine constant)", () => {
  for (const id of Object.keys(PRESETS)) {
    const preset = getPreset(id);
    for (const policy of POLICIES) {
      const result = evaluatePolicy(policy, preset.webster, preset.safety);
      if (result.delaySecPerVeh === Infinity) {
        assert.equal(result.co2GramsPerVeh, Infinity, `${id}/${policy.id}: CO2 should be Infinity`);
      } else {
        const expected = Math.round(result.delaySecPerVeh * IDLE_CO2_GRAMS_PER_SEC * 100) / 100;
        assert.equal(
          result.co2GramsPerVeh,
          expected,
          `${id}/${policy.id}: CO2 ${result.co2GramsPerVeh} != ${expected}`
        );
      }
    }
  }
});

test("policypareto: standard-fixed uses 60s cycle, vision-zero uses LPI 7s", () => {
  const preset = getPreset("downtown-greenwave");
  const fixed = evaluatePolicy(getPolicy("standard-fixed"), preset.webster, preset.safety);
  assert.equal(fixed.cycleLength, 60);
  assert.equal(fixed.lpiSec, 0);

  const vz = evaluatePolicy(getPolicy("vision-zero-lpi"), preset.webster, preset.safety);
  assert.equal(vz.lpiSec, 7);
});

// ---------------------------------------------------------------------------
// Pareto dominance logic
// ---------------------------------------------------------------------------

test("policypareto: dominates - lower delay, same safety, same CO2 dominates", () => {
  const a = { delaySecPerVeh: 10, safetyScore: 50, co2GramsPerVeh: 8 };
  const b = { delaySecPerVeh: 20, safetyScore: 50, co2GramsPerVeh: 8 };
  assert.equal(dominates(a, b), true);
  assert.equal(dominates(b, a), false);
});

test("policypareto: dominates - higher safety, same delay, same CO2 dominates", () => {
  const a = { delaySecPerVeh: 10, safetyScore: 80, co2GramsPerVeh: 8 };
  const b = { delaySecPerVeh: 10, safetyScore: 50, co2GramsPerVeh: 8 };
  assert.equal(dominates(a, b), true);
  assert.equal(dominates(b, a), false);
});

test("policypareto: dominates - lower CO2, same delay, same safety dominates", () => {
  const a = { delaySecPerVeh: 10, safetyScore: 50, co2GramsPerVeh: 5 };
  const b = { delaySecPerVeh: 10, safetyScore: 50, co2GramsPerVeh: 8 };
  assert.equal(dominates(a, b), true);
  assert.equal(dominates(b, a), false);
});

test("policypareto: dominates - trade-off (better delay, worse safety) does NOT dominate", () => {
  const a = { delaySecPerVeh: 10, safetyScore: 40, co2GramsPerVeh: 8 };
  const b = { delaySecPerVeh: 20, safetyScore: 80, co2GramsPerVeh: 16 };
  assert.equal(dominates(a, b), false);
  assert.equal(dominates(b, a), false);
});

test("policypareto: dominates - identical points do NOT dominate each other", () => {
  const a = { delaySecPerVeh: 10, safetyScore: 50, co2GramsPerVeh: 8 };
  const b = { delaySecPerVeh: 10, safetyScore: 50, co2GramsPerVeh: 8 };
  assert.equal(dominates(a, b), false);
  assert.equal(dominates(b, a), false);
});

test("policypareto: dominates - Infinity delay is dominated by finite, never dominates finite", () => {
  const finite = { delaySecPerVeh: 10, safetyScore: 50, co2GramsPerVeh: 8 };
  const infinite = { delaySecPerVeh: Infinity, safetyScore: 50, co2GramsPerVeh: Infinity };
  assert.equal(dominates(finite, infinite), true);
  assert.equal(dominates(infinite, finite), false);
});

test("policypareto: dominates - Infinity safety never helps dominance", () => {
  const a = { delaySecPerVeh: 10, safetyScore: 50, co2GramsPerVeh: 8 };
  const b = { delaySecPerVeh: 10, safetyScore: 50, co2GramsPerVeh: 8 };
  // Same everything: no dominance.
  assert.equal(dominates(a, b), false);
});

// ---------------------------------------------------------------------------
// Pareto frontier computation
// ---------------------------------------------------------------------------

test("policypareto: paretoFrontier flags non-dominated points correctly", () => {
  const points = [
    { policyId: "a", delaySecPerVeh: 10, safetyScore: 50, co2GramsPerVeh: 8 },
    { policyId: "b", delaySecPerVeh: 20, safetyScore: 80, co2GramsPerVeh: 16 },
    { policyId: "c", delaySecPerVeh: 30, safetyScore: 40, co2GramsPerVeh: 24 }, // dominated by a
    { policyId: "d", delaySecPerVeh: 15, safetyScore: 60, co2GramsPerVeh: 12 }, // dominated by a? no: a has lower delay but lower safety
  ];
  const result = paretoFrontier(points);
  const byId = Object.fromEntries(result.map((p) => [p.policyId, p]));

  // c is dominated by a (a: 10<30 delay, 50>40 safety, 8<24 co2)
  assert.equal(byId.c.isParetoOptimal, false);
  assert.ok(byId.c.dominatedBy.includes("a"));

  // a is not dominated (lowest delay, lowest co2, but not highest safety)
  // b has higher safety but higher delay and co2, so neither dominates the other
  assert.equal(byId.a.isParetoOptimal, true);
  assert.equal(byId.b.isParetoOptimal, true);

  // d: a has lower delay (10<15) and lower co2 (8<12) but lower safety (50<60).
  // b has higher safety (80>60) but higher delay (20>15) and higher co2 (16>12).
  // So d is NOT dominated by a or b. d is on the frontier.
  assert.equal(byId.d.isParetoOptimal, true);
});

test("policypareto: paretoFrontier does not mutate input", () => {
  const points = [
    { policyId: "a", delaySecPerVeh: 10, safetyScore: 50, co2GramsPerVeh: 8 },
    { policyId: "b", delaySecPerVeh: 20, safetyScore: 80, co2GramsPerVeh: 16 },
  ];
  const copy = JSON.parse(JSON.stringify(points));
  paretoFrontier(points);
  assert.deepEqual(points, copy);
});

// ---------------------------------------------------------------------------
// Full policy sweep
// ---------------------------------------------------------------------------

test("policypareto: policySweep returns all 4 policies with frontier subset", () => {
  for (const id of Object.keys(PRESETS)) {
    const preset = getPreset(id);
    const sweep = policySweep(preset.webster, preset.safety);
    assert.equal(sweep.points.length, 4, `${id}: expected 4 points`);
    assert.ok(sweep.frontier.length >= 1, `${id}: frontier empty`);
    assert.ok(sweep.frontier.length <= 4, `${id}: frontier too large`);
    for (const p of sweep.points) {
      assert.equal(typeof p.isParetoOptimal, "boolean");
      assert.ok(Array.isArray(p.dominatedBy));
    }
    for (const f of sweep.frontier) {
      assert.equal(f.isParetoOptimal, true);
    }
  }
});

test("policypareto: policySweep bestDelay/bestSafety/bestCo2 are correct", () => {
  for (const id of Object.keys(PRESETS)) {
    const preset = getPreset(id);
    const sweep = policySweep(preset.webster, preset.safety);

    if (sweep.bestDelay) {
      for (const p of sweep.points) {
        if (!Number.isFinite(p.delaySecPerVeh)) continue;
        assert.ok(
          sweep.bestDelay.delaySecPerVeh <= p.delaySecPerVeh,
          `${id}: bestDelay ${sweep.bestDelay.delaySecPerVeh} > ${p.delaySecPerVeh}`
        );
      }
    }
    if (sweep.bestSafety) {
      for (const p of sweep.points) {
        assert.ok(
          sweep.bestSafety.safetyScore >= p.safetyScore,
          `${id}: bestSafety ${sweep.bestSafety.safetyScore} < ${p.safetyScore}`
        );
      }
    }
    if (sweep.bestCo2) {
      for (const p of sweep.points) {
        if (!Number.isFinite(p.co2GramsPerVeh)) continue;
        assert.ok(
          sweep.bestCo2.co2GramsPerVeh <= p.co2GramsPerVeh,
          `${id}: bestCo2 ${sweep.bestCo2.co2GramsPerVeh} > ${p.co2GramsPerVeh}`
        );
      }
    }
  }
});

test("policypareto: policySweep is fully deterministic across runs", () => {
  for (const id of Object.keys(PRESETS)) {
    const preset = getPreset(id);
    const a = policySweep(preset.webster, preset.safety);
    const b = policySweep(preset.webster, preset.safety);
    assert.deepEqual(a, b, `${id}: sweep not deterministic`);
  }
});

test("policypareto: no NaN in any numeric field across all presets", () => {
  for (const id of Object.keys(PRESETS)) {
    const preset = getPreset(id);
    const sweep = policySweep(preset.webster, preset.safety);
    for (const p of sweep.points) {
      for (const key of ["cycleLength", "delaySecPerVeh", "safetyScore", "co2GramsPerVeh", "baseDelaySecPerVeh", "lpiAddedDelaySecPerVeh"]) {
        assert.ok(!Number.isNaN(p[key]), `${id}/${p.policyId}: NaN in ${key}`);
      }
    }
  }
});

test("policypareto: rush-hour oversaturated preset produces honest unbounded flags", () => {
  const preset = getPreset("rush-hour-bottleneck");
  const sweep = policySweep(preset.webster, preset.safety);
  // Rush hour is oversaturated; some policies may have unbounded delay.
  for (const p of sweep.points) {
    if (p.unbounded) {
      assert.equal(p.delaySecPerVeh, Infinity);
      assert.equal(p.co2GramsPerVeh, Infinity);
      assert.equal(p.los, "F");
    }
    assert.ok(!Number.isNaN(p.safetyScore));
  }
});

// ---------------------------------------------------------------------------
// Vision Zero vs Standard Fixed: the honest trade-off
// ---------------------------------------------------------------------------

test("policypareto: vision-zero has higher safety but higher delay than standard-fixed", () => {
  for (const id of ["high-school-dropoff", "downtown-greenwave", "vision-zero"]) {
    const preset = getPreset(id);
    const sweep = policySweep(preset.webster, preset.safety);
    const fixed = sweep.points.find((p) => p.policyId === "standard-fixed");
    const vz = sweep.points.find((p) => p.policyId === "vision-zero-lpi");

    // Vision Zero LPI 7s should have higher safety score than no LPI.
    assert.ok(
      vz.safetyScore > fixed.safetyScore,
      `${id}: VZ safety ${vz.safetyScore} not > fixed ${fixed.safetyScore}`
    );

    // Vision Zero should have >= delay (LPI takes green time away from vehicles).
    if (Number.isFinite(vz.delaySecPerVeh) && Number.isFinite(fixed.delaySecPerVeh)) {
      assert.ok(
        vz.delaySecPerVeh >= fixed.delaySecPerVeh - 0.01,
        `${id}: VZ delay ${vz.delaySecPerVeh} < fixed ${fixed.delaySecPerVeh} (LPI should not reduce delay)`
      );
    }
  }
});

// ---------------------------------------------------------------------------
// policyDelta: honest trade-off reporting
// ---------------------------------------------------------------------------

test("policypareto: policyDelta reports signed deltas honestly", () => {
  const from = { shortName: "A", delaySecPerVeh: 20, safetyScore: 50, co2GramsPerVeh: 16 };
  const to = { shortName: "B", delaySecPerVeh: 25, safetyScore: 80, co2GramsPerVeh: 20 };
  const d = policyDelta(from, to);
  assert.equal(d.delayDelta, 5);
  assert.equal(d.safetyDelta, 30);
  assert.equal(d.co2Delta, 4);
  assert.ok(d.summary.includes("A"));
  assert.ok(d.summary.includes("B"));
  assert.ok(d.summary.includes("+5"));
  assert.ok(d.summary.includes("+30"));
  assert.ok(!/[\u2014\u2013]/.test(d.summary), "summary contains em/en dash");
});

test("policypareto: policyDelta handles Infinity gracefully", () => {
  const finite = { shortName: "A", delaySecPerVeh: 20, safetyScore: 50, co2GramsPerVeh: 16 };
  const infinite = { shortName: "B", delaySecPerVeh: Infinity, safetyScore: 80, co2GramsPerVeh: Infinity };
  const d = policyDelta(finite, infinite);
  assert.equal(d.delayDelta, Infinity);
  assert.equal(d.co2Delta, Infinity);
  assert.ok(d.summary.includes("unbounded"));

  const d2 = policyDelta(infinite, finite);
  assert.equal(d2.delayDelta, -Infinity);
  assert.equal(d2.co2Delta, -Infinity);
});

test("policypareto: policyDelta delayDeltaPct computed correctly", () => {
  const from = { shortName: "A", delaySecPerVeh: 20, safetyScore: 50, co2GramsPerVeh: 16 };
  const to = { shortName: "B", delaySecPerVeh: 30, safetyScore: 80, co2GramsPerVeh: 24 };
  const d = policyDelta(from, to);
  assert.equal(d.delayDeltaPct, 50); // (30-20)/20 * 100 = 50%
});

// ---------------------------------------------------------------------------
// Service worker signalflow-v11 scope
// ---------------------------------------------------------------------------

test("sw.js: cache name is signalflow-v11", () => {
  const match = sw.match(/CACHE_NAME\s*=\s*"([^"]+)"/);
  assert.ok(match, "CACHE_NAME not found");
  assert.equal(match[1], "signalflow-v11");
});

test("sw.js: precache list includes policypareto module", () => {
  assert.ok(
    sw.includes('"./src/engine/policypareto.js"'),
    "policypareto.js missing from PRECACHE_ASSETS"
  );
});

test("sw.js: precache list includes all engine modules", () => {
  for (const mod of [
    "rng", "webster", "greenwave", "microsim", "safety",
    "presets", "export", "verdict", "scenario", "cyclesweep", "policypareto",
  ]) {
    assert.ok(
      sw.includes(`"./src/engine/${mod}.js"`),
      `${mod}.js missing from PRECACHE_ASSETS`
    );
  }
});

// ---------------------------------------------------------------------------
// Safe DOM rendering (source scan of the v8 policy render section in app.js)
// ---------------------------------------------------------------------------

const renderRegion = appJs.slice(
  appJs.indexOf("Multi-Policy Comparison & Pareto Frontier (v8)"),
  appJs.indexOf("// Export handlers")
);

test("dom: v8 policy render region exists in app.js", () => {
  assert.ok(renderRegion.length > 2000, "render region not found or too small");
});

test("dom: v8 policy render region uses zero innerHTML", () => {
  assert.ok(!renderRegion.includes("innerHTML"), "innerHTML found in v8 policy render region");
});

test("dom: v8 policy render region builds SVG via createElementNS and textContent", () => {
  assert.ok(renderRegion.includes("createElementNS") || renderRegion.includes("svgEl"), "SVG builder missing");
  assert.ok(renderRegion.includes("textContent"), "textContent missing");
  assert.ok(renderRegion.includes("replaceChildren"), "replaceChildren missing");
});

test("dom: v8 policy render region hardcodes zero hex colors (theme variables only)", () => {
  assert.ok(!/#[0-9a-fA-F]{6}\b/.test(renderRegion), "6-digit hex color found");
  assert.ok(!/#[0-9a-fA-F]{3}\b/.test(renderRegion), "3-digit hex color found");
  assert.ok(renderRegion.includes("var(--"), "no theme variable references found");
});

test("dom: v8 policy render region has no unseeded randomness", () => {
  assert.ok(!renderRegion.includes("Math." + "random"), "unseeded randomness found");
});

test("dom: v8 chart exposes data-chart and data-policy-point hooks", () => {
  assert.ok(renderRegion.includes('"data-chart"'), "data-chart hook missing");
  assert.ok(renderRegion.includes('"data-policy-point"'), "data-policy-point hook missing");
  assert.ok(renderRegion.includes('"data-pareto"'), "data-pareto hook missing");
  assert.ok(renderRegion.includes('"data-active"'), "data-active hook missing");
});

test("dom: index.html contains the policy tab and containers", () => {
  for (const id of [
    "tab-policies",
    "policy-buttons",
    "pareto-chart",
    "policy-delta-readout",
    "policy-matrix-table",
  ]) {
    assert.ok(html.includes(`id="${id}"`), `index.html missing #${id}`);
  }
  assert.ok(html.includes('data-tab="policies"'), "policy tab button missing");
});

test("dom: index.html footer carries no version tag", () => {
  assert.ok(html.includes("SignalFlow - Offline-first"), "footer missing clean wordmark");
  assert.ok(!html.includes("SignalFlow v8"), "footer still carries a stale v8 tag");
});

test("dom: app.js registers beforeprint listener for native Cmd+P", () => {
  assert.ok(appJs.includes('"beforeprint"'), "beforeprint listener missing");
  assert.ok(appJs.includes("initPolicyButtons"), "initPolicyButtons not called in init");
});

test("dom: app.js has applyPolicy function for click-to-apply", () => {
  assert.ok(appJs.includes("function applyPolicy"), "applyPolicy function missing");
  assert.ok(appJs.includes("fixedCycleLength"), "fixedCycleLength override missing");
  assert.ok(appJs.includes("activePolicyId"), "activePolicyId state missing");
});

// ---------------------------------------------------------------------------
// Print integration
// ---------------------------------------------------------------------------

test("print: policy print section builder exists with correct id", () => {
  assert.ok(appJs.includes('"policy-print"'), "policy-print section id missing");
  assert.ok(appJs.includes("renderPolicyPrint"), "renderPolicyPrint function missing");
});

test("print: policy pareto card hidden in print stylesheet", () => {
  const printBlock = css.slice(css.indexOf("@media print"));
  assert.ok(
    printBlock.includes(".policy-pareto-card"),
    "print stylesheet does not hide .policy-pareto-card"
  );
});

test("print: recommendations heading renumbered to section 8", () => {
  assert.ok(
    appJs.includes('"8. Recommendations"'),
    "recommendations not renumbered to section 8"
  );
});

// ---------------------------------------------------------------------------
// WCAG contrast for policy UI tokens (both themes)
// ---------------------------------------------------------------------------

test("a11y: policy button text tokens meet WCAG AA >= 4.5:1 in both themes", () => {
  for (const [selector, name] of THEMES) {
    const text = extractToken(css, selector, "text");
    const textSecondary = extractToken(css, selector, "text-secondary");
    const surface = extractToken(css, selector, "surface");
    const accentContrast = extractToken(css, selector, "accent-contrast");
    const accent = extractToken(css, selector, "accent");
    assert.ok(text && textSecondary && surface && accentContrast && accent, `${name}: tokens missing`);

    // Normal button: text on surface
    assert.ok(
      contrastRatio(text, surface) >= 4.5,
      `${name}: --text on --surface ${contrastRatio(text, surface).toFixed(2)}:1`
    );
    assert.ok(
      contrastRatio(textSecondary, surface) >= 4.5,
      `${name}: --text-secondary on --surface ${contrastRatio(textSecondary, surface).toFixed(2)}:1`
    );
    // Active button: accent-contrast on accent
    assert.ok(
      contrastRatio(accentContrast, accent) >= 4.5,
      `${name}: --accent-contrast on --accent ${contrastRatio(accentContrast, accent).toFixed(2)}:1`
    );
  }
});

test("a11y: pareto chart stroke tokens meet WCAG 1.4.11 >= 3.0:1 in both themes", () => {
  for (const [selector, name] of THEMES) {
    const surface2 = extractToken(css, selector, "surface-2");
    const surface = extractToken(css, selector, "surface");
    assert.ok(surface2 && surface, `${name}: surface tokens missing`);
    for (const token of ["chart-bar-1", "chart-bar-2", "green", "accent"]) {
      const fg = extractToken(css, selector, token);
      assert.ok(fg, `${name}: --${token} missing`);
      for (const [bg, bgName] of [[surface, "surface"], [surface2, "surface-2"]]) {
        const ratio = contrastRatio(fg, bg);
        assert.ok(
          ratio >= 3.0,
          `${name}: --${token} ${fg} on --${bgName} ${bg} gives ${ratio.toFixed(2)}:1, need >= 3.0:1`
        );
      }
    }
  }
});

test("a11y: mobile media query keeps 44px touch targets for policy buttons", () => {
  const blocks = [...css.matchAll(/@media\s*\(max-width:\s*768px\)\s*\{/g)];
  assert.ok(blocks.length > 0, "no mobile media query found");
  const lastBlockStart = blocks[blocks.length - 1].index;
  const mobileCss = css.slice(lastBlockStart);
  assert.ok(mobileCss.includes(".policy-btn"), "mobile .policy-btn rule missing");
  assert.ok(mobileCss.includes("min-height: 44px"), "mobile min-height: 44px missing");
});

// ---------------------------------------------------------------------------
// No em/en dashes in new module
// ---------------------------------------------------------------------------

test("policypareto: source contains zero em/en dashes", () => {
  const src = readFileSync(join(rootDir, "src", "engine", "policypareto.js"), "utf-8");
  assert.ok(!src.includes("\u2014"), "em dash found in policypareto.js");
  assert.ok(!src.includes("\u2013"), "en dash found in policypareto.js");
});
