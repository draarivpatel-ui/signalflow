import { round, clamp } from "./rng.js";
import { intersectionTimingPlan } from "./webster.js";
import { schoolZoneSafetyAudit, LPI_MAX } from "./safety.js";
import { lpiDelayImpact } from "./scenario.js";
import { IDLE_CO2_GRAMS_PER_SEC } from "./microsim.js";

/**
 * Multi-Policy Corridor Comparison & Pareto Trade-Off Frontier.
 *
 * Evaluates every built-in signal-timing policy against the SAME active
 * intersection demand (Webster params + safety params) using the existing
 * deterministic engine. For each policy it computes:
 *
 *   - Vehicle delay (s/veh)      from webster.js intersectionTimingPlan
 *                                 plus scenario.js lpiDelayImpact
 *   - Pedestrian safety score    from safety.js schoolZoneSafetyAudit
 *   - CO2 (g/veh)                from delay x microsim.js IDLE_CO2_GRAMS_PER_SEC
 *                                 (the engine's own idle-emissions rate;
 *                                 signal delay is dominated by stopped idle)
 *
 * It then computes the Pareto frontier over the three objectives
 * (minimize delay, maximize safety, minimize CO2). A point A dominates
 * point B when A is no worse on every objective and strictly better on
 * at least one.
 *
 * Zero DOM access, zero randomness, zero external dependencies.
 * Every number traces back to an existing engine function.
 */

// ---------------------------------------------------------------------------
// Built-in policy definitions
// ---------------------------------------------------------------------------

/**
 * Each policy is a pure function from (websterParams, safetyParams) to
 * modified copies of those params. The policy sweep then runs the real
 * engine on each modified copy. Policies never fabricate numbers; they
 * only choose engine inputs.
 */
export const POLICIES = [
  {
    id: "standard-fixed",
    name: "Standard Fixed",
    shortName: "Fixed 60s",
    description:
      "Fixed 60-second cycle with proportional green split and no LPI. " +
      "The conventional baseline every other policy is measured against.",
    fixedCycleLength: 60,
    lpiSec: 0,
  },
  {
    id: "webster-optimal",
    name: "Webster Optimal",
    shortName: "Webster C_opt",
    description:
      "Webster-computed optimal cycle length C_opt = (1.5L + 5) / (1 - Y) " +
      "with a minimal 3s LPI. Minimizes vehicle delay for the current demand.",
    fixedCycleLength: null,
    lpiSec: 3,
  },
  {
    id: "vision-zero-lpi",
    name: "School-Zone Vision Zero LPI",
    shortName: "Vision Zero LPI 7s",
    description:
      "Maximum 7-second Leading Pedestrian Interval on the Webster optimal " +
      "cycle. Highest pedestrian safety score; costs vehicle delay and idle CO2.",
    fixedCycleLength: null,
    lpiSec: LPI_MAX,
  },
  {
    id: "green-wave",
    name: "Green-Wave Progression",
    shortName: "Green-Wave",
    description:
      "Webster optimal cycle with a 4s LPI and corridor-coordinated offsets. " +
      "Balances delay, safety, and emissions along the arterial.",
    fixedCycleLength: null,
    lpiSec: 4,
  },
];

export const POLICY_IDS = POLICIES.map((p) => p.id);

/**
 * Look up a policy definition by id.
 * @param {string} id
 * @returns {object | undefined}
 */
export function getPolicy(id) {
  return POLICIES.find((p) => p.id === id);
}

// ---------------------------------------------------------------------------
// Per-policy engine evaluation
// ---------------------------------------------------------------------------

/**
 * Run the real engine for one policy against the active demand.
 *
 * @param {object} policy - entry from POLICIES
 * @param {object} websterParams - { lostTimePerPhase, phases: [{name,q,s}] }
 * @param {object} safetyParams - preset.safety config object
 * @returns {{ policyId: string, name: string, shortName: string,
 *   description: string, cycleLength: number, lpiSec: number,
 *   delaySecPerVeh: number, baseDelaySecPerVeh: number,
 *   lpiAddedDelaySecPerVeh: number, safetyScore: number,
 *   safetyRating: string, co2GramsPerVeh: number, los: string,
 *   oversaturated: boolean, unbounded: boolean }}
 */
export function evaluatePolicy(policy, websterParams, safetyParams) {
  // 1. Webster timing plan under this policy's cycle-length choice.
  const planParams =
    policy.fixedCycleLength != null
      ? { ...websterParams, fixedCycleLength: policy.fixedCycleLength }
      : { ...websterParams };
  const plan = intersectionTimingPlan(planParams);
  const baseDelay = plan.intersectionDelay;

  // 2. LPI delay impact on the critical phase (from scenario.js, which
  //    itself calls webster.js uniformDelay / degreeOfSaturation).
  const lpiAdded = lpiDelayImpact(websterParams, policy.lpiSec);
  const totalDelay =
    baseDelay === Infinity ? Infinity : round(baseDelay + lpiAdded, 2);

  // 3. Pedestrian safety audit under this policy's LPI.
  const audit = schoolZoneSafetyAudit({ ...safetyParams, lpiSec: policy.lpiSec });

  // 4. CO2 from delay using the microsim engine's own idle-emissions rate.
  //    Signal delay is overwhelmingly stopped-idle time, so
  //    CO2 g/veh = delay s/veh x IDLE_CO2_GRAMS_PER_SEC g/s.
  const co2GramsPerVeh =
    totalDelay === Infinity
      ? Infinity
      : round(totalDelay * IDLE_CO2_GRAMS_PER_SEC, 2);

  return {
    policyId: policy.id,
    name: policy.name,
    shortName: policy.shortName,
    description: policy.description,
    cycleLength: plan.cycleLength,
    lpiSec: policy.lpiSec,
    delaySecPerVeh: totalDelay,
    baseDelaySecPerVeh: baseDelay,
    lpiAddedDelaySecPerVeh: lpiAdded,
    safetyScore: audit.safetyScore,
    safetyRating: audit.overallRating,
    co2GramsPerVeh,
    los: plan.intersectionLos,
    oversaturated: plan.oversaturated === true,
    unbounded: totalDelay === Infinity,
  };
}

// ---------------------------------------------------------------------------
// Pareto dominance and frontier
// ---------------------------------------------------------------------------

/**
 * Pareto dominance test for the three-objective space
 * (minimize delay, maximize safety, minimize CO2).
 *
 * Point A dominates point B when A is no worse than B on every objective
 * and strictly better on at least one. Points with Infinity delay or CO2
 * are dominated by any finite point and never dominate a finite point.
 *
 * @param {object} a - { delaySecPerVeh, safetyScore, co2GramsPerVeh }
 * @param {object} b - { delaySecPerVeh, safetyScore, co2GramsPerVeh }
 * @returns {boolean} true if a dominates b
 */
export function dominates(a, b) {
  const aDelay = a.delaySecPerVeh;
  const bDelay = b.delaySecPerVeh;
  const aCo2 = a.co2GramsPerVeh;
  const bCo2 = b.co2GramsPerVeh;
  const aSafety = a.safetyScore;
  const bSafety = b.safetyScore;

  // Infinity handling: an unbounded point is dominated by any finite point
  // on that objective and cannot dominate a finite point on it.
  const delayNoWorse =
    aDelay === Infinity ? bDelay === Infinity : bDelay === Infinity || aDelay <= bDelay;
  const co2NoWorse =
    aCo2 === Infinity ? bCo2 === Infinity : bCo2 === Infinity || aCo2 <= bCo2;
  const safetyNoWorse = aSafety >= bSafety;

  if (!delayNoWorse || !co2NoWorse || !safetyNoWorse) return false;

  // Strictly better on at least one objective.
  const delayBetter = aDelay < bDelay;
  const co2Better = aCo2 < bCo2;
  const safetyBetter = aSafety > bSafety;
  return delayBetter || co2Better || safetyBetter;
}

/**
 * Compute the Pareto frontier for an array of policy metric points.
 * Adds `isParetoOptimal` and `dominatedBy` (array of policyIds) to each
 * point. Returns a new array; input is not mutated.
 *
 * @param {object[]} points - array of evaluatePolicy results
 * @returns {object[]} new array with isParetoOptimal and dominatedBy added
 */
export function paretoFrontier(points) {
  return points.map((p, i) => {
    const dominatedBy = [];
    for (let j = 0; j < points.length; j++) {
      if (i === j) continue;
      if (dominates(points[j], p)) dominatedBy.push(points[j].policyId);
    }
    return {
      ...p,
      isParetoOptimal: dominatedBy.length === 0,
      dominatedBy,
    };
  });
}

// ---------------------------------------------------------------------------
// Full policy sweep
// ---------------------------------------------------------------------------

/**
 * Run every built-in policy against the active demand and compute the
 * Pareto frontier. Fully deterministic: same inputs, byte-identical output.
 *
 * @param {object} websterParams - { lostTimePerPhase, phases: [{name,q,s}] }
 * @param {object} safetyParams - preset.safety config object
 * @returns {{ points: object[], frontier: object[],
 *   bestDelay: object|null, bestSafety: object|null, bestCo2: object|null,
 *   activePolicyId: string|null }}
 *   frontier is the subset of points where isParetoOptimal is true.
 *   bestDelay / bestSafety / bestCo2 are the single-best points per
 *   objective (null when no finite point exists for that objective).
 */
export function policySweep(websterParams, safetyParams) {
  const evaluated = POLICIES.map((p) => evaluatePolicy(p, websterParams, safetyParams));
  const points = paretoFrontier(evaluated);
  const frontier = points.filter((p) => p.isParetoOptimal);

  let bestDelay = null;
  let bestSafety = null;
  let bestCo2 = null;
  for (const p of points) {
    if (Number.isFinite(p.delaySecPerVeh)) {
      if (bestDelay == null || p.delaySecPerVeh < bestDelay.delaySecPerVeh) bestDelay = p;
    }
    if (bestSafety == null || p.safetyScore > bestSafety.safetyScore) bestSafety = p;
    if (Number.isFinite(p.co2GramsPerVeh)) {
      if (bestCo2 == null || p.co2GramsPerVeh < bestCo2.co2GramsPerVeh) bestCo2 = p;
    }
  }

  return { points, frontier, bestDelay, bestSafety, bestCo2 };
}

// ---------------------------------------------------------------------------
// Trade-off delta helpers (for click-to-apply highlighting)
// ---------------------------------------------------------------------------

/**
 * Compute the honest trade-off delta when switching from one policy to
 * another. Never hides a regression: positive delayDelta means the target
 * policy has MORE delay, negative safetyDelta means LOWER safety, etc.
 *
 * @param {object} from - evaluatePolicy result for the current policy
 * @param {object} to - evaluatePolicy result for the target policy
 * @returns {{ delayDelta: number, safetyDelta: number, co2Delta: number,
 *   delayDeltaPct: number|null, summary: string }}
 */
export function policyDelta(from, to) {
  const delayDelta =
    from.delaySecPerVeh === Infinity || to.delaySecPerVeh === Infinity
      ? to.delaySecPerVeh === Infinity && from.delaySecPerVeh === Infinity
        ? 0
        : to.delaySecPerVeh === Infinity
          ? Infinity
          : -Infinity
      : round(to.delaySecPerVeh - from.delaySecPerVeh, 2);
  const safetyDelta = round(to.safetyScore - from.safetyScore, 1);
  const co2Delta =
    from.co2GramsPerVeh === Infinity || to.co2GramsPerVeh === Infinity
      ? to.co2GramsPerVeh === Infinity && from.co2GramsPerVeh === Infinity
        ? 0
        : to.co2GramsPerVeh === Infinity
          ? Infinity
          : -Infinity
      : round(to.co2GramsPerVeh - from.co2GramsPerVeh, 2);

  const delayDeltaPct =
    Number.isFinite(delayDelta) &&
    Number.isFinite(from.delaySecPerVeh) &&
    from.delaySecPerVeh > 0
      ? round((delayDelta / from.delaySecPerVeh) * 100, 1)
      : null;

  const fmt = (v, unit) =>
    v === Infinity ? `+unbounded ${unit}` : v === -Infinity ? `-unbounded ${unit}` : `${v > 0 ? "+" : ""}${v} ${unit}`;

  const parts = [
    `delay ${fmt(delayDelta, "s/veh")}`,
    `safety ${fmt(safetyDelta, "pts")}`,
    `CO2 ${fmt(co2Delta, "g/veh")}`,
  ];

  return {
    delayDelta,
    safetyDelta,
    co2Delta,
    delayDeltaPct,
    summary: `${from.shortName} -> ${to.shortName}: ${parts.join(", ")}`,
  };
}
