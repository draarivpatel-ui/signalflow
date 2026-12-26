import { clamp, round } from "./rng.js";

/**
 * Corridor Green-Wave Progression & Offset Optimizer.
 *
 * Multi-intersection arterial (3-6 intersections) with configurable
 * spacing and cruise speed. MAXBAND-style progression bandwidth,
 * optimal offset solver phi_k = (d_k / v) mod C, and time-space
 * diagram trajectory generator.
 */

export const MIN_INTERSECTIONS = 3;
export const MAX_INTERSECTIONS = 6;

/**
 * Validate corridor configuration.
 * @param {object} cfg
 * @param {number} cfg.numIntersection
 * @param {number[]} cfg.spacings - distances between consecutive intersections (m)
 * @param {number} cfg.cruiseSpeed - cruise speed (m/s)
 * @param {number} cfg.cycleLength - common cycle length (s)
 */
export function validateCorridor(cfg) {
  const errors = [];
  const n = cfg.numIntersections;
  if (!Number.isInteger(n) || n < MIN_INTERSECTIONS || n > MAX_INTERSECTIONS) {
    errors.push(`numIntersections must be integer in [${MIN_INTERSECTIONS}, ${MAX_INTERSECTIONS}], got ${n}`);
  }
  if (!Array.isArray(cfg.spacings) || cfg.spacings.length !== n - 1) {
    errors.push(`spacings must be array of length ${n - 1}`);
  } else if (cfg.spacings.some((s) => !(s > 0))) {
    errors.push("all spacings must be positive");
  }
  if (!(cfg.cruiseSpeed > 0)) errors.push("cruiseSpeed must be positive");
  if (!(cfg.cycleLength > 0)) errors.push("cycleLength must be positive");
  return { valid: errors.length === 0, errors };
}

/**
 * Compute cumulative distances from start of arterial.
 * @param {number[]} spacings - distance between consecutive intersections (m)
 * @returns {number[]} cumulative distances, d_0 = 0
 */
export function cumulativeDistances(spacings) {
  const d = [0];
  for (let i = 0; i < spacings.length; i++) {
    d.push(d[i] + spacings[i]);
  }
  return d;
}

/**
 * Ideal offset for progression at cruise speed.
 * phi_k = (d_k / v) mod C
 * @param {number} distance - distance from start (m)
 * @param {number} speed - cruise speed (m/s)
 * @param {number} C - cycle length (s)
 * @returns {number} offset in [0, C)
 */
export function idealOffset(distance, speed, C) {
  const travelTime = distance / speed;
  return ((travelTime % C) + C) % C;
}

/**
 * Compute all ideal offsets for a corridor.
 * @param {object} cfg - validated corridor config
 * @returns {number[]} offsets per intersection
 */
export function corridorOffsets(cfg) {
  const dists = cumulativeDistances(cfg.spacings);
  return dists.map((d) => round(idealOffset(d, cfg.cruiseSpeed, cfg.cycleLength), 2));
}

/**
 * Travel time between two intersections at cruise speed.
 */
export function travelTime(distanceM, speedMs) {
  return distanceM / speedMs;
}

/**
 * Progression bandwidth for a single direction (TRUE intersecting overlap).
 *
 * A vehicle entering the corridor at time t (mod C) at x=0 and traveling
 * at cruise speed v arrives at intersection k at time t + d_k/v. It
 * proceeds through on green iff (t + d_k/v - offset_k) mod C < g_k.
 *
 * Define tau_k = (offset_k - d_k/v) mod C. Then the condition becomes
 * (t - tau_k) mod C < g_k, i.e. t must lie in the circular interval
 * [tau_k, tau_k + g_k) on the cycle circle.
 *
 * The bandwidth is the total measure of the intersection of all n such
 * circular intervals. Computed exactly by sweeping endpoints on the circle.
 *
 * @param {object} cfg
 * @param {number[]} offsets - actual offsets used
 * @param {number[]} greens - green duration per intersection (s)
 * @returns {{ bandwidth: number, efficiency: number }}
 */
export function progressionBandwidth(cfg, offsets, greens) {
  const C = cfg.cycleLength;
  const dists = cumulativeDistances(cfg.spacings);
  const n = cfg.numIntersections;

  // Build circular green windows in entry-time space: [tau_k, tau_k + g_k)
  // Each window is represented as a list of linear (non-wrapping) intervals.
  const windows = [];
  for (let k = 0; k < n; k++) {
    const tau = (((offsets[k] - dists[k] / cfg.cruiseSpeed) % C) + C) % C;
    const g = Math.min(greens[k], C); // green cannot exceed cycle
    const end = tau + g;
    if (end <= C) {
      windows.push([[tau, end]]);
    } else {
      // Wraps around the cycle boundary: split into two linear intervals
      windows.push([[tau, C], [0, end - C]]);
    }
  }

  // Intersect all windows. Start with the first window's intervals,
  // then repeatedly intersect with each subsequent window.
  let current = windows[0].map(([a, b]) => [a, b]);
  for (let k = 1; k < n; k++) {
    const next = [];
    for (const [a1, b1] of current) {
      for (const [a2, b2] of windows[k]) {
        const lo = Math.max(a1, a2);
        const hi = Math.min(b1, b2);
        if (hi > lo) next.push([lo, hi]);
      }
    }
    current = next;
    if (current.length === 0) break;
  }

  const bandwidth = current.reduce((sum, [a, b]) => sum + (b - a), 0);
  const maxPossible = Math.min(...greens.map((g) => Math.min(g, C)));
  const efficiency = maxPossible > 0 ? bandwidth / maxPossible : 0;
  return { bandwidth: round(bandwidth, 2), efficiency: round(efficiency, 4) };
}

/**
 * Brute-force offset optimizer: search offset of each intersection
 * (relative to first, which is fixed at 0) on a grid to maximize
 * progression bandwidth. Deterministic grid search.
 *
 * @param {object} cfg - corridor config (numIntersections, spacings, cruiseSpeed, cycleLength)
 * @param {number[]} greens - green duration per intersection (s)
 * @param {number} [gridStep] - search grid step (s), default 2
 * @returns {{ offsets: number[], bandwidth: number, efficiency: number }}
 */
export function optimizeOffsets(cfg, greens, gridStep = 2) {
  const C = cfg.cycleLength;
  const n = cfg.numIntersections;
  const validation = validateCorridor(cfg);
  if (!validation.valid) {
    throw new Error("Invalid corridor: " + validation.errors.join("; "));
  }

  // First intersection offset fixed at 0 (reference).
  // Search offsets for intersections 1..n-1 on a grid.
  const grid = [];
  for (let o = 0; o < C; o += gridStep) grid.push(o);

  let best = { offsets: new Array(n).fill(0), bandwidth: -1, efficiency: 0 };

  // For small n, do full grid search. For larger n, use coordinate descent.
  if (n <= 4) {
    // Full grid search over n-1 free offsets
    const search = (idx, current) => {
      if (idx === n) {
        const { bandwidth, efficiency } = progressionBandwidth(cfg, current, greens);
        if (bandwidth > best.bandwidth) {
          best = { offsets: [...current], bandwidth, efficiency };
        }
        return;
      }
      if (idx === 0) {
        current[0] = 0;
        search(1, current);
        return;
      }
      for (const o of grid) {
        current[idx] = o;
        search(idx + 1, current);
      }
    };
    search(0, new Array(n).fill(0));
  } else {
    // Coordinate descent for n=5,6 to keep it CPU-light
    const current = new Array(n).fill(0);
    // Initialize with ideal offsets
    const dists = cumulativeDistances(cfg.spacings);
    for (let k = 0; k < n; k++) {
      current[k] = idealOffset(dists[k], cfg.cruiseSpeed, C);
    }
    let improved = true;
    let iter = 0;
    while (improved && iter < 20) {
      improved = false;
      iter++;
      for (let k = 1; k < n; k++) {
        let bestO = current[k];
        let bestBW = progressionBandwidth(cfg, current, greens).bandwidth;
        for (const o of grid) {
          const saved = current[k];
          current[k] = o;
          const { bandwidth } = progressionBandwidth(cfg, current, greens);
          if (bandwidth > bestBW) {
            bestBW = bandwidth;
            bestO = o;
          }
          current[k] = saved;
        }
        if (bestO !== current[k]) {
          current[k] = bestO;
          improved = true;
        }
      }
    }
    const { bandwidth, efficiency } = progressionBandwidth(cfg, current, greens);
    best = { offsets: [...current], bandwidth, efficiency };
  }

  return {
    offsets: best.offsets.map((o) => round(o, 2)),
    bandwidth: round(best.bandwidth, 2),
    efficiency: round(best.efficiency, 4),
  };
}

/**
 * Generate vehicle trajectory for time-space diagram.
 * Returns array of { t, x } points for a vehicle entering at time t0
 * traveling at cruise speed, stopping at red lights.
 *
 * @param {object} cfg - corridor config
 * @param {number[]} offsets - signal offsets
 * @param {number[]} greens - green durations
 * @param {number} t0 - entry time (s)
 * @param {number} [tMax] - max time to simulate (s)
 * @returns {{ points: {t:number, x:number}[], stops: number, totalDelay: number }}
 */
export function generateTrajectory(cfg, offsets, greens, t0, tMax = 300) {
  const C = cfg.cycleLength;
  const dists = cumulativeDistances(cfg.spacings);
  const n = cfg.numIntersections;
  const v = cfg.cruiseSpeed;
  const totalDist = dists[n - 1];

  const points = [];
  let t = t0;
  let x = 0;
  let stops = 0;
  let totalDelay = 0;

  // At the entry point (intersection 0 at x=0), wait for green before departing.
  const phase0 = (((t - offsets[0]) % C) + C) % C;
  if (phase0 >= greens[0]) {
    const waitTime = C - phase0;
    points.push({ t: round(t, 2), x: 0 });
    t += waitTime;
    totalDelay += waitTime;
    stops++;
    points.push({ t: round(t, 2), x: 0 });
  } else {
    points.push({ t: round(t, 2), x: 0 });
  }

  let nextIdx = 1; // next intersection index to reach

  while (t < tMax && x < totalDist) {
    // Distance to next intersection
    const targetX = nextIdx < n ? dists[nextIdx] : totalDist;
    const distToGo = targetX - x;
    const timeToGo = distToGo / v;

    // Check signal state at next intersection when we arrive
    const arrivalT = t + timeToGo;
    if (nextIdx < n) {
      const phase = (((arrivalT - offsets[nextIdx]) % C) + C) % C;
      const isGreen = phase < greens[nextIdx];

      if (!isGreen) {
        // Must stop: wait until green
        const waitTime = C - phase;
        // Advance to intersection, then wait
        t = arrivalT;
        x = targetX;
        points.push({ t: round(t, 2), x: round(x, 1) });
        // Wait at red
        t += waitTime;
        totalDelay += waitTime;
        stops++;
        points.push({ t: round(t, 2), x: round(x, 1) });
        nextIdx++;
        continue;
      }
    }

    // Proceed through (or to end)
    t = arrivalT;
    x = targetX;
    points.push({ t: round(t, 2), x: round(x, 1) });
    nextIdx++;
  }

  return {
    points,
    stops,
    totalDelay: round(totalDelay, 2),
    travelTime: round(t - t0, 2),
  };
}

/**
 * Generate multiple trajectories for time-space diagram visualization.
 * @param {object} cfg
 * @param {number[]} offsets
 * @param {number[]} greens
 * @param {number} numVehicles
 * @param {number} headway - headway between vehicle entries (s)
 * @returns {object[]} array of trajectory results
 */
export function generatePlatoon(cfg, offsets, greens, numVehicles, headway = 5) {
  const results = [];
  for (let i = 0; i < numVehicles; i++) {
    results.push(generateTrajectory(cfg, offsets, greens, i * headway));
  }
  return results;
}

/**
 * Full green-wave analysis for a corridor.
 * @param {object} cfg - { numIntersections, spacings, cruiseSpeed, cycleLength }
 * @param {number[]} greens - green duration per intersection (s)
 * @returns {object} complete analysis
 */
export function analyzeGreenWave(cfg, greens) {
  const validation = validateCorridor(cfg);
  if (!validation.valid) {
    throw new Error("Invalid corridor: " + validation.errors.join("; "));
  }
  const dists = cumulativeDistances(cfg.spacings);
  const ideal = corridorOffsets(cfg);
  const idealBW = progressionBandwidth(cfg, ideal, greens);
  const optimized = optimizeOffsets(cfg, greens);

  // Before/after comparison: before = all offsets zero, representing an
  // uncoordinated corridor where all signals happen to be simultaneous.
  // Real uncoordinated signals would have arbitrary non-zero offsets;
  // zero-offset is the simplest deterministic baseline and yields zero
  // progression bandwidth for multi-intersection corridors.
  const beforeOffsets = new Array(cfg.numIntersections).fill(0);
  const beforeBW = progressionBandwidth(cfg, beforeOffsets, greens);

  // Sample platoon stats
  const platoonBefore = generatePlatoon(cfg, beforeOffsets, greens, 10, 5);
  const platoonAfter = generatePlatoon(cfg, optimized.offsets, greens, 10, 5);

  const avgStops = (p) => p.reduce((a, t) => a + t.stops, 0) / p.length;
  const avgDelay = (p) => p.reduce((a, t) => a + t.totalDelay, 0) / p.length;

  return {
    corridor: {
      numIntersections: cfg.numIntersections,
      totalLength: round(dists[dists.length - 1], 1),
      cruiseSpeed: cfg.cruiseSpeed,
      cycleLength: cfg.cycleLength,
      spacings: cfg.spacings,
      cumulativeDistances: dists.map((d) => round(d, 1)),
    },
    before: {
      offsets: beforeOffsets,
      bandwidth: beforeBW.bandwidth,
      efficiency: beforeBW.efficiency,
      avgStops: round(avgStops(platoonBefore), 2),
      avgDelay: round(avgDelay(platoonBefore), 2),
    },
    ideal: {
      offsets: ideal,
      bandwidth: idealBW.bandwidth,
      efficiency: idealBW.efficiency,
    },
    optimized: {
      offsets: optimized.offsets,
      bandwidth: optimized.bandwidth,
      efficiency: optimized.efficiency,
      avgStops: round(avgStops(platoonAfter), 2),
      avgDelay: round(avgDelay(platoonAfter), 2),
    },
    improvement: {
      bandwidthGain: round(optimized.bandwidth - beforeBW.bandwidth, 2),
      stopsReduction: round(avgStops(platoonBefore) - avgStops(platoonAfter), 2),
      delayReduction: round(avgDelay(platoonBefore) - avgDelay(platoonAfter), 2),
    },
  };
}
