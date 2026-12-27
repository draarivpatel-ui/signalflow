import { test } from "node:test";
import assert from "node:assert/strict";
import {
  lpiTradeoffSweep,
  lpiDelayImpact,
  encodeScenario,
  decodeScenario,
  LPI_SWEEP_VALUES,
  VOLUME_MIN,
  VOLUME_MAX,
  SPEED_MIN_MPH,
  SPEED_MAX_MPH,
  SPACING_MIN,
  SPACING_MAX,
} from "../src/engine/scenario.js";
import { PRESETS, getPreset } from "../src/engine/presets.js";
import { LPI_MAX } from "../src/engine/safety.js";

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

test("LPI_SWEEP_VALUES is [0, 2, 4, 6, 7] and bounded by LPI_MAX", () => {
  assert.deepEqual(LPI_SWEEP_VALUES, [0, 2, 4, 6, 7]);
  assert.equal(LPI_SWEEP_VALUES[LPI_SWEEP_VALUES.length - 1], LPI_MAX);
});

test("workbench bounds match index.html slider ranges", () => {
  assert.equal(VOLUME_MIN, 50);
  assert.equal(VOLUME_MAX, 150);
  assert.equal(SPEED_MIN_MPH, 15);
  assert.equal(SPEED_MAX_MPH, 50);
  assert.equal(SPACING_MIN, 50);
  assert.equal(SPACING_MAX, 200);
});

// ---------------------------------------------------------------------------
// lpiDelayImpact tests
// ---------------------------------------------------------------------------

test("lpiDelayImpact: zero LPI gives zero added delay", () => {
  const preset = getPreset("downtown-greenwave");
  assert.equal(lpiDelayImpact(preset.webster, 0), 0);
});

test("lpiDelayImpact: positive LPI adds non-negative delay", () => {
  const preset = getPreset("downtown-greenwave");
  for (const lpi of [2, 4, 6, 7]) {
    const d = lpiDelayImpact(preset.webster, lpi);
    assert.ok(d >= 0, `LPI=${lpi} gave negative delay ${d}`);
  }
});

test("lpiDelayImpact: delay is monotonically non-decreasing in LPI", () => {
  const preset = getPreset("downtown-greenwave");
  let prev = -1;
  for (const lpi of [0, 2, 4, 6, 7]) {
    const d = lpiDelayImpact(preset.webster, lpi);
    assert.ok(d >= prev, `LPI=${lpi} delay ${d} < previous ${prev}`);
    prev = d;
  }
});

test("lpiDelayImpact: deterministic", () => {
  const preset = getPreset("high-school-dropoff");
  const a = lpiDelayImpact(preset.webster, 4);
  const b = lpiDelayImpact(preset.webster, 4);
  assert.equal(a, b);
});

// ---------------------------------------------------------------------------
// lpiTradeoffSweep tests
// ---------------------------------------------------------------------------

test("lpiTradeoffSweep: returns one result per sweep value", () => {
  const preset = getPreset("downtown-greenwave");
  const sweep = lpiTradeoffSweep(preset.safety, preset.webster);
  assert.equal(sweep.length, LPI_SWEEP_VALUES.length);
});

test("lpiTradeoffSweep: each result has all required fields", () => {
  const preset = getPreset("downtown-greenwave");
  const sweep = lpiTradeoffSweep(preset.safety, preset.webster);
  for (const r of sweep) {
    assert.ok(typeof r.lpiSec === "number", "missing lpiSec");
    assert.ok(typeof r.conflictsPerHr === "number", "missing conflictsPerHr");
    assert.ok(typeof r.baseConflictsPerHr === "number", "missing baseConflictsPerHr");
    assert.ok(typeof r.safetyScore === "number", "missing safetyScore");
    assert.ok(typeof r.lpiScore === "number", "missing lpiScore");
    assert.ok(typeof r.conflictReductionPct === "number", "missing conflictReductionPct");
    assert.ok(typeof r.addedDelaySecPerVeh === "number", "missing addedDelaySecPerVeh");
    assert.ok("totalDelaySecPerVeh" in r, "missing totalDelaySecPerVeh");
    assert.ok(typeof r.overallRating === "string", "missing overallRating");
  }
});

test("lpiTradeoffSweep: conflicts monotonically non-increasing as LPI increases", () => {
  for (const id of Object.keys(PRESETS)) {
    const preset = getPreset(id);
    const sweep = lpiTradeoffSweep(preset.safety, preset.webster);
    for (let i = 1; i < sweep.length; i++) {
      assert.ok(
        sweep[i].conflictsPerHr <= sweep[i - 1].conflictsPerHr,
        `${id}: conflicts at LPI=${sweep[i].lpiSec} (${sweep[i].conflictsPerHr}) > LPI=${sweep[i - 1].lpiSec} (${sweep[i - 1].conflictsPerHr})`
      );
    }
  }
});

test("lpiTradeoffSweep: safety score monotonically non-decreasing as LPI increases", () => {
  for (const id of Object.keys(PRESETS)) {
    const preset = getPreset(id);
    const sweep = lpiTradeoffSweep(preset.safety, preset.webster);
    for (let i = 1; i < sweep.length; i++) {
      assert.ok(
        sweep[i].safetyScore >= sweep[i - 1].safetyScore,
        `${id}: safety at LPI=${sweep[i].lpiSec} (${sweep[i].safetyScore}) < LPI=${sweep[i - 1].lpiSec} (${sweep[i - 1].safetyScore})`
      );
    }
  }
});

test("lpiTradeoffSweep: conflict reduction monotonically non-decreasing", () => {
  const preset = getPreset("downtown-greenwave");
  const sweep = lpiTradeoffSweep(preset.safety, preset.webster);
  for (let i = 1; i < sweep.length; i++) {
    assert.ok(
      sweep[i].conflictReductionPct >= sweep[i - 1].conflictReductionPct,
      `reduction at LPI=${sweep[i].lpiSec} (${sweep[i].conflictReductionPct}) < LPI=${sweep[i - 1].lpiSec} (${sweep[i - 1].conflictReductionPct})`
    );
  }
});

test("lpiTradeoffSweep: added delay monotonically non-decreasing", () => {
  for (const id of Object.keys(PRESETS)) {
    const preset = getPreset(id);
    const sweep = lpiTradeoffSweep(preset.safety, preset.webster);
    for (let i = 1; i < sweep.length; i++) {
      assert.ok(
        sweep[i].addedDelaySecPerVeh >= sweep[i - 1].addedDelaySecPerVeh,
        `${id}: delay at LPI=${sweep[i].lpiSec} (${sweep[i].addedDelaySecPerVeh}) < LPI=${sweep[i - 1].lpiSec} (${sweep[i - 1].addedDelaySecPerVeh})`
      );
    }
  }
});

test("lpiTradeoffSweep: zero LPI gives zero added delay and zero conflict reduction", () => {
  const preset = getPreset("downtown-greenwave");
  const sweep = lpiTradeoffSweep(preset.safety, preset.webster);
  const zero = sweep.find((r) => r.lpiSec === 0);
  assert.ok(zero, "no LPI=0 entry found");
  assert.equal(zero.addedDelaySecPerVeh, 0);
  assert.equal(zero.conflictReductionPct, 0);
  assert.equal(zero.conflictsPerHr, zero.baseConflictsPerHr);
});

test("lpiTradeoffSweep: deterministic across runs", () => {
  const preset = getPreset("vision-zero");
  const a = lpiTradeoffSweep(preset.safety, preset.webster);
  const b = lpiTradeoffSweep(preset.safety, preset.webster);
  assert.deepEqual(a, b);
});

test("lpiTradeoffSweep: works for all four presets", () => {
  for (const id of Object.keys(PRESETS)) {
    const preset = getPreset(id);
    const sweep = lpiTradeoffSweep(preset.safety, preset.webster);
    assert.equal(sweep.length, 5, `${id}: expected 5 sweep points`);
    for (const r of sweep) {
      assert.ok(r.safetyScore >= 0 && r.safetyScore <= 100, `${id}: safety score ${r.safetyScore} out of range`);
      assert.ok(r.conflictsPerHr >= 0, `${id}: negative conflicts ${r.conflictsPerHr}`);
    }
  }
});

test("lpiTradeoffSweep: custom sweep values respected", () => {
  const preset = getPreset("downtown-greenwave");
  const sweep = lpiTradeoffSweep(preset.safety, preset.webster, [1, 3, 5]);
  assert.equal(sweep.length, 3);
  assert.deepEqual(sweep.map((r) => r.lpiSec), [1, 3, 5]);
});

// ---------------------------------------------------------------------------
// encodeScenario / decodeScenario round-trip tests
// ---------------------------------------------------------------------------

test("encodeScenario: produces correct hash format with all defaults", () => {
  const hash = encodeScenario({
    presetId: "downtown-greenwave",
    volumeScale: null,
    cruiseSpeedMph: null,
    spacingScale: null,
    lpiSec: null,
  });
  assert.equal(hash, "#scenario=downtown-greenwave-d-d-d-d");
});

test("encodeScenario: produces correct hash with all overrides", () => {
  const hash = encodeScenario({
    presetId: "vision-zero",
    volumeScale: 1.25,
    cruiseSpeedMph: 20,
    spacingScale: 1.5,
    lpiSec: 6,
  });
  assert.equal(hash, "#scenario=vision-zero-125-20-150-6");
});

test("encodeScenario: unknown preset falls back to first valid preset", () => {
  const hash = encodeScenario({
    presetId: "nonexistent-preset",
    volumeScale: null,
    cruiseSpeedMph: null,
    spacingScale: null,
    lpiSec: null,
  });
  const decoded = decodeScenario(hash);
  assert.ok(decoded, "decode should succeed");
  assert.ok(Object.keys(PRESETS).includes(decoded.presetId));
});

test("round-trip: all defaults", () => {
  const original = {
    presetId: "high-school-dropoff",
    volumeScale: null,
    cruiseSpeedMph: null,
    spacingScale: null,
    lpiSec: null,
  };
  const hash = encodeScenario(original);
  const decoded = decodeScenario(hash);
  assert.ok(decoded);
  assert.equal(decoded.presetId, original.presetId);
  assert.equal(decoded.volumeScale, null);
  assert.equal(decoded.cruiseSpeedMph, null);
  assert.equal(decoded.spacingScale, null);
  assert.equal(decoded.lpiSec, null);
});

test("round-trip: all overrides set", () => {
  const original = {
    presetId: "rush-hour-bottleneck",
    volumeScale: 1.1,
    cruiseSpeedMph: 25,
    spacingScale: 0.8,
    lpiSec: 5,
  };
  const hash = encodeScenario(original);
  const decoded = decodeScenario(hash);
  assert.ok(decoded);
  assert.equal(decoded.presetId, original.presetId);
  assert.equal(decoded.volumeScale, 1.1);
  assert.equal(decoded.cruiseSpeedMph, 25);
  assert.equal(decoded.spacingScale, 0.8);
  assert.equal(decoded.lpiSec, 5);
});

test("round-trip: mixed defaults and overrides", () => {
  const original = {
    presetId: "downtown-greenwave",
    volumeScale: 0.75,
    cruiseSpeedMph: null,
    spacingScale: 1.2,
    lpiSec: null,
  };
  const hash = encodeScenario(original);
  const decoded = decodeScenario(hash);
  assert.ok(decoded);
  assert.equal(decoded.presetId, "downtown-greenwave");
  assert.equal(decoded.volumeScale, 0.75);
  assert.equal(decoded.cruiseSpeedMph, null);
  assert.equal(decoded.spacingScale, 1.2);
  assert.equal(decoded.lpiSec, null);
});

test("round-trip: every preset ID survives encode/decode", () => {
  for (const id of Object.keys(PRESETS)) {
    const hash = encodeScenario({
      presetId: id,
      volumeScale: 1.0,
      cruiseSpeedMph: 30,
      spacingScale: 1.0,
      lpiSec: 4,
    });
    const decoded = decodeScenario(hash);
    assert.ok(decoded, `failed to decode ${id}`);
    assert.equal(decoded.presetId, id);
  }
});

// ---------------------------------------------------------------------------
// Out-of-range clamping tests
// ---------------------------------------------------------------------------

test("encodeScenario: volume scale clamped to [50, 150]", () => {
  const low = encodeScenario({ presetId: "downtown-greenwave", volumeScale: 0.10, cruiseSpeedMph: null, spacingScale: null, lpiSec: null });
  const decodedLow = decodeScenario(low);
  assert.equal(decodedLow.volumeScale, VOLUME_MIN / 100);

  const high = encodeScenario({ presetId: "downtown-greenwave", volumeScale: 3.0, cruiseSpeedMph: null, spacingScale: null, lpiSec: null });
  const decodedHigh = decodeScenario(high);
  assert.equal(decodedHigh.volumeScale, VOLUME_MAX / 100);
});

test("encodeScenario: cruise speed clamped to [15, 50]", () => {
  const low = encodeScenario({ presetId: "downtown-greenwave", volumeScale: null, cruiseSpeedMph: 5, spacingScale: null, lpiSec: null });
  assert.equal(decodeScenario(low).cruiseSpeedMph, SPEED_MIN_MPH);

  const high = encodeScenario({ presetId: "downtown-greenwave", volumeScale: null, cruiseSpeedMph: 100, spacingScale: null, lpiSec: null });
  assert.equal(decodeScenario(high).cruiseSpeedMph, SPEED_MAX_MPH);
});

test("encodeScenario: spacing scale clamped to [50, 200]", () => {
  const low = encodeScenario({ presetId: "downtown-greenwave", volumeScale: null, cruiseSpeedMph: null, spacingScale: 0.10, lpiSec: null });
  assert.equal(decodeScenario(low).spacingScale, SPACING_MIN / 100);

  const high = encodeScenario({ presetId: "downtown-greenwave", volumeScale: null, cruiseSpeedMph: null, spacingScale: 5.0, lpiSec: null });
  assert.equal(decodeScenario(high).spacingScale, SPACING_MAX / 100);
});

test("encodeScenario: LPI clamped to [0, LPI_MAX]", () => {
  const low = encodeScenario({ presetId: "downtown-greenwave", volumeScale: null, cruiseSpeedMph: null, spacingScale: null, lpiSec: -5 });
  assert.equal(decodeScenario(low).lpiSec, 0);

  const high = encodeScenario({ presetId: "downtown-greenwave", volumeScale: null, cruiseSpeedMph: null, spacingScale: null, lpiSec: 99 });
  assert.equal(decodeScenario(high).lpiSec, LPI_MAX);
});

test("decodeScenario: out-of-range values in hash are clamped", () => {
  // Manually craft a hash with out-of-range values.
  const hash = "#scenario=downtown-greenwave-999-999-999-999";
  const decoded = decodeScenario(hash);
  assert.ok(decoded);
  assert.equal(decoded.volumeScale, VOLUME_MAX / 100);
  assert.equal(decoded.cruiseSpeedMph, SPEED_MAX_MPH);
  assert.equal(decoded.spacingScale, SPACING_MAX / 100);
  assert.equal(decoded.lpiSec, LPI_MAX);
});

// ---------------------------------------------------------------------------
// Malformed hash resilience tests (zero console errors, graceful fallback)
// ---------------------------------------------------------------------------

test("decodeScenario: returns null for non-string input", () => {
  assert.equal(decodeScenario(null), null);
  assert.equal(decodeScenario(undefined), null);
  assert.equal(decodeScenario(42), null);
  assert.equal(decodeScenario({}), null);
});

test("decodeScenario: returns null for empty string", () => {
  assert.equal(decodeScenario(""), null);
});

test("decodeScenario: returns null for hash without #scenario= prefix", () => {
  assert.equal(decodeScenario("#foo"), null);
  assert.equal(decodeScenario("#"), null);
  assert.equal(decodeScenario("scenario=downtown-greenwave-d-d-d-d"), null);
});

test("decodeScenario: returns null for empty payload", () => {
  assert.equal(decodeScenario("#scenario="), null);
});

test("decodeScenario: returns null for unknown preset ID", () => {
  assert.equal(decodeScenario("#scenario=unknown-preset-d-d-d-d"), null);
});

test("decodeScenario: returns null for wrong field count", () => {
  assert.equal(decodeScenario("#scenario=downtown-greenwave-d-d-d"), null);
  assert.equal(decodeScenario("#scenario=downtown-greenwave-d-d-d-d-d"), null);
  assert.equal(decodeScenario("#scenario=downtown-greenwave"), null);
});

test("decodeScenario: returns null for non-numeric field values", () => {
  assert.equal(decodeScenario("#scenario=downtown-greenwave-abc-d-d-d"), null);
  assert.equal(decodeScenario("#scenario=downtown-greenwave-d-xyz-d-d"), null);
  assert.equal(decodeScenario("#scenario=downtown-greenwave-d-d-!!-d"), null);
  assert.equal(decodeScenario("#scenario=downtown-greenwave-d-d-d-NaN"), null);
});

test("decodeScenario: returns null for Infinity/NaN numeric strings", () => {
  assert.equal(decodeScenario("#scenario=downtown-greenwave-Infinity-d-d-d"), null);
  assert.equal(decodeScenario("#scenario=downtown-greenwave-d-NaN-d-d"), null);
});

test("decodeScenario: handles extra dashes in payload gracefully", () => {
  // Preset IDs contain dashes; the decoder must match known IDs first.
  const hash = "#scenario=high-school-dropoff-100-30-100-4";
  const decoded = decodeScenario(hash);
  assert.ok(decoded);
  assert.equal(decoded.presetId, "high-school-dropoff");
  assert.equal(decoded.volumeScale, 1.0);
  assert.equal(decoded.cruiseSpeedMph, 30);
  assert.equal(decoded.spacingScale, 1.0);
  assert.equal(decoded.lpiSec, 4);
});

test("decodeScenario: does not throw on any malformed input", () => {
  const malformed = [
    "#scenario=",
    "#scenario=-",
    "#scenario=--",
    "#scenario=---",
    "#scenario=----",
    "#scenario=-----",
    "#scenario=downtown-greenwave-",
    "#scenario=downtown-greenwave--",
    "#scenario=downtown-greenwave---",
    "#scenario=downtown-greenwave----",
    "#scenario=downtown-greenwave-----",
    "#scenario=downtown-greenwave-d-d-d-",
    "#scenario=downtown-greenwave-d-d--d",
    "#scenario=" + "x".repeat(1000),
    "#scenario=" + "-".repeat(100),
  ];
  for (const h of malformed) {
    assert.doesNotThrow(() => decodeScenario(h), `threw on: ${h}`);
  }
});

// ---------------------------------------------------------------------------
// Regression: existing engine functions still work after scenario.js import
// ---------------------------------------------------------------------------

test("regression: scenario.js imports do not break existing engine modules", async () => {
  const { intersectionTimingPlan } = await import("../src/engine/webster.js");
  const { schoolZoneSafetyAudit } = await import("../src/engine/safety.js");
  const { analyzeGreenWave } = await import("../src/engine/greenwave.js");

  const preset = getPreset("downtown-greenwave");
  const tp = intersectionTimingPlan(preset.webster);
  assert.ok(tp.cycleLength >= 40 && tp.cycleLength <= 150);

  const audit = schoolZoneSafetyAudit(preset.safety);
  assert.ok(audit.safetyScore >= 0 && audit.safetyScore <= 100);

  const gw = analyzeGreenWave(
    {
      numIntersections: preset.greenwave.numIntersections,
      spacings: preset.greenwave.spacings,
      cruiseSpeed: preset.greenwave.cruiseSpeed,
      cycleLength: tp.cycleLength,
    },
    preset.greenwave.greens
  );
  assert.ok(gw.optimized.bandwidth >= 0);
});
