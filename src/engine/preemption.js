import { clamp, round } from "./rng.js";
import {
  intersectionTimingPlan,
  uniformDelay,
  overflowDelay,
  degreeOfSaturation,
  levelOfService,
} from "./webster.js";
import { pedClearanceTime, checkMutcdCompliance } from "./safety.js";
import { IDLE_CO2_GRAMS_PER_SEC } from "./microsim.js";

/**
 * Emergency Vehicle Preemption (EVP) & Transit Signal Priority (TSP)
 * Impact Lab.
 *
 * Evaluates the engineering trade-offs when a signal controller grants
 * priority to an emergency vehicle or transit bus:
 *
 *   - Green Extension: the priority phase already has green; its green is
 *     held for `durationSec` extra seconds, taken proportionally from all
 *     non-priority phases within the same cycle.
 *   - Early Green (red truncation): the priority phase is currently red;
 *     the conflicting green phase is truncated by `durationSec` seconds
 *     and the priority phase receives green immediately.
 *
 * For each scenario the module computes, using only the existing
 * deterministic engine functions:
 *
 *   - Corridor delay impact on non-priority traffic (Webster/HCM delay
 *     recomputed with reallocated green splits)
 *   - Pedestrian clearance safety: whether the truncated phase still
 *     provides the MUTCD-required WALK + FDW intervals
 *   - Queue recovery time: seconds needed to discharge the extra queue
 *     that accumulates on non-priority approaches during preemption
 *   - Priority vehicle time savings: estimated reduction in stopped delay
 *     for the emergency vehicle or bus
 *   - Idle CO2 impact from the added non-priority delay
 *
 * Zero DOM access, zero randomness, zero external dependencies.
 * Every number traces back to webster.js, safety.js, or microsim.js.
 */

export const PREEMPTION_MODES = ["none", "green-extension", "early-green"];

export const PREEMPTION_DURATION_MIN = 0;
export const PREEMPTION_DURATION_MAX = 30;
export const PREEMPTION_DURATION_STEP = 5;

export const PREEMPTION_SWEEP_VALUES = [0, 5, 10, 15, 20, 25, 30];

// Average remaining red time for a uniformly arriving vehicle on a phase
// with green g and cycle C is (C - g) / 2. This is the standard Webster
// uniform-arrival assumption already used by uniformDelay in webster.js.

/**
 * Validate a preemption mode string.
 * @param {string} mode
 * @returns {boolean}
 */
export function isValidMode(mode) {
  return PREEMPTION_MODES.includes(mode);
}

/**
 * Clamp a preemption duration to the valid range.
 * @param {number} durationSec
 * @returns {number}
 */
export function clampDuration(durationSec) {
  if (!Number.isFinite(durationSec)) return 0;
  return clamp(Math.round(durationSec), PREEMPTION_DURATION_MIN, PREEMPTION_DURATION_MAX);
}

/**
 * Reallocate green splits within a fixed cycle length to grant priority
 * to one phase. Returns a new phases array; input is not mutated.
 *
 * The priority phase gains `durationSec` of green. Every non-priority
 * phase loses green proportionally to its current share of non-priority
 * green, so the total effective green across all phases is unchanged and
 * the cycle length is preserved.
 *
 * @param {object} plan - result of intersectionTimingPlan
 * @param {number} priorityPhaseIdx - index into plan.phases
 * @param {number} durationSec - seconds of green to reallocate
 * @returns {{ phases: object[], priorityPhaseIdx: number, durationSec: number }}
 */
export function reallocateGreens(plan, priorityPhaseIdx, durationSec) {
  const phases = plan.phases;
  const n = phases.length;
  const idx = clamp(Math.round(priorityPhaseIdx), 0, n - 1);
  const D = clampDuration(durationSec);
  const C = plan.cycleLength;

  if (D <= 0 || n <= 1) {
    return {
      phases: phases.map((p) => ({ ...p })),
      priorityPhaseIdx: idx,
      durationSec: D,
    };
  }

  // Total green currently assigned to non-priority phases.
  let nonPriorityGreen = 0;
  for (let i = 0; i < n; i++) {
    if (i !== idx) nonPriorityGreen += phases[i].g;
  }

  // The priority phase can gain at most enough green to reach the cycle
  // length minus its share of lost time. Cap the reallocation so no
  // non-priority phase is driven below 1 second of green.
  const maxGain = Math.max(0, nonPriorityGreen - (n - 1) * 1);
  const actualD = Math.min(D, maxGain, Math.max(0, C - phases[idx].g));

  if (actualD <= 0 || nonPriorityGreen <= 0) {
    return {
      phases: phases.map((p) => ({ ...p })),
      priorityPhaseIdx: idx,
      durationSec: 0,
    };
  }

  const result = phases.map((p, i) => {
    if (i === idx) {
      return { ...p, g: round(p.g + actualD, 2) };
    }
    const share = nonPriorityGreen > 0 ? p.g / nonPriorityGreen : 0;
    const reduction = actualD * share;
    return { ...p, g: round(Math.max(1, p.g - reduction), 2) };
  });

  return { phases: result, priorityPhaseIdx: idx, durationSec: round(actualD, 2) };
}

/**
 * Recompute per-phase delay and intersection delay after green
 * reallocation, using the same Webster/HCM functions as the baseline plan.
 *
 * @param {object} plan - baseline result of intersectionTimingPlan
 * @param {object[]} newPhases - phases with reallocated g values
 * @returns {{ phases: object[], intersectionDelay: number, intersectionLos: string }}
 */
export function recomputeDelay(plan, newPhases) {
  // Use the unrounded cycle length from the phase data (plan.cycleLength
  // is rounded to 0.1s for display). Each phase carries the exact C.
  const C = newPhases.length > 0 && typeof newPhases[0].C === "number"
    ? newPhases[0].C
    : plan.cycleLength;
  const totalQ = newPhases.reduce((a, p) => a + p.q, 0);

  const phases = newPhases.map((p) => {
    const capacity = p.s > 0 && p.g > 0 && C > 0 ? (p.s * p.g) / C : 0;
    const X = degreeOfSaturation(p.q, p.s, p.g, C);
    if (p.q <= 0) {
      return { ...p, capacity: round(capacity, 1), X: 0, d1: 0, d2: 0, delay: 0, los: "A" };
    }
    if (capacity <= 0) {
      return { ...p, capacity: 0, X: X === Infinity ? Infinity : round(X, 3), d1: 0, d2: Infinity, delay: Infinity, los: "F" };
    }
    const d1 = uniformDelay(C, p.g, X);
    const d2 = overflowDelay(X, capacity);
    const delay = d1 + d2;
    const los = levelOfService(delay);
    return {
      ...p,
      capacity: round(capacity, 1),
      X: X === Infinity ? Infinity : round(X, 3),
      d1: round(d1, 2),
      d2: d2 === Infinity ? Infinity : round(d2, 2),
      delay: delay === Infinity ? Infinity : round(delay, 2),
      los,
    };
  });

  let weightedDelay = 0;
  let hasInfinite = false;
  if (totalQ > 0) {
    for (const r of phases) {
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
    phases,
    intersectionDelay: weightedDelay === Infinity ? Infinity : round(weightedDelay, 2),
    intersectionLos,
  };
}

/**
 * Compute the extra queue (vehicles) that accumulates on a non-priority
 * approach during a preemption of `durationSec` seconds, and the time
 * needed to discharge that queue after preemption ends.
 *
 * Model:
 *   extraQueueVeh = q * D / 3600           (arrivals during preemption)
 *   netDischarge  = (s - q) / 3600          (veh per second, s > q)
 *   recoverySec   = extraQueueVeh / netDischarge
 *
 * When s <= q the approach cannot clear the queue (oversaturated), so
 * recovery time is Infinity.
 *
 * @param {number} q - arrival flow (veh/hr)
 * @param {number} s - saturation flow (veh/hr)
 * @param {number} durationSec - preemption duration (s)
 * @returns {{ extraQueueVeh: number, recoverySec: number, oversaturated: boolean }}
 */
export function queueRecovery(q, s, durationSec) {
  const D = clampDuration(durationSec);
  if (q <= 0 || D <= 0) {
    return { extraQueueVeh: 0, recoverySec: 0, oversaturated: false };
  }
  const extraQueueVeh = (q * D) / 3600;
  if (s <= q) {
    return { extraQueueVeh: round(extraQueueVeh, 2), recoverySec: Infinity, oversaturated: true };
  }
  const netDischargePerSec = (s - q) / 3600;
  const recoverySec = extraQueueVeh / netDischargePerSec;
  return {
    extraQueueVeh: round(extraQueueVeh, 2),
    recoverySec: round(recoverySec, 1),
    oversaturated: false,
  };
}

/**
 * Check whether pedestrian clearance intervals still fit when a phase is
 * truncated by an early-green preemption.
 *
 * For early-green preemption, the conflicting phase loses `durationSec`
 * of green. If that phase serves a concurrent pedestrian crossing, the
 * remaining green must still cover the MUTCD WALK + FDW intervals.
 *
 * @param {object} safetyParams - preset.safety config object
 * @param {number} truncatedSec - seconds removed from the phase green
 * @param {number} phaseGreenSec - original green for the truncated phase
 * @returns {{ ok: boolean, requiredSec: number, remainingSec: number,
 *   shortfallSec: number }}
 */
export function pedClearanceMargin(safetyParams, truncatedSec, phaseGreenSec) {
  const clearance = pedClearanceTime(safetyParams.crossingWidthM);
  const requiredSec = clearance.walkIntervalSec + clearance.fdwSec;
  const remainingSec = Math.max(0, phaseGreenSec - clampDuration(truncatedSec));
  const shortfallSec = Math.max(0, requiredSec - remainingSec);
  return {
    ok: shortfallSec <= 0,
    requiredSec: round(requiredSec, 1),
    remainingSec: round(remainingSec, 1),
    shortfallSec: round(shortfallSec, 1),
  };
}

/**
 * Estimate the stopped-delay savings for the priority vehicle.
 *
 * Without preemption, a uniformly arriving priority vehicle waits on
 * average (C - g) / 2 seconds at the signal (the standard Webster
 * uniform-arrival assumption). With preemption of duration D, the
 * vehicle is served immediately, saving up to D seconds (it cannot save
 * more than the preemption grants).
 *
 * @param {number} cycleLength - cycle length C (s)
 * @param {number} priorityGreen - green for the priority phase (s)
 * @param {number} durationSec - preemption duration (s)
 * @returns {{ avgRedWaitSec: number, savingsSec: number }}
 */
export function priorityVehicleSavings(cycleLength, priorityGreen, durationSec) {
  const C = cycleLength;
  const g = clamp(priorityGreen, 0, C);
  const avgRedWait = Math.max(0, (C - g) / 2);
  const D = clampDuration(durationSec);
  const savings = Math.min(avgRedWait, D);
  return {
    avgRedWaitSec: round(avgRedWait, 1),
    savingsSec: round(savings, 1),
  };
}

/**
 * Full preemption impact analysis for one scenario.
 *
 * @param {object} websterParams - { lostTimePerPhase, phases: [{name,q,s}] }
 * @param {object} safetyParams - preset.safety config object
 * @param {object} config
 * @param {string} config.mode - "none" | "green-extension" | "early-green"
 * @param {number} config.durationSec - preemption duration (s)
 * @param {number} config.priorityPhaseIdx - index of the priority phase
 * @returns {object} full impact result
 */
export function preemptionImpact(websterParams, safetyParams, config) {
  const mode = isValidMode(config.mode) ? config.mode : "none";
  const durationSec = clampDuration(config.durationSec);
  const priorityPhaseIdx = clamp(
    Math.round(config.priorityPhaseIdx ?? 0),
    0,
    websterParams.phases.length - 1
  );

  // Baseline plan (no preemption).
  const basePlan = intersectionTimingPlan(websterParams);
  const baseDelay = basePlan.intersectionDelay;
  const C = basePlan.cycleLength;

  if (mode === "none" || durationSec <= 0) {
    const priorityPhase = basePlan.phases[priorityPhaseIdx];
    const savings = priorityVehicleSavings(C, priorityPhase.g, 0);
    return {
      mode,
      durationSec: 0,
      requestedDurationSec: durationSec,
      priorityPhaseIdx,
      priorityPhaseName: priorityPhase.name,
      cycleLength: C,
      baseDelaySecPerVeh: baseDelay,
      preemptionDelaySecPerVeh: baseDelay,
      delayDeltaSecPerVeh: 0,
      delayDeltaPct: 0,
      pedClearanceOk: true,
      pedClearanceRequiredSec: 0,
      pedClearanceRemainingSec: 0,
      pedClearanceShortfallSec: 0,
      maxQueueRecoverySec: 0,
      maxExtraQueueVeh: 0,
      priorityAvgRedWaitSec: savings.avgRedWaitSec,
      prioritySavingsSec: 0,
      idleCo2DeltaGramsPerVeh: 0,
      nonPriorityPhases: basePlan.phases
        .map((p, i) => ({ name: p.name, q: p.q, s: p.s, g: p.g, delay: p.delay, idx: i }))
        .filter((p) => p.idx !== priorityPhaseIdx),
      oversaturated: basePlan.oversaturated === true,
      unbounded: baseDelay === Infinity,
    };
  }

  // Reallocate greens and recompute delay.
  const realloc = reallocateGreens(basePlan, priorityPhaseIdx, durationSec);
  const actualD = realloc.durationSec;
  const recomputed = recomputeDelay(basePlan, realloc.phases);
  const newDelay = recomputed.intersectionDelay;

  const delayDelta =
    baseDelay === Infinity || newDelay === Infinity
      ? newDelay === Infinity && baseDelay === Infinity
        ? 0
        : newDelay === Infinity
          ? Infinity
          : -Infinity
      : round(newDelay - baseDelay, 2);

  const delayDeltaPct =
    Number.isFinite(delayDelta) && Number.isFinite(baseDelay) && baseDelay > 0
      ? round((delayDelta / baseDelay) * 100, 1)
      : null;

  // Pedestrian clearance check. For early-green, the truncated phase is
  // the non-priority phase with the largest green (most likely to be the
  // one currently serving traffic when preemption is requested). For
  // green-extension, ped clearance is not truncated (the priority phase
  // is extended, not cut), so the check passes trivially.
  let pedCheck = { ok: true, requiredSec: 0, remainingSec: 0, shortfallSec: 0 };
  if (mode === "early-green") {
    // Find the non-priority phase with the most green (the likely
    // conflicting phase being truncated).
    let maxGreenIdx = -1;
    let maxGreen = -1;
    for (let i = 0; i < realloc.phases.length; i++) {
      if (i === priorityPhaseIdx) continue;
      const origG = basePlan.phases[i].g;
      if (origG > maxGreen) {
        maxGreen = origG;
        maxGreenIdx = i;
      }
    }
    if (maxGreenIdx >= 0) {
      pedCheck = pedClearanceMargin(safetyParams, actualD, maxGreen);
    }
  } else {
    // Green extension: ped clearance on the priority approach is extended,
    // not truncated. Report the clearance requirement for context.
    const clearance = pedClearanceTime(safetyParams.crossingWidthM);
    pedCheck = {
      ok: true,
      requiredSec: round(clearance.walkIntervalSec + clearance.fdwSec, 1),
      remainingSec: round(clearance.walkIntervalSec + clearance.fdwSec, 1),
      shortfallSec: 0,
    };
  }

  // Queue recovery across all non-priority phases. Report the worst case.
  let maxRecoverySec = 0;
  let maxExtraQueueVeh = 0;
  const nonPriorityPhases = [];
  for (let i = 0; i < realloc.phases.length; i++) {
    if (i === priorityPhaseIdx) continue;
    const p = realloc.phases[i];
    const origP = basePlan.phases[i];
    const qr = queueRecovery(p.q, p.s, actualD);
    if (qr.recoverySec > maxRecoverySec) maxRecoverySec = qr.recoverySec;
    if (qr.extraQueueVeh > maxExtraQueueVeh) maxExtraQueueVeh = qr.extraQueueVeh;
    nonPriorityPhases.push({
      name: p.name,
      q: p.q,
      s: p.s,
      g: p.g,
      baseG: origP.g,
      delay: p.delay,
      baseDelay: origP.delay,
      extraQueueVeh: qr.extraQueueVeh,
      recoverySec: qr.recoverySec,
      oversaturated: qr.oversaturated,
      idx: i,
    });
  }

  // Priority vehicle savings.
  const priorityPhase = realloc.phases[priorityPhaseIdx];
  const savings = priorityVehicleSavings(C, basePlan.phases[priorityPhaseIdx].g, actualD);

  // Idle CO2 from added non-priority delay.
  const idleCo2Delta =
    Number.isFinite(delayDelta) && delayDelta > 0
      ? round(delayDelta * IDLE_CO2_GRAMS_PER_SEC, 2)
      : 0;

  return {
    mode,
    durationSec: actualD,
    requestedDurationSec: durationSec,
    priorityPhaseIdx,
    priorityPhaseName: priorityPhase.name,
    cycleLength: C,
    baseDelaySecPerVeh: baseDelay,
    preemptionDelaySecPerVeh: newDelay,
    delayDeltaSecPerVeh: delayDelta,
    delayDeltaPct,
    pedClearanceOk: pedCheck.ok,
    pedClearanceRequiredSec: pedCheck.requiredSec,
    pedClearanceRemainingSec: pedCheck.remainingSec,
    pedClearanceShortfallSec: pedCheck.shortfallSec,
    maxQueueRecoverySec: maxRecoverySec === Infinity ? Infinity : round(maxRecoverySec, 1),
    maxExtraQueueVeh: round(maxExtraQueueVeh, 2),
    priorityAvgRedWaitSec: savings.avgRedWaitSec,
    prioritySavingsSec: savings.savingsSec,
    idleCo2DeltaGramsPerVeh: idleCo2Delta,
    nonPriorityPhases,
    oversaturated: basePlan.oversaturated === true,
    unbounded: newDelay === Infinity,
  };
}

/**
 * Sweep preemption durations for a fixed mode and priority phase.
 * Fully deterministic: same inputs produce byte-identical output.
 *
 * @param {object} websterParams - { lostTimePerPhase, phases: [{name,q,s}] }
 * @param {object} safetyParams - preset.safety config object
 * @param {object} config
 * @param {string} config.mode - "green-extension" | "early-green"
 * @param {number} config.priorityPhaseIdx - index of the priority phase
 * @param {number[]} [durations] - durations to sweep, default PREEMPTION_SWEEP_VALUES
 * @returns {object[]} array of preemptionImpact results, one per duration
 */
export function preemptionSweep(websterParams, safetyParams, config, durations = PREEMPTION_SWEEP_VALUES) {
  const results = [];
  for (const d of durations) {
    results.push(
      preemptionImpact(websterParams, safetyParams, {
        mode: config.mode,
        durationSec: d,
        priorityPhaseIdx: config.priorityPhaseIdx,
      })
    );
  }
  return results;
}

/**
 * Build a plain-English takeaway summarizing the preemption trade-off.
 * Generated only from engine-computed values.
 *
 * @param {object} impact - result of preemptionImpact
 * @returns {string}
 */
export function preemptionTakeaway(impact) {
  if (impact.mode === "none" || impact.durationSec <= 0) {
    return "No preemption active. The signal runs its baseline timing plan with no priority treatment.";
  }

  const fmt = (v) => (v === Infinity ? "unbounded" : Number(v).toFixed(1));
  const parts = [];

  const modeLabel =
    impact.mode === "green-extension" ? "Green Extension" : "Early Green";
  parts.push(
    `${modeLabel} preemption of ${fmt(impact.durationSec)}s on "${impact.priorityPhaseName}" `
  );

  // Priority vehicle benefit.
  parts.push(
    `saves the priority vehicle up to ${fmt(impact.prioritySavingsSec)}s of stopped delay `
  );
  parts.push(`(average red wait without preemption: ${fmt(impact.priorityAvgRedWaitSec)}s). `);

  // Non-priority delay cost.
  if (impact.unbounded) {
    parts.push("Non-priority delay becomes unbounded (oversaturated). ");
  } else if (impact.delayDeltaSecPerVeh > 0) {
    parts.push(
      `Non-priority traffic pays +${fmt(impact.delayDeltaSecPerVeh)} s/veh `
    );
    if (impact.delayDeltaPct != null) {
      parts.push(`(+${fmt(impact.delayDeltaPct)}%). `);
    } else {
      parts.push(". ");
    }
  } else {
    parts.push("Non-priority delay is unchanged. ");
  }

  // Pedestrian clearance.
  if (!impact.pedClearanceOk) {
    parts.push(
      `WARNING: pedestrian clearance shortfall of ${fmt(impact.pedClearanceShortfallSec)}s `
    );
    parts.push(
      `(MUTCD requires ${fmt(impact.pedClearanceRequiredSec)}s, only ${fmt(impact.pedClearanceRemainingSec)}s remain). `
    );
  } else if (impact.mode === "early-green") {
    parts.push(
      `Pedestrian clearance maintained (${fmt(impact.pedClearanceRemainingSec)}s available vs ${fmt(impact.pedClearanceRequiredSec)}s required). `
    );
  }

  // Queue recovery.
  if (impact.maxQueueRecoverySec === Infinity) {
    parts.push("Queue on the most impacted approach cannot recover (demand exceeds saturation flow).");
  } else if (impact.maxQueueRecoverySec > 0) {
    parts.push(
      `Worst-case queue recovery: ${fmt(impact.maxQueueRecoverySec)}s to discharge ${fmt(impact.maxExtraQueueVeh)} extra queued vehicles.`
    );
  }

  return parts.join("");
}
