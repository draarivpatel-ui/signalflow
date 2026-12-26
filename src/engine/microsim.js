import { mulberry32, clamp, round } from "./rng.js";

/**
 * Seeded continuous-position Nagel-Schreckenberg-inspired mesoscopic microsimulator.
 *
 * Deterministic multi-intersection road corridor simulator with:
 *  - acceleration
 *  - safe-gap braking
 *  - stochastic dawdling (p) via mulberry32 seeded PRNG
 *  - red/green signal stops
 *  - live metrics: avg speed, throughput (veh/hr), total stops,
 *    idle CO2 emissions (g/km + idle g/s), pedestrian crossing wait time
 *
 * The car-following model uses continuous (fractional) positions and
 * velocities inspired by the Nagel-Schreckenberg cellular automaton, rather
 * than strict integer-cell NaSch. Two independent seeded RNG streams
 * (arrivals vs dawdling) ensure that before/after timing-plan comparisons
 * simulate the EXACT same vehicles arriving at the EXACT same times.
 * Same seed -> byte-identical telemetry. Zero unseeded randomness.
 */

export const CELL_LENGTH_M = 7.5; // meters per cell (standard NaSch)
export const V_MAX_DEFAULT = 5; // cells/tick
export const DEFAULT_DAWDLE_P = 0.3;
export const IDLE_CO2_GRAMS_PER_SEC = 0.8; // EPA: ~0.3 gal/hr idling ~= 0.8 g/s CO2
export const MOVING_CO2_GRAMS_PER_KM = 150; // simplified fleet-average rate

/**
 * Convert a speed in m/s to NaSch cells/tick (1 tick = 1 s).
 * @param {number} speedMs - speed in meters per second
 * @returns {number} cells per tick
 */
export function speedToCellsPerTick(speedMs) {
  return speedMs / CELL_LENGTH_M;
}

/**
 * Derive two independent RNG streams from a base seed.
 * Stream A drives vehicle arrivals; stream B drives random dawdling.
 * @param {number} seed
 * @returns {{ arrivalRand: Function, dawdleRand: Function }}
 */
export function deriveRngStreams(seed) {
  const s = (seed >>> 0) || 1;
  return {
    arrivalRand: mulberry32(s),
    dawdleRand: mulberry32((s ^ 0x9e3779b9) >>> 0),
  };
}

/**
 * Create a road corridor with multiple signalized intersections.
 * @param {object} cfg
 * @param {number} cfg.numCells - total cells in the corridor
 * @param {number[]} cfg.signalPositions - cell indices where signals are located
 * @param {number[]} cfg.offsets - signal offset per intersection (s)
 * @param {number[]} cfg.greens - green duration per intersection (s)
 * @param {number} cfg.cycleLength - common cycle length (s)
 * @param {number} [cfg.vMax] - max velocity in cells/tick
 * @param {number} [cfg.p] - dawdling probability
 * @param {number} [cfg.seed] - PRNG seed
 */
export function createCorridor(cfg) {
  const {
    numCells,
    signalPositions,
    offsets,
    greens,
    cycleLength,
    vMax = V_MAX_DEFAULT,
    p = DEFAULT_DAWDLE_P,
    seed = 12345,
  } = cfg;

  if (!Number.isInteger(numCells) || numCells <= 0) {
    throw new Error("numCells must be positive integer");
  }
  if (!Array.isArray(signalPositions) || signalPositions.length === 0) {
    throw new Error("signalPositions must be non-empty array");
  }
  for (const pos of signalPositions) {
    if (!Number.isInteger(pos) || pos < 0 || pos >= numCells) {
      throw new Error(`signal position ${pos} out of range [0, ${numCells})`);
    }
  }

  return {
    numCells,
    signalPositions: [...signalPositions].sort((a, b) => a - b),
    offsets: [...offsets],
    greens: [...greens],
    cycleLength,
    vMax,
    p,
    seed,
    numSignals: signalPositions.length,
  };
}

/**
 * Check if a signal is green at a given time step.
 * @param {object} corridor
 * @param {number} signalIdx - index into signalPositions
 * @param {number} t - current time step (s)
 * @returns {boolean}
 */
export function isSignalGreen(corridor, signalIdx, t) {
  const C = corridor.cycleLength;
  const offset = corridor.offsets[signalIdx];
  const green = corridor.greens[signalIdx];
  const phase = (((t - offset) % C) + C) % C;
  return phase < green;
}

/**
 * Find the next signal at or ahead of a cell position.
 * @param {object} corridor
 * @param {number} cell - current cell
 * @returns {{ idx: number, pos: number } | null}
 */
export function nextSignalAhead(corridor, cell) {
  for (let i = 0; i < corridor.signalPositions.length; i++) {
    if (corridor.signalPositions[i] >= cell) {
      return { idx: i, pos: corridor.signalPositions[i] };
    }
  }
  return null;
}

/**
 * Single continuous-position NaSch-inspired simulation step for all vehicles.
 * Returns updated vehicle array and step metrics.
 *
 * Vehicle: { pos, vel, id, stopped, waitTime }
 *
 * @param {object} corridor
 * @param {object[]} vehicles
 * @param {number} t - current time step
 * @param {Function} rand - PRNG function returning [0,1)
 * @returns {{ vehicles: object[], metrics: object }}
 */
export function stepNaSch(corridor, vehicles, t, rand) {
  const { numCells, vMax, p } = corridor;
  const n = vehicles.length;
  if (n === 0) {
    return { vehicles: [], metrics: { avgSpeed: 0, stopped: 0, newStops: 0, exited: 0, throughput: 0 } };
  }

  // Sort by position descending (front of road first) for gap computation
  const sorted = [...vehicles].sort((a, b) => b.pos - a.pos);

  let totalSpeed = 0;
  let stoppedCount = 0;
  let newStops = 0;

  const updated = sorted.map((veh, i) => {
    // 1. Acceleration
    let v = Math.min(veh.vel + 1, vMax);

    // 2. Safe-gap braking: gap to vehicle ahead
    let gap = numCells; // default: open road
    if (i > 0) {
      gap = sorted[i - 1].pos - veh.pos - 1;
    }
    // Also check signal ahead
    const sig = nextSignalAhead(corridor, veh.pos);
    let signalGap = Infinity;
    let mustStopForSignal = false;
    if (sig) {
      signalGap = sig.pos - veh.pos;
      // Check if signal will be red when we reach it
      const timeToSignal = signalGap / Math.max(1, v);
      const arrivalT = t + timeToSignal;
      if (!isSignalGreen(corridor, sig.idx, arrivalT) && signalGap <= v) {
        mustStopForSignal = true;
      }
      // Also stop if currently at red and close enough
      if (!isSignalGreen(corridor, sig.idx, t) && signalGap <= v) {
        mustStopForSignal = true;
      }
    }

    const effectiveGap = Math.min(gap, mustStopForSignal ? signalGap - 1 : Infinity);
    v = Math.min(v, Math.max(0, effectiveGap));

    // 3. Random dawdling
    if (rand() < p && v > 0) {
      v -= 1;
    }

    // 4. Move
    const newPos = veh.pos + v;
    const wasStopped = veh.vel === 0;
    const isNowStopped = v === 0;
    if (!wasStopped && isNowStopped) newStops++;
    if (isNowStopped) stoppedCount++;

    totalSpeed += v;

    return {
      ...veh,
      pos: newPos,
      vel: v,
      stopped: isNowStopped,
      waitTime: isNowStopped ? veh.waitTime + 1 : 0,
      totalWait: veh.totalWait + (isNowStopped ? 1 : 0),
    };
  });

  // Re-sort by position ascending for output consistency
  updated.sort((a, b) => a.pos - b.pos);

  // Throughput: vehicles that exited (pos >= numCells)
  const exited = updated.filter((v) => v.pos >= numCells).length;
  const remaining = updated.filter((v) => v.pos < numCells);

  return {
    vehicles: remaining,
    metrics: {
      avgSpeed: n > 0 ? totalSpeed / n : 0,
      stopped: stoppedCount,
      newStops,
      exited,
      throughput: exited,
    },
  };
}

/**
 * Spawn vehicles at the start of the corridor with a given inflow rate.
 * Uses deterministic spacing based on PRNG.
 * @param {object} corridor
 * @param {object[]} existingVehicles
 * @param {number} inflowProb - probability of a new vehicle each step
 * @param {Function} rand
 * @param {number} nextId - reference to id counter object { value }
 * @returns {object[]} updated vehicle array
 */
export function spawnVehicles(corridor, existingVehicles, inflowProb, rand, nextId) {
  const vehicles = [...existingVehicles];
  // Always consume exactly one RNG value per call so the arrival stream
  // advances identically across before/after runs regardless of occupancy.
  const draw = rand();
  const cell0Occupied = vehicles.some((v) => v.pos === 0);
  if (!cell0Occupied && draw < inflowProb) {
    vehicles.push({
      id: nextId.value++,
      pos: 0,
      vel: 0,
      stopped: true,
      waitTime: 0,
      totalWait: 0,
    });
  }
  return vehicles;
}

/**
 * Run a full microsimulation.
 * @param {object} corridor - from createCorridor
 * @param {object} options
 * @param {number} options.steps - number of time steps to simulate
 * @param {number} options.inflowProb - probability of spawning a vehicle per step
 * @param {number} [options.warmupSteps] - warmup steps before metrics collection
 * @returns {{ telemetry: object[], summary: object }}
 */
export function runMicrosim(corridor, { steps, inflowProb, warmupSteps = 0 }) {
  // Two independent RNG streams: arrivals and dawdling never share state.
  // Arrival times are pre-computed from the arrival stream before the sim
  // starts, guaranteeing before/after runs see the EXACT same vehicles at
  // the EXACT same schedule times regardless of corridor dynamics.
  const { arrivalRand, dawdleRand } = deriveRngStreams(corridor.seed);

  // Pre-compute arrival schedule: one RNG draw per timestep.
  const arrivalSchedule = new Array(steps).fill(false);
  let totalScheduled = 0;
  for (let t = 0; t < steps; t++) {
    arrivalSchedule[t] = arrivalRand() < inflowProb;
    if (arrivalSchedule[t]) totalScheduled++;
  }

  const idCounter = { value: 1 };
  let vehicles = [];
  let pendingArrivals = 0;

  const telemetry = [];
  let totalExited = 0;
  let activeExited = 0;
  let totalStops = 0;
  let totalVehicleSteps = 0;
  let totalStoppedSteps = 0;
  let totalSpeedSum = 0;
  let pedWaitSum = 0;
  let pedWaitCount = 0;

  for (let t = 0; t < steps; t++) {
    // Spawn: if schedule says arrive, increment the pending arrivals counter.
    // Each step, if cell 0 is free and there are pending arrivals, spawn one
    // and decrement the counter. This ensures no scheduled arrival is silently
    // dropped when cell 0 is occupied during a burst.
    if (arrivalSchedule[t]) pendingArrivals++;
    if (pendingArrivals > 0 && !vehicles.some((v) => v.pos === 0)) {
      vehicles.push({
        id: idCounter.value++,
        pos: 0,
        vel: 0,
        stopped: true,
        waitTime: 0,
        totalWait: 0,
      });
      pendingArrivals--;
    }

    // Step simulation (dawdle stream only)
    const { vehicles: newVehicles, metrics } = stepNaSch(corridor, vehicles, t, dawdleRand);
    vehicles = newVehicles;
    totalExited += metrics.exited;
    if (t >= warmupSteps) {
      activeExited += metrics.exited;
    }

    if (t >= warmupSteps) {
      totalStops += metrics.newStops;
      totalVehicleSteps += vehicles.length + metrics.exited;
      totalStoppedSteps += metrics.stopped;
      totalSpeedSum += metrics.avgSpeed * (vehicles.length + metrics.exited);

      // Pedestrian wait: when a signal is red, peds wait for the remaining
      // red time. Red remaining = C - phase (phase >= green when red).
      for (let s = 0; s < corridor.numSignals; s++) {
        if (!isSignalGreen(corridor, s, t)) {
          const C = corridor.cycleLength;
          const phase = (((t - corridor.offsets[s]) % C) + C) % C;
          const redRemaining = C - phase;
          if (redRemaining > 0) {
            pedWaitSum += redRemaining;
            pedWaitCount++;
          }
        }
      }

      telemetry.push({
        t,
        vehicles: vehicles.length,
        avgSpeed: round(metrics.avgSpeed, 4),
        stopped: metrics.stopped,
        exited: metrics.exited,
        totalExited,
      });
    }
  }

  const activeSteps = steps - warmupSteps;
  const avgSpeedCellsPerTick = totalVehicleSteps > 0 ? totalSpeedSum / totalVehicleSteps : 0;
  // Convert cells/tick to km/h: cell = 7.5m, tick = 1s
  // v (cells/tick) * 7.5 m/cell / 1 s = m/s; * 3.6 = km/h
  const avgSpeedKmh = avgSpeedCellsPerTick * CELL_LENGTH_M * 3.6;
  // Throughput counts ONLY post-warmup exits over post-warmup steps.
  const throughputVehHr = activeSteps > 0 ? (activeExited / activeSteps) * 3600 : 0;
  const stopRate = totalVehicleSteps > 0 ? totalStops / totalVehicleSteps : 0;
  const avgPedWait = pedWaitCount > 0 ? pedWaitSum / pedWaitCount : 0;

  // CO2 emissions model:
  // - Moving: ~150 g/km fleet-average rate (simplified)
  // - Idle: ~0.8 g/s per stopped vehicle (EPA: ~0.3 gal/hr idling)
  const totalIdleSeconds = totalStoppedSteps;
  const idleCO2Grams = totalIdleSeconds * IDLE_CO2_GRAMS_PER_SEC;
  // Distance traveled: sum of all velocity * cell length
  const totalDistanceM = totalSpeedSum * CELL_LENGTH_M;
  const totalDistanceKm = totalDistanceM / 1000;
  const movingCO2Grams = totalDistanceKm * MOVING_CO2_GRAMS_PER_KM;
  const totalCO2Grams = idleCO2Grams + movingCO2Grams;
  const co2PerKm = totalDistanceKm > 0 ? totalCO2Grams / totalDistanceKm : 0;

  const summary = {
    steps,
    warmupSteps,
    activeSteps,
    totalScheduledArrivals: totalScheduled,
    totalVehiclesSpawned: idCounter.value - 1,
    totalExited,
    activeExited,
    pendingArrivalsRemaining: pendingArrivals,
    avgSpeedKmh: round(avgSpeedKmh, 2),
    throughputVehHr: round(throughputVehHr, 1),
    totalStops,
    stopRatePerVeh: round(stopRate, 4),
    avgPedWaitSec: round(avgPedWait, 2),
    idleCO2Grams: round(idleCO2Grams, 1),
    movingCO2Grams: round(movingCO2Grams, 1),
    totalCO2Grams: round(totalCO2Grams, 1),
    co2GramsPerKm: round(co2PerKm, 1),
    totalDistanceKm: round(totalDistanceKm, 3),
    finalVehicleCount: vehicles.length,
  };

  return { telemetry, summary };
}

/**
 * Compare two signal timing plans (before vs after) using identical seed.
 * @param {object} baseCorridor - base corridor config (without offsets/greens)
 * @param {object} beforeTiming - { offsets, greens }
 * @param {object} afterTiming - { offsets, greens }
 * @param {object} simOptions - { steps, inflowProb, warmupSteps }
 * @returns {{ before: object, after: object, delta: object }}
 */
export function compareTimingPlans(baseCorridor, beforeTiming, afterTiming, simOptions) {
  const beforeCorridor = createCorridor({
    ...baseCorridor,
    offsets: beforeTiming.offsets,
    greens: beforeTiming.greens,
  });
  const afterCorridor = createCorridor({
    ...baseCorridor,
    offsets: afterTiming.offsets,
    greens: afterTiming.greens,
  });

  // Use same seed for both runs -> deterministic comparison
  const seed = baseCorridor.seed ?? 12345;
  beforeCorridor.seed = seed;
  afterCorridor.seed = seed;

  const before = runMicrosim(beforeCorridor, simOptions);
  const after = runMicrosim(afterCorridor, simOptions);

  const delta = {
    avgSpeedKmh: round(after.summary.avgSpeedKmh - before.summary.avgSpeedKmh, 2),
    throughputVehHr: round(after.summary.throughputVehHr - before.summary.throughputVehHr, 1),
    totalStops: after.summary.totalStops - before.summary.totalStops,
    totalCO2Grams: round(after.summary.totalCO2Grams - before.summary.totalCO2Grams, 1),
    co2GramsPerKm: round(after.summary.co2GramsPerKm - before.summary.co2GramsPerKm, 1),
    avgPedWaitSec: round(after.summary.avgPedWaitSec - before.summary.avgPedWaitSec, 2),
  };

  return {
    before: before.summary,
    after: after.summary,
    delta,
  };
}
