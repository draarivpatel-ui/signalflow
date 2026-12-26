import { clamp, round } from "./rng.js";

/**
 * Webster Signal Timing & HCM Delay Model.
 *
 * Implements:
 *  - Webster optimal cycle length: C_opt = (1.5*L + 5) / (1 - Y)
 *  - Green split allocation proportional to critical flow ratios y_i = q_i / s_i
 *  - Degree of saturation X = q / (s * g/C)
 *  - Webster uniform + overflow delay
 *  - HCM Level of Service (LOS A..F)
 *  - 95th-percentile queue spillback length
 *
 * All inputs are plain numbers; all outputs are deterministic.
 */

export const CYCLE_MIN = 40;
export const CYCLE_MAX = 150;

export const LOS_THRESHOLDS = [
  { los: "A", max: 10 },
  { los: "B", max: 20 },
  { los: "C", max: 35 },
  { los: "D", max: 55 },
  { los: "E", max: 80 },
  { los: "F", max: Infinity },
];

/**
 * Compute Webster optimal cycle length.
 * @param {number} lostTimePerPhase - lost time per phase (s), L total = sum
 * @param {number} numPhases - number of phases
 * @param {number} Y - sum of critical flow ratios (y_i = q_i / s_i)
 * @returns {{ cycleOpt: number, cycleClamped: number, Y: number, L: number }}
 */
export function websterCycle(lostTimePerPhase, numPhases, Y) {
  const L = lostTimePerPhase * numPhases;
  if (Y >= 1) {
    // Oversaturated: cannot solve Webster, clamp to max
    return { cycleOpt: Infinity, cycleClamped: CYCLE_MAX, Y, L, oversaturated: true };
  }
  if (Y <= 0) {
    return { cycleOpt: CYCLE_MIN, cycleClamped: CYCLE_MIN, Y, L, oversaturated: false };
  }
  const raw = (1.5 * L + 5) / (1 - Y);
  const clamped = clamp(raw, CYCLE_MIN, CYCLE_MAX);
  return { cycleOpt: raw, cycleClamped: clamped, Y, L, oversaturated: false };
}

/**
 * Allocate green time proportional to critical flow ratios.
 * @param {number} cycleLength - total cycle length (s)
 * @param {number} totalLostTime - total lost time per cycle (s)
 * @param {number[]} flowRatios - array of y_i = q_i / s_i
 * @returns {{ greens: number[], effectiveGreen: number }}
 */
export function allocateGreens(cycleLength, totalLostTime, flowRatios) {
  const effectiveGreen = cycleLength - totalLostTime;
  const Y = flowRatios.reduce((a, b) => a + b, 0);
  if (Y <= 0 || effectiveGreen <= 0) {
    const g = effectiveGreen > 0 ? effectiveGreen / flowRatios.length : 0;
    return { greens: flowRatios.map(() => g), effectiveGreen };
  }
  const greens = flowRatios.map((y) => (y / Y) * effectiveGreen);
  return { greens, effectiveGreen };
}

/**
 * Degree of saturation for a lane group.
 * X = q / (s * g/C) = q*C / (s*g)
 * Returns 0 when there is no demand (q <= 0), Infinity when demand exists
 * but capacity is zero (s <= 0, g <= 0, or C <= 0).
 */
export function degreeOfSaturation(q, s, g, C) {
  if (q <= 0) return 0;
  if (s <= 0 || g <= 0 || C <= 0) return Infinity;
  return (q * C) / (s * g);
}

/**
 * Webster uniform delay (d1).
 * d1 = 0.5*C*(1 - g/C)^2 / (1 - min(1,X)*g/C)
 */
export function uniformDelay(C, g, X) {
  const lambda = g / C; // green ratio
  const x = Math.min(1, X);
  const denom = 1 - x * lambda;
  if (denom <= 0) return 0;
  return (0.5 * C * Math.pow(1 - lambda, 2)) / denom;
}

/**
 * Webster overflow (random + oversaturation) delay (d2).
 * d2 = 900*T*((X-1) + sqrt((X-1)^2 + (8*k*I*X)/(c*T)))
 * Simplified with T=0.25h (15-min analysis), k=0.5, I=1.
 * Returns Infinity when capacity <= 0 with positive demand (zero-capacity
 * approach can never serve arriving vehicles, so delay is unbounded).
 */
export function overflowDelay(X, capacity, T = 0.25, k = 0.5, I = 1.0) {
  if (capacity <= 0) return X > 0 ? Infinity : 0;
  const c = capacity; // veh/hr
  const cT = c * T;
  if (cT <= 0) return X > 0 ? Infinity : 0;
  const xMinus1 = X - 1;
  const inner = xMinus1 * xMinus1 + (8 * k * I * X) / cT;
  return 900 * T * (xMinus1 + Math.sqrt(inner));
}

/**
 * Total control delay per vehicle (s/veh) = d1 + d2.
 */
export function totalDelay(C, g, X, capacity, T = 0.25) {
  const d1 = uniformDelay(C, g, X);
  const d2 = overflowDelay(X, capacity, T);
  return d1 + d2;
}

/**
 * HCM Level of Service from control delay (s/veh).
 */
export function levelOfService(delaySec) {
  for (const t of LOS_THRESHOLDS) {
    if (delaySec <= t.max) return t.los;
  }
  return "F";
}

/**
 * 95th-percentile back-of-queue length (vehicles), HCM-style.
 *
 * Formula:
 *   arrivalsPerCycle = q * C / 3600                  (veh per cycle)
 *   redRatio         = 1 - g/C                        (effective red share)
 *   flowRatio        = q / s                          (y = demand / saturation flow)
 *   dischargeFactor  = 1 / (1 - flowRatio)            (HCM back-of-queue discharge)
 *   uniformQueue     = arrivalsPerCycle * redRatio * dischargeFactor
 *   overflowQueue    = X >= 0.85 ? arrivalsPerCycle * (X - 0.85) / 0.15 : 0
 *   avgQueue         = uniformQueue + overflowQueue
 *   Q95              = avgQueue + 1.645 * sqrt(avgQueue)   (mean + 1.645 sigma)
 *
 * The discharge factor 1/(1 - q/s) accounts for the fact that the queue
 * formed during red discharges during green at the net rate (s - q).
 * A higher flow ratio q/s means slower net discharge and a longer queue.
 * The overflow term activates at X >= 0.85 where random arrival fluctuations
 * cause residual queue carryover between cycles, ramping linearly to one
 * full cycle of arrivals as X approaches 1.0.
 *
 * Returns Infinity when degree of saturation X >= 1.0 (oversaturated):
 * the queue grows without bound and no finite 95th percentile exists.
 */
export function queue95(q, s, g, C) {
  const X = degreeOfSaturation(q, s, g, C);
  if (X >= 1.0) {
    // Oversaturated: queue grows unbounded; no finite Q95 exists.
    return Infinity;
  }
  if (q <= 0) return 0;

  const arrivalsPerCycle = (q * C) / 3600;
  const redRatio = 1 - g / C;
  // Clamp flow ratio below 1 to avoid division by zero. When X < 1 and
  // g <= C, q/s < g/C <= 1 always holds, so this is purely defensive.
  const flowRatio = Math.min(q / s, 0.9999);

  // HCM back-of-queue discharge factor: queue discharges at net rate (s - q)
  // during green, so the standing queue scales by 1/(1 - q/s).
  const dischargeFactor = 1 / (1 - flowRatio);
  const uniformQueue = arrivalsPerCycle * redRatio * dischargeFactor;

  // Overflow queue: near saturation (X >= 0.85), random arrivals cause
  // residual carryover. Ramps linearly from 0 at X=0.85 to one full cycle
  // of arrivals at X=1.0.
  const overflowQueue =
    X >= 0.85 ? arrivalsPerCycle * ((X - 0.85) / 0.15) : 0;

  const avgQueue = uniformQueue + overflowQueue;
  // 95th percentile approx: mean + 1.645 * std (Poisson-ish)
  const std = Math.sqrt(avgQueue);
  return Math.max(0, avgQueue + 1.645 * std);
}

/**
 * Convert queue length in vehicles to spillback distance (meters).
 * Assumes 7.5 m per vehicle (average spacing incl. vehicle length).
 */
export function queueSpillbackMeters(queueVeh, metersPerVeh = 7.5) {
  return queueVeh * metersPerVeh;
}

/**
 * Full Webster analysis for a single intersection approach.
 * @param {object} params
 * @param {number} params.q - flow rate (veh/hr)
 * @param {number} params.s - saturation flow rate (veh/hr)
 * @param {number} params.g - effective green (s)
 * @param {number} params.C - cycle length (s)
 * @param {number} [params.T] - analysis period (hr), default 0.25
 * @returns {object} analysis result. When capacity <= 0 with q > 0,
 *   delay and queue95 are Infinity and LOS is 'F'.
 */
export function analyzeApproach({ q, s, g, C, T = 0.25 }) {
  const capacity = (s * g) / C;
  const X = degreeOfSaturation(q, s, g, C);

  // No demand: no delay, LOS A.
  if (q <= 0) {
    return {
      q,
      s,
      g,
      C,
      capacity: round(capacity, 1),
      X: 0,
      d1: 0,
      d2: 0,
      delay: 0,
      los: "A",
      queue95: 0,
      spillbackM: 0,
      oversaturated: false,
    };
  }

  // Zero capacity with positive demand: infinite delay, LOS F, growing queue.
  if (capacity <= 0 && q > 0) {
    return {
      q,
      s,
      g,
      C,
      capacity: 0,
      X: X === Infinity ? Infinity : round(X, 3),
      d1: round(uniformDelay(C, g, X), 2),
      d2: Infinity,
      delay: Infinity,
      los: "F",
      queue95: Infinity,
      spillbackM: Infinity,
      oversaturated: true,
    };
  }

  const d1 = uniformDelay(C, g, X);
  const d2 = overflowDelay(X, capacity, T);
  const delay = d1 + d2;
  const los = levelOfService(delay);
  const q95 = queue95(q, s, g, C);
  const spillback = queueSpillbackMeters(q95);
  return {
    q,
    s,
    g,
    C,
    capacity: round(capacity, 1),
    X: X === Infinity ? Infinity : round(X, 3),
    d1: round(d1, 2),
    d2: d2 === Infinity ? Infinity : round(d2, 2),
    delay: delay === Infinity ? Infinity : round(delay, 2),
    los,
    queue95: q95 === Infinity ? Infinity : round(q95, 1),
    spillbackM: spillback === Infinity ? Infinity : round(spillback, 1),
    oversaturated: X >= 1.0,
  };
}

/**
 * Full intersection timing plan using Webster method.
 * @param {object} params
 * @param {number} params.lostTimePerPhase - lost time per phase (s)
 * @param {object[]} params.phases - [{ name, q, s }] critical lane groups per phase
 * @param {number} [params.fixedCycleLength] - override Webster optimal with a fixed cycle (s)
 * @returns {object} complete timing plan
 */
export function intersectionTimingPlan({ lostTimePerPhase = 4, phases, fixedCycleLength }) {
  const numPhases = phases.length;
  const flowRatios = phases.map((p) => p.q / p.s);
  const Y = flowRatios.reduce((a, b) => a + b, 0);
  const cycle = websterCycle(lostTimePerPhase, numPhases, Y);
  const C = fixedCycleLength != null ? fixedCycleLength : cycle.cycleClamped;
  const totalLost = lostTimePerPhase * numPhases;
  const { greens, effectiveGreen } = allocateGreens(C, totalLost, flowRatios);

  const phaseResults = phases.map((p, i) => {
    const g = greens[i];
    const analysis = analyzeApproach({ q: p.q, s: p.s, g, C });
    return { name: p.name, ...analysis };
  });

  // Intersection-level delay: volume-weighted average.
  // If any phase with positive flow has infinite delay, the intersection
  // delay is also infinite.
  const totalQ = phases.reduce((a, p) => a + p.q, 0);
  let weightedDelay = 0;
  if (totalQ > 0) {
    let hasInfinite = false;
    for (const r of phaseResults) {
      if (r.delay === Infinity && r.q > 0) {
        hasInfinite = true;
        break;
      }
      weightedDelay += r.delay * (r.q / totalQ);
    }
    if (hasInfinite) weightedDelay = Infinity;
  }
  const intersectionLos = levelOfService(weightedDelay);

  return {
    cycleLength: round(C, 1),
    cycleOptRaw: cycle.cycleOpt === Infinity ? null : round(cycle.cycleOpt, 1),
    Y: round(Y, 4),
    totalLostTime: totalLost,
    effectiveGreen: round(effectiveGreen, 1),
    oversaturated: cycle.oversaturated,
    phases: phaseResults,
    intersectionDelay: weightedDelay === Infinity ? Infinity : round(weightedDelay, 2),
    intersectionLos,
  };
}
