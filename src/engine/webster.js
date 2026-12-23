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
 */
export function degreeOfSaturation(q, s, g, C) {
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
 */
export function overflowDelay(X, capacity, T = 0.25, k = 0.5, I = 1.0) {
  if (capacity <= 0) return 0;
  const c = capacity; // veh/hr
  const cT = c * T;
  if (cT <= 0) return 0;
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
 * 95th-percentile queue length (vehicles).
 * Q95 = 1.5 * (q * C / 3600) * (1 - g/C) / (1 - q/s)  (simplified HCM queue)
 * Falls back to a storage-based estimate when oversaturated.
 */
export function queue95(q, s, g, C) {
  // Average arrivals per cycle
  const arrivalsPerCycle = (q * C) / 3600;
  const redRatio = 1 - g / C;
  if (q >= s) {
    // Oversaturated: queue grows unbounded; return per-cycle buildup
    return arrivalsPerCycle * redRatio * 2;
  }
  const denom = 1 - q / s;
  if (denom <= 0) return arrivalsPerCycle * redRatio * 2;
  const avgQueue = arrivalsPerCycle * redRatio;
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
 * @returns {object} analysis result
 */
export function analyzeApproach({ q, s, g, C, T = 0.25 }) {
  const capacity = (s * g) / C;
  const X = degreeOfSaturation(q, s, g, C);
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
    X: round(X, 3),
    d1: round(d1, 2),
    d2: round(d2, 2),
    delay: round(delay, 2),
    los,
    queue95: round(q95, 1),
    spillbackM: round(spillback, 1),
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

  // Intersection-level delay: volume-weighted average
  const totalQ = phases.reduce((a, p) => a + p.q, 0);
  const weightedDelay =
    totalQ > 0
      ? phaseResults.reduce((a, r) => a + r.delay * (r.q / totalQ), 0)
      : 0;
  const intersectionLos = levelOfService(weightedDelay);

  return {
    cycleLength: C,
    cycleOptRaw: cycle.cycleOpt === Infinity ? null : round(cycle.cycleOpt, 1),
    Y: round(Y, 4),
    totalLostTime: totalLost,
    effectiveGreen: round(effectiveGreen, 1),
    oversaturated: cycle.oversaturated,
    phases: phaseResults,
    intersectionDelay: round(weightedDelay, 2),
    intersectionLos,
  };
}
