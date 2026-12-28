import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import {
  PREEMPTION_MODES,
  PREEMPTION_DURATION_MIN,
  PREEMPTION_DURATION_MAX,
  PREEMPTION_DURATION_STEP,
  PREEMPTION_SWEEP_VALUES,
  isValidMode,
  clampDuration,
  reallocateGreens,
  recomputeDelay,
  queueRecovery,
  pedClearanceMargin,
  priorityVehicleSavings,
  preemptionImpact,
  preemptionSweep,
  preemptionTakeaway,
} from "../src/engine/preemption.js";
import { intersectionTimingPlan, uniformDelay, degreeOfSaturation } from "../src/engine/webster.js";
import { pedClearanceTime } from "../src/engine/safety.js";
import { IDLE_CO2_GRAMS_PER_SEC } from "../src/engine/microsim.js";
import { PRESETS, getPreset } from "../src/engine/presets.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = join(__dirname, "..");

const css = readFileSync(join(rootDir, "styles.css"), "utf-8");
const html = readFileSync(join(rootDir, "index.html"), "utf-8");
const sw = readFileSync(join(rootDir, "sw.js"), "utf-8");
const appJs = readFileSync(join(rootDir, "js", "app.js"), "utf-8");
const preemptionSrc = readFileSync(join(rootDir, "src", "engine", "preemption.js"), "utf-8");

// ---------------------------------------------------------------------------
// WCAG contrast helpers (same as cyclesweep.test.js / policypareto.test.js)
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
// Constants and validation
// ---------------------------------------------------------------------------

test("preemption: modes are none, green-extension, early-green", () => {
  assert.deepEqual(PREEMPTION_MODES, ["none", "green-extension", "early-green"]);
});

test("preemption: duration bounds are 0 to 30 in 5s steps", () => {
  assert.equal(PREEMPTION_DURATION_MIN, 0);
  assert.equal(PREEMPTION_DURATION_MAX, 30);
  assert.equal(PREEMPTION_DURATION_STEP, 5);
});

test("preemption: sweep values cover 0 to 30 in 5s steps", () => {
  assert.deepEqual(PREEMPTION_SWEEP_VALUES, [0, 5, 10, 15, 20, 25, 30]);
});

test("preemption: isValidMode accepts only known modes", () => {
  assert.equal(isValidMode("none"), true);
  assert.equal(isValidMode("green-extension"), true);
  assert.equal(isValidMode("early-green"), true);
  assert.equal(isValidMode("invalid"), false);
  assert.equal(isValidMode(""), false);
  assert.equal(isValidMode(null), false);
});

test("preemption: clampDuration clamps to [0, 30] and rounds", () => {
  assert.equal(clampDuration(-5), 0);
  assert.equal(clampDuration(0), 0);
  assert.equal(clampDuration(15), 15);
  assert.equal(clampDuration(30), 30);
  assert.equal(clampDuration(99), 30);
  assert.equal(clampDuration(7.6), 8);
  assert.equal(clampDuration(NaN), 0);
  assert.equal(clampDuration(Infinity), 0);
});

// ---------------------------------------------------------------------------
// Green reallocation
// ---------------------------------------------------------------------------

test("preemption: reallocateGreens preserves total green across phases", () => {
  const preset = getPreset("downtown-greenwave");
  const plan = intersectionTimingPlan(preset.webster);
  const totalBefore = plan.phases.reduce((a, p) => a + p.g, 0);
  const realloc = reallocateGreens(plan, 0, 10);
  const totalAfter = realloc.phases.reduce((a, p) => a + p.g, 0);
  // Total green should be approximately preserved (within rounding).
  assert.ok(
    Math.abs(totalBefore - totalAfter) < 0.5,
    `total green changed: ${totalBefore} -> ${totalAfter}`
  );
});

test("preemption: reallocateGreens gives priority phase more green", () => {
  const preset = getPreset("downtown-greenwave");
  const plan = intersectionTimingPlan(preset.webster);
  const realloc = reallocateGreens(plan, 0, 10);
  assert.ok(
    realloc.phases[0].g > plan.phases[0].g,
    `priority green ${realloc.phases[0].g} not > baseline ${plan.phases[0].g}`
  );
});

test("preemption: reallocateGreens reduces non-priority phase greens", () => {
  const preset = getPreset("downtown-greenwave");
  const plan = intersectionTimingPlan(preset.webster);
  const realloc = reallocateGreens(plan, 0, 10);
  for (let i = 1; i < plan.phases.length; i++) {
    assert.ok(
      realloc.phases[i].g <= plan.phases[i].g,
      `phase ${i} green ${realloc.phases[i].g} > baseline ${plan.phases[i].g}`
    );
    assert.ok(realloc.phases[i].g >= 1, `phase ${i} green driven below 1s`);
  }
});

test("preemption: reallocateGreens with zero duration is a no-op", () => {
  const preset = getPreset("downtown-greenwave");
  const plan = intersectionTimingPlan(preset.webster);
  const realloc = reallocateGreens(plan, 0, 0);
  assert.equal(realloc.durationSec, 0);
  for (let i = 0; i < plan.phases.length; i++) {
    assert.equal(realloc.phases[i].g, plan.phases[i].g);
  }
});

test("preemption: reallocateGreens does not mutate input plan", () => {
  const preset = getPreset("downtown-greenwave");
  const plan = intersectionTimingPlan(preset.webster);
  const snapshot = JSON.parse(JSON.stringify(plan.phases.map((p) => p.g)));
  reallocateGreens(plan, 0, 10);
  assert.deepEqual(plan.phases.map((p) => p.g), snapshot);
});

test("preemption: reallocateGreens clamps priority index to valid range", () => {
  const preset = getPreset("downtown-greenwave");
  const plan = intersectionTimingPlan(preset.webster);
  const realloc = reallocateGreens(plan, 999, 10);
  assert.equal(realloc.priorityPhaseIdx, plan.phases.length - 1);
  const reallocNeg = reallocateGreens(plan, -5, 10);
  assert.equal(reallocNeg.priorityPhaseIdx, 0);
});

// ---------------------------------------------------------------------------
// Delay recomputation fidelity
// ---------------------------------------------------------------------------

test("preemption: recomputeDelay matches webster.js uniformDelay for each phase", () => {
  const preset = getPreset("downtown-greenwave");
  const plan = intersectionTimingPlan(preset.webster);
  const realloc = reallocateGreens(plan, 0, 10);
  const recomputed = recomputeDelay(plan, realloc.phases);
  const C = plan.cycleLength;

  for (let i = 0; i < recomputed.phases.length; i++) {
    const p = recomputed.phases[i];
    if (p.q <= 0) continue;
    const X = degreeOfSaturation(p.q, p.s, p.g, C);
    const expectedD1 = uniformDelay(C, p.g, X);
    assert.ok(
      Math.abs(p.d1 - Math.round(expectedD1 * 100) / 100) < 0.02,
      `phase ${i}: d1 ${p.d1} != webster uniformDelay ${expectedD1}`
    );
  }
});

test("preemption: recomputeDelay with unchanged greens matches baseline delay", () => {
  const preset = getPreset("downtown-greenwave");
  const plan = intersectionTimingPlan(preset.webster);
  const unchanged = plan.phases.map((p) => ({ ...p }));
  const recomputed = recomputeDelay(plan, unchanged);
  // Allow tiny floating-point tolerance for independent recomputation.
  assert.ok(
    Math.abs(recomputed.intersectionDelay - plan.intersectionDelay) < 0.02,
    `delay ${recomputed.intersectionDelay} != baseline ${plan.intersectionDelay}`
  );
  assert.equal(recomputed.intersectionLos, plan.intersectionLos);
});

// ---------------------------------------------------------------------------
// Queue recovery model
// ---------------------------------------------------------------------------

test("preemption: queueRecovery returns zero for zero duration", () => {
  const r = queueRecovery(900, 3600, 0);
  assert.equal(r.extraQueueVeh, 0);
  assert.equal(r.recoverySec, 0);
  assert.equal(r.oversaturated, false);
});

test("preemption: queueRecovery returns zero for zero flow", () => {
  const r = queueRecovery(0, 3600, 10);
  assert.equal(r.extraQueueVeh, 0);
  assert.equal(r.recoverySec, 0);
});

test("preemption: queueRecovery computes correct extra queue and recovery time", () => {
  // q=900 veh/hr, D=10s -> extraQueue = 900*10/3600 = 2.5 veh
  // s=3600, q=900 -> net discharge = (3600-900)/3600 = 0.75 veh/s
  // recovery = 2.5 / 0.75 = 3.333...s
  const r = queueRecovery(900, 3600, 10);
  assert.equal(r.extraQueueVeh, 2.5);
  assert.ok(Math.abs(r.recoverySec - 3.3) < 0.05, `recovery ${r.recoverySec} != 3.3`);
  assert.equal(r.oversaturated, false);
});

test("preemption: queueRecovery returns Infinity when s <= q (oversaturated)", () => {
  const r = queueRecovery(2000, 1800, 10);
  assert.equal(r.recoverySec, Infinity);
  assert.equal(r.oversaturated, true);
  assert.ok(r.extraQueueVeh > 0);
});

test("preemption: queueRecovery scales linearly with duration", () => {
  const r5 = queueRecovery(900, 3600, 5);
  const r10 = queueRecovery(900, 3600, 10);
  assert.ok(Math.abs(r10.extraQueueVeh - 2 * r5.extraQueueVeh) < 0.01);
  // Recovery time rounds to 0.1s, so allow tolerance for rounding.
  assert.ok(Math.abs(r10.recoverySec - 2 * r5.recoverySec) < 0.25);
});

// ---------------------------------------------------------------------------
// Pedestrian clearance margin
// ---------------------------------------------------------------------------

test("preemption: pedClearanceMargin passes when no truncation", () => {
  const preset = getPreset("downtown-greenwave");
  const clearance = pedClearanceTime(preset.safety.crossingWidthM);
  const required = clearance.walkIntervalSec + clearance.fdwSec;
  const result = pedClearanceMargin(preset.safety, 0, 30);
  assert.equal(result.ok, true);
  assert.equal(result.shortfallSec, 0);
  assert.equal(result.requiredSec, Math.round(required * 10) / 10);
});

test("preemption: pedClearanceMargin fails when truncation exceeds margin", () => {
  const preset = getPreset("downtown-greenwave");
  const clearance = pedClearanceTime(preset.safety.crossingWidthM);
  const required = clearance.walkIntervalSec + clearance.fdwSec;
  // Truncate so that remaining < required.
  const result = pedClearanceMargin(preset.safety, 30, required + 5);
  assert.equal(result.ok, false);
  assert.ok(result.shortfallSec > 0);
});

test("preemption: pedClearanceMargin boundary: exactly required passes", () => {
  const preset = getPreset("downtown-greenwave");
  const clearance = pedClearanceTime(preset.safety.crossingWidthM);
  const required = clearance.walkIntervalSec + clearance.fdwSec;
  const result = pedClearanceMargin(preset.safety, 10, required + 10);
  assert.equal(result.ok, true);
  assert.equal(result.shortfallSec, 0);
});

// ---------------------------------------------------------------------------
// Priority vehicle savings
// ---------------------------------------------------------------------------

test("preemption: priorityVehicleSavings uses (C - g) / 2 average red wait", () => {
  const s = priorityVehicleSavings(60, 20, 10);
  // avgRedWait = (60 - 20) / 2 = 20s
  assert.equal(s.avgRedWaitSec, 20);
  // savings capped at duration: min(20, 10) = 10
  assert.equal(s.savingsSec, 10);
});

test("preemption: priorityVehicleSavings caps savings at duration", () => {
  const s = priorityVehicleSavings(60, 20, 30);
  // avgRedWait = 20, duration = 30, savings = min(20, 30) = 20
  assert.equal(s.savingsSec, 20);
});

test("preemption: priorityVehicleSavings with zero duration saves nothing", () => {
  const s = priorityVehicleSavings(60, 20, 0);
  assert.equal(s.savingsSec, 0);
  assert.equal(s.avgRedWaitSec, 20);
});

test("preemption: priorityVehicleSavings with full green has zero red wait", () => {
  const s = priorityVehicleSavings(60, 60, 10);
  assert.equal(s.avgRedWaitSec, 0);
  assert.equal(s.savingsSec, 0);
});

// ---------------------------------------------------------------------------
// Full preemption impact
// ---------------------------------------------------------------------------

test("preemption: mode none returns baseline with zero deltas", () => {
  const preset = getPreset("downtown-greenwave");
  const impact = preemptionImpact(preset.webster, preset.safety, {
    mode: "none",
    durationSec: 15,
    priorityPhaseIdx: 0,
  });
  assert.equal(impact.mode, "none");
  assert.equal(impact.durationSec, 0);
  assert.equal(impact.delayDeltaSecPerVeh, 0);
  assert.equal(impact.prioritySavingsSec, 0);
  assert.equal(impact.pedClearanceOk, true);
  assert.equal(impact.baseDelaySecPerVeh, impact.preemptionDelaySecPerVeh);
});

test("preemption: zero duration returns baseline with zero deltas", () => {
  const preset = getPreset("downtown-greenwave");
  const impact = preemptionImpact(preset.webster, preset.safety, {
    mode: "green-extension",
    durationSec: 0,
    priorityPhaseIdx: 0,
  });
  assert.equal(impact.delayDeltaSecPerVeh, 0);
  assert.equal(impact.prioritySavingsSec, 0);
});

test("preemption: green-extension increases non-priority delay", () => {
  for (const id of Object.keys(PRESETS)) {
    const preset = getPreset(id);
    const basePlan = intersectionTimingPlan(preset.webster);
    if (basePlan.intersectionDelay === Infinity) continue; // skip oversaturated
    const impact = preemptionImpact(preset.webster, preset.safety, {
      mode: "green-extension",
      durationSec: 10,
      priorityPhaseIdx: 0,
    });
    assert.ok(
      impact.delayDeltaSecPerVeh >= 0,
      `${id}: delay delta ${impact.delayDeltaSecPerVeh} should be >= 0`
    );
    assert.ok(
      impact.prioritySavingsSec > 0,
      `${id}: priority savings ${impact.prioritySavingsSec} should be > 0`
    );
  }
});

test("preemption: early-green checks ped clearance on truncated phase", () => {
  const preset = getPreset("downtown-greenwave");
  const impact = preemptionImpact(preset.webster, preset.safety, {
    mode: "early-green",
    durationSec: 10,
    priorityPhaseIdx: 0,
  });
  // Should have ped clearance fields populated.
  assert.ok(impact.pedClearanceRequiredSec > 0, "requiredSec should be > 0");
  assert.ok(
    typeof impact.pedClearanceOk === "boolean",
    "pedClearanceOk should be boolean"
  );
});

test("preemption: green-extension does not flag ped clearance violation", () => {
  const preset = getPreset("downtown-greenwave");
  const impact = preemptionImpact(preset.webster, preset.safety, {
    mode: "green-extension",
    durationSec: 20,
    priorityPhaseIdx: 0,
  });
  // Green extension extends the priority phase; it does not truncate a
  // ped-serving phase, so clearance should always pass.
  assert.equal(impact.pedClearanceOk, true);
  assert.equal(impact.pedClearanceShortfallSec, 0);
});

test("preemption: idle CO2 delta = delay delta x IDLE_CO2_GRAMS_PER_SEC", () => {
  const preset = getPreset("downtown-greenwave");
  const impact = preemptionImpact(preset.webster, preset.safety, {
    mode: "green-extension",
    durationSec: 10,
    priorityPhaseIdx: 0,
  });
  if (Number.isFinite(impact.delayDeltaSecPerVeh) && impact.delayDeltaSecPerVeh > 0) {
    const expected = Math.round(impact.delayDeltaSecPerVeh * IDLE_CO2_GRAMS_PER_SEC * 100) / 100;
    assert.equal(impact.idleCo2DeltaGramsPerVeh, expected);
  }
});

test("preemption: impact is fully deterministic across runs", () => {
  for (const id of Object.keys(PRESETS)) {
    const preset = getPreset(id);
    for (const mode of ["green-extension", "early-green"]) {
      const a = preemptionImpact(preset.webster, preset.safety, {
        mode,
        durationSec: 15,
        priorityPhaseIdx: 0,
      });
      const b = preemptionImpact(preset.webster, preset.safety, {
        mode,
        durationSec: 15,
        priorityPhaseIdx: 0,
      });
      assert.deepEqual(a, b, `${id}/${mode}: not deterministic`);
    }
  }
});

test("preemption: no NaN in any numeric field across all presets and modes", () => {
  for (const id of Object.keys(PRESETS)) {
    const preset = getPreset(id);
    for (const mode of PREEMPTION_MODES) {
      for (const d of [0, 10, 20, 30]) {
        const impact = preemptionImpact(preset.webster, preset.safety, {
          mode,
          durationSec: d,
          priorityPhaseIdx: 0,
        });
        for (const key of [
          "durationSec", "cycleLength", "baseDelaySecPerVeh",
          "preemptionDelaySecPerVeh", "delayDeltaSecPerVeh",
          "pedClearanceRequiredSec", "pedClearanceRemainingSec",
          "pedClearanceShortfallSec", "maxQueueRecoverySec",
          "maxExtraQueueVeh", "priorityAvgRedWaitSec",
          "prioritySavingsSec", "idleCo2DeltaGramsPerVeh",
        ]) {
          assert.ok(!Number.isNaN(impact[key]), `${id}/${mode}/${d}: NaN in ${key}`);
        }
      }
    }
  }
});

test("preemption: invalid mode falls back to none", () => {
  const preset = getPreset("downtown-greenwave");
  const impact = preemptionImpact(preset.webster, preset.safety, {
    mode: "bogus",
    durationSec: 10,
    priorityPhaseIdx: 0,
  });
  assert.equal(impact.mode, "none");
  assert.equal(impact.delayDeltaSecPerVeh, 0);
});

test("preemption: nonPriorityPhases excludes the priority phase", () => {
  const preset = getPreset("downtown-greenwave");
  const impact = preemptionImpact(preset.webster, preset.safety, {
    mode: "green-extension",
    durationSec: 10,
    priorityPhaseIdx: 1,
  });
  assert.equal(impact.nonPriorityPhases.length, preset.webster.phases.length - 1);
  for (const p of impact.nonPriorityPhases) {
    assert.notEqual(p.idx, 1);
  }
});

// ---------------------------------------------------------------------------
// Preemption sweep
// ---------------------------------------------------------------------------

test("preemption: preemptionSweep returns one result per duration", () => {
  const preset = getPreset("downtown-greenwave");
  const sweep = preemptionSweep(preset.webster, preset.safety, {
    mode: "green-extension",
    priorityPhaseIdx: 0,
  });
  assert.equal(sweep.length, PREEMPTION_SWEEP_VALUES.length);
  for (let i = 0; i < sweep.length; i++) {
    // requestedDurationSec is the sweep grid value; durationSec is the
    // actual applied duration after reallocation caps.
    assert.equal(sweep[i].requestedDurationSec, PREEMPTION_SWEEP_VALUES[i]);
  }
});

test("preemption: preemptionSweep is fully deterministic", () => {
  const preset = getPreset("downtown-greenwave");
  const a = preemptionSweep(preset.webster, preset.safety, {
    mode: "early-green",
    priorityPhaseIdx: 0,
  });
  const b = preemptionSweep(preset.webster, preset.safety, {
    mode: "early-green",
    priorityPhaseIdx: 0,
  });
  assert.deepEqual(a, b);
});

test("preemption: sweep delay delta is monotonically non-decreasing in duration", () => {
  const preset = getPreset("downtown-greenwave");
  const basePlan = intersectionTimingPlan(preset.webster);
  if (basePlan.intersectionDelay === Infinity) return; // skip oversaturated
  const sweep = preemptionSweep(preset.webster, preset.safety, {
    mode: "green-extension",
    priorityPhaseIdx: 0,
  });
  for (let i = 1; i < sweep.length; i++) {
    const prev = sweep[i - 1].delayDeltaSecPerVeh;
    const curr = sweep[i].delayDeltaSecPerVeh;
    if (!Number.isFinite(prev) || !Number.isFinite(curr)) continue;
    assert.ok(
      curr >= prev - 0.01,
      `delay delta not monotonic: ${prev} -> ${curr} at index ${i}`
    );
  }
});

// ---------------------------------------------------------------------------
// Takeaway generation
// ---------------------------------------------------------------------------

test("preemption: takeaway for mode none is the baseline message", () => {
  const preset = getPreset("downtown-greenwave");
  const impact = preemptionImpact(preset.webster, preset.safety, {
    mode: "none",
    durationSec: 0,
    priorityPhaseIdx: 0,
  });
  const text = preemptionTakeaway(impact);
  assert.ok(text.includes("No preemption"), "missing baseline message");
  assert.ok(!/[\u2014\u2013]/.test(text), "takeaway contains em/en dash");
});

test("preemption: takeaway for active preemption mentions mode and savings", () => {
  const preset = getPreset("downtown-greenwave");
  const impact = preemptionImpact(preset.webster, preset.safety, {
    mode: "green-extension",
    durationSec: 10,
    priorityPhaseIdx: 0,
  });
  const text = preemptionTakeaway(impact);
  assert.ok(text.includes("Green Extension"), "missing mode label");
  assert.ok(text.includes("saves"), "missing savings mention");
  assert.ok(!/[\u2014\u2013]/.test(text), "takeaway contains em/en dash");
});

test("preemption: takeaway for early-green mentions ped clearance", () => {
  const preset = getPreset("downtown-greenwave");
  const impact = preemptionImpact(preset.webster, preset.safety, {
    mode: "early-green",
    durationSec: 10,
    priorityPhaseIdx: 0,
  });
  const text = preemptionTakeaway(impact);
  assert.ok(
    text.includes("Early Green") || text.includes("pedestrian") || text.includes("Pedestrian"),
    "missing early-green or ped mention"
  );
  assert.ok(!/[\u2014\u2013]/.test(text), "takeaway contains em/en dash");
});

test("preemption: takeaway never contains NaN or undefined", () => {
  for (const id of Object.keys(PRESETS)) {
    const preset = getPreset(id);
    for (const mode of PREEMPTION_MODES) {
      const impact = preemptionImpact(preset.webster, preset.safety, {
        mode,
        durationSec: 15,
        priorityPhaseIdx: 0,
      });
      const text = preemptionTakeaway(impact);
      assert.ok(!text.includes("NaN"), `${id}/${mode}: takeaway contains NaN`);
      assert.ok(!text.includes("undefined"), `${id}/${mode}: takeaway contains undefined`);
    }
  }
});

// ---------------------------------------------------------------------------
// Service worker precache
// ---------------------------------------------------------------------------

test("sw.js: precache list includes preemption module", () => {
  assert.ok(
    sw.includes('"./src/engine/preemption.js"'),
    "preemption.js missing from PRECACHE_ASSETS"
  );
});

// ---------------------------------------------------------------------------
// Source safety scans
// ---------------------------------------------------------------------------

test("preemption: source contains zero em/en dashes", () => {
  assert.ok(!preemptionSrc.includes("\u2014"), "em dash found in preemption.js");
  assert.ok(!preemptionSrc.includes("\u2013"), "en dash found in preemption.js");
});

test("preemption: source contains zero unseeded randomness", () => {
  assert.ok(!preemptionSrc.includes("Math." + "random"), "unseeded randomness found in preemption.js");
});

test("preemption: source contains zero external URLs", () => {
  const stripped = preemptionSrc
    .replace(/xmlns(:\w+)?="[^"]*"/g, "")
    .replace(/["']http:\/\/www\.w3\.org\/2000\/svg["']/g, "");
  assert.ok(!stripped.includes("http://"), "http:// found in preemption.js");
  assert.ok(!stripped.includes("https://"), "https:// found in preemption.js");
});

test("preemption: source has zero DOM access (pure module)", () => {
  assert.ok(!preemptionSrc.includes("document."), "document access found");
  assert.ok(!preemptionSrc.includes("window."), "window access found");
  assert.ok(!preemptionSrc.includes("innerHTML"), "innerHTML found");
});

// ---------------------------------------------------------------------------
// DOM safety for the v9 render region in app.js
// ---------------------------------------------------------------------------

const renderRegion = appJs.slice(
  appJs.indexOf("Emergency Vehicle Preemption"),
  appJs.indexOf("// Export handlers")
);

test("dom: v9 preemption render region exists in app.js", () => {
  assert.ok(renderRegion.length > 2000, "render region not found or too small");
});

test("dom: v9 preemption render region uses zero innerHTML", () => {
  assert.ok(!renderRegion.includes("innerHTML"), "innerHTML found in v9 render region");
});

test("dom: v9 preemption render region builds SVG via createElementNS and textContent", () => {
  assert.ok(
    renderRegion.includes("createElementNS") || renderRegion.includes("svgEl"),
    "SVG builder missing"
  );
  assert.ok(renderRegion.includes("textContent"), "textContent missing");
  assert.ok(renderRegion.includes("replaceChildren"), "replaceChildren missing");
});

test("dom: v9 preemption render region hardcodes zero hex colors", () => {
  assert.ok(!/#[0-9a-fA-F]{6}\b/.test(renderRegion), "6-digit hex color found");
  assert.ok(!/#[0-9a-fA-F]{3}\b/.test(renderRegion), "3-digit hex color found");
  assert.ok(renderRegion.includes("var(--"), "no theme variable references found");
});

test("dom: v9 preemption render region has no unseeded randomness", () => {
  assert.ok(!renderRegion.includes("Math." + "random"), "unseeded randomness found");
});

test("dom: index.html contains the preemption tab and containers", () => {
  for (const id of [
    "tab-preemption",
    "preemption-mode-buttons",
    "preemption-duration-slider",
    "preemption-priority-select",
    "preemption-chart",
    "preemption-impact-summary",
    "preemption-takeaway",
    "preemption-table",
  ]) {
    assert.ok(html.includes(`id="${id}"`), `index.html missing #${id}`);
  }
  assert.ok(html.includes('data-tab="preemption"'), "preemption tab button missing");
});

test("dom: app.js imports from preemption.js", () => {
  assert.ok(
    appJs.includes("../src/engine/preemption.js"),
    "app.js does not import from preemption.js"
  );
});

test("dom: app.js has renderPreemption function", () => {
  assert.ok(appJs.includes("function renderPreemption"), "renderPreemption missing");
});

// ---------------------------------------------------------------------------
// WCAG contrast for preemption UI tokens (both themes)
// ---------------------------------------------------------------------------

test("a11y: preemption UI text tokens meet WCAG AA >= 4.5:1 in both themes", () => {
  for (const [selector, name] of THEMES) {
    const text = extractToken(css, selector, "text");
    const textSecondary = extractToken(css, selector, "text-secondary");
    const surface = extractToken(css, selector, "surface");
    const surface2 = extractToken(css, selector, "surface-2");
    const accent = extractToken(css, selector, "accent");
    const accentContrast = extractToken(css, selector, "accent-contrast");
    const green = extractToken(css, selector, "green");
    const red = extractToken(css, selector, "red");
    assert.ok(text && textSecondary && surface && surface2 && accent && accentContrast && green && red, `${name}: tokens missing`);

    assert.ok(contrastRatio(text, surface) >= 4.5, `${name}: --text on --surface too low`);
    assert.ok(contrastRatio(text, surface2) >= 4.5, `${name}: --text on --surface-2 too low`);
    assert.ok(contrastRatio(textSecondary, surface) >= 4.5, `${name}: --text-secondary on --surface too low`);
    assert.ok(contrastRatio(textSecondary, surface2) >= 4.5, `${name}: --text-secondary on --surface-2 too low`);
    assert.ok(contrastRatio(accentContrast, accent) >= 4.5, `${name}: --accent-contrast on --accent too low`);
  }
});

test("a11y: preemption chart stroke tokens meet WCAG 1.4.11 >= 3.0:1 in both themes", () => {
  for (const [selector, name] of THEMES) {
    const surface = extractToken(css, selector, "surface");
    const surface2 = extractToken(css, selector, "surface-2");
    assert.ok(surface && surface2, `${name}: surface tokens missing`);
    for (const token of ["chart-bar-1", "chart-bar-2", "green", "accent", "red", "yellow"]) {
      const fg = extractToken(css, selector, token);
      assert.ok(fg, `${name}: --${token} missing`);
      for (const [bg, bgName] of [[surface, "surface"], [surface2, "surface-2"]]) {
        const ratio = contrastRatio(fg, bg);
        assert.ok(
          ratio >= 3.0,
          `${name}: --${token} on --${bgName} gives ${ratio.toFixed(2)}:1, need >= 3.0:1`
        );
      }
    }
  }
});

test("a11y: mobile media query keeps 44px touch targets for preemption controls", () => {
  const blocks = [...css.matchAll(/@media\s*\(max-width:\s*768px\)\s*\{/g)];
  assert.ok(blocks.length > 0, "no mobile media query found");
  const lastBlockStart = blocks[blocks.length - 1].index;
  const mobileCss = css.slice(lastBlockStart);
  assert.ok(mobileCss.includes("min-height: 44px"), "mobile min-height: 44px missing");
});

// ---------------------------------------------------------------------------
// Print integration
// ---------------------------------------------------------------------------

test("print: preemption print section builder exists", () => {
  assert.ok(appJs.includes("renderPreemptionPrint"), "renderPreemptionPrint missing");
});

test("print: preemption card hidden in print stylesheet", () => {
  const printBlock = css.slice(css.indexOf("@media print"));
  assert.ok(
    printBlock.includes(".preemption-lab-card"),
    "print stylesheet does not hide .preemption-lab-card"
  );
});

// ---------------------------------------------------------------------------
// Engine fidelity: zero diff in pre-existing engine files
// ---------------------------------------------------------------------------

test("preemption: imports only from existing engine modules", () => {
  const imports = [...preemptionSrc.matchAll(/from\s+"(\.\/[^"]+)"/g)].map((m) => m[1]);
  for (const spec of imports) {
    assert.ok(
      ["./rng.js", "./webster.js", "./safety.js", "./microsim.js"].includes(spec),
      `unexpected import: ${spec}`
    );
  }
});
