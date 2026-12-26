import { test } from "node:test";
import assert from "node:assert/strict";
import {
  websterCycle,
  allocateGreens,
  degreeOfSaturation,
  uniformDelay,
  overflowDelay,
  totalDelay,
  levelOfService,
  queue95,
  queueSpillbackMeters,
  analyzeApproach,
  intersectionTimingPlan,
  CYCLE_MIN,
  CYCLE_MAX,
  LOS_THRESHOLDS,
} from "../src/engine/webster.js";

// ---------------------------------------------------------------------------
// websterCycle tests
// ---------------------------------------------------------------------------

test("websterCycle: basic formula C = (1.5L + 5) / (1 - Y)", () => {
  // L = 4*2 = 8, Y = 0.5 -> C = (12+5)/0.5 = 34 -> clamped to 40
  const r = websterCycle(4, 2, 0.5);
  assert.equal(r.L, 8);
  assert.equal(r.cycleOpt, 34);
  assert.equal(r.cycleClamped, CYCLE_MIN);
});

test("websterCycle: mid-range cycle not clamped", () => {
  // L = 12, Y = 0.7 -> C = (18+5)/0.3 = 76.67
  const r = websterCycle(4, 3, 0.7);
  assert.ok(Math.abs(r.cycleOpt - 76.667) < 0.01);
  assert.ok(Math.abs(r.cycleClamped - 76.667) < 0.01);
});

test("websterCycle: high Y clamps to CYCLE_MAX", () => {
  // L = 8, Y = 0.95 -> C = 17/0.05 = 340 -> clamped to 150
  const r = websterCycle(4, 2, 0.95);
  assert.equal(r.cycleClamped, CYCLE_MAX);
  assert.ok(r.cycleOpt > CYCLE_MAX);
});

test("websterCycle: Y >= 1 is oversaturated", () => {
  const r = websterCycle(4, 2, 1.0);
  assert.equal(r.oversaturated, true);
  assert.equal(r.cycleClamped, CYCLE_MAX);
  assert.equal(r.cycleOpt, Infinity);
});

test("websterCycle: Y > 1 is oversaturated", () => {
  const r = websterCycle(4, 2, 1.2);
  assert.equal(r.oversaturated, true);
});

test("websterCycle: Y = 0 returns CYCLE_MIN", () => {
  const r = websterCycle(4, 2, 0);
  assert.equal(r.cycleClamped, CYCLE_MIN);
  assert.equal(r.oversaturated, false);
});

test("websterCycle: very low Y clamps to min", () => {
  // L=8, Y=0.1 -> C = 17/0.9 = 18.9 -> clamped to 40
  const r = websterCycle(4, 2, 0.1);
  assert.equal(r.cycleClamped, CYCLE_MIN);
});

test("websterCycle: L computed correctly from phases", () => {
  const r = websterCycle(3, 4, 0.5);
  assert.equal(r.L, 12);
});

test("websterCycle: result has all expected fields", () => {
  const r = websterCycle(4, 2, 0.6);
  assert.ok("cycleOpt" in r);
  assert.ok("cycleClamped" in r);
  assert.ok("Y" in r);
  assert.ok("L" in r);
  assert.ok("oversaturated" in r);
});

test("websterCycle: boundary Y just below 1", () => {
  const r = websterCycle(4, 2, 0.999);
  assert.equal(r.oversaturated, false);
  assert.equal(r.cycleClamped, CYCLE_MAX);
});

// ---------------------------------------------------------------------------
// allocateGreens tests
// ---------------------------------------------------------------------------

test("allocateGreens: proportional to flow ratios", () => {
  const { greens, effectiveGreen } = allocateGreens(100, 20, [0.3, 0.1]);
  assert.equal(effectiveGreen, 80);
  // y1/Y = 0.75, y2/Y = 0.25
  assert.ok(Math.abs(greens[0] - 60) < 0.001);
  assert.ok(Math.abs(greens[1] - 20) < 0.001);
});

test("allocateGreens: greens sum to effective green", () => {
  const { greens, effectiveGreen } = allocateGreens(90, 12, [0.2, 0.3, 0.1]);
  const sum = greens.reduce((a, b) => a + b, 0);
  assert.ok(Math.abs(sum - effectiveGreen) < 0.001);
});

test("allocateGreens: equal ratios give equal greens", () => {
  const { greens } = allocateGreens(80, 16, [0.25, 0.25]);
  assert.ok(Math.abs(greens[0] - greens[1]) < 0.001);
  assert.ok(Math.abs(greens[0] - 32) < 0.001);
});

test("allocateGreens: zero ratios gives equal split", () => {
  const { greens, effectiveGreen } = allocateGreens(60, 12, [0, 0]);
  assert.ok(Math.abs(greens[0] - 24) < 0.001);
  assert.ok(Math.abs(greens[1] - 24) < 0.001);
});

test("allocateGreens: single phase gets all effective green", () => {
  const { greens } = allocateGreens(100, 10, [0.5]);
  assert.ok(Math.abs(greens[0] - 90) < 0.001);
});

test("allocateGreens: effectiveGreen is cycle minus lost time", () => {
  const { effectiveGreen } = allocateGreens(120, 16, [0.4, 0.3]);
  assert.equal(effectiveGreen, 104);
});

// ---------------------------------------------------------------------------
// degreeOfSaturation tests
// ---------------------------------------------------------------------------

test("degreeOfSaturation: X = q*C/(s*g)", () => {
  // q=900, s=1800, g=40, C=80 -> X = 900*80/(1800*40) = 1.0
  const X = degreeOfSaturation(900, 1800, 40, 80);
  assert.ok(Math.abs(X - 1.0) < 0.001);
});

test("degreeOfSaturation: undersaturated X < 1", () => {
  const X = degreeOfSaturation(450, 1800, 40, 80);
  assert.ok(Math.abs(X - 0.5) < 0.001);
});

test("degreeOfSaturation: oversaturated X > 1", () => {
  const X = degreeOfSaturation(1800, 1800, 40, 80);
  assert.ok(Math.abs(X - 2.0) < 0.001);
});

test("degreeOfSaturation: zero green gives Infinity", () => {
  assert.equal(degreeOfSaturation(900, 1800, 0, 80), Infinity);
});

test("degreeOfSaturation: zero sat flow gives Infinity", () => {
  assert.equal(degreeOfSaturation(900, 0, 40, 80), Infinity);
});

test("degreeOfSaturation: zero cycle gives Infinity", () => {
  assert.equal(degreeOfSaturation(900, 1800, 40, 0), Infinity);
});

// ---------------------------------------------------------------------------
// uniformDelay tests
// ---------------------------------------------------------------------------

test("uniformDelay: basic calculation", () => {
  // C=80, g=40, X=0.5
  // lambda=0.5, d1 = 0.5*80*(0.5)^2/(1-0.5*0.5) = 10/0.75 = 13.33
  const d1 = uniformDelay(80, 40, 0.5);
  assert.ok(Math.abs(d1 - 13.333) < 0.01);
});

test("uniformDelay: X=0 gives minimum delay", () => {
  // d1 = 0.5*C*(1-lambda)^2 / 1
  const d1 = uniformDelay(80, 40, 0);
  assert.ok(Math.abs(d1 - 10) < 0.01);
});

test("uniformDelay: X=1 (saturated)", () => {
  // denom = 1 - 1*0.5 = 0.5, d1 = 10/0.5 = 20
  const d1 = uniformDelay(80, 40, 1.0);
  assert.ok(Math.abs(d1 - 20) < 0.01);
});

test("uniformDelay: full green (g=C) gives zero delay", () => {
  const d1 = uniformDelay(80, 80, 0.5);
  assert.ok(Math.abs(d1) < 0.001);
});

test("uniformDelay: increases with X", () => {
  const d1Low = uniformDelay(80, 40, 0.3);
  const d1High = uniformDelay(80, 40, 0.9);
  assert.ok(d1High > d1Low);
});

test("uniformDelay: X > 1 is capped at X=1 for d1", () => {
  const d1At1 = uniformDelay(80, 40, 1.0);
  const d1Above = uniformDelay(80, 40, 1.5);
  assert.ok(Math.abs(d1At1 - d1Above) < 0.001);
});

// ---------------------------------------------------------------------------
// overflowDelay tests
// ---------------------------------------------------------------------------

test("overflowDelay: X < 1 gives small positive delay", () => {
  const d2 = overflowDelay(0.5, 900);
  assert.ok(d2 >= 0);
  assert.ok(d2 < 5);
});

test("overflowDelay: X = 1 gives moderate delay", () => {
  const d2 = overflowDelay(1.0, 900);
  assert.ok(d2 > 0);
});

test("overflowDelay: X > 1 gives large delay", () => {
  const d2 = overflowDelay(1.5, 900);
  assert.ok(d2 > 50);
});

test("overflowDelay: zero capacity with positive demand gives Infinity", () => {
  assert.equal(overflowDelay(1.0, 0), Infinity);
});

test("overflowDelay: zero capacity with zero demand gives zero", () => {
  assert.equal(overflowDelay(0, 0), 0);
});

test("overflowDelay: increases with X", () => {
  const d2a = overflowDelay(0.8, 900);
  const d2b = overflowDelay(1.2, 900);
  assert.ok(d2b > d2a);
});

test("overflowDelay: higher capacity reduces delay", () => {
  const d2Low = overflowDelay(1.1, 500);
  const d2High = overflowDelay(1.1, 1500);
  assert.ok(d2Low > d2High);
});

// ---------------------------------------------------------------------------
// totalDelay tests
// ---------------------------------------------------------------------------

test("totalDelay: sum of d1 and d2", () => {
  const C = 80, g = 40, X = 0.8, cap = 900;
  const d1 = uniformDelay(C, g, X);
  const d2 = overflowDelay(X, cap);
  const total = totalDelay(C, g, X, cap);
  assert.ok(Math.abs(total - (d1 + d2)) < 0.001);
});

test("totalDelay: always positive for reasonable inputs", () => {
  const d = totalDelay(80, 40, 0.5, 900);
  assert.ok(d > 0);
});

// ---------------------------------------------------------------------------
// levelOfService tests (LOS A-F boundaries)
// ---------------------------------------------------------------------------

test("LOS: delay 5s is A", () => {
  assert.equal(levelOfService(5), "A");
});

test("LOS: delay exactly 10s is A (boundary)", () => {
  assert.equal(levelOfService(10), "A");
});

test("LOS: delay 10.1s is B", () => {
  assert.equal(levelOfService(10.1), "B");
});

test("LOS: delay exactly 20s is B (boundary)", () => {
  assert.equal(levelOfService(20), "B");
});

test("LOS: delay 20.1s is C", () => {
  assert.equal(levelOfService(20.1), "C");
});

test("LOS: delay exactly 35s is C (boundary)", () => {
  assert.equal(levelOfService(35), "C");
});

test("LOS: delay 35.1s is D", () => {
  assert.equal(levelOfService(35.1), "D");
});

test("LOS: delay exactly 55s is D (boundary)", () => {
  assert.equal(levelOfService(55), "D");
});

test("LOS: delay 55.1s is E", () => {
  assert.equal(levelOfService(55.1), "E");
});

test("LOS: delay exactly 80s is E (boundary)", () => {
  assert.equal(levelOfService(80), "E");
});

test("LOS: delay 80.1s is F", () => {
  assert.equal(levelOfService(80.1), "F");
});

test("LOS: delay 200s is F", () => {
  assert.equal(levelOfService(200), "F");
});

test("LOS: delay 0 is A", () => {
  assert.equal(levelOfService(0), "A");
});

test("LOS: all six grades reachable", () => {
  const grades = new Set([
    levelOfService(5),
    levelOfService(15),
    levelOfService(30),
    levelOfService(45),
    levelOfService(70),
    levelOfService(100),
  ]);
  assert.equal(grades.size, 6);
});

test("LOS_THRESHOLDS has 6 entries A through F", () => {
  assert.equal(LOS_THRESHOLDS.length, 6);
  assert.equal(LOS_THRESHOLDS[0].los, "A");
  assert.equal(LOS_THRESHOLDS[5].los, "F");
});

// ---------------------------------------------------------------------------
// queue95 tests
// ---------------------------------------------------------------------------

test("queue95: positive for normal conditions", () => {
  const q = queue95(900, 1800, 40, 80);
  assert.ok(q > 0);
});

test("queue95: increases with flow", () => {
  const q1 = queue95(450, 1800, 40, 80);
  const q2 = queue95(900, 1800, 40, 80);
  assert.ok(q2 > q1);
});

test("queue95: increases with red ratio", () => {
  const q1 = queue95(900, 1800, 60, 80); // more green
  const q2 = queue95(900, 1800, 20, 80); // less green
  assert.ok(q2 > q1);
});

test("queue95: oversaturated (X >= 1.0) returns Infinity", () => {
  // q=2000, s=1800, g=40, C=80 -> X = 2000*80/(1800*40) = 2.22 > 1
  const q = queue95(2000, 1800, 40, 80);
  assert.equal(q, Infinity);
});

test("queue95: X just below 1.0 returns finite value", () => {
  // q=890, s=1800, g=40, C=80 -> X = 890*80/(1800*40) = 0.989 < 1
  const q = queue95(890, 1800, 40, 80);
  assert.ok(Number.isFinite(q));
  assert.ok(q > 0);
});

test("queue95: zero flow gives zero queue", () => {
  const q = queue95(0, 1800, 40, 80);
  assert.equal(q, 0);
});

test("queue95: lower saturation flow s gives longer queue (q,g,C fixed)", () => {
  // Hold q=450, g=30, C=60 fixed. Vary s.
  // Lower s means slower discharge during green, so queue must be longer.
  const qLow = queue95(450, 1200, 30, 60);   // s=1200, X=0.750
  const qMid = queue95(450, 1800, 30, 60);   // s=1800, X=0.500
  const qHigh = queue95(450, 3600, 30, 60);  // s=3600, X=0.250
  assert.ok(qLow > qMid, `s=1200 Q95=${qLow} should be > s=1800 Q95=${qMid}`);
  assert.ok(qMid > qHigh, `s=1800 Q95=${qMid} should be > s=3600 Q95=${qHigh}`);
});

test("queue95: higher saturation flow s gives shorter queue (q,g,C fixed)", () => {
  // Monotonicity: strictly decreasing in s across a wide range.
  const q900 = queue95(450, 900, 30, 60);
  const q1800 = queue95(450, 1800, 30, 60);
  const q3600 = queue95(450, 3600, 30, 60);
  const q7200 = queue95(450, 7200, 30, 60);
  assert.ok(q900 > q1800);
  assert.ok(q1800 > q3600);
  assert.ok(q3600 > q7200);
});

test("queue95: identical q,g,C with different s gives different results (regression)", () => {
  // The v4 bug: q=450, s=1800 and s=3600 both gave 6.94 (identical).
  // After the fix, they must differ.
  const a = queue95(450, 1800, 30, 60);
  const b = queue95(450, 3600, 30, 60);
  assert.notEqual(a, b, "different s must produce different queue95");
  assert.ok(a > b, "lower s must produce longer queue");
});

test("queue95: overflow term activates at X >= 0.85", () => {
  // q=800, s=1800, C=80. Vary g to cross X=0.85 threshold.
  // g=42 -> X=0.847 (below threshold, no overflow)
  // g=40 -> X=0.889 (above threshold, overflow active)
  const belowThreshold = queue95(800, 1800, 42, 80);  // X=0.847
  const aboveThreshold = queue95(800, 1800, 40, 80);  // X=0.889
  // Above threshold should be significantly larger due to overflow term
  assert.ok(
    aboveThreshold > belowThreshold * 1.2,
    `X=0.889 Q95=${aboveThreshold} should be >20% larger than X=0.847 Q95=${belowThreshold}`
  );
});

test("queue95: discharge factor 1/(1-q/s) matches docstring formula", () => {
  // Verify exact formula: uniformQueue = arrivalsPerCycle * redRatio / (1 - q/s)
  // q=900, s=3600, g=30, C=60
  // arrivalsPerCycle = 900*60/3600 = 15
  // redRatio = 1 - 30/60 = 0.5
  // flowRatio = 900/3600 = 0.25
  // dischargeFactor = 1/(1-0.25) = 1.3333
  // uniformQueue = 15 * 0.5 * 1.3333 = 10.0
  // X = 900*60/(3600*30) = 0.5 < 0.85, no overflow
  // Q95 = 10.0 + 1.645*sqrt(10.0) = 10.0 + 5.202 = 15.202
  const result = queue95(900, 3600, 30, 60);
  const expected = 10.0 + 1.645 * Math.sqrt(10.0);
  assert.ok(
    Math.abs(result - expected) < 0.01,
    `Q95=${result} should equal ${expected}`
  );
});

// ---------------------------------------------------------------------------
// queueSpillbackMeters tests
// ---------------------------------------------------------------------------

test("queueSpillbackMeters: default 7.5 m/veh", () => {
  assert.equal(queueSpillbackMeters(10), 75);
});

test("queueSpillbackMeters: custom spacing", () => {
  assert.equal(queueSpillbackMeters(10, 6), 60);
});

test("queueSpillbackMeters: zero queue", () => {
  assert.equal(queueSpillbackMeters(0), 0);
});

// ---------------------------------------------------------------------------
// analyzeApproach tests
// ---------------------------------------------------------------------------

test("analyzeApproach: returns all expected fields", () => {
  const r = analyzeApproach({ q: 900, s: 1800, g: 40, C: 80 });
  for (const field of ["q", "s", "g", "C", "capacity", "X", "d1", "d2", "delay", "los", "queue95", "spillbackM"]) {
    assert.ok(field in r, `missing field ${field}`);
  }
});

test("analyzeApproach: capacity = s*g/C", () => {
  const r = analyzeApproach({ q: 900, s: 1800, g: 40, C: 80 });
  assert.equal(r.capacity, 900);
});

test("analyzeApproach: undersaturated gives good LOS", () => {
  const r = analyzeApproach({ q: 400, s: 1800, g: 50, C: 80 });
  assert.ok(["A", "B", "C"].includes(r.los));
});

test("analyzeApproach: oversaturated gives poor LOS", () => {
  const r = analyzeApproach({ q: 1700, s: 1800, g: 30, C: 100 });
  assert.ok(["E", "F"].includes(r.los));
});

test("analyzeApproach: delay is d1 + d2", () => {
  const r = analyzeApproach({ q: 900, s: 1800, g: 40, C: 80 });
  assert.ok(Math.abs(r.delay - (r.d1 + r.d2)) < 0.02);
});

test("analyzeApproach: deterministic (same input, same output)", () => {
  const r1 = analyzeApproach({ q: 900, s: 1800, g: 40, C: 80 });
  const r2 = analyzeApproach({ q: 900, s: 1800, g: 40, C: 80 });
  assert.deepEqual(r1, r2);
});

test("analyzeApproach: zero capacity (g=0) with q>0 gives Infinity delay and LOS F", () => {
  const r = analyzeApproach({ q: 900, s: 1800, g: 0, C: 80 });
  assert.equal(r.delay, Infinity);
  assert.equal(r.d2, Infinity);
  assert.equal(r.los, "F");
  assert.equal(r.queue95, Infinity);
  assert.equal(r.spillbackM, Infinity);
  assert.equal(r.oversaturated, true);
  assert.equal(r.capacity, 0);
});

test("analyzeApproach: zero capacity with q=0 gives finite delay", () => {
  const r = analyzeApproach({ q: 0, s: 1800, g: 0, C: 80 });
  assert.notEqual(r.delay, Infinity);
  assert.equal(r.los, "A");
});

test("analyzeApproach: oversaturated (X >= 1.0) has oversaturated flag", () => {
  const r = analyzeApproach({ q: 2000, s: 1800, g: 40, C: 80 });
  assert.equal(r.oversaturated, true);
  assert.equal(r.queue95, Infinity);
});

// ---------------------------------------------------------------------------
// intersectionTimingPlan tests
// ---------------------------------------------------------------------------

test("intersectionTimingPlan: returns complete plan", () => {
  const plan = intersectionTimingPlan({
    lostTimePerPhase: 4,
    phases: [
      { name: "A", q: 800, s: 1800 },
      { name: "B", q: 600, s: 1800 },
    ],
  });
  assert.ok("cycleLength" in plan);
  assert.ok("phases" in plan);
  assert.ok("intersectionDelay" in plan);
  assert.ok("intersectionLos" in plan);
  assert.equal(plan.phases.length, 2);
});

test("intersectionTimingPlan: cycle within bounds", () => {
  const plan = intersectionTimingPlan({
    lostTimePerPhase: 4,
    phases: [
      { name: "A", q: 800, s: 1800 },
      { name: "B", q: 600, s: 1800 },
    ],
  });
  assert.ok(plan.cycleLength >= CYCLE_MIN);
  assert.ok(plan.cycleLength <= CYCLE_MAX);
});

test("intersectionTimingPlan: greens sum to effective green", () => {
  const plan = intersectionTimingPlan({
    lostTimePerPhase: 4,
    phases: [
      { name: "A", q: 800, s: 1800 },
      { name: "B", q: 600, s: 1800 },
      { name: "C", q: 400, s: 1700 },
    ],
  });
  const greenSum = plan.phases.reduce((a, p) => a + p.g, 0);
  assert.ok(Math.abs(greenSum - plan.effectiveGreen) < 0.5);
});

test("intersectionTimingPlan: oversaturated flagged", () => {
  const plan = intersectionTimingPlan({
    lostTimePerPhase: 4,
    phases: [
      { name: "A", q: 1700, s: 1800 },
      { name: "B", q: 1600, s: 1800 },
    ],
  });
  // Y = 1700/1800 + 1600/1800 = 1.83 > 1
  assert.equal(plan.oversaturated, true);
});

test("intersectionTimingPlan: deterministic", () => {
  const input = {
    lostTimePerPhase: 4,
    phases: [
      { name: "A", q: 800, s: 1800 },
      { name: "B", q: 600, s: 1800 },
    ],
  };
  const p1 = intersectionTimingPlan(input);
  const p2 = intersectionTimingPlan(input);
  assert.deepEqual(p1, p2);
});

test("intersectionTimingPlan: higher flow phase gets more green", () => {
  const plan = intersectionTimingPlan({
    lostTimePerPhase: 4,
    phases: [
      { name: "Heavy", q: 1200, s: 1800 },
      { name: "Light", q: 300, s: 1800 },
    ],
  });
  assert.ok(plan.phases[0].g > plan.phases[1].g);
});

test("intersectionTimingPlan: intersection LOS is valid grade", () => {
  const plan = intersectionTimingPlan({
    lostTimePerPhase: 4,
    phases: [
      { name: "A", q: 800, s: 1800 },
      { name: "B", q: 600, s: 1800 },
    ],
  });
  assert.ok(["A", "B", "C", "D", "E", "F"].includes(plan.intersectionLos));
});

test("intersectionTimingPlan: Y is sum of flow ratios", () => {
  const plan = intersectionTimingPlan({
    lostTimePerPhase: 4,
    phases: [
      { name: "A", q: 900, s: 1800 },
      { name: "B", q: 450, s: 1800 },
    ],
  });
  // Y = 0.5 + 0.25 = 0.75
  assert.ok(Math.abs(plan.Y - 0.75) < 0.001);
});
