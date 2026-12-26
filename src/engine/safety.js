import { clamp, round } from "./rng.js";

/**
 * School-Zone Pedestrian Safety & Leading Pedestrian Interval (LPI) Analyzer.
 *
 * Evaluates:
 *  - MUTCD minimum pedestrian clearance time: FDW = W / v_ped
 *    (v_ped = 3.5 ft/s = 1.0668 m/s per MUTCD 2009 Section 4E.06)
 *  - Leading Pedestrian Interval (LPI 3-7 s) conflict reduction score
 *  - Turning-vehicle conflict exposure
 *  - School drop-off/pickup peak queue containment
 */

export const PED_WALK_SPEED_FTS = 3.5; // ft/s per MUTCD
export const PED_WALK_SPEED_MS = 1.0668; // m/s (exact: 3.5 ft/s = 1.0668 m/s per MUTCD)
export const LPI_MIN = 3;
export const LPI_MAX = 7;
export const LPI_DEFAULT = 4;

/**
 * MUTCD pedestrian clearance interval.
 * FDW = W / v_ped  (flashing DON'T WALK time needed to cross)
 *
 * @param {number} crossingWidthM - curb-to-curb crossing distance (m)
 * @param {number} [pedSpeedMs] - pedestrian walking speed (m/s), default 1.0668
 * @returns {{ fdwSec: number, walkIntervalSec: number, totalPedTimeSec: number }}
 */
export function pedClearanceTime(crossingWidthM, pedSpeedMs = PED_WALK_SPEED_MS) {
  if (!(crossingWidthM > 0)) throw new Error("crossingWidthM must be positive");
  if (!(pedSpeedMs > 0)) throw new Error("pedSpeedMs must be positive");
  const fdwSec = crossingWidthM / pedSpeedMs;
  // MUTCD: WALK interval minimum 7 s (typically 4-7 s)
  const walkIntervalSec = 7;
  return {
    fdwSec: round(fdwSec, 1),
    walkIntervalSec,
    totalPedTimeSec: round(walkIntervalSec + fdwSec, 1),
  };
}

/**
 * Convert crossing width from feet to meters and compute clearance.
 * @param {number} crossingWidthFt
 * @param {number} [pedSpeedFts]
 */
export function pedClearanceTimeFt(crossingWidthFt, pedSpeedFts = PED_WALK_SPEED_FTS) {
  const widthM = crossingWidthFt * 0.3048;
  const speedMs = pedSpeedFts * 0.3048;
  return pedClearanceTime(widthM, speedMs);
}

/**
 * Check if pedestrian timing meets MUTCD minimums.
 * @param {number} crossingWidthM
 * @param {number} walkSec - provided WALK interval
 * @param {number} fdwSec - provided flashing DON'T WALK interval
 * @param {number} [pedSpeedMs]
 * @returns {{ compliant: boolean, requiredFdw: number, providedFdw: number, requiredWalk: number, providedWalk: number, shortfallSec: number }}
 */
export function checkMutcdCompliance(crossingWidthM, walkSec, fdwSec, pedSpeedMs = PED_WALK_SPEED_MS) {
  const required = pedClearanceTime(crossingWidthM, pedSpeedMs);
  const requiredWalk = 7; // MUTCD minimum WALK interval
  const compliant = walkSec >= requiredWalk && fdwSec >= required.fdwSec;
  const shortfallSec = Math.max(0, required.fdwSec - fdwSec) + Math.max(0, requiredWalk - walkSec);
  return {
    compliant,
    requiredFdw: required.fdwSec,
    providedFdw: fdwSec,
    requiredWalk,
    providedWalk: walkSec,
    shortfallSec: round(shortfallSec, 1),
  };
}

/**
 * LPI conflict reduction score.
 *
 * A Leading Pedestrian Interval gives pedestrians a 3-7 s head start
 * before parallel traffic gets a green, reducing turning-vehicle conflicts.
 *
 * Score model (0-100), monotonically DECREASING in turning volume:
 *  - Base 30 points (neutral starting point)
 *  - LPI duration benefit: up to +40 for a full 7 s LPI
 *  - Low turning volume benefit: up to +20 for zero turning vehicles,
 *    decreasing linearly to 0 at 400+ veh/hr (more turning traffic =
 *    more conflict exposure = lower score)
 *  - Short crossing benefit: up to +10 for narrow (8 m) crossings,
 *    decreasing to 0 at 25 m+
 *
 * @param {object} params
 * @param {number} params.lpiSec - LPI duration (s), 3-7
 * @param {number} params.turningVehiclesPerHr - turning vehicle volume
 * @param {number} params.crossingWidthM - crossing width (m)
 * @param {number} params.pedVolumePerHr - pedestrian volume
 * @returns {{ score: number, rating: string, conflictReductionPct: number }}
 */
export function lpiConflictScore({ lpiSec, turningVehiclesPerHr, crossingWidthM, pedVolumePerHr }) {
  const lpi = clamp(lpiSec, 0, LPI_MAX);

  // Base score: neutral starting point
  const baseScore = 30;

  // LPI duration benefit: 0s = 0, 7s = +40
  const durationBenefit = (lpi / LPI_MAX) * 40;

  // Turning volume penalty: 0 veh/hr = +20 (safe), 400+ veh/hr = 0 (hazardous).
  // MONOTONIC: more turning vehicles always lowers (never raises) the score.
  const turningBenefit = (1 - clamp(turningVehiclesPerHr / 400, 0, 1)) * 20;

  // Crossing width penalty: 8m = +10 (short, safe), 25m+ = 0 (long, exposed)
  const crossingBenefit = (1 - clamp((crossingWidthM - 8) / 17, 0, 1)) * 10;

  const rawScore = baseScore + durationBenefit + turningBenefit + crossingBenefit;
  const score = clamp(rawScore, 0, 100);

  // Conflict reduction percentage: LPI of 4s typically reduces ped-vehicle
  // conflicts by 40-60% (per FHWA/NACTO studies). Model: 8% per second of LPI,
  // capped at 60%.
  const conflictReductionPct = clamp(lpi * 8, 0, 60);

  let rating;
  if (score >= 80) rating = "Excellent";
  else if (score >= 60) rating = "Good";
  else if (score >= 40) rating = "Moderate";
  else if (score >= 20) rating = "Marginal";
  else rating = "Poor";

  return {
    score: round(score, 1),
    rating,
    conflictReductionPct: round(conflictReductionPct, 1),
    lpiSec: lpi,
  };
}

/**
 * Turning-vehicle conflict exposure index.
 * Estimates the number of pedestrian-turning vehicle conflict opportunities
 * per hour at an intersection approach.
 *
 * @param {object} params
 * @param {number} params.turningVehiclesPerHr
 * @param {number} params.pedVolumePerHr
 * @param {number} params.lpiSec - LPI duration (0 = none)
 * @param {number} params.crossingWidthM
 * @returns {{ conflictsPerHr: number, exposureIndex: number, withLpiConflictsPerHr: number }}
 */
export function turningConflictExposure({ turningVehiclesPerHr, pedVolumePerHr, lpiSec = 0, crossingWidthM }) {
  // Base conflict rate: probability that a turning vehicle and pedestrian
  // arrive at the conflict point simultaneously.
  // Simplified: conflicts/hr = turningVeh/hr * ped/hr / 1000 * crossingFactor
  const crossingFactor = clamp(crossingWidthM / 15, 0.5, 2.0); // wider = more exposure time
  const baseConflicts = (turningVehiclesPerHr * pedVolumePerHr * crossingFactor) / 1000;

  // LPI reduces conflicts by up to 60%
  const lpiReduction = clamp(lpiSec * 0.08, 0, 0.6);
  const withLpi = baseConflicts * (1 - lpiReduction);

  // Exposure index 0-100
  const exposureIndex = clamp((baseConflicts / 50) * 100, 0, 100);

  return {
    conflictsPerHr: round(baseConflicts, 2),
    exposureIndex: round(exposureIndex, 1),
    withLpiConflictsPerHr: round(withLpi, 2),
    lpiReductionPct: round(lpiReduction * 100, 1),
  };
}

/**
 * School drop-off/pickup peak queue containment analysis.
 *
 * Evaluates whether the queue generated during school peak periods
 * can be contained within available storage length without spillback
 * into the upstream intersection.
 *
 * @param {object} params
 * @param {number} params.arrivalRateVehHr - peak arrival rate (veh/hr)
 * @param {number} params.serviceRateVehHr - service (discharge) rate (veh/hr)
 * @param {number} params.peakDurationMin - duration of peak (min)
 * @param {number} params.storageLengthM - available queue storage (m)
 * @param {number} [params.metersPerVeh] - average spacing per queued vehicle
 * @returns {{ maxQueueVeh: number, maxQueueM: number, contained: boolean, spillbackM: number, clearanceTimeMin: number }}
 */
export function schoolPeakQueueContainment({
  arrivalRateVehHr,
  serviceRateVehHr,
  peakDurationMin,
  storageLengthM,
  metersPerVeh = 7.5,
}) {
  const peakHr = peakDurationMin / 60;
  const arrivals = arrivalRateVehHr * peakHr;
  const served = serviceRateVehHr * peakHr;

  // Queue accumulation: if arrivals > service, queue grows
  const netArrivals = Math.max(0, arrivals - served);
  // Max queue approx: net arrivals during peak + residual from red phases
  // Simplified deterministic model: queue builds at (arrival - service) rate
  const buildRateVehHr = Math.max(0, arrivalRateVehHr - serviceRateVehHr);
  const maxQueueVeh = buildRateVehHr * peakHr + Math.sqrt(arrivals) * 1.645; // + 95th percentile buffer
  const maxQueueM = maxQueueVeh * metersPerVeh;

  const contained = maxQueueM <= storageLengthM;
  const spillbackM = Math.max(0, maxQueueM - storageLengthM);

  // Time to clear the queue after peak ends (at service rate)
  const clearanceTimeMin = serviceRateVehHr > 0 ? (maxQueueVeh / serviceRateVehHr) * 60 : Infinity;

  return {
    maxQueueVeh: round(maxQueueVeh, 1),
    maxQueueM: round(maxQueueM, 1),
    storageLengthM,
    contained,
    spillbackM: round(spillbackM, 1),
    clearanceTimeMin: round(clearanceTimeMin, 1),
    utilizationPct: round((maxQueueM / storageLengthM) * 100, 1),
  };
}

/**
 * Comprehensive school-zone safety audit for one crossing.
 * @param {object} params
 * @param {number} params.crossingWidthM
 * @param {number} params.walkSec
 * @param {number} params.fdwSec
 * @param {number} params.lpiSec
 * @param {number} params.turningVehiclesPerHr
 * @param {number} params.pedVolumePerHr
 * @param {number} [params.arrivalRateVehHr] - school peak arrival rate
 * @param {number} [params.serviceRateVehHr] - school peak service rate
 * @param {number} [params.peakDurationMin]
 * @param {number} [params.storageLengthM]
 * @returns {object} full safety audit
 */
export function schoolZoneSafetyAudit(params) {
  const {
    crossingWidthM,
    walkSec,
    fdwSec,
    lpiSec = 0,
    turningVehiclesPerHr,
    pedVolumePerHr,
    arrivalRateVehHr,
    serviceRateVehHr,
    peakDurationMin,
    storageLengthM,
  } = params;

  const clearance = pedClearanceTime(crossingWidthM);
  const mutcd = checkMutcdCompliance(crossingWidthM, walkSec, fdwSec);
  const lpi = lpiConflictScore({ lpiSec, turningVehiclesPerHr, crossingWidthM, pedVolumePerHr });
  const conflicts = turningConflictExposure({ turningVehiclesPerHr, pedVolumePerHr, lpiSec, crossingWidthM });

  let queue = null;
  if (
    arrivalRateVehHr !== undefined &&
    serviceRateVehHr !== undefined &&
    peakDurationMin !== undefined &&
    storageLengthM !== undefined
  ) {
    queue = schoolPeakQueueContainment({
      arrivalRateVehHr,
      serviceRateVehHr,
      peakDurationMin,
      storageLengthM,
    });
  }

  // Overall safety score (0-100)
  // Uses RESIDUAL (post-LPI) conflict exposure: the LPI is already in place,
  // so the remaining conflict risk after mitigation is what matters.
  const residualExposureIndex = clamp((conflicts.withLpiConflictsPerHr / 50) * 100, 0, 100);
  let safetyScore = 0;
  safetyScore += mutcd.compliant ? 30 : Math.max(0, 30 - mutcd.shortfallSec * 3);
  safetyScore += lpi.score * 0.4; // up to 40 points
  safetyScore += Math.max(0, 30 - residualExposureIndex * 0.3); // up to 30 points
  safetyScore = clamp(safetyScore, 0, 100);

  let overallRating;
  if (safetyScore >= 80) overallRating = "Safe";
  else if (safetyScore >= 60) overallRating = "Adequate";
  else if (safetyScore >= 40) overallRating = "Needs Improvement";
  else overallRating = "Hazardous";

  return {
    crossingWidthM,
    clearance,
    mutcd,
    lpi,
    conflicts,
    queue,
    safetyScore: round(safetyScore, 1),
    overallRating,
    recommendations: buildRecommendations(mutcd, lpi, conflicts, queue),
  };
}

/**
 * Build actionable recommendations from audit results.
 */
export function buildRecommendations(mutcd, lpi, conflicts, queue) {
  const recs = [];
  if (!mutcd.compliant) {
    recs.push(
      `Increase pedestrian clearance: FDW shortfall of ${mutcd.shortfallSec}s. ` +
        `Required FDW: ${mutcd.requiredFdw}s, provided: ${mutcd.providedFdw}s.`
    );
  }
  if (lpi.lpiSec < LPI_MIN) {
    recs.push(`Install Leading Pedestrian Interval of ${LPI_MIN}-${LPI_MAX}s to reduce turning conflicts.`);
  } else if (lpi.score < 60) {
    recs.push(`Extend LPI toward ${LPI_MAX}s for greater conflict reduction (current: ${lpi.lpiSec}s).`);
  }
  if (conflicts.exposureIndex > 50) {
    recs.push(
      `High turning conflict exposure (${conflicts.conflictsPerHr} conflicts/hr). ` +
        `Consider turn restrictions or protected signal phasing.`
    );
  }
  if (queue && !queue.contained) {
    recs.push(
      `Peak queue spillback of ${queue.spillbackM}m exceeds storage. ` +
        `Consider staggered dismissal times or additional loading zones.`
    );
  }
  if (recs.length === 0) {
    recs.push("No critical issues found. Maintain current signal timing and monitor periodically.");
  }
  return recs;
}
