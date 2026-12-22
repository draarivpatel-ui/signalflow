import { test } from "node:test";
import assert from "node:assert/strict";
import {
  validateCorridor,
  cumulativeDistances,
  idealOffset,
  corridorOffsets,
  travelTime,
  progressionBandwidth,
  optimizeOffsets,
  generateTrajectory,
  generatePlatoon,
  analyzeGreenWave,
  MIN_INTERSECTIONS,
  MAX_INTERSECTIONS,
} from "../src/engine/greenwave.js";

const validCfg = {
  numIntersections: 4,
  spacings: [300, 300, 300],
  cruiseSpeed: 13.41,
  cycleLength: 80,
};

const validGreens = [40, 40, 40, 40];

// ---------------------------------------------------------------------------
// validateCorridor tests
// ---------------------------------------------------------------------------

test("validateCorridor: valid config passes", () => {
  const r = validateCorridor(validCfg);
  assert.equal(r.valid, true);
  assert.equal(r.errors.length, 0);
});

test("validateCorridor: too few intersections fails", () => {
  const r = validateCorridor({ ...validCfg, numIntersections: 2, spacings: [300] });
  assert.equal(r.valid, false);
});

test("validateCorridor: too many intersections fails", () => {
  const r = validateCorridor({
    numIntersections: 7,
    spacings: [100, 100, 100, 100, 100, 100],
    cruiseSpeed: 10,
    cycleLength: 60,
  });
  assert.equal(r.valid, false);
});

test("validateCorridor: wrong spacings length fails", () => {
  const r = validateCorridor({ ...validCfg, spacings: [300, 300] });
  assert.equal(r.valid, false);
});

test("validateCorridor: negative spacing fails", () => {
  const r = validateCorridor({ ...validCfg, spacings: [300, -100, 300] });
  assert.equal(r.valid, false);
});

test("validateCorridor: zero cruise speed fails", () => {
  const r = validateCorridor({ ...validCfg, cruiseSpeed: 0 });
  assert.equal(r.valid, false);
});

test("validateCorridor: zero cycle length fails", () => {
  const r = validateCorridor({ ...validCfg, cycleLength: 0 });
  assert.equal(r.valid, false);
});

test("validateCorridor: min intersections (3) is valid", () => {
  const r = validateCorridor({
    numIntersections: 3,
    spacings: [200, 200],
    cruiseSpeed: 10,
    cycleLength: 60,
  });
  assert.equal(r.valid, true);
});

test("validateCorridor: max intersections (6) is valid", () => {
  const r = validateCorridor({
    numIntersections: 6,
    spacings: [100, 100, 100, 100, 100],
    cruiseSpeed: 10,
    cycleLength: 60,
  });
  assert.equal(r.valid, true);
});

test("MIN_INTERSECTIONS is 3", () => {
  assert.equal(MIN_INTERSECTIONS, 3);
});

test("MAX_INTERSECTIONS is 6", () => {
  assert.equal(MAX_INTERSECTIONS, 6);
});

// ---------------------------------------------------------------------------
// cumulativeDistances tests
// ---------------------------------------------------------------------------

test("cumulativeDistances: starts at 0", () => {
  const d = cumulativeDistances([300, 300, 300]);
  assert.equal(d[0], 0);
});

test("cumulativeDistances: correct cumulative sum", () => {
  const d = cumulativeDistances([300, 250, 180]);
  assert.deepEqual(d, [0, 300, 550, 730]);
});

test("cumulativeDistances: single spacing", () => {
  const d = cumulativeDistances([500]);
  assert.deepEqual(d, [0, 500]);
});

test("cumulativeDistances: length is spacings + 1", () => {
  const d = cumulativeDistances([100, 200, 300, 400]);
  assert.equal(d.length, 5);
});

// ---------------------------------------------------------------------------
// idealOffset tests (phi_k = (d_k / v) mod C)
// ---------------------------------------------------------------------------

test("idealOffset: zero distance gives zero offset", () => {
  assert.equal(idealOffset(0, 10, 60), 0);
});

test("idealOffset: basic calculation", () => {
  // d=300, v=10, C=60 -> t=30, offset=30
  assert.equal(idealOffset(300, 10, 60), 30);
});

test("idealOffset: wraps around cycle", () => {
  // d=700, v=10, C=60 -> t=70, 70 mod 60 = 10
  assert.equal(idealOffset(700, 10, 60), 10);
});

test("idealOffset: result always in [0, C)", () => {
  for (let d = 0; d < 2000; d += 37) {
    const o = idealOffset(d, 13.41, 80);
    assert.ok(o >= 0 && o < 80, `offset ${o} out of range for d=${d}`);
  }
});

test("idealOffset: periodicity - offset(d + v*C) == offset(d)", () => {
  const v = 10, C = 60, d = 123;
  const o1 = idealOffset(d, v, C);
  const o2 = idealOffset(d + v * C, v, C);
  assert.ok(Math.abs(o1 - o2) < 0.001);
});

test("idealOffset: double cycle periodicity", () => {
  const v = 13.41, C = 80, d = 456;
  const o1 = idealOffset(d, v, C);
  const o2 = idealOffset(d + 2 * v * C, v, C);
  assert.ok(Math.abs(o1 - o2) < 0.001);
});

// ---------------------------------------------------------------------------
// corridorOffsets tests
// ---------------------------------------------------------------------------

test("corridorOffsets: returns array of correct length", () => {
  const offsets = corridorOffsets(validCfg);
  assert.equal(offsets.length, validCfg.numIntersections);
});

test("corridorOffsets: first offset is always 0", () => {
  const offsets = corridorOffsets(validCfg);
  assert.equal(offsets[0], 0);
});

test("corridorOffsets: matches idealOffset per intersection", () => {
  const offsets = corridorOffsets(validCfg);
  const dists = cumulativeDistances(validCfg.spacings);
  for (let i = 0; i < offsets.length; i++) {
    const expected = idealOffset(dists[i], validCfg.cruiseSpeed, validCfg.cycleLength);
    assert.ok(Math.abs(offsets[i] - expected) < 0.01);
  }
});

// ---------------------------------------------------------------------------
// travelTime tests
// ---------------------------------------------------------------------------

test("travelTime: basic calculation", () => {
  assert.equal(travelTime(300, 10), 30);
});

test("travelTime: zero distance", () => {
  assert.equal(travelTime(0, 10), 0);
});

// ---------------------------------------------------------------------------
// progressionBandwidth tests
// ---------------------------------------------------------------------------

test("progressionBandwidth: ideal offsets give good bandwidth", () => {
  const offsets = corridorOffsets(validCfg);
  const { bandwidth, efficiency } = progressionBandwidth(validCfg, offsets, validGreens);
  assert.ok(bandwidth > 0);
  assert.ok(efficiency > 0);
});

test("progressionBandwidth: zero offsets (simultaneous) gives lower bandwidth than ideal", () => {
  const ideal = corridorOffsets(validCfg);
  const zero = [0, 0, 0, 0];
  const bwIdeal = progressionBandwidth(validCfg, ideal, validGreens).bandwidth;
  const bwZero = progressionBandwidth(validCfg, zero, validGreens).bandwidth;
  assert.ok(bwIdeal >= bwZero);
});

test("progressionBandwidth: bandwidth never exceeds min green", () => {
  const offsets = corridorOffsets(validCfg);
  const { bandwidth } = progressionBandwidth(validCfg, offsets, validGreens);
  assert.ok(bandwidth <= Math.min(...validGreens));
});

test("progressionBandwidth: bandwidth non-negative", () => {
  const { bandwidth } = progressionBandwidth(validCfg, [0, 0, 0, 0], validGreens);
  assert.ok(bandwidth >= 0);
});

test("progressionBandwidth: efficiency in [0, 1]", () => {
  const offsets = corridorOffsets(validCfg);
  const { efficiency } = progressionBandwidth(validCfg, offsets, validGreens);
  assert.ok(efficiency >= 0 && efficiency <= 1);
});

test("progressionBandwidth: deterministic", () => {
  const offsets = corridorOffsets(validCfg);
  const r1 = progressionBandwidth(validCfg, offsets, validGreens);
  const r2 = progressionBandwidth(validCfg, offsets, validGreens);
  assert.deepEqual(r1, r2);
});

// ---------------------------------------------------------------------------
// optimizeOffsets tests
// ---------------------------------------------------------------------------

test("optimizeOffsets: returns valid offsets", () => {
  const result = optimizeOffsets(validCfg, validGreens);
  assert.equal(result.offsets.length, validCfg.numIntersections);
  for (const o of result.offsets) {
    assert.ok(o >= 0 && o < validCfg.cycleLength);
  }
});

test("optimizeOffsets: first offset is 0 (reference)", () => {
  const result = optimizeOffsets(validCfg, validGreens);
  assert.equal(result.offsets[0], 0);
});

test("optimizeOffsets: optimized bandwidth >= simultaneous bandwidth", () => {
  const result = optimizeOffsets(validCfg, validGreens);
  const simultaneous = progressionBandwidth(validCfg, [0, 0, 0, 0], validGreens).bandwidth;
  assert.ok(result.bandwidth >= simultaneous);
});

test("optimizeOffsets: deterministic", () => {
  const r1 = optimizeOffsets(validCfg, validGreens);
  const r2 = optimizeOffsets(validCfg, validGreens);
  assert.deepEqual(r1, r2);
});

test("optimizeOffsets: throws on invalid corridor", () => {
  assert.throws(() =>
    optimizeOffsets({ ...validCfg, numIntersections: 2, spacings: [300] }, [40, 40])
  );
});

test("optimizeOffsets: works for 3 intersections", () => {
  const cfg = { numIntersections: 3, spacings: [200, 250], cruiseSpeed: 11, cycleLength: 70 };
  const result = optimizeOffsets(cfg, [35, 35, 35]);
  assert.equal(result.offsets.length, 3);
  assert.ok(result.bandwidth >= 0);
});

test("optimizeOffsets: works for 5 intersections (coordinate descent)", () => {
  const cfg = {
    numIntersections: 5,
    spacings: [150, 180, 160, 200],
    cruiseSpeed: 9,
    cycleLength: 100,
  };
  const result = optimizeOffsets(cfg, [45, 45, 45, 45, 45]);
  assert.equal(result.offsets.length, 5);
  assert.ok(result.bandwidth >= 0);
});

test("optimizeOffsets: works for 6 intersections (coordinate descent)", () => {
  const cfg = {
    numIntersections: 6,
    spacings: [120, 140, 160, 180, 200],
    cruiseSpeed: 10,
    cycleLength: 90,
  };
  const result = optimizeOffsets(cfg, [40, 40, 40, 40, 40, 40]);
  assert.equal(result.offsets.length, 6);
  assert.ok(result.bandwidth >= 0);
});

test("optimizeOffsets: bandwidth is non-negative", () => {
  const result = optimizeOffsets(validCfg, validGreens);
  assert.ok(result.bandwidth >= 0);
});

test("optimizeOffsets: efficiency in [0, 1]", () => {
  const result = optimizeOffsets(validCfg, validGreens);
  assert.ok(result.efficiency >= 0 && result.efficiency <= 1);
});

// ---------------------------------------------------------------------------
// generateTrajectory tests
// ---------------------------------------------------------------------------

test("generateTrajectory: returns points array", () => {
  const offsets = corridorOffsets(validCfg);
  const traj = generateTrajectory(validCfg, offsets, validGreens, 0);
  assert.ok(Array.isArray(traj.points));
  assert.ok(traj.points.length > 0);
});

test("generateTrajectory: first point at entry", () => {
  const offsets = corridorOffsets(validCfg);
  const traj = generateTrajectory(validCfg, offsets, validGreens, 5);
  assert.equal(traj.points[0].t, 5);
  assert.equal(traj.points[0].x, 0);
});

test("generateTrajectory: x is non-decreasing", () => {
  const offsets = corridorOffsets(validCfg);
  const traj = generateTrajectory(validCfg, offsets, validGreens, 0);
  for (let i = 1; i < traj.points.length; i++) {
    assert.ok(traj.points[i].x >= traj.points[i - 1].x);
  }
});

test("generateTrajectory: t is non-decreasing", () => {
  const offsets = corridorOffsets(validCfg);
  const traj = generateTrajectory(validCfg, offsets, validGreens, 0);
  for (let i = 1; i < traj.points.length; i++) {
    assert.ok(traj.points[i].t >= traj.points[i - 1].t);
  }
});

test("generateTrajectory: stops counted correctly", () => {
  const offsets = corridorOffsets(validCfg);
  const traj = generateTrajectory(validCfg, offsets, validGreens, 0);
  assert.ok(traj.stops >= 0);
  assert.ok(Number.isInteger(traj.stops));
});

test("generateTrajectory: totalDelay non-negative", () => {
  const offsets = corridorOffsets(validCfg);
  const traj = generateTrajectory(validCfg, offsets, validGreens, 0);
  assert.ok(traj.totalDelay >= 0);
});

test("generateTrajectory: deterministic", () => {
  const offsets = corridorOffsets(validCfg);
  const t1 = generateTrajectory(validCfg, offsets, validGreens, 3);
  const t2 = generateTrajectory(validCfg, offsets, validGreens, 3);
  assert.deepEqual(t1, t2);
});

test("generateTrajectory: simultaneous signals cause more stops than optimized", () => {
  // Use a corridor where simultaneous is clearly bad
  const cfg = {
    numIntersections: 4,
    spacings: [400, 400, 400],
    cruiseSpeed: 12,
    cycleLength: 80,
  };
  const greens = [30, 30, 30, 30];
  const simultaneous = [0, 0, 0, 0];
  const optimized = optimizeOffsets(cfg, greens).offsets;

  let simStops = 0, optStops = 0;
  for (let t0 = 0; t0 < 80; t0 += 10) {
    simStops += generateTrajectory(cfg, simultaneous, greens, t0).stops;
    optStops += generateTrajectory(cfg, optimized, greens, t0).stops;
  }
  assert.ok(optStops <= simStops, `optimized stops ${optStops} should be <= simultaneous ${simStops}`);
});

// ---------------------------------------------------------------------------
// generatePlatoon tests
// ---------------------------------------------------------------------------

test("generatePlatoon: returns requested number of trajectories", () => {
  const offsets = corridorOffsets(validCfg);
  const platoon = generatePlatoon(validCfg, offsets, validGreens, 5, 5);
  assert.equal(platoon.length, 5);
});

test("generatePlatoon: each trajectory has points", () => {
  const offsets = corridorOffsets(validCfg);
  const platoon = generatePlatoon(validCfg, offsets, validGreens, 3, 5);
  for (const traj of platoon) {
    assert.ok(traj.points.length > 0);
  }
});

// ---------------------------------------------------------------------------
// analyzeGreenWave tests
// ---------------------------------------------------------------------------

test("analyzeGreenWave: returns complete analysis", () => {
  const result = analyzeGreenWave(validCfg, validGreens);
  assert.ok("corridor" in result);
  assert.ok("before" in result);
  assert.ok("ideal" in result);
  assert.ok("optimized" in result);
  assert.ok("improvement" in result);
});

test("analyzeGreenWave: corridor info correct", () => {
  const result = analyzeGreenWave(validCfg, validGreens);
  assert.equal(result.corridor.numIntersections, 4);
  assert.equal(result.corridor.totalLength, 900);
  assert.equal(result.corridor.cycleLength, 80);
});

test("analyzeGreenWave: optimized bandwidth >= before bandwidth", () => {
  const result = analyzeGreenWave(validCfg, validGreens);
  assert.ok(result.optimized.bandwidth >= result.before.bandwidth);
});

test("analyzeGreenWave: deterministic", () => {
  const r1 = analyzeGreenWave(validCfg, validGreens);
  const r2 = analyzeGreenWave(validCfg, validGreens);
  assert.deepEqual(r1, r2);
});

test("analyzeGreenWave: throws on invalid config", () => {
  assert.throws(() =>
    analyzeGreenWave({ ...validCfg, numIntersections: 10, spacings: [] }, validGreens)
  );
});

test("analyzeGreenWave: improvement fields present", () => {
  const result = analyzeGreenWave(validCfg, validGreens);
  assert.ok("bandwidthGain" in result.improvement);
  assert.ok("stopsReduction" in result.improvement);
  assert.ok("delayReduction" in result.improvement);
});

test("analyzeGreenWave: before offsets are all zero", () => {
  const result = analyzeGreenWave(validCfg, validGreens);
  assert.deepEqual(result.before.offsets, [0, 0, 0, 0]);
});
