import { clamp, round } from "./rng.js";
import { schoolZoneSafetyAudit, LPI_MAX } from "./safety.js";
import { intersectionTimingPlan, uniformDelay, degreeOfSaturation } from "./webster.js";
import { PRESETS } from "./presets.js";

/**
 * Scenario sharing and LPI trade-off sweep module.
 *
 * Provides:
 *  - lpiTradeoffSweep: deterministic sweep of LPI values showing the
 *    safety-vs-delay frontier for the active preset
 *  - encodeScenario / decodeScenario: compact, validated URL hash
 *    serialization for zero-backend shareable scenario links
 *
 * Zero external dependencies, zero randomness, zero DOM access.
 */

// LPI sweep values shown in the trade-off frontier chart (bounded by LPI_MAX = 7s).
export const LPI_SWEEP_VALUES = [0, 2, 4, 6, 7];

// Workbench control bounds (must match index.html slider min/max).
export const VOLUME_MIN = 50;
export const VOLUME_MAX = 150;
export const SPEED_MIN_MPH = 15;
export const SPEED_MAX_MPH = 50;
export const SPACING_MIN = 50;
export const SPACING_MAX = 200;

// ---------------------------------------------------------------------------
// LPI Trade-Off Sweep
// ---------------------------------------------------------------------------

/**
 * Compute the additional uniform delay per vehicle caused by an LPI of
 * `lpiSec` seconds on the critical (highest flow-ratio) phase.
 *
 * Model: the LPI gives pedestrians a head start, which removes `lpiSec`
 * seconds from the concurrent vehicle phase's effective green each cycle.
 * We recompute Webster uniform delay (d1) with the reduced green and
 * report the delta. Uses the existing webster.js functions so the model
 * stays consistent with the rest of the app.
 *
 * @param {object} websterParams - { lostTimePerPhase, phases: [{name,q,s}] }
 * @param {number} lpiSec - LPI duration (s)
 * @returns {number} added delay (s/veh), rounded to 2 decimals
 */
export function lpiDelayImpact(websterParams, lpiSec) {
  if (lpiSec <= 0) return 0;
  const plan = intersectionTimingPlan(websterParams);
  const C = plan.cycleLength;

  // Find the critical phase (highest flow ratio q/s) -- this is the
  // phase concurrent with the pedestrian crossing that the LPI affects.
  let criticalIdx = 0;
  let maxRatio = -1;
  for (let i = 0; i < websterParams.phases.length; i++) {
    const p = websterParams.phases[i];
    const ratio = p.s > 0 ? p.q / p.s : 0;
    if (ratio > maxRatio) {
      maxRatio = ratio;
      criticalIdx = i;
    }
  }

  const phase = plan.phases[criticalIdx];
  const g = phase.g;
  const q = phase.q;
  const s = phase.s;

  if (q <= 0 || s <= 0 || g <= 0) return 0;

  // Baseline delay with full green.
  const X0 = degreeOfSaturation(q, s, g, C);
  const d1Base = uniformDelay(C, g, X0);

  // With LPI: effective green reduced by lpiSec (but not below 1s).
  const gReduced = Math.max(1, g - lpiSec);
  const X1 = degreeOfSaturation(q, s, gReduced, C);
  const d1Lpi = uniformDelay(C, gReduced, X1);

  const added = d1Lpi - d1Base;
  return round(Math.max(0, added), 2);
}

/**
 * Sweep LPI values on a preset's safety + webster config, computing the
 * safety-vs-delay trade-off frontier. Fully deterministic.
 *
 * @param {object} safetyParams - preset.safety config object
 * @param {object} websterParams - preset.webster config object
 * @param {number[]} [lpiValues] - LPI values to sweep, default [0,2,4,6,8]
 * @returns {object[]} array of { lpiSec, conflictsPerHr, safetyScore,
 *   lpiScore, conflictReductionPct, addedDelaySecPerVeh, totalDelaySecPerVeh }
 */
export function lpiTradeoffSweep(safetyParams, websterParams, lpiValues = LPI_SWEEP_VALUES) {
  // Baseline intersection delay (no LPI) for context.
  const basePlan = intersectionTimingPlan(websterParams);
  const baseDelay = basePlan.intersectionDelay;

  const results = [];
  for (const lpi of lpiValues) {
    const audit = schoolZoneSafetyAudit({ ...safetyParams, lpiSec: lpi });
    const addedDelay = lpiDelayImpact(websterParams, lpi);
    const totalDelay =
      baseDelay === Infinity ? Infinity : round(baseDelay + addedDelay, 2);

    results.push({
      lpiSec: lpi,
      conflictsPerHr: audit.conflicts.withLpiConflictsPerHr,
      baseConflictsPerHr: audit.conflicts.conflictsPerHr,
      safetyScore: audit.safetyScore,
      lpiScore: audit.lpi.score,
      conflictReductionPct: audit.lpi.conflictReductionPct,
      addedDelaySecPerVeh: addedDelay,
      totalDelaySecPerVeh: totalDelay,
      overallRating: audit.overallRating,
    });
  }
  return results;
}

// ---------------------------------------------------------------------------
// Scenario Hash Encoding (zero-backend shareable links)
// ---------------------------------------------------------------------------

// Whitelist of valid preset IDs for scenario hash validation.
const VALID_PRESET_IDS = Object.keys(PRESETS);

/**
 * Encode the active scenario (preset + workbench overrides) into a compact
 * URL hash fragment. Format:
 *
 *   #scenario=<presetId>-<vol>-<speed>-<spacing>-<lpi>
 *
 * Where each numeric field is either an integer or the letter "d" (default).
 *   vol     = volume scale percent (50-150) or "d"
 *   speed   = cruise speed mph (15-50) or "d"
 *   spacing = spacing scale percent (50-200) or "d"
 *   lpi     = LPI seconds (0-7) or "d"
 *
 * @param {object} scenario
 * @param {string} scenario.presetId
 * @param {number|null} scenario.volumeScale - e.g. 1.0, or null for default
 * @param {number|null} scenario.cruiseSpeedMph - or null for default
 * @param {number|null} scenario.spacingScale - e.g. 1.0, or null for default
 * @param {number|null} scenario.lpiSec - or null for default
 * @returns {string} hash fragment including leading "#scenario="
 */
export function encodeScenario({ presetId, volumeScale, cruiseSpeedMph, spacingScale, lpiSec }) {
  const pid = VALID_PRESET_IDS.includes(presetId) ? presetId : VALID_PRESET_IDS[0];

  const vol =
    volumeScale != null
      ? String(clamp(Math.round(volumeScale * 100), VOLUME_MIN, VOLUME_MAX))
      : "d";
  const speed =
    cruiseSpeedMph != null
      ? String(clamp(Math.round(cruiseSpeedMph), SPEED_MIN_MPH, SPEED_MAX_MPH))
      : "d";
  const spacing =
    spacingScale != null
      ? String(clamp(Math.round(spacingScale * 100), SPACING_MIN, SPACING_MAX))
      : "d";
  const lpi =
    lpiSec != null ? String(clamp(Math.round(lpiSec), 0, LPI_MAX)) : "d";

  return `#scenario=${pid}-${vol}-${speed}-${spacing}-${lpi}`;
}

/**
 * Decode a scenario hash fragment back into a validated scenario object.
 * Never throws. Returns null for malformed input so the caller can
 * gracefully fall back to defaults with zero console errors.
 *
 * @param {string} hash - location.hash value (e.g. "#scenario=...")
 * @returns {{ presetId: string, volumeScale: number|null,
 *   cruiseSpeedMph: number|null, spacingScale: number|null,
 *   lpiSec: number|null } | null}
 */
export function decodeScenario(hash) {
  if (typeof hash !== "string") return null;
  if (!hash.startsWith("#scenario=")) return null;

  const payload = hash.slice("#scenario=".length);
  if (!payload) return null;

  const parts = payload.split("-");
  // Preset IDs themselves contain dashes, so we need to match against
  // known IDs first, then parse the remaining 4 numeric fields.
  let presetId = null;
  let rest = null;
  for (const id of VALID_PRESET_IDS) {
    if (payload.startsWith(id + "-")) {
      presetId = id;
      rest = payload.slice(id.length + 1);
      break;
    }
  }
  if (!presetId || !rest) return null;

  const fields = rest.split("-");
  if (fields.length !== 4) return null;

  const [volStr, speedStr, spacingStr, lpiStr] = fields;

  const parseField = (str, min, max) => {
    if (str === "d") return null;
    const n = Number(str);
    if (!Number.isFinite(n)) return undefined; // sentinel: invalid
    return clamp(Math.round(n), min, max);
  };

  const vol = parseField(volStr, VOLUME_MIN, VOLUME_MAX);
  const speed = parseField(speedStr, SPEED_MIN_MPH, SPEED_MAX_MPH);
  const spacing = parseField(spacingStr, SPACING_MIN, SPACING_MAX);
  const lpi = parseField(lpiStr, 0, LPI_MAX);

  // If any field is the "invalid" sentinel (undefined), reject the hash.
  if (vol === undefined || speed === undefined || spacing === undefined || lpi === undefined) {
    return null;
  }

  return {
    presetId,
    volumeScale: vol != null ? vol / 100 : null,
    cruiseSpeedMph: speed,
    spacingScale: spacing != null ? spacing / 100 : null,
    lpiSec: lpi,
  };
}
