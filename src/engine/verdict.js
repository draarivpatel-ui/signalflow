/**
 * Corridor Verdict Strip formatter.
 *
 * Pure function module: takes the live analysis result produced by the
 * engine pipeline and returns plain-English verdict items for the strip
 * rendered at the top of main content. Zero DOM access, zero randomness,
 * zero external dependencies. Every value is computed from the analysis
 * result; nothing is hardcoded. All numeric formatting handles Infinity,
 * NaN, null, and undefined gracefully so the strip never shows NaN or
 * undefined, including oversaturated (X >= 1.0) scenarios.
 */

import { round } from "./rng.js";

/**
 * Format a numeric value for display, handling edge cases.
 * @param {number} v - value to format
 * @param {number} decimals - decimal places
 * @param {string} suffix - unit suffix (e.g. "s", "%")
 * @returns {string} formatted string, never "NaN" or "undefined"
 */
export function fmtNum(v, decimals = 1, suffix = "") {
  if (v === Infinity || v === -Infinity) return "unbounded";
  if (v === null || v === undefined || Number.isNaN(v) || !Number.isFinite(v)) {
    return "n/a";
  }
  return Number(v).toFixed(decimals) + suffix;
}

/**
 * Map an LOS letter to a tone.
 * @param {string} los - HCM level of service ("A" through "F")
 * @returns {string} "good" | "ok" | "bad"
 */
export function losTone(los) {
  if (los === "A" || los === "B") return "good";
  if (los === "C" || los === "D") return "ok";
  return "bad";
}

/**
 * Map a safety rating string to a tone.
 * @param {string} rating - overall safety rating
 * @returns {string} "good" | "ok" | "bad"
 */
export function safetyTone(rating) {
  if (rating === "Safe") return "good";
  if (rating === "Adequate") return "ok";
  return "bad";
}

/**
 * Compute the corridor verdict items from a live analysis result.
 *
 * @param {object} analysis - the analysis object with timingPlan, greenwave,
 *   and safety sub-objects (as produced by the app pipeline)
 * @returns {{ items: { label: string, value: string, tone: string }[] }}
 *   Array of verdict items, each with a label, plain-English value, and
 *   tone ("good" | "ok" | "bad" | "neutral") for visual styling.
 */
export function computeVerdict(analysis) {
  const items = [];
  if (!analysis || typeof analysis !== "object") return { items };

  const { timingPlan, greenwave, safety } = analysis;

  // 1. Optimal Webster cycle length.
  if (timingPlan && typeof timingPlan === "object") {
    const cycle = timingPlan.cycleLength;
    const oversat = timingPlan.oversaturated === true;
    items.push({
      label: "Optimal Cycle",
      value: fmtNum(cycle, 1, "s") + (oversat ? " (max)" : ""),
      tone: oversat ? "bad" : "neutral",
    });
  }

  // 2. Intersection LOS and average delay.
  if (timingPlan && typeof timingPlan === "object") {
    const los = typeof timingPlan.intersectionLos === "string" ? timingPlan.intersectionLos : "F";
    const delay = timingPlan.intersectionDelay;
    const delayStr = delay === Infinity ? "unbounded delay" : fmtNum(delay, 1, "s/veh");
    const oversat = timingPlan.oversaturated === true;
    items.push({
      label: "Intersection LOS",
      value: `${los} (${delayStr})`,
      tone: oversat ? "bad" : losTone(los),
    });
  }

  // 3. Green-wave bandwidth and progression efficiency.
  if (greenwave && typeof greenwave === "object" && greenwave.optimized) {
    const bw = greenwave.optimized.bandwidth;
    const eff = greenwave.optimized.efficiency;
    const effPct = typeof eff === "number" && Number.isFinite(eff) ? eff * 100 : 0;
    const bwStr = fmtNum(bw, 1, "s");
    const effStr = fmtNum(effPct, 0, "%");
    items.push({
      label: "Green-Wave Bandwidth",
      value: `${bwStr} (${effStr})`,
      tone: effPct >= 50 ? "good" : effPct >= 25 ? "ok" : "bad",
    });
  }

  // 4. School-zone pedestrian safety status.
  if (safety && typeof safety === "object") {
    const rating = typeof safety.overallRating === "string" ? safety.overallRating : "Unknown";
    const lpi = safety.lpi && typeof safety.lpi === "object" ? safety.lpi : null;
    const lpiSec = lpi && typeof lpi.lpiSec === "number" ? lpi.lpiSec : 0;
    const lpiStr = lpiSec > 0 ? `LPI ${lpiSec}s` : "No LPI";
    const mutcd = safety.mutcd && typeof safety.mutcd === "object" ? safety.mutcd : null;
    const mutcdStr = mutcd ? (mutcd.compliant ? "MUTCD ok" : "MUTCD short") : "";
    const parts = [rating, lpiStr];
    if (mutcdStr) parts.push(mutcdStr);
    items.push({
      label: "School-Zone Safety",
      value: parts.join(" / "),
      tone: safetyTone(rating),
    });
  }

  return { items };
}
