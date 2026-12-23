import { CELL_LENGTH_M, speedToCellsPerTick } from "./microsim.js";

/**
 * Realistic urban presets for SignalFlow.
 * Four presets covering common urban traffic engineering scenarios.
 *
 * Each preset uses ONE shared cycle length across Webster timing, green-wave
 * optimization, and microsimulation. The cycle is computed by the Webster
 * formula from the preset's flow ratios, then threaded through all modules.
 * Microsim signal positions and vMax are derived from the green-wave
 * corridor geometry so all modules model the SAME physical corridor.
 */

export const PRESETS = {
  "high-school-dropoff": {
    id: "high-school-dropoff",
    name: "High School Drop-Off Arterial",
    description:
      "A 4-intersection arterial serving a high school with heavy drop-off/pickup peaks. " +
      "Short spacing, moderate speeds, significant pedestrian activity and turning conflicts.",
    category: "school-zone",
    webster: {
      lostTimePerPhase: 4,
      phases: [
        { name: "N-S Through", q: 900, s: 3600 },
        { name: "E-W Through", q: 400, s: 3600 },
        { name: "N-S Left", q: 150, s: 1800 },
        { name: "E-W Left", q: 100, s: 1800 },
      ],
    },
    greenwave: {
      numIntersections: 4,
      spacings: [200, 250, 180],
      cruiseSpeed: 11.18, // 25 mph = 40.2 km/h = 11.18 m/s
      // Green for the coordinated (N-S through) direction at each intersection.
      // Derived from Webster green split; all intersections share the same plan.
      greens: [21, 21, 21, 21],
    },
    microsim: {
      leadInCells: 25, // cells before the first signal
      tailCells: 30, // cells after the last signal
      p: 0.25,
      seed: 42,
      steps: 600,
      inflowProb: 0.12,
      warmupSteps: 60,
    },
    safety: {
      crossingWidthM: 18,
      walkSec: 7,
      fdwSec: 17,
      lpiSec: 4,
      turningVehiclesPerHr: 180,
      pedVolumePerHr: 450,
      arrivalRateVehHr: 600,
      serviceRateVehHr: 700,
      peakDurationMin: 20,
      storageLengthM: 200,
    },
  },

  "downtown-greenwave": {
    id: "downtown-greenwave",
    name: "Downtown 4-Signal Green-Wave",
    description:
      "A downtown arterial with 4 closely-spaced signals optimized for progressive movement. " +
      "Moderate volumes, uniform spacing, target 30 mph (48 km/h) progression speed.",
    category: "greenwave",
    webster: {
      lostTimePerPhase: 3,
      phases: [
        { name: "N-S Through", q: 1100, s: 3600 },
        { name: "E-W Through", q: 650, s: 3600 },
        { name: "N-S Left", q: 100, s: 1800 },
        { name: "E-W Left", q: 80, s: 1800 },
      ],
    },
    greenwave: {
      numIntersections: 4,
      spacings: [300, 300, 300],
      cruiseSpeed: 13.41, // 30 mph = 48.3 km/h = 13.41 m/s
      greens: [23, 23, 23, 23],
    },
    microsim: {
      leadInCells: 30,
      tailCells: 40,
      p: 0.2,
      seed: 7,
      steps: 800,
      inflowProb: 0.15,
      warmupSteps: 80,
    },
    safety: {
      crossingWidthM: 22,
      walkSec: 7,
      fdwSec: 21,
      lpiSec: 4,
      turningVehiclesPerHr: 120,
      pedVolumePerHr: 300,
    },
  },

  "rush-hour-bottleneck": {
    id: "rush-hour-bottleneck",
    name: "Oversaturated Rush-Hour Bottleneck",
    description:
      "A 5-intersection corridor operating over capacity during PM peak. " +
      "High flow ratios, queue spillback between signals, severe delays. " +
      "Demonstrates Webster oversaturation handling and microsim congestion dynamics.",
    category: "oversaturated",
    webster: {
      lostTimePerPhase: 4,
      phases: [
        { name: "EB Through", q: 1650, s: 1800 },
        { name: "WB Through", q: 1580, s: 1800 },
        { name: "NB Approach", q: 980, s: 1700 },
        { name: "SB Approach", q: 890, s: 1700 },
      ],
    },
    greenwave: {
      numIntersections: 5,
      spacings: [150, 180, 160, 200],
      cruiseSpeed: 8.94, // 20 mph = 32.2 km/h = 8.94 m/s (congested)
      greens: [50, 48, 45, 52, 47],
    },
    microsim: {
      leadInCells: 20,
      tailCells: 30,
      p: 0.35,
      seed: 99,
      steps: 1000,
      inflowProb: 0.22,
      warmupSteps: 100,
    },
    safety: {
      crossingWidthM: 25,
      walkSec: 7,
      fdwSec: 24,
      lpiSec: 3,
      turningVehiclesPerHr: 250,
      pedVolumePerHr: 150,
    },
  },

  "vision-zero": {
    id: "vision-zero",
    name: "Vision Zero Pedestrian-First Corridor",
    description:
      "A 3-intersection corridor redesigned for Vision Zero: low speeds, short crossings, " +
      "leading pedestrian intervals, and minimal turning conflicts. " +
      "Demonstrates maximum safety scoring with LPI and pedestrian-first timing.",
    category: "safety",
    webster: {
      lostTimePerPhase: 3,
      phases: [
        { name: "Corridor Through", q: 600, s: 3600 },
        { name: "Side Street", q: 300, s: 1800 },
        { name: "Left Turns", q: 80, s: 1400 },
      ],
    },
    greenwave: {
      numIntersections: 3,
      spacings: [120, 150],
      cruiseSpeed: 6.71, // 15 mph = 24.2 km/h = 6.71 m/s (slow, safe)
      greens: [13, 13, 13],
    },
    microsim: {
      leadInCells: 15,
      tailCells: 20,
      p: 0.15,
      seed: 2024,
      steps: 500,
      inflowProb: 0.08,
      warmupSteps: 50,
    },
    safety: {
      crossingWidthM: 12,
      walkSec: 7,
      fdwSec: 12,
      lpiSec: 6,
      turningVehiclesPerHr: 60,
      pedVolumePerHr: 600,
      arrivalRateVehHr: 250,
      serviceRateVehHr: 500,
      peakDurationMin: 15,
      storageLengthM: 120,
    },
  },
};

/**
 * Get a preset by ID.
 * @param {string} id
 * @returns {object | undefined}
 */
export function getPreset(id) {
  return PRESETS[id];
}

/**
 * List all preset summaries.
 * @returns {{ id: string, name: string, description: string, category: string }[]}
 */
export function listPresets() {
  return Object.values(PRESETS).map((p) => ({
    id: p.id,
    name: p.name,
    description: p.description,
    category: p.category,
  }));
}

/**
 * Derive microsim corridor geometry from a preset's green-wave config.
 * Signal positions in cells align exactly with green-wave cumulative
 * distances (converted at CELL_LENGTH_M per cell), plus a lead-in offset.
 * vMax in cells/tick matches the green-wave cruise speed.
 *
 * @param {object} preset
 * @param {number} cycleLength - shared cycle length (s) from Webster
 * @returns {{ numCells: number, signalPositions: number[], vMax: number, cycleLength: number }}
 */
export function deriveMicrosimCorridor(preset, cycleLength) {
  const gw = preset.greenwave;
  const ms = preset.microsim;
  const cumDists = [0];
  for (let i = 0; i < gw.spacings.length; i++) {
    cumDists.push(cumDists[i] + gw.spacings[i]);
  }
  const signalPositions = cumDists.map(
    (d) => ms.leadInCells + Math.round(d / CELL_LENGTH_M)
  );
  const lastSignal = signalPositions[signalPositions.length - 1];
  const numCells = lastSignal + ms.tailCells;
  const vMax = speedToCellsPerTick(gw.cruiseSpeed);
  return { numCells, signalPositions, vMax, cycleLength };
}

/**
 * Build a full analysis from a preset.
 * The Webster-computed cycle length is shared across green-wave and microsim.
 */
export async function analyzePreset(id) {
  const preset = PRESETS[id];
  if (!preset) throw new Error(`Unknown preset: ${id}`);

  const webster = await import("./webster.js");
  const greenwave = await import("./greenwave.js");
  const microsim = await import("./microsim.js");
  const safety = await import("./safety.js");

  // 1. Webster timing plan determines the shared cycle length.
  const timingPlan = webster.intersectionTimingPlan(preset.webster);
  const C = timingPlan.cycleLength;

  // 2. Green-wave analysis using the SAME cycle length.
  const gwCfg = {
    numIntersections: preset.greenwave.numIntersections,
    spacings: preset.greenwave.spacings,
    cruiseSpeed: preset.greenwave.cruiseSpeed,
    cycleLength: C,
  };
  const gwAnalysis = greenwave.analyzeGreenWave(gwCfg, preset.greenwave.greens);

  // 3. Microsim: corridor geometry derived from green-wave config.
  const corridorGeometry = deriveMicrosimCorridor(preset, C);
  const baseCorridor = {
    numCells: corridorGeometry.numCells,
    signalPositions: corridorGeometry.signalPositions,
    cycleLength: C,
    vMax: corridorGeometry.vMax,
    p: preset.microsim.p,
    seed: preset.microsim.seed,
  };
  const beforeTiming = {
    offsets: new Array(preset.greenwave.numIntersections).fill(0),
    greens: preset.greenwave.greens,
  };
  const afterTiming = {
    offsets: gwAnalysis.optimized.offsets,
    greens: preset.greenwave.greens,
  };
  const simComparison = microsim.compareTimingPlans(baseCorridor, beforeTiming, afterTiming, {
    steps: preset.microsim.steps,
    inflowProb: preset.microsim.inflowProb,
    warmupSteps: preset.microsim.warmupSteps,
  });

  // 4. Safety audit.
  const safetyAudit = safety.schoolZoneSafetyAudit(preset.safety);

  return {
    preset: { id: preset.id, name: preset.name, description: preset.description },
    timingPlan,
    greenwave: gwAnalysis,
    microsim: simComparison,
    safety: safetyAudit,
    corridorGeometry,
  };
}
