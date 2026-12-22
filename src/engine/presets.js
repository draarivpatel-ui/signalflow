/**
 * Realistic urban presets for SignalFlow.
 * Four presets covering common urban traffic engineering scenarios.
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
        { name: "NB Through", q: 850, s: 1800 },
        { name: "SB Through", q: 920, s: 1800 },
        { name: "EB Left+Through", q: 420, s: 1600 },
        { name: "WB Left+Through", q: 380, s: 1600 },
      ],
    },
    greenwave: {
      numIntersections: 4,
      spacings: [200, 250, 180],
      cruiseSpeed: 11.18, // 25 mph = 11.18 m/s
      cycleLength: 90,
      greens: [35, 38, 32, 36],
    },
    microsim: {
      numCells: 120,
      signalPositions: [30, 55, 80, 105],
      vMax: 4,
      p: 0.25,
      seed: 42,
      steps: 600,
      inflowProb: 0.12,
      warmupSteps: 60,
    },
    safety: {
      crossingWidthM: 18,
      walkSec: 7,
      fdwSec: 14,
      lpiSec: 0,
      turningVehiclesPerHr: 180,
      pedVolumePerHr: 450,
      arrivalRateVehHr: 900,
      serviceRateVehHr: 700,
      peakDurationMin: 20,
      storageLengthM: 120,
    },
  },

  "downtown-greenwave": {
    id: "downtown-greenwave",
    name: "Downtown 4-Signal Green-Wave",
    description:
      "A downtown arterial with 4 closely-spaced signals optimized for progressive movement. " +
      "Moderate volumes, uniform spacing, target 30 km/h progression speed.",
    category: "greenwave",
    webster: {
      lostTimePerPhase: 3,
      phases: [
        { name: "Main St Through", q: 1100, s: 1900 },
        { name: "Cross St Through", q: 650, s: 1800 },
        { name: "Main St Left", q: 180, s: 1500 },
        { name: "Cross St Left", q: 120, s: 1500 },
      ],
    },
    greenwave: {
      numIntersections: 4,
      spacings: [300, 300, 300],
      cruiseSpeed: 13.41, // 30 mph = 13.41 m/s
      cycleLength: 80,
      greens: [40, 40, 40, 40],
    },
    microsim: {
      numCells: 160,
      signalPositions: [40, 80, 120, 155],
      vMax: 5,
      p: 0.2,
      seed: 7,
      steps: 800,
      inflowProb: 0.15,
      warmupSteps: 80,
    },
    safety: {
      crossingWidthM: 22,
      walkSec: 7,
      fdwSec: 18,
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
      cruiseSpeed: 8.94, // 20 mph = 8.94 m/s (congested)
      cycleLength: 120,
      greens: [50, 48, 45, 52, 47],
    },
    microsim: {
      numCells: 200,
      signalPositions: [35, 70, 110, 150, 185],
      vMax: 4,
      p: 0.35,
      seed: 99,
      steps: 1000,
      inflowProb: 0.22,
      warmupSteps: 100,
    },
    safety: {
      crossingWidthM: 25,
      walkSec: 7,
      fdwSec: 20,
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
        { name: "Corridor Through", q: 600, s: 1800 },
        { name: "Side Street", q: 350, s: 1700 },
        { name: "Left Turns", q: 100, s: 1400 },
      ],
    },
    greenwave: {
      numIntersections: 3,
      spacings: [120, 150],
      cruiseSpeed: 6.71, // 15 mph = 6.71 m/s (slow, safe)
      cycleLength: 60,
      greens: [28, 30, 26],
    },
    microsim: {
      numCells: 80,
      signalPositions: [20, 45, 70],
      vMax: 3,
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
      arrivalRateVehHr: 400,
      serviceRateVehHr: 500,
      peakDurationMin: 15,
      storageLengthM: 80,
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
 * Build a full analysis from a preset.
 * Imports are dynamic to avoid circular deps in tests.
 */
export async function analyzePreset(id) {
  const preset = PRESETS[id];
  if (!preset) throw new Error(`Unknown preset: ${id}`);

  const webster = await import("./webster.js");
  const greenwave = await import("./greenwave.js");
  const microsim = await import("./microsim.js");
  const safety = await import("./safety.js");

  const timingPlan = webster.intersectionTimingPlan(preset.webster);
  const gwAnalysis = greenwave.analyzeGreenWave(preset.greenwave, preset.greenwave.greens);

  // Microsim: before (zero offsets) vs after (optimized offsets)
  const baseCorridor = {
    numCells: preset.microsim.numCells,
    signalPositions: preset.microsim.signalPositions,
    cycleLength: preset.greenwave.cycleLength,
    vMax: preset.microsim.vMax,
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

  const safetyAudit = safety.schoolZoneSafetyAudit(preset.safety);

  return {
    preset: { id: preset.id, name: preset.name, description: preset.description },
    timingPlan,
    greenwave: gwAnalysis,
    microsim: simComparison,
    safety: safetyAudit,
  };
}
