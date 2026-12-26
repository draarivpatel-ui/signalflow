import { test } from "node:test";
import assert from "node:assert/strict";
import {
  computeVerdict,
  fmtNum,
  losTone,
  safetyTone,
} from "../src/engine/verdict.js";
import { intersectionTimingPlan } from "../src/engine/webster.js";
import { analyzeGreenWave } from "../src/engine/greenwave.js";
import { schoolZoneSafetyAudit } from "../src/engine/safety.js";
import { PRESETS, getPreset, listPresets } from "../src/engine/presets.js";

// ---------------------------------------------------------------------------
// Helpers: build a full analysis object the same way app.js does
// ---------------------------------------------------------------------------

function buildAnalysis(presetId, overrides = {}) {
  const base = getPreset(presetId);
  if (!base) throw new Error(`Unknown preset: ${presetId}`);
  const modified = JSON.parse(JSON.stringify(base));

  if (overrides.volumeScale && overrides.volumeScale !== 1.0) {
    for (const phase of modified.webster.phases) {
      phase.q = Math.round(phase.q * overrides.volumeScale);
    }
  }
  if (overrides.cruiseSpeedMph != null) {
    modified.greenwave.cruiseSpeed = overrides.cruiseSpeedMph * 0.44704;
  }
  if (overrides.spacingScale && overrides.spacingScale !== 1.0) {
    modified.greenwave.spacings = modified.greenwave.spacings.map((s) =>
      Math.round(s * overrides.spacingScale)
    );
  }
  if (overrides.lpiSec != null) {
    modified.safety.lpiSec = overrides.lpiSec;
  }

  const timingPlan = intersectionTimingPlan(modified.webster);
  const C = timingPlan.cycleLength;

  const baseTimingPlan = intersectionTimingPlan(base.webster);
  const greenScale =
    baseTimingPlan.effectiveGreen > 0
      ? timingPlan.effectiveGreen / baseTimingPlan.effectiveGreen
      : 1.0;
  const propagatedGreens = modified.greenwave.greens.map((g) =>
    Math.max(1, Math.round(g * greenScale))
  );
  const clampedGreens = propagatedGreens.map((g) => Math.min(g, Math.floor(C)));
  modified.greenwave.greens = clampedGreens;

  const gwCfg = {
    numIntersections: modified.greenwave.numIntersections,
    spacings: modified.greenwave.spacings,
    cruiseSpeed: modified.greenwave.cruiseSpeed,
    cycleLength: C,
  };
  const gwAnalysis = analyzeGreenWave(gwCfg, modified.greenwave.greens);
  const safetyAudit = schoolZoneSafetyAudit(modified.safety);

  return {
    preset: { id: modified.id, name: modified.name, description: modified.description },
    timingPlan,
    greenwave: gwAnalysis,
    safety: safetyAudit,
    modifiedPreset: modified,
  };
}

function assertNoNaNOrUndefined(items, context) {
  for (const item of items) {
    assert.ok(item.label, `${context}: item missing label`);
    assert.ok(item.value, `${context}: item missing value`);
    assert.ok(item.tone, `${context}: item missing tone`);
    assert.ok(!item.value.includes("NaN"), `${context}: value contains NaN: ${item.value}`);
    assert.ok(!item.value.includes("undefined"), `${context}: value contains undefined: ${item.value}`);
    assert.ok(!item.label.includes("NaN"), `${context}: label contains NaN: ${item.label}`);
    assert.ok(
      ["good", "ok", "bad", "neutral"].includes(item.tone),
      `${context}: invalid tone: ${item.tone}`
    );
  }
}

// ---------------------------------------------------------------------------
// fmtNum tests
// ---------------------------------------------------------------------------

test("fmtNum: formats finite numbers with suffix", () => {
  assert.equal(fmtNum(42.567, 1, "s"), "42.6s");
  assert.equal(fmtNum(100, 0, "%"), "100%");
  assert.equal(fmtNum(0, 1, "s/veh"), "0.0s/veh");
});

test("fmtNum: handles Infinity as 'unbounded'", () => {
  assert.equal(fmtNum(Infinity, 1, "s"), "unbounded");
  assert.equal(fmtNum(-Infinity, 1, "s"), "unbounded");
});

test("fmtNum: handles NaN, null, undefined as 'n/a'", () => {
  assert.equal(fmtNum(NaN, 1, "s"), "n/a");
  assert.equal(fmtNum(null, 1, "s"), "n/a");
  assert.equal(fmtNum(undefined, 1, "s"), "n/a");
});

// ---------------------------------------------------------------------------
// losTone / safetyTone tests
// ---------------------------------------------------------------------------

test("losTone: maps LOS letters to tones", () => {
  assert.equal(losTone("A"), "good");
  assert.equal(losTone("B"), "good");
  assert.equal(losTone("C"), "ok");
  assert.equal(losTone("D"), "ok");
  assert.equal(losTone("E"), "bad");
  assert.equal(losTone("F"), "bad");
});

test("safetyTone: maps ratings to tones", () => {
  assert.equal(safetyTone("Safe"), "good");
  assert.equal(safetyTone("Adequate"), "ok");
  assert.equal(safetyTone("Needs Improvement"), "bad");
  assert.equal(safetyTone("Hazardous"), "bad");
});

// ---------------------------------------------------------------------------
// computeVerdict: null/empty input
// ---------------------------------------------------------------------------

test("computeVerdict: returns empty items for null input", () => {
  const r = computeVerdict(null);
  assert.deepEqual(r, { items: [] });
});

test("computeVerdict: returns empty items for undefined input", () => {
  const r = computeVerdict(undefined);
  assert.deepEqual(r, { items: [] });
});

test("computeVerdict: returns empty items for non-object input", () => {
  const r = computeVerdict("not an object");
  assert.deepEqual(r, { items: [] });
});

test("computeVerdict: handles empty object gracefully", () => {
  const r = computeVerdict({});
  assert.deepEqual(r, { items: [] });
});

// ---------------------------------------------------------------------------
// computeVerdict: all four presets at baseline
// ---------------------------------------------------------------------------

test("computeVerdict: all presets produce 4 items with no NaN/undefined", () => {
  for (const p of listPresets()) {
    const analysis = buildAnalysis(p.id);
    const { items } = computeVerdict(analysis);
    assert.equal(items.length, 4, `${p.id}: expected 4 verdict items, got ${items.length}`);
    assertNoNaNOrUndefined(items, p.id);
  }
});

test("computeVerdict: labels are correct across all presets", () => {
  const expectedLabels = [
    "Optimal Cycle",
    "Intersection LOS",
    "Green-Wave Bandwidth",
    "School-Zone Safety",
  ];
  for (const p of listPresets()) {
    const analysis = buildAnalysis(p.id);
    const { items } = computeVerdict(analysis);
    for (let i = 0; i < expectedLabels.length; i++) {
      assert.equal(items[i].label, expectedLabels[i], `${p.id}: item ${i} label mismatch`);
    }
  }
});

test("computeVerdict: cycle length matches timing plan for all presets", () => {
  for (const p of listPresets()) {
    const analysis = buildAnalysis(p.id);
    const { items } = computeVerdict(analysis);
    const cycleItem = items[0];
    const expectedCycle = analysis.timingPlan.cycleLength.toFixed(1) + "s";
    assert.ok(
      cycleItem.value.startsWith(expectedCycle),
      `${p.id}: cycle value '${cycleItem.value}' does not start with '${expectedCycle}'`
    );
  }
});

test("computeVerdict: LOS item contains the intersection LOS letter", () => {
  for (const p of listPresets()) {
    const analysis = buildAnalysis(p.id);
    const { items } = computeVerdict(analysis);
    const losItem = items[1];
    const expectedLos = analysis.timingPlan.intersectionLos;
    assert.ok(
      losItem.value.startsWith(expectedLos),
      `${p.id}: LOS value '${losItem.value}' does not start with '${expectedLos}'`
    );
  }
});

// ---------------------------------------------------------------------------
// computeVerdict: oversaturated scenarios (X >= 1.0)
// ---------------------------------------------------------------------------

test("computeVerdict: rush-hour-bottleneck (oversaturated) handles Infinity delay", () => {
  const analysis = buildAnalysis("rush-hour-bottleneck");
  const { items } = computeVerdict(analysis);
  assertNoNaNOrUndefined(items, "rush-hour-bottleneck");
  // The LOS item should show the LOS letter and handle delay gracefully
  const losItem = items[1];
  assert.ok(losItem.value.length > 0, "LOS item should have a value");
  assert.ok(!losItem.value.includes("NaN"), "LOS value should not contain NaN");
  assert.ok(!losItem.value.includes("undefined"), "LOS value should not contain undefined");
});

test("computeVerdict: volume scale 150% on rush-hour keeps values clean", () => {
  const analysis = buildAnalysis("rush-hour-bottleneck", { volumeScale: 1.5 });
  const { items } = computeVerdict(analysis);
  assert.equal(items.length, 4);
  assertNoNaNOrUndefined(items, "rush-hour 150%");
});

test("computeVerdict: volume scale 150% on all presets produces no NaN", () => {
  for (const p of listPresets()) {
    const analysis = buildAnalysis(p.id, { volumeScale: 1.5 });
    const { items } = computeVerdict(analysis);
    assertNoNaNOrUndefined(items, `${p.id} @150%`);
  }
});

test("computeVerdict: volume scale 50% on all presets produces no NaN", () => {
  for (const p of listPresets()) {
    const analysis = buildAnalysis(p.id, { volumeScale: 0.5 });
    const { items } = computeVerdict(analysis);
    assertNoNaNOrUndefined(items, `${p.id} @50%`);
  }
});

// ---------------------------------------------------------------------------
// computeVerdict: workbench slider sweep (50% to 150%)
// ---------------------------------------------------------------------------

test("computeVerdict: volume scale sweep 50-150% on downtown-greenwave", () => {
  for (let pct = 50; pct <= 150; pct += 5) {
    const analysis = buildAnalysis("downtown-greenwave", { volumeScale: pct / 100 });
    const { items } = computeVerdict(analysis);
    assert.equal(items.length, 4, `downtown @${pct}%: expected 4 items`);
    assertNoNaNOrUndefined(items, `downtown @${pct}%`);
  }
});

test("computeVerdict: volume scale sweep 50-150% on high-school-dropoff", () => {
  for (let pct = 50; pct <= 150; pct += 5) {
    const analysis = buildAnalysis("high-school-dropoff", { volumeScale: pct / 100 });
    const { items } = computeVerdict(analysis);
    assert.equal(items.length, 4, `high-school @${pct}%: expected 4 items`);
    assertNoNaNOrUndefined(items, `high-school @${pct}%`);
  }
});

test("computeVerdict: volume scale sweep 50-150% on vision-zero", () => {
  for (let pct = 50; pct <= 150; pct += 5) {
    const analysis = buildAnalysis("vision-zero", { volumeScale: pct / 100 });
    const { items } = computeVerdict(analysis);
    assert.equal(items.length, 4, `vision-zero @${pct}%: expected 4 items`);
    assertNoNaNOrUndefined(items, `vision-zero @${pct}%`);
  }
});

test("computeVerdict: volume scale sweep 50-150% on rush-hour-bottleneck", () => {
  for (let pct = 50; pct <= 150; pct += 5) {
    const analysis = buildAnalysis("rush-hour-bottleneck", { volumeScale: pct / 100 });
    const { items } = computeVerdict(analysis);
    assert.equal(items.length, 4, `rush-hour @${pct}%: expected 4 items`);
    assertNoNaNOrUndefined(items, `rush-hour @${pct}%`);
  }
});

// ---------------------------------------------------------------------------
// computeVerdict: cruise speed and spacing overrides
// ---------------------------------------------------------------------------

test("computeVerdict: cruise speed override produces clean values", () => {
  for (const mph of [15, 25, 35, 50]) {
    const analysis = buildAnalysis("downtown-greenwave", { cruiseSpeedMph: mph });
    const { items } = computeVerdict(analysis);
    assertNoNaNOrUndefined(items, `downtown @${mph}mph`);
  }
});

test("computeVerdict: spacing scale override produces clean values", () => {
  for (const scale of [0.5, 0.75, 1.0, 1.5, 2.0]) {
    const analysis = buildAnalysis("downtown-greenwave", { spacingScale: scale });
    const { items } = computeVerdict(analysis);
    assertNoNaNOrUndefined(items, `downtown spacing @${scale}`);
  }
});

// ---------------------------------------------------------------------------
// computeVerdict: LPI Off vs 3s-7s
// ---------------------------------------------------------------------------

test("computeVerdict: LPI Off (0s) shows 'No LPI' in safety item", () => {
  const analysis = buildAnalysis("downtown-greenwave", { lpiSec: 0 });
  const { items } = computeVerdict(analysis);
  const safetyItem = items[3];
  assert.ok(
    safetyItem.value.includes("No LPI"),
    `Expected 'No LPI' in safety value, got: ${safetyItem.value}`
  );
  assertNoNaNOrUndefined(items, "downtown LPI off");
});

test("computeVerdict: LPI 3s through 7s shows correct LPI seconds", () => {
  for (let lpi = 3; lpi <= 7; lpi++) {
    const analysis = buildAnalysis("downtown-greenwave", { lpiSec: lpi });
    const { items } = computeVerdict(analysis);
    const safetyItem = items[3];
    assert.ok(
      safetyItem.value.includes(`LPI ${lpi}s`),
      `Expected 'LPI ${lpi}s' in safety value, got: ${safetyItem.value}`
    );
    assertNoNaNOrUndefined(items, `downtown LPI ${lpi}s`);
  }
});

test("computeVerdict: LPI sweep across all presets produces no NaN", () => {
  for (const p of listPresets()) {
    for (let lpi = 0; lpi <= 7; lpi++) {
      const analysis = buildAnalysis(p.id, { lpiSec: lpi });
      const { items } = computeVerdict(analysis);
      assertNoNaNOrUndefined(items, `${p.id} LPI ${lpi}s`);
    }
  }
});

// ---------------------------------------------------------------------------
// computeVerdict: tone correctness
// ---------------------------------------------------------------------------

test("computeVerdict: vision-zero safety tone is 'good'", () => {
  const analysis = buildAnalysis("vision-zero");
  const { items } = computeVerdict(analysis);
  const safetyItem = items[3];
  assert.equal(safetyItem.tone, "good", `Expected 'good' tone, got '${safetyItem.tone}'`);
});

test("computeVerdict: oversaturated preset has 'bad' tone on cycle item", () => {
  const analysis = buildAnalysis("rush-hour-bottleneck");
  const { items } = computeVerdict(analysis);
  if (analysis.timingPlan.oversaturated) {
    assert.equal(items[0].tone, "bad", "Oversaturated cycle should have 'bad' tone");
    assert.ok(items[0].value.includes("(max)"), "Oversaturated cycle should show '(max)'");
  }
});

// ---------------------------------------------------------------------------
// computeVerdict: partial analysis objects (defensive)
// ---------------------------------------------------------------------------

test("computeVerdict: handles analysis with only timingPlan", () => {
  const analysis = buildAnalysis("downtown-greenwave");
  const partial = { timingPlan: analysis.timingPlan };
  const { items } = computeVerdict(partial);
  assert.equal(items.length, 2, "Should produce 2 items (cycle + LOS)");
  assertNoNaNOrUndefined(items, "partial timingPlan only");
});

test("computeVerdict: handles analysis with only greenwave", () => {
  const analysis = buildAnalysis("downtown-greenwave");
  const partial = { greenwave: analysis.greenwave };
  const { items } = computeVerdict(partial);
  assert.equal(items.length, 1, "Should produce 1 item (greenwave)");
  assertNoNaNOrUndefined(items, "partial greenwave only");
});

test("computeVerdict: handles analysis with only safety", () => {
  const analysis = buildAnalysis("downtown-greenwave");
  const partial = { safety: analysis.safety };
  const { items } = computeVerdict(partial);
  assert.equal(items.length, 1, "Should produce 1 item (safety)");
  assertNoNaNOrUndefined(items, "partial safety only");
});

test("computeVerdict: handles timingPlan with Infinity intersectionDelay", () => {
  const analysis = buildAnalysis("downtown-greenwave");
  const modified = {
    timingPlan: {
      ...analysis.timingPlan,
      intersectionDelay: Infinity,
      intersectionLos: "F",
      oversaturated: true,
    },
  };
  const { items } = computeVerdict(modified);
  assertNoNaNOrUndefined(items, "Infinity delay");
  assert.ok(items[1].value.includes("unbounded"), "Should show 'unbounded' for Infinity delay");
});
