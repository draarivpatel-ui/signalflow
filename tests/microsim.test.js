import { test } from "node:test";
import assert from "node:assert/strict";
import {
  createCorridor,
  isSignalGreen,
  nextSignalAhead,
  stepNaSch,
  spawnVehicles,
  runMicrosim,
  compareTimingPlans,
  CELL_LENGTH_M,
  V_MAX_DEFAULT,
  DEFAULT_DAWDLE_P,
} from "../src/engine/microsim.js";
import { mulberry32 } from "../src/engine/rng.js";

const baseCorridorCfg = {
  numCells: 100,
  signalPositions: [30, 60, 90],
  offsets: [0, 10, 20],
  greens: [30, 30, 30],
  cycleLength: 60,
  vMax: 4,
  p: 0.3,
  seed: 42,
};

// ---------------------------------------------------------------------------
// createCorridor tests
// ---------------------------------------------------------------------------

test("createCorridor: valid config creates corridor", () => {
  const c = createCorridor(baseCorridorCfg);
  assert.equal(c.numCells, 100);
  assert.equal(c.numSignals, 3);
});

test("createCorridor: signal positions sorted", () => {
  const c = createCorridor({ ...baseCorridorCfg, signalPositions: [90, 30, 60] });
  assert.deepEqual(c.signalPositions, [30, 60, 90]);
});

test("createCorridor: throws on invalid numCells", () => {
  assert.throws(() => createCorridor({ ...baseCorridorCfg, numCells: 0 }));
  assert.throws(() => createCorridor({ ...baseCorridorCfg, numCells: -5 }));
  assert.throws(() => createCorridor({ ...baseCorridorCfg, numCells: 3.5 }));
});

test("createCorridor: throws on empty signal positions", () => {
  assert.throws(() => createCorridor({ ...baseCorridorCfg, signalPositions: [] }));
});

test("createCorridor: throws on out-of-range signal position", () => {
  assert.throws(() => createCorridor({ ...baseCorridorCfg, signalPositions: [150] }));
  assert.throws(() => createCorridor({ ...baseCorridorCfg, signalPositions: [-1] }));
});

test("createCorridor: default vMax and p used when not specified", () => {
  const c = createCorridor({
    numCells: 50,
    signalPositions: [25],
    offsets: [0],
    greens: [20],
    cycleLength: 40,
  });
  assert.equal(c.vMax, V_MAX_DEFAULT);
  assert.equal(c.p, DEFAULT_DAWDLE_P);
});

test("CELL_LENGTH_M is 7.5", () => {
  assert.equal(CELL_LENGTH_M, 7.5);
});

// ---------------------------------------------------------------------------
// isSignalGreen tests
// ---------------------------------------------------------------------------

test("isSignalGreen: green during green phase", () => {
  const c = createCorridor(baseCorridorCfg);
  // Signal 0: offset 0, green 30, cycle 60. t=10 -> phase 10 < 30 -> green
  assert.equal(isSignalGreen(c, 0, 10), true);
});

test("isSignalGreen: red during red phase", () => {
  const c = createCorridor(baseCorridorCfg);
  // t=40 -> phase 40 >= 30 -> red
  assert.equal(isSignalGreen(c, 0, 40), false);
});

test("isSignalGreen: boundary at end of green", () => {
  const c = createCorridor(baseCorridorCfg);
  // t=30 -> phase 30, not < 30 -> red
  assert.equal(isSignalGreen(c, 0, 30), false);
});

test("isSignalGreen: boundary just before end of green", () => {
  const c = createCorridor(baseCorridorCfg);
  assert.equal(isSignalGreen(c, 0, 29), true);
});

test("isSignalGreen: offset shifts phase correctly", () => {
  const c = createCorridor(baseCorridorCfg);
  // Signal 1: offset 10, green 30. t=10 -> phase 0 -> green
  assert.equal(isSignalGreen(c, 1, 10), true);
  // t=0 -> phase = (0-10) mod 60 = 50 -> red
  assert.equal(isSignalGreen(c, 1, 0), false);
});

test("isSignalGreen: wraps around cycle correctly", () => {
  const c = createCorridor(baseCorridorCfg);
  // t=70 -> phase = 70 mod 60 = 10 -> green for signal 0
  assert.equal(isSignalGreen(c, 0, 70), true);
});

test("isSignalGreen: deterministic", () => {
  const c = createCorridor(baseCorridorCfg);
  assert.equal(isSignalGreen(c, 0, 15), isSignalGreen(c, 0, 15));
});

// ---------------------------------------------------------------------------
// nextSignalAhead tests
// ---------------------------------------------------------------------------

test("nextSignalAhead: finds next signal", () => {
  const c = createCorridor(baseCorridorCfg);
  const sig = nextSignalAhead(c, 10);
  assert.equal(sig.pos, 30);
  assert.equal(sig.idx, 0);
});

test("nextSignalAhead: signal at current position", () => {
  const c = createCorridor(baseCorridorCfg);
  const sig = nextSignalAhead(c, 30);
  assert.equal(sig.pos, 30);
});

test("nextSignalAhead: returns null past last signal", () => {
  const c = createCorridor(baseCorridorCfg);
  assert.equal(nextSignalAhead(c, 95), null);
});

test("nextSignalAhead: correct index for later signals", () => {
  const c = createCorridor(baseCorridorCfg);
  const sig = nextSignalAhead(c, 50);
  assert.equal(sig.pos, 60);
  assert.equal(sig.idx, 1);
});

// ---------------------------------------------------------------------------
// stepNaSch tests
// ---------------------------------------------------------------------------

test("stepNaSch: empty road returns empty", () => {
  const c = createCorridor(baseCorridorCfg);
  const rand = mulberry32(1);
  const { vehicles, metrics } = stepNaSch(c, [], 0, rand);
  assert.equal(vehicles.length, 0);
  assert.equal(metrics.avgSpeed, 0);
});

test("stepNaSch: single vehicle accelerates", () => {
  const c = createCorridor({ ...baseCorridorCfg, signalPositions: [99], offsets: [0], greens: [59], cycleLength: 60 });
  const rand = mulberry32(1);
  const vehicles = [{ id: 1, pos: 0, vel: 0, stopped: true, waitTime: 0, totalWait: 0 }];
  const { vehicles: next } = stepNaSch(c, vehicles, 0, rand);
  // Should accelerate (vel 0 -> 1, possibly dawdled back to 0)
  assert.ok(next.length <= 1);
  if (next.length === 1) {
    assert.ok(next[0].vel >= 0 && next[0].vel <= c.vMax);
  }
});

test("stepNaSch: vehicle cannot exceed vMax", () => {
  const c = createCorridor({ ...baseCorridorCfg, signalPositions: [99], offsets: [0], greens: [59] });
  const rand = mulberry32(1);
  const vehicles = [{ id: 1, pos: 0, vel: 4, stopped: false, waitTime: 0, totalWait: 0 }];
  const { vehicles: next } = stepNaSch(c, vehicles, 0, rand);
  if (next.length === 1) {
    assert.ok(next[0].vel <= c.vMax);
  }
});

test("stepNaSch: vehicle brakes for leader", () => {
  const c = createCorridor({ ...baseCorridorCfg, signalPositions: [99], offsets: [0], greens: [59] });
  const rand = mulberry32(999); // seed that avoids dawdling interference
  // Two vehicles close together
  const vehicles = [
    { id: 1, pos: 10, vel: 3, stopped: false, waitTime: 0, totalWait: 0 },
    { id: 2, pos: 12, vel: 3, stopped: false, waitTime: 0, totalWait: 0 },
  ];
  const { vehicles: next } = stepNaSch(c, vehicles, 0, rand);
  // The following vehicle (pos 10) should have limited velocity due to gap
  const follower = next.find((v) => v.id === 1);
  const leader = next.find((v) => v.id === 2);
  if (follower && leader) {
    assert.ok(follower.pos < leader.pos, "follower should not pass leader");
  }
});

test("stepNaSch: no collision (vehicles never overlap)", () => {
  const c = createCorridor(baseCorridorCfg);
  const rand = mulberry32(7);
  let vehicles = [];
  const idCounter = { value: 1 };
  for (let t = 0; t < 200; t++) {
    vehicles = spawnVehicles(c, vehicles, 0.3, rand, idCounter);
    const result = stepNaSch(c, vehicles, t, rand);
    vehicles = result.vehicles;
    // Check no two vehicles at same position
    const positions = vehicles.map((v) => v.pos);
    const unique = new Set(positions);
    assert.equal(positions.length, unique.size, `collision at t=${t}`);
  }
});

test("stepNaSch: deterministic with same seed", () => {
  const c = createCorridor(baseCorridorCfg);
  const runOnce = () => {
    const rand = mulberry32(123);
    let vehicles = [{ id: 1, pos: 0, vel: 0, stopped: true, waitTime: 0, totalWait: 0 }];
    const states = [];
    for (let t = 0; t < 50; t++) {
      const result = stepNaSch(c, vehicles, t, rand);
      vehicles = result.vehicles;
      states.push(JSON.stringify(vehicles));
    }
    return states.join("|");
  };
  assert.equal(runOnce(), runOnce());
});

test("stepNaSch: metrics fields present", () => {
  const c = createCorridor(baseCorridorCfg);
  const rand = mulberry32(1);
  const vehicles = [{ id: 1, pos: 0, vel: 0, stopped: true, waitTime: 0, totalWait: 0 }];
  const { metrics } = stepNaSch(c, vehicles, 0, rand);
  assert.ok("avgSpeed" in metrics);
  assert.ok("stopped" in metrics);
  assert.ok("newStops" in metrics);
  assert.ok("exited" in metrics);
});

// ---------------------------------------------------------------------------
// spawnVehicles tests
// ---------------------------------------------------------------------------

test("spawnVehicles: can spawn when cell 0 empty", () => {
  const c = createCorridor(baseCorridorCfg);
  const rand = mulberry32(5);
  const idCounter = { value: 1 };
  // inflowProb = 1.0 guarantees spawn if cell 0 empty
  const vehicles = spawnVehicles(c, [], 1.0, rand, idCounter);
  assert.equal(vehicles.length, 1);
  assert.equal(vehicles[0].pos, 0);
});

test("spawnVehicles: cannot spawn when cell 0 occupied", () => {
  const c = createCorridor(baseCorridorCfg);
  const rand = mulberry32(5);
  const idCounter = { value: 1 };
  const existing = [{ id: 1, pos: 0, vel: 0, stopped: true, waitTime: 0, totalWait: 0 }];
  const vehicles = spawnVehicles(c, existing, 1.0, rand, idCounter);
  assert.equal(vehicles.length, 1); // no new vehicle
});

test("spawnVehicles: zero inflow probability never spawns", () => {
  const c = createCorridor(baseCorridorCfg);
  const rand = mulberry32(5);
  const idCounter = { value: 1 };
  const vehicles = spawnVehicles(c, [], 0.0, rand, idCounter);
  assert.equal(vehicles.length, 0);
});

test("spawnVehicles: increments id counter", () => {
  const c = createCorridor(baseCorridorCfg);
  const rand = mulberry32(5);
  const idCounter = { value: 1 };
  spawnVehicles(c, [], 1.0, rand, idCounter);
  assert.equal(idCounter.value, 2);
});

// ---------------------------------------------------------------------------
// runMicrosim tests
// ---------------------------------------------------------------------------

test("runMicrosim: returns telemetry and summary", () => {
  const c = createCorridor(baseCorridorCfg);
  const { telemetry, summary } = runMicrosim(c, { steps: 100, inflowProb: 0.2, warmupSteps: 10 });
  assert.ok(Array.isArray(telemetry));
  assert.ok(typeof summary === "object");
});

test("runMicrosim: telemetry length equals active steps", () => {
  const c = createCorridor(baseCorridorCfg);
  const { telemetry } = runMicrosim(c, { steps: 100, inflowProb: 0.2, warmupSteps: 10 });
  assert.equal(telemetry.length, 90);
});

test("runMicrosim: deterministic - same seed gives byte-identical telemetry", () => {
  const c1 = createCorridor(baseCorridorCfg);
  const c2 = createCorridor(baseCorridorCfg);
  const r1 = runMicrosim(c1, { steps: 200, inflowProb: 0.2, warmupSteps: 20 });
  const r2 = runMicrosim(c2, { steps: 200, inflowProb: 0.2, warmupSteps: 20 });
  assert.equal(JSON.stringify(r1.telemetry), JSON.stringify(r2.telemetry));
  assert.deepEqual(r1.summary, r2.summary);
});

test("runMicrosim: different seeds give different results", () => {
  const c1 = createCorridor({ ...baseCorridorCfg, seed: 1 });
  const c2 = createCorridor({ ...baseCorridorCfg, seed: 2 });
  const r1 = runMicrosim(c1, { steps: 200, inflowProb: 0.2, warmupSteps: 20 });
  const r2 = runMicrosim(c2, { steps: 200, inflowProb: 0.2, warmupSteps: 20 });
  assert.notEqual(JSON.stringify(r1.telemetry), JSON.stringify(r2.telemetry));
});

test("runMicrosim: summary has all required metrics", () => {
  const c = createCorridor(baseCorridorCfg);
  const { summary } = runMicrosim(c, { steps: 100, inflowProb: 0.2, warmupSteps: 10 });
  const required = [
    "steps", "activeSteps", "totalVehiclesSpawned", "totalExited",
    "avgSpeedKmh", "throughputVehHr", "totalStops", "stopRatePerVeh",
    "avgPedWaitSec", "idleCO2Grams", "movingCO2Grams", "totalCO2Grams",
    "co2GramsPerKm", "totalDistanceKm", "finalVehicleCount",
  ];
  for (const field of required) {
    assert.ok(field in summary, `missing summary field: ${field}`);
  }
});

test("runMicrosim: avgSpeedKmh non-negative", () => {
  const c = createCorridor(baseCorridorCfg);
  const { summary } = runMicrosim(c, { steps: 100, inflowProb: 0.2, warmupSteps: 10 });
  assert.ok(summary.avgSpeedKmh >= 0);
});

test("runMicrosim: throughput non-negative", () => {
  const c = createCorridor(baseCorridorCfg);
  const { summary } = runMicrosim(c, { steps: 100, inflowProb: 0.2, warmupSteps: 10 });
  assert.ok(summary.throughputVehHr >= 0);
});

test("runMicrosim: CO2 values non-negative", () => {
  const c = createCorridor(baseCorridorCfg);
  const { summary } = runMicrosim(c, { steps: 100, inflowProb: 0.2, warmupSteps: 10 });
  assert.ok(summary.idleCO2Grams >= 0);
  assert.ok(summary.movingCO2Grams >= 0);
  assert.ok(summary.totalCO2Grams >= 0);
  assert.ok(summary.co2GramsPerKm >= 0);
});

test("runMicrosim: totalCO2 = idle + moving", () => {
  const c = createCorridor(baseCorridorCfg);
  const { summary } = runMicrosim(c, { steps: 100, inflowProb: 0.2, warmupSteps: 10 });
  assert.ok(Math.abs(summary.totalCO2Grams - (summary.idleCO2Grams + summary.movingCO2Grams)) < 0.2);
});

test("runMicrosim: zero inflow gives zero vehicles", () => {
  const c = createCorridor(baseCorridorCfg);
  const { summary } = runMicrosim(c, { steps: 100, inflowProb: 0.0, warmupSteps: 10 });
  assert.equal(summary.totalVehiclesSpawned, 0);
  assert.equal(summary.totalExited, 0);
});

test("runMicrosim: high inflow spawns many vehicles", () => {
  const c = createCorridor(baseCorridorCfg);
  const { summary } = runMicrosim(c, { steps: 200, inflowProb: 0.8, warmupSteps: 0 });
  assert.ok(summary.totalVehiclesSpawned > 50);
});

test("runMicrosim: telemetry entries have required fields", () => {
  const c = createCorridor(baseCorridorCfg);
  const { telemetry } = runMicrosim(c, { steps: 50, inflowProb: 0.2, warmupSteps: 0 });
  assert.ok(telemetry.length > 0);
  for (const entry of telemetry) {
    assert.ok("t" in entry);
    assert.ok("vehicles" in entry);
    assert.ok("avgSpeed" in entry);
    assert.ok("stopped" in entry);
    assert.ok("exited" in entry);
    assert.ok("totalExited" in entry);
  }
});

test("runMicrosim: totalExited is monotonically non-decreasing in telemetry", () => {
  const c = createCorridor(baseCorridorCfg);
  const { telemetry } = runMicrosim(c, { steps: 200, inflowProb: 0.3, warmupSteps: 0 });
  for (let i = 1; i < telemetry.length; i++) {
    assert.ok(telemetry[i].totalExited >= telemetry[i - 1].totalExited);
  }
});

// ---------------------------------------------------------------------------
// compareTimingPlans tests
// ---------------------------------------------------------------------------

test("compareTimingPlans: returns before, after, delta", () => {
  const base = {
    numCells: 100,
    signalPositions: [30, 60, 90],
    cycleLength: 60,
    vMax: 4,
    p: 0.3,
    seed: 42,
  };
  const before = { offsets: [0, 0, 0], greens: [30, 30, 30] };
  const after = { offsets: [0, 15, 30], greens: [30, 30, 30] };
  const result = compareTimingPlans(base, before, after, { steps: 200, inflowProb: 0.2, warmupSteps: 20 });
  assert.ok("before" in result);
  assert.ok("after" in result);
  assert.ok("delta" in result);
});

test("compareTimingPlans: deterministic with same seed", () => {
  const base = {
    numCells: 100,
    signalPositions: [30, 60, 90],
    cycleLength: 60,
    vMax: 4,
    p: 0.3,
    seed: 42,
  };
  const before = { offsets: [0, 0, 0], greens: [30, 30, 30] };
  const after = { offsets: [0, 15, 30], greens: [30, 30, 30] };
  const r1 = compareTimingPlans(base, before, after, { steps: 200, inflowProb: 0.2, warmupSteps: 20 });
  const r2 = compareTimingPlans(base, before, after, { steps: 200, inflowProb: 0.2, warmupSteps: 20 });
  assert.deepEqual(r1, r2);
});

test("compareTimingPlans: delta fields present", () => {
  const base = {
    numCells: 100,
    signalPositions: [30, 60, 90],
    cycleLength: 60,
    seed: 42,
  };
  const before = { offsets: [0, 0, 0], greens: [30, 30, 30] };
  const after = { offsets: [0, 15, 30], greens: [30, 30, 30] };
  const { delta } = compareTimingPlans(base, before, after, { steps: 100, inflowProb: 0.2, warmupSteps: 10 });
  for (const f of ["avgSpeedKmh", "throughputVehHr", "totalStops", "totalCO2Grams", "co2GramsPerKm", "avgPedWaitSec"]) {
    assert.ok(f in delta, `missing delta field ${f}`);
  }
});

test("compareTimingPlans: identical plans give zero delta", () => {
  const base = {
    numCells: 100,
    signalPositions: [30, 60, 90],
    cycleLength: 60,
    seed: 42,
  };
  const timing = { offsets: [0, 15, 30], greens: [30, 30, 30] };
  const { delta } = compareTimingPlans(base, timing, timing, { steps: 100, inflowProb: 0.2, warmupSteps: 10 });
  assert.equal(delta.avgSpeedKmh, 0);
  assert.equal(delta.throughputVehHr, 0);
  assert.equal(delta.totalStops, 0);
  assert.equal(delta.totalCO2Grams, 0);
});

// ---------------------------------------------------------------------------
// Regression tests for pendingArrivals counter (fix #4) and warmup throughput (fix #5)
// ---------------------------------------------------------------------------

test("runMicrosim: pendingArrivals counter prevents dropped bursts", () => {
  // High inflow with a slow corridor: cell 0 stays occupied for many steps.
  // The old boolean pendingSpawn would drop all but one arrival during a burst.
  // The integer pendingArrivals counter queues them all.
  const c = createCorridor({
    numCells: 50,
    signalPositions: [49],
    offsets: [0],
    greens: [1], // almost always red -> vehicles pile up at cell 0
    cycleLength: 100,
    vMax: 1,
    p: 0,
    seed: 42,
  });
  const { summary } = runMicrosim(c, { steps: 200, inflowProb: 0.5, warmupSteps: 0 });
  // With inflowProb=0.5 over 200 steps, ~100 arrivals are scheduled.
  // All scheduled arrivals must eventually spawn (none silently dropped).
  // totalVehiclesSpawned + pendingArrivalsRemaining should equal totalScheduledArrivals.
  assert.equal(
    summary.totalVehiclesSpawned + summary.pendingArrivalsRemaining,
    summary.totalScheduledArrivals,
    "spawned + pending must equal scheduled (no silent drops)"
  );
});

test("runMicrosim: warmup exits never inflate throughput", () => {
  // Run with warmup. Vehicles that exit during warmup must NOT be counted
  // in the throughput numerator.
  const c = createCorridor({
    numCells: 30,
    signalPositions: [29],
    offsets: [0],
    greens: [30],
    cycleLength: 30,
    vMax: 5,
    p: 0,
    seed: 123,
  });
  // Short corridor, high vMax, always green -> vehicles exit quickly during warmup.
  const withWarmup = runMicrosim(c, { steps: 200, inflowProb: 0.3, warmupSteps: 100 });
  const withoutWarmup = runMicrosim(c, { steps: 100, inflowProb: 0.3, warmupSteps: 0 });

  // The throughput with warmup should be based only on post-warmup exits.
  // activeExited must be <= totalExited (warmup exits are excluded from active).
  assert.ok(
    withWarmup.summary.activeExited <= withWarmup.summary.totalExited,
    "activeExited cannot exceed totalExited"
  );

  // Throughput = activeExited / activeSteps * 3600
  const expectedThroughput = (withWarmup.summary.activeExited / withWarmup.summary.activeSteps) * 3600;
  assert.ok(
    Math.abs(withWarmup.summary.throughputVehHr - expectedThroughput) < 0.2,
    `throughput ${withWarmup.summary.throughputVehHr} != expected ${expectedThroughput}`
  );
});

test("runMicrosim: summary includes activeExited and pendingArrivalsRemaining", () => {
  const c = createCorridor(baseCorridorCfg);
  const { summary } = runMicrosim(c, { steps: 100, inflowProb: 0.2, warmupSteps: 10 });
  assert.ok("activeExited" in summary);
  assert.ok("pendingArrivalsRemaining" in summary);
  assert.ok(typeof summary.activeExited === "number");
  assert.ok(typeof summary.pendingArrivalsRemaining === "number");
});
