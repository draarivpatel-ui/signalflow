import { round } from "./rng.js";
import { intersectionTimingPlan, websterCycle } from "./webster.js";

/**
 * Webster Cycle-Length Sensitivity Sweep.
 *
 * Sweeps candidate corridor cycle lengths through the existing deterministic
 * Webster + HCM delay engine (intersectionTimingPlan with a fixed cycle
 * length) and reports the classic traffic-engineering delay U-curve:
 * uniform delay (d1) rises with cycle length while overflow delay (d2)
 * falls, so total average delay bottoms out near the Webster optimal
 * cycle length C_opt.
 *
 * Zero fabricated numbers: every delay value comes from webster.js.
 * Zero DOM access, zero randomness, fully deterministic.
 */

export const CYCLE_SWEEP_MIN = 35;
export const CYCLE_SWEEP_MAX = 120;
export const CYCLE_SWEEP_STEP = 5;

/**
 * Grid of candidate cycle lengths: CYCLE_SWEEP_MIN to CYCLE_SWEEP_MAX
 * in CYCLE_SWEEP_STEP steps (35s to 120s in 5s steps by default).
 * @returns {number[]}
 */
export function cycleSweepGrid() {
  const grid = [];
  for (let c = CYCLE_SWEEP_MIN; c <= CYCLE_SWEEP_MAX; c += CYCLE_SWEEP_STEP) {
    grid.push(c);
  }
  return grid;
}

/**
 * Build the sweep context for a Webster params object of the shape
 * { lostTimePerPhase, phases: [{ name, q, s }] } (same shape the rest of
 * the app passes to intersectionTimingPlan).
 *
 * Candidate cycle lengths are the 5s grid plus the exact Webster optimal
 * cycle length C_opt (when finite) plus the current active cycle length
 * (when no existing candidate already rounds to it at 0.1s precision).
 *
 * @param {object} websterParams
 * @returns {{ websterParams: object, candidates: number[],
 *   cycleOptExact: number|null, activeCycleLength: number,
 *   oversaturated: boolean, sumY: number, sumQ: number,
 *   totalLostTime: number }}
 */
export function cycleSweepContext(websterParams) {
  const phases = websterParams.phases;
  const numPhases = phases.length;
  const lostTimePerPhase = websterParams.lostTimePerPhase ?? 4;
  const flowRatios = phases.map((p) => p.q / p.s);
  const Y = flowRatios.reduce((a, b) => a + b, 0);
  const cycle = websterCycle(lostTimePerPhase, numPhases, Y);
  const basePlan = intersectionTimingPlan(websterParams);
  const activeCycleLength = basePlan.cycleLength;
  const cycleOptExact = Number.isFinite(cycle.cycleOpt) ? cycle.cycleOpt : null;
  const sumQ = phases.reduce((a, p) => a + p.q, 0);

  const candidates = cycleSweepGrid();
  if (cycleOptExact != null) candidates.push(cycleOptExact);
  const activeKey = round(activeCycleLength, 1);
  if (!candidates.some((c) => round(c, 1) === activeKey)) {
    candidates.push(activeCycleLength);
  }
  const unique = [...new Set(candidates)].sort((a, b) => a - b);

  return {
    websterParams,
    candidates: unique,
    cycleOptExact,
    activeCycleLength,
    oversaturated: cycle.oversaturated === true,
    sumY: round(Y, 4),
    sumQ,
    totalLostTime: lostTimePerPhase * numPhases,
  };
}

/**
 * Run the deterministic engine at one fixed cycle length and shape the
 * result into a sweep point. d1 and d2 are volume-weighted averages across
 * phases (weights q_i / sum(q)); totalDelay is the engine's own
 * intersectionDelay for that fixed cycle, so nothing is fabricated.
 *
 * @param {object} ctx - result of cycleSweepContext
 * @param {number} C - candidate cycle length (s)
 * @returns {{ cycleLength: number, d1: number, d2: number,
 *   totalDelay: number, los: string, maxX: number, oversaturated: boolean,
 *   unbounded: boolean, isOptimal: boolean, isActive: boolean }}
 */
export function cycleSweepPointAt(ctx, C) {
  const plan = intersectionTimingPlan({ ...ctx.websterParams, fixedCycleLength: C });
  const totalQ = ctx.sumQ;

  let d1w = 0;
  let d2w = 0;
  let maxX = 0;
  for (const p of plan.phases) {
    if (p.X > maxX) maxX = p.X;
    if (p.q <= 0 || totalQ <= 0) continue;
    const w = p.q / totalQ;
    d1w += p.d1 * w;
    if (p.d2 === Infinity) {
      d2w = Infinity;
    } else if (d2w !== Infinity) {
      d2w += p.d2 * w;
    }
  }

  const totalDelay = plan.intersectionDelay;
  return {
    cycleLength: C,
    d1: round(d1w, 2),
    d2: d2w === Infinity ? Infinity : round(d2w, 2),
    totalDelay,
    los: plan.intersectionLos,
    maxX: maxX === Infinity ? Infinity : round(maxX, 3),
    oversaturated: plan.oversaturated === true,
    unbounded: totalDelay === Infinity,
    isOptimal: ctx.cycleOptExact != null && C === ctx.cycleOptExact,
    isActive: round(C, 1) === round(ctx.activeCycleLength, 1),
  };
}

/**
 * Full cycle-length sensitivity sweep for a Webster params object.
 *
 * @param {object} websterParams
 * @returns {{ points: object[], candidates: number[],
 *   cycleOptExact: number|null, activeCycleLength: number,
 *   oversaturated: boolean, sumY: number, sumQ: number,
 *   minPoint: object|null }} minPoint is the finite-delay point with the
 *   lowest totalDelay (ties break toward the shorter cycle); null when
 *   every candidate is unbounded.
 */
export function cycleLengthSweep(websterParams) {
  const ctx = cycleSweepContext(websterParams);
  const points = ctx.candidates.map((C) => cycleSweepPointAt(ctx, C));

  let minPoint = null;
  for (const p of points) {
    if (!Number.isFinite(p.totalDelay)) continue;
    if (
      minPoint == null ||
      p.totalDelay < minPoint.totalDelay ||
      (p.totalDelay === minPoint.totalDelay && p.cycleLength < minPoint.cycleLength)
    ) {
      minPoint = p;
    }
  }

  return {
    points,
    candidates: ctx.candidates,
    cycleOptExact: ctx.cycleOptExact,
    activeCycleLength: ctx.activeCycleLength,
    oversaturated: ctx.oversaturated,
    sumY: ctx.sumY,
    sumQ: ctx.sumQ,
    minPoint,
  };
}

/**
 * Plain-English takeaway for the sweep, generated only from engine-computed
 * values. Explains why too-short cycles blow up overflow delay (d2) while
 * too-long cycles inflate uniform red-wait (d1) and pedestrian wait.
 *
 * @param {object} sweep - result of cycleLengthSweep
 * @returns {string}
 */
export function cycleSweepTakeaway(sweep) {
  const pts = sweep.points;
  if (pts.length === 0) return "";
  const fmt = (v) => (v === Infinity ? "unbounded" : Number(v).toFixed(1));

  if (sweep.sumQ <= 0) {
    return "No vehicle demand in this scenario, so every candidate cycle length gives zero delay. Add flow to see the delay U-curve.";
  }

  const gridMin = pts.find((p) => p.cycleLength === CYCLE_SWEEP_MIN) || pts[0];
  const gridMax = pts.find((p) => p.cycleLength === CYCLE_SWEEP_MAX) || pts[pts.length - 1];

  if (sweep.oversaturated) {
    let d2lo = Infinity;
    let d2hi = 0;
    for (const p of pts) {
      if (!Number.isFinite(p.d2)) continue;
      if (p.d2 < d2lo) d2lo = p.d2;
      if (p.d2 > d2hi) d2hi = p.d2;
    }
    const last = pts[pts.length - 1];
    let text =
      `This corridor is oversaturated (sum of flow ratios Y = ${sweep.sumY} >= 1), so no cycle length can clear the demand. ` +
      `Overflow delay d2 stays between ${fmt(d2lo)} and ${fmt(d2hi)} s/veh at every candidate, and total delay only falls as cycles lengthen ` +
      `(from ${fmt(gridMin.totalDelay)} s/veh at ${fmt(gridMin.cycleLength)}s to ${fmt(gridMax.totalDelay)} s/veh at ${fmt(gridMax.cycleLength)}s)`;
    if (last.cycleLength > CYCLE_SWEEP_MAX) {
      text += `, reaching ${fmt(last.totalDelay)} s/veh at the ${fmt(last.cycleLength)}s active clamp`;
    }
    text += ". The fix is lower demand or more capacity, not retiming.";
    return text;
  }

  const opt = pts.find((p) => p.isOptimal) || null;
  const parts = [];
  parts.push(
    `Too-short cycles starve green time, so overflow delay d2 explodes: it falls from ${fmt(gridMin.d2)} s/veh at ${fmt(gridMin.cycleLength)}s to ${fmt(gridMax.d2)} s/veh at ${fmt(gridMax.cycleLength)}s as cycles lengthen.`
  );
  parts.push(
    `Too-long cycles inflate uniform red-wait d1 and pedestrian wait: d1 rises from ${fmt(gridMin.d1)} to ${fmt(gridMax.d1)} s/veh over the same range.`
  );
  if (opt && sweep.minPoint) {
    const pct =
      sweep.minPoint.totalDelay > 0
        ? ((opt.totalDelay - sweep.minPoint.totalDelay) / sweep.minPoint.totalDelay) * 100
        : 0;
    parts.push(
      `Total delay bottoms out near the Webster optimum C_opt = ${fmt(opt.cycleLength)}s (${fmt(opt.totalDelay)} s/veh), within ${pct.toFixed(1)}% of the sweep minimum of ${fmt(sweep.minPoint.totalDelay)} s/veh at ${fmt(sweep.minPoint.cycleLength)}s.`
    );
  }
  return parts.join(" ");
}
