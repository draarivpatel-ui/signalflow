/**
 * SignalFlow - main application module.
 * Imports from src/engine/ and wires up the UI.
 * Zero external dependencies, zero network calls.
 */

import {
  websterCycle,
  allocateGreens,
  degreeOfSaturation,
  uniformDelay,
  overflowDelay,
  totalDelay,
  levelOfService,
  queue95,
  queueSpillbackMeters,
  analyzeApproach,
  intersectionTimingPlan,
  CYCLE_MIN,
  CYCLE_MAX,
  LOS_THRESHOLDS,
} from "../src/engine/webster.js";
import {
  validateCorridor,
  cumulativeDistances,
  idealOffset,
  corridorOffsets,
  travelTime,
  progressionBandwidth,
  optimizeOffsets,
  generateTrajectory,
  generatePlatoon,
  analyzeGreenWave,
  MIN_INTERSECTIONS,
  MAX_INTERSECTIONS,
} from "../src/engine/greenwave.js";
import {
  createCorridor,
  isSignalGreen,
  nextSignalAhead,
  stepNaSch,
  spawnVehicles,
  runMicrosim,
  compareTimingPlans,
  deriveRngStreams,
  CELL_LENGTH_M,
  V_MAX_DEFAULT,
  DEFAULT_DAWDLE_P,
} from "../src/engine/microsim.js";
import {
  pedClearanceTime,
  pedClearanceTimeFt,
  checkMutcdCompliance,
  lpiConflictScore,
  turningConflictExposure,
  schoolPeakQueueContainment,
  schoolZoneSafetyAudit,
  buildRecommendations,
  PED_WALK_SPEED_FTS,
  PED_WALK_SPEED_MS,
  LPI_MIN,
  LPI_MAX,
  LPI_DEFAULT,
} from "../src/engine/safety.js";
import {
  PRESETS,
  getPreset,
  listPresets,
  deriveMicrosimCorridor,
} from "../src/engine/presets.js";
import {
  toCSV,
  timingPlanToCSV,
  microsimSummaryToCSV,
  greenwaveToCSV,
  toJSON,
  timingPlanToHTML,
  corridorReportToHTML,
  escapeHtml,
  downloadFile,
} from "../src/engine/export.js";
import { computeVerdict } from "../src/engine/verdict.js";
import {
  lpiTradeoffSweep,
  encodeScenario,
  decodeScenario,
  LPI_SWEEP_VALUES,
} from "../src/engine/scenario.js";
import {
  cycleLengthSweep,
  cycleSweepContext,
  cycleSweepPointAt,
  cycleSweepTakeaway,
  CYCLE_SWEEP_MIN,
  CYCLE_SWEEP_MAX,
} from "../src/engine/cyclesweep.js";
import {
  POLICIES,
  POLICY_IDS,
  getPolicy,
  evaluatePolicy,
  dominates,
  paretoFrontier,
  policySweep,
  policyDelta,
} from "../src/engine/policypareto.js";
import {
  PREEMPTION_MODES,
  PREEMPTION_SWEEP_VALUES,
  isValidMode,
  clampDuration,
  preemptionImpact,
  preemptionSweep,
  preemptionTakeaway,
} from "../src/engine/preemption.js";

// ---------------------------------------------------------------------------
// Application state
// ---------------------------------------------------------------------------

const state = {
  theme: "light",
  activeTab: "webster",
  activePreset: "downtown-greenwave",
  analysis: null,
  workbench: {
    volumeScale: 1.0, // 0.5 - 1.5
    cruiseSpeedMph: null, // null = use preset default
    spacingScale: 1.0, // 0.5 - 2.0
    lpiSec: null, // null = use preset default
    fixedCycleLength: null, // null = Webster optimal; number = fixed cycle override (s)
    activePolicyId: null, // null = no policy override; string = policy id from POLICIES
  },
  sim: {
    playing: false,
    step: 0,
    vehicles: [],
    corridor: null,
    arrivalRand: null,
    dawdleRand: null,
    idCounter: { value: 1 },
    timer: null,
  },
  demo: {
    active: false,
    step: 0,
    steps: [],
  },
  cyclePreview: null, // scrubbed cycle length (s) for the sensitivity curve, null = follow active cycle
  policySweep: null, // cached policy sweep result for the Pareto chart
  preemption: {
    mode: "none", // "none" | "green-extension" | "early-green"
    durationSec: 0, // 0-30s
    priorityPhaseIdx: 0, // index into webster phases
  },
};

// ---------------------------------------------------------------------------
// Theme
// ---------------------------------------------------------------------------

function initTheme() {
  const saved = localStorage.getItem("signalflow-theme");
  if (saved === "dark" || saved === "light") {
    state.theme = saved;
  } else if (window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches) {
    state.theme = "dark";
  }
  applyTheme();
}

function applyTheme() {
  document.documentElement.setAttribute("data-theme", state.theme);
  localStorage.setItem("signalflow-theme", state.theme);
}

function toggleTheme() {
  state.theme = state.theme === "light" ? "dark" : "light";
  applyTheme();
  // Re-render charts that depend on theme colors
  if (state.analysis) renderAll();
}

// ---------------------------------------------------------------------------
// Tabs
// ---------------------------------------------------------------------------

function initTabs() {
  const tabs = document.querySelectorAll(".tab");
  tabs.forEach((tab) => {
    tab.addEventListener("click", () => {
      cancelDemo();
      const target = tab.getAttribute("data-tab");
      switchTab(target);
    });
  });
}

function switchTab(tabId) {
  state.activeTab = tabId;
  document.querySelectorAll(".tab").forEach((t) => {
    const isActive = t.getAttribute("data-tab") === tabId;
    t.classList.toggle("active", isActive);
    t.setAttribute("aria-selected", String(isActive));
  });
  document.querySelectorAll(".tab-panel").forEach((p) => {
    p.classList.toggle("active", p.id === `tab-${tabId}`);
  });
  // Re-render tab-specific content
  if (state.analysis) renderActiveTab();
}

// ---------------------------------------------------------------------------
// Presets
// ---------------------------------------------------------------------------

function initPresets() {
  const container = document.getElementById("preset-buttons");
  const presets = listPresets();
  container.innerHTML = "";
  presets.forEach((p) => {
    const btn = document.createElement("button");
    btn.className = "preset-btn";
    btn.type = "button";
    btn.textContent = p.name;
    btn.title = p.description;
    btn.setAttribute("data-preset", p.id);
    if (p.id === state.activePreset) btn.classList.add("active");
    btn.addEventListener("click", () => {
      cancelDemo();
      loadPreset(p.id);
    });
    container.appendChild(btn);
  });
}

async function loadPreset(id, skipWorkbenchReset = false) {
  state.activePreset = id;
  state.cyclePreview = null;
  state.preemption = { mode: "none", durationSec: 0, priorityPhaseIdx: 0 };
  // Reset workbench overrides when switching presets, unless we are
  // restoring a shared scenario link (skipWorkbenchReset = true).
  if (!skipWorkbenchReset) {
    state.workbench = { volumeScale: 1.0, cruiseSpeedMph: null, spacingScale: 1.0, lpiSec: null, fixedCycleLength: null, activePolicyId: null };
  }
  document.querySelectorAll(".preset-btn").forEach((b) => {
    b.classList.toggle("active", b.getAttribute("data-preset") === id);
  });
  syncWorkbenchFromPreset();
  await rerunAnalysis();
  resetSim();
}

/**
 * Build a modified preset from the base preset + workbench overrides,
 * then run the full analysis pipeline on it.
 *
 * Timing consistency: Webster computes per-phase green splits for a single
 * intersection. Green-Wave and Microsim use corridor-level greens (green
 * duration for the coordinated through direction at each intersection).
 * These are distinct concepts. When workbench controls change the Webster
 * plan, we scale the corridor-level preset greens by the ratio of the new
 * Webster effective green to the baseline effective green, so all three
 * modules stay consistent and never contradict each other.
 */
async function rerunAnalysis() {
  const base = getPreset(state.activePreset);
  if (!base) return;
  const wb = state.workbench;

  // Clone the preset and apply workbench overrides.
  const modified = JSON.parse(JSON.stringify(base));

  // Volume scaling: scale all Webster phase flows.
  if (wb.volumeScale !== 1.0) {
    for (const phase of modified.webster.phases) {
      phase.q = Math.round(phase.q * wb.volumeScale);
    }
  }

  // Cruise speed override (mph -> m/s).
  if (wb.cruiseSpeedMph != null) {
    modified.greenwave.cruiseSpeed = wb.cruiseSpeedMph * 0.44704;
  }

  // Signal spacing scaling.
  if (wb.spacingScale !== 1.0) {
    modified.greenwave.spacings = modified.greenwave.spacings.map((s) =>
      Math.round(s * wb.spacingScale)
    );
  }

  // LPI override.
  if (wb.lpiSec != null) {
    modified.safety.lpiSec = wb.lpiSec;
  }

  // Fixed cycle length override (from policy click-to-apply).
  const websterParams =
    wb.fixedCycleLength != null
      ? { ...modified.webster, fixedCycleLength: wb.fixedCycleLength }
      : modified.webster;

  // Run the full pipeline on the modified preset.
  const webster = await import("../src/engine/webster.js");
  const greenwave = await import("../src/engine/greenwave.js");
  const microsim = await import("../src/engine/microsim.js");
  const safety = await import("../src/engine/safety.js");

  const timingPlan = webster.intersectionTimingPlan(websterParams);
  const C = timingPlan.cycleLength;

  // Propagate timing consistency: scale corridor-level greens by the ratio
  // of modified-to-baseline Webster effective green. This keeps Green-Wave
  // and Microsim greens consistent with the Webster plan when volume changes.
  const baseTimingPlan = webster.intersectionTimingPlan(
    wb.fixedCycleLength != null
      ? { ...base.webster, fixedCycleLength: wb.fixedCycleLength }
      : base.webster
  );
  const greenScale =
    baseTimingPlan.effectiveGreen > 0
      ? timingPlan.effectiveGreen / baseTimingPlan.effectiveGreen
      : 1.0;
  const propagatedGreens = modified.greenwave.greens.map((g) =>
    Math.max(1, Math.round(g * greenScale))
  );
  // Clamp greens to not exceed the cycle length.
  const clampedGreens = propagatedGreens.map((g) => Math.min(g, Math.floor(C)));
  modified.greenwave.greens = clampedGreens;

  const gwCfg = {
    numIntersections: modified.greenwave.numIntersections,
    spacings: modified.greenwave.spacings,
    cruiseSpeed: modified.greenwave.cruiseSpeed,
    cycleLength: C,
  };
  const gwAnalysis = greenwave.analyzeGreenWave(gwCfg, modified.greenwave.greens);

  const corridorGeometry = deriveMicrosimCorridor(modified, C);
  const baseCorridor = {
    numCells: corridorGeometry.numCells,
    signalPositions: corridorGeometry.signalPositions,
    cycleLength: C,
    vMax: corridorGeometry.vMax,
    p: modified.microsim.p,
    seed: modified.microsim.seed,
  };
  const beforeTiming = {
    offsets: new Array(modified.greenwave.numIntersections).fill(0),
    greens: modified.greenwave.greens,
  };
  const afterTiming = {
    offsets: gwAnalysis.optimized.offsets,
    greens: modified.greenwave.greens,
  };
  const simComparison = microsim.compareTimingPlans(baseCorridor, beforeTiming, afterTiming, {
    steps: modified.microsim.steps,
    inflowProb: modified.microsim.inflowProb,
    warmupSteps: modified.microsim.warmupSteps,
  });

  const safetyAudit = safety.schoolZoneSafetyAudit(modified.safety);

  state.analysis = {
    preset: { id: modified.id, name: modified.name, description: modified.description },
    timingPlan,
    greenwave: gwAnalysis,
    microsim: simComparison,
    safety: safetyAudit,
    corridorGeometry,
    modifiedPreset: modified,
  };
  renderAll();
}

// ---------------------------------------------------------------------------
// Workbench controls
// ---------------------------------------------------------------------------

function initWorkbench() {
  const volumeSlider = document.getElementById("wb-volume-scale");
  const volumeValue = document.getElementById("wb-volume-value");
  const speedSlider = document.getElementById("wb-cruise-speed");
  const speedValue = document.getElementById("wb-speed-value");
  const spacingSlider = document.getElementById("wb-spacing-scale");
  const spacingValue = document.getElementById("wb-spacing-value");
  const lpiSelect = document.getElementById("wb-lpi");
  const resetBtn = document.getElementById("wb-reset");

  // Initialize from preset defaults.
  syncWorkbenchFromPreset();

  volumeSlider.addEventListener("input", () => {
    state.workbench.volumeScale = Number(volumeSlider.value) / 100;
    volumeValue.textContent = `${volumeSlider.value}%`;
    rerunAnalysis();
  });

  speedSlider.addEventListener("input", () => {
    state.workbench.cruiseSpeedMph = Number(speedSlider.value);
    speedValue.textContent = `${speedSlider.value} mph`;
    rerunAnalysis();
  });

  spacingSlider.addEventListener("input", () => {
    state.workbench.spacingScale = Number(spacingSlider.value) / 100;
    spacingValue.textContent = `${spacingSlider.value}%`;
    rerunAnalysis();
  });

  lpiSelect.addEventListener("change", () => {
    state.workbench.lpiSec = Number(lpiSelect.value);
    // Manual LPI change overrides any active policy's LPI setting.
    state.workbench.activePolicyId = null;
    state.workbench.fixedCycleLength = null;
    rerunAnalysis();
  });

  resetBtn.addEventListener("click", () => {
    state.workbench = { volumeScale: 1.0, cruiseSpeedMph: null, spacingScale: 1.0, lpiSec: null, fixedCycleLength: null, activePolicyId: null };
    syncWorkbenchFromPreset();
    rerunAnalysis();
  });
}

function syncWorkbenchFromPreset() {
  const preset = getPreset(state.activePreset);
  if (!preset) return;
  const wb = state.workbench;

  const volumeSlider = document.getElementById("wb-volume-scale");
  const volumeValue = document.getElementById("wb-volume-value");
  volumeSlider.value = String(Math.round(wb.volumeScale * 100));
  volumeValue.textContent = `${volumeSlider.value}%`;

  const speedSlider = document.getElementById("wb-cruise-speed");
  const speedValue = document.getElementById("wb-speed-value");
  const defaultMph = Math.round(preset.greenwave.cruiseSpeed * 2.23694);
  const mph = wb.cruiseSpeedMph != null ? wb.cruiseSpeedMph : defaultMph;
  speedSlider.value = String(mph);
  speedValue.textContent = `${mph} mph`;

  const spacingSlider = document.getElementById("wb-spacing-scale");
  const spacingValue = document.getElementById("wb-spacing-value");
  spacingSlider.value = String(Math.round(wb.spacingScale * 100));
  spacingValue.textContent = `${spacingSlider.value}%`;

  const lpiSelect = document.getElementById("wb-lpi");
  const lpi = wb.lpiSec != null ? wb.lpiSec : preset.safety.lpiSec;
  lpiSelect.value = String(lpi);
}

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

function renderAll() {
  // Render ALL tabs on every analysis update so switching tabs never shows
  // a blank panel. Each render function targets its own DOM subtree, so
  // rendering hidden tabs is safe and cheap.
  if (!state.analysis) return;
  renderVerdictStrip();
  renderWebster();
  renderGreenwave();
  renderMicrosim();
  renderSafety();
  renderPrintAudit();
  renderCycleSweep();
  renderPolicies();
  renderPreemption();
}

// --- Print Municipal Audit Sheet ---

function renderPrintAudit() {
  const container = document.getElementById("print-audit-content");
  if (!container || !state.analysis) return;

  const a = state.analysis;
  const tp = a.timingPlan;
  const gw = a.greenwave;
  const sim = a.microsim;
  const safety = a.safety;
  const modified = a.modifiedPreset || getPreset(state.activePreset);

  const fmtDelay = (v) => (v === Infinity ? "unbounded" : Number(v).toFixed(1));
  const fmtNum = (v, d = 1) => (v === Infinity ? "unbounded" : Number(v).toFixed(d));

  // Timing plan rows
  const timingRows = tp.phases
    .map(
      (p) => `<tr>
        <td>${escapeHtml(p.name)}</td>
        <td>${p.q}</td>
        <td>${p.s}</td>
        <td>${Number(p.g).toFixed(1)}</td>
        <td>${Number(p.capacity).toFixed(0)}</td>
        <td>${p.X === Infinity ? "unbounded" : Number(p.X).toFixed(3)}</td>
        <td>${fmtDelay(p.delay)}</td>
        <td>${p.los}</td>
      </tr>`
    )
    .join("");

  // LPI sweep rows for print
  const sweep = lpiTradeoffSweep(modified.safety, modified.webster);
  const activeLpi = state.workbench.lpiSec != null ? state.workbench.lpiSec : modified.safety.lpiSec;
  const sweepRows = sweep
    .map((d) => {
      const isActive = d.lpiSec === activeLpi ? " (active)" : "";
      const delayStr = d.totalDelaySecPerVeh === Infinity ? "unbounded" : d.totalDelaySecPerVeh.toFixed(1);
      return `<tr>
        <td>${d.lpiSec}s${isActive}</td>
        <td>${d.conflictsPerHr.toFixed(2)}</td>
        <td>${d.safetyScore.toFixed(1)}</td>
        <td>${d.conflictReductionPct.toFixed(0)}%</td>
        <td>+${d.addedDelaySecPerVeh.toFixed(2)}</td>
        <td>${delayStr}</td>
      </tr>`;
    })
    .join("");

  const recsHtml = safety.recommendations.map((r) => `<li>${escapeHtml(r)}</li>`).join("");

  container.innerHTML = `
    <div class="print-meta">
      Preset: <strong>${escapeHtml(a.preset.name)}</strong> &nbsp;|&nbsp;
      Generated: ${new Date().toISOString().slice(0, 10)} &nbsp;|&nbsp;
      SignalFlow deterministic engineering workbench
    </div>

    <h2>1. Signal Timing Plan (Webster Method)</h2>
    <div class="print-summary">
      Cycle Length: <strong>${Number(tp.cycleLength).toFixed(1)}s</strong> &nbsp;|&nbsp;
      Effective Green: <strong>${Number(tp.effectiveGreen).toFixed(1)}s</strong> &nbsp;|&nbsp;
      Sum of Flow Ratios Y: <strong>${tp.Y}</strong> &nbsp;|&nbsp;
      Intersection LOS: <strong>${tp.intersectionLos}</strong>
      (${fmtDelay(tp.intersectionDelay)}s avg delay)
      ${tp.oversaturated ? " &nbsp;<strong>WARNING: Oversaturated (Y &gt;= 1)</strong>" : ""}
    </div>
    <table>
      <thead>
        <tr><th>Phase</th><th>Flow (veh/hr)</th><th>Sat Flow</th><th>Green (s)</th><th>Capacity</th><th>X</th><th>Delay (s/veh)</th><th>LOS</th></tr>
      </thead>
      <tbody>${timingRows}</tbody>
    </table>

    <h2>2. Green-Wave Progression</h2>
    <div class="print-summary">
      Corridor: ${gw.corridor.numIntersections} intersections, ${gw.corridor.totalLength} m, ${(gw.corridor.cruiseSpeed * 2.23694).toFixed(1)} mph &nbsp;|&nbsp;
      Bandwidth: ${gw.before.bandwidth}s before -&gt; <strong>${gw.optimized.bandwidth}s after</strong> &nbsp;|&nbsp;
      Efficiency: ${(gw.optimized.efficiency * 100).toFixed(1)}%
    </div>

    <h2>3. Corridor Microsimulation (deterministic, seeded)</h2>
    <div class="print-summary">
      Avg Speed: ${sim.before.avgSpeedKmh} -&gt; <strong>${sim.after.avgSpeedKmh} km/h</strong> &nbsp;|&nbsp;
      Throughput: ${sim.before.throughputVehHr} -&gt; <strong>${sim.after.throughputVehHr} veh/hr</strong> &nbsp;|&nbsp;
      Total Stops: ${sim.before.totalStops} -&gt; <strong>${sim.after.totalStops}</strong> &nbsp;|&nbsp;
      CO2: ${sim.before.totalCO2Grams} -&gt; <strong>${sim.after.totalCO2Grams} g</strong>
    </div>

    <h2>4. Pedestrian Safety Audit (MUTCD)</h2>
    <div class="print-summary">
      Safety Score: <strong>${safety.safetyScore}/100</strong> (${safety.overallRating}) &nbsp;|&nbsp;
      MUTCD Compliant: <strong>${safety.mutcd.compliant ? "Yes" : "No"}</strong> &nbsp;|&nbsp;
      LPI: <strong>${safety.lpi.lpiSec}s</strong> &nbsp;|&nbsp;
      Conflict Reduction: <strong>${safety.lpi.conflictReductionPct}%</strong> &nbsp;|&nbsp;
      Required FDW: ${safety.mutcd.requiredFdw}s (provided: ${safety.mutcd.providedFdw}s)
    </div>

    <h2>5. LPI Safety vs Delay Trade-Off Sweep</h2>
    <table>
      <thead>
        <tr><th>LPI (s)</th><th>Conflicts/hr</th><th>Safety Score</th><th>Reduction</th><th>Added Delay</th><th>Total Delay</th></tr>
      </thead>
      <tbody>${sweepRows}</tbody>
    </table>

    <h2 id="print-recs-heading">7. Recommendations</h2>
    <ul>${recsHtml}</ul>
  `;
}

// --- Copy Shareable Scenario Link ---

function initCopyLink() {
  const btn = document.getElementById("copy-link-btn");
  if (!btn) return;

  btn.addEventListener("click", async () => {
    const wb = state.workbench;
    const hash = encodeScenario({
      presetId: state.activePreset,
      volumeScale: wb.volumeScale !== 1.0 ? wb.volumeScale : null,
      cruiseSpeedMph: wb.cruiseSpeedMph,
      spacingScale: wb.spacingScale !== 1.0 ? wb.spacingScale : null,
      lpiSec: wb.lpiSec,
    });

    const url = location.origin + location.pathname + hash;

    try {
      await navigator.clipboard.writeText(url);
      btn.textContent = "Copied!";
      btn.classList.add("btn-copied");
      setTimeout(() => {
        btn.textContent = "Copy Link";
        btn.classList.remove("btn-copied");
      }, 2000);
    } catch {
      // Clipboard API unavailable (e.g. non-secure context): fall back to
      // showing the URL in the button title so the user can copy manually.
      btn.title = url;
      btn.textContent = "Copy failed";
      setTimeout(() => {
        btn.textContent = "Copy Link";
      }, 2000);
    }
  });
}

/**
 * Restore scenario state from the URL hash on boot.
 * Gracefully ignores malformed hashes with zero console errors.
 * Returns true if a valid scenario was restored.
 */
function restoreScenarioFromHash() {
  let decoded = null;
  try {
    decoded = decodeScenario(location.hash);
  } catch {
    return false;
  }
  if (!decoded) return false;

  // Validate preset exists before applying.
  const preset = getPreset(decoded.presetId);
  if (!preset) return false;

  state.activePreset = decoded.presetId;
  state.workbench = {
    volumeScale: decoded.volumeScale != null ? decoded.volumeScale : 1.0,
    cruiseSpeedMph: decoded.cruiseSpeedMph,
    spacingScale: decoded.spacingScale != null ? decoded.spacingScale : 1.0,
    lpiSec: decoded.lpiSec,
    fixedCycleLength: null,
    activePolicyId: null,
  };
  return true;
}

function renderVerdictStrip() {
  const container = document.getElementById("verdict-strip");
  if (!container || !state.analysis) return;
  const { items } = computeVerdict(state.analysis);
  container.innerHTML = items
    .map(
      (item) => `
      <div class="verdict-item verdict-tone-${item.tone}">
        <span class="verdict-label">${escapeHtml(item.label)}</span>
        <span class="verdict-value">${escapeHtml(item.value)}</span>
      </div>`
    )
    .join("");
}

function renderActiveTab() {
  switch (state.activeTab) {
    case "webster":
      renderWebster();
      renderCycleSweep();
      break;
    case "greenwave":
      renderGreenwave();
      break;
    case "microsim":
      renderMicrosim();
      break;
    case "safety":
      renderSafety();
      break;
    case "policies":
      renderPolicies();
      break;
    case "preemption":
      renderPreemption();
      break;
  }
}

// --- Webster tab ---

function renderWebster() {
  const tp = state.analysis.timingPlan;

  // Summary
  const summary = document.getElementById("webster-summary");
  const fmtDelay = (v) => (v === Infinity ? "∞" : Number(v).toFixed(1));
  const fmtQ95 = (v) => (v === Infinity ? "∞" : Number(v).toFixed(1));
  summary.innerHTML = `
    <div class="summary-item"><span class="label">Cycle Length</span><span class="value">${Number(tp.cycleLength).toFixed(1)}s</span></div>
    <div class="summary-item"><span class="label">Effective Green</span><span class="value">${Number(tp.effectiveGreen).toFixed(1)}s</span></div>
    <div class="summary-item"><span class="label">Sum Y</span><span class="value">${tp.Y}</span></div>
    <div class="summary-item"><span class="label">Avg Delay</span><span class="value">${fmtDelay(tp.intersectionDelay)}s</span></div>
    <div class="summary-item"><span class="label">Intersection LOS</span><span class="value"><span class="los-badge los-${tp.intersectionLos}">${tp.intersectionLos}</span></span></div>
    ${tp.oversaturated ? '<div class="summary-item"><span class="label">Status</span><span class="value" style="color:var(--red)">Oversaturated</span></div>' : ""}
  `;

  // Table
  const tbody = document.querySelector("#webster-table tbody");
  tbody.innerHTML = tp.phases
    .map(
      (p) => `<tr>
      <td>${escapeHtml(p.name)}</td>
      <td>${p.q}</td>
      <td>${p.s}</td>
      <td>${Number(p.g).toFixed(1)}</td>
      <td>${Number(p.capacity).toFixed(0)}</td>
      <td>${p.X === Infinity ? "∞" : Number(p.X).toFixed(3)}</td>
      <td>${fmtDelay(p.delay)}</td>
      <td><span class="los-badge los-${p.los}">${p.los}</span></td>
      <td>${fmtQ95(p.queue95)}</td>
      <td>${p.spillbackM === Infinity ? "∞" : Number(p.spillbackM).toFixed(1)}</td>
    </tr>`
    )
    .join("");

  // Delay breakdown chart
  renderDelayChart(tp);
}

function renderDelayChart(tp) {
  const container = document.getElementById("webster-chart");
  const finiteDelays = tp.phases.map((p) => (p.delay === Infinity ? 0 : p.delay));
  const maxDelay = Math.max(...finiteDelays, 1);
  const rows = tp.phases
    .map((p) => {
      const isInf = p.delay === Infinity;
      const d1Pct = isInf ? 0 : (p.d1 / maxDelay) * 100;
      const d2Pct = isInf ? 100 : (p.d2 / maxDelay) * 100;
      const delayLabel = isInf ? "∞" : `${p.delay.toFixed(1)}s`;
      const title = isInf
        ? "Oversaturated: unbounded delay"
        : `Uniform: ${p.d1.toFixed(1)}s + Overflow: ${p.d2.toFixed(1)}s`;
      return `
      <div class="bar-row">
        <span class="bar-label">${escapeHtml(p.name)}</span>
        <div class="bar-track" title="${title}">
          <div class="bar-fill" style="width:${d1Pct}%;background:var(--chart-bar-1);display:inline-block"></div>
          <div class="bar-fill" style="width:${d2Pct}%;background:var(--yellow);display:inline-block"></div>
        </div>
        <span class="bar-value">${delayLabel} <span class="los-badge los-${p.los}">${p.los}</span></span>
      </div>`;
    })
    .join("");
  container.innerHTML = `
    <div class="bar-chart">${rows}</div>
    <div class="legend" style="margin-top:12px">
      <span class="legend-item"><span class="legend-swatch" style="background:var(--chart-bar-1)"></span>Uniform delay (d1)</span>
      <span class="legend-item"><span class="legend-swatch" style="background:var(--yellow)"></span>Overflow delay (d2)</span>
    </div>`;
}

// --- Green-wave tab ---

function renderGreenwave() {
  const gw = state.analysis.greenwave;
  renderTimeSpaceDiagram(gw);
  renderGreenwaveMetrics(gw);
}

function renderTimeSpaceDiagram(gw) {
  const container = document.getElementById("timespace-container");
  const W = 900;
  const H = 420;
  const margin = { top: 30, right: 30, bottom: 40, left: 60 };
  const plotW = W - margin.left - margin.right;
  const plotH = H - margin.top - margin.bottom;

  const corridor = gw.corridor;
  const totalDist = corridor.totalLength;
  const C = corridor.cycleLength;
  const tMax = C * 3; // show 3 cycles

  const xScale = (d) => margin.left + (d / totalDist) * plotW;
  const yScale = (t) => margin.top + (t / tMax) * plotH;

  const svgParts = [];
  svgParts.push(`<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Time-space diagram">`);

  // Background
  svgParts.push(`<rect x="${margin.left}" y="${margin.top}" width="${plotW}" height="${plotH}" fill="var(--surface-2)" stroke="var(--border)"/>`);

  // Green bands at each intersection. Use the modified preset's greens
  // (reflecting workbench overrides) when available.
  const greens = state.analysis.modifiedPreset
    ? state.analysis.modifiedPreset.greenwave.greens
    : getPreset(state.activePreset).greenwave.greens;
  const offsetsBefore = gw.before.offsets;
  const offsetsAfter = gw.optimized.offsets;

  for (let k = 0; k < corridor.numIntersections; k++) {
    const x = xScale(corridor.cumulativeDistances[k]);
    const g = greens[k] || C / 2;

    // Draw green bands for "after" offsets across enough cycles to cover tMax.
    // Start at cycle = -1 so wrapped green bands from the prior cycle render
    // cleanly from t = 0. Clamp all rects to [0, timeHorizon].
    const numCycles = Math.ceil(tMax / C) + 1;
    for (let cycle = -1; cycle < numCycles; cycle++) {
      const baseT = offsetsAfter[k] + cycle * C;
      const endT = baseT + g;
      // Segment 1: [baseT, min(endT, (cycle+1)*C))
      const seg1Start = Math.max(0, baseT);
      const seg1End = Math.min(endT, (cycle + 1) * C, tMax);
      if (seg1Start < seg1End) {
        const y1 = yScale(seg1Start);
        const y2 = yScale(seg1End);
        if (y2 > y1) {
          svgParts.push(
            `<rect x="${x - 4}" y="${y1}" width="8" height="${Math.max(1, y2 - y1)}" fill="var(--green)" opacity="0.55" rx="2"/>`
          );
        }
      }
      // Segment 2 (wrap-around): [cycle*C, endT - C) if endT > (cycle+1)*C
      if (endT > (cycle + 1) * C) {
        const seg2Start = Math.max(0, (cycle + 1) * C);
        const seg2End = Math.min(endT, tMax);
        if (seg2Start < seg2End) {
          const y1 = yScale(seg2Start);
          const y2 = yScale(seg2End);
          if (y2 > y1) {
            svgParts.push(
              `<rect x="${x - 4}" y="${y1}" width="8" height="${Math.max(1, y2 - y1)}" fill="var(--green)" opacity="0.55" rx="2"/>`
            );
          }
        }
      }
    }

    // Intersection line
    svgParts.push(`<line x1="${x}" y1="${margin.top}" x2="${x}" y2="${margin.top + plotH}" stroke="var(--border)" stroke-width="1"/>`);
    svgParts.push(
      `<text x="${x}" y="${margin.top - 8}" text-anchor="middle" font-size="11" fill="var(--text-secondary)">I${k + 1}</text>`
    );
    svgParts.push(
      `<text x="${x}" y="${margin.top + plotH + 16}" text-anchor="middle" font-size="10" fill="var(--text-secondary)">${corridor.cumulativeDistances[k]}m</text>`
    );
  }

  // Time axis
  for (let t = 0; t <= tMax; t += C / 2) {
    const y = yScale(t);
    svgParts.push(`<line x1="${margin.left}" y1="${y}" x2="${margin.left + plotW}" y2="${y}" stroke="var(--border)" stroke-width="0.5" opacity="0.5"/>`);
    svgParts.push(
      `<text x="${margin.left - 8}" y="${y + 4}" text-anchor="end" font-size="10" fill="var(--text-secondary)">${t.toFixed(0)}s</text>`
    );
  }

  // Trajectories: before (gray) and after (blue)
  const platoonSize = 6;
  const headway = C / platoonSize;

  // Before trajectories
  for (let i = 0; i < platoonSize; i++) {
    const traj = generateTrajectory(
      {
        numIntersections: corridor.numIntersections,
        spacings: corridor.spacings,
        cruiseSpeed: corridor.cruiseSpeed,
        cycleLength: C,
      },
      offsetsBefore,
      greens,
      i * headway,
      tMax
    );
    const path = traj.points.map((p, idx) => `${idx === 0 ? "M" : "L"}${xScale(p.x).toFixed(1)},${yScale(p.t).toFixed(1)}`).join(" ");
    svgParts.push(`<path d="${path}" fill="none" stroke="var(--chart-bar-2)" stroke-width="1.5" opacity="0.7"/>`);
  }

  // After trajectories
  for (let i = 0; i < platoonSize; i++) {
    const traj = generateTrajectory(
      {
        numIntersections: corridor.numIntersections,
        spacings: corridor.spacings,
        cruiseSpeed: corridor.cruiseSpeed,
        cycleLength: C,
      },
      offsetsAfter,
      greens,
      i * headway,
      tMax
    );
    const path = traj.points.map((p, idx) => `${idx === 0 ? "M" : "L"}${xScale(p.x).toFixed(1)},${yScale(p.t).toFixed(1)}`).join(" ");
    svgParts.push(`<path d="${path}" fill="none" stroke="var(--chart-bar-1)" stroke-width="2" opacity="0.9"/>`);
  }

  // Axis labels
  svgParts.push(`<text x="${margin.left + plotW / 2}" y="${H - 4}" text-anchor="middle" font-size="12" fill="var(--text)">Distance along corridor (m)</text>`);
  svgParts.push(
    `<text x="14" y="${margin.top + plotH / 2}" text-anchor="middle" font-size="12" fill="var(--text)" transform="rotate(-90 14 ${margin.top + plotH / 2})">Time (s)</text>`
  );

  svgParts.push("</svg>");
  container.innerHTML = svgParts.join("");
}

function renderGreenwaveMetrics(gw) {
  const container = document.getElementById("greenwave-metrics");
  const rows = [
    ["Corridor length", `${gw.corridor.totalLength} m`],
    ["Intersections", gw.corridor.numIntersections],
    ["Cruise speed", `${(gw.corridor.cruiseSpeed * 2.23694).toFixed(1)} mph`],
    ["Cycle length", `${Number(gw.corridor.cycleLength).toFixed(1)} s`],
    ["--- Before (uncoordinated, zero-offset) ---", ""],
    ["Bandwidth", `${gw.before.bandwidth} s`],
    ["Efficiency", `${(gw.before.efficiency * 100).toFixed(1)}%`],
    ["Avg stops/veh", gw.before.avgStops],
    ["Avg delay/veh", `${gw.before.avgDelay} s`],
    ["--- After (optimized offsets) ---", ""],
    ["Bandwidth", `${gw.optimized.bandwidth} s`],
    ["Efficiency", `${(gw.optimized.efficiency * 100).toFixed(1)}%`],
    ["Avg stops/veh", gw.optimized.avgStops],
    ["Avg delay/veh", `${gw.optimized.avgDelay} s`],
    ["--- Improvement ---", ""],
    ["Bandwidth gain", `+${gw.improvement.bandwidthGain} s`],
    ["Stops reduction", gw.improvement.stopsReduction],
    ["Delay reduction", `${gw.improvement.delayReduction} s`],
  ];
  container.innerHTML =
    '<div class="metric-list">' +
    rows
      .map(([label, value]) =>
        label.startsWith("---")
          ? `<div class="metric-row" style="background:transparent;padding:4px 0"><span class="metric-label" style="font-weight:700;color:var(--accent)">${label.replace(/-/g, "").trim()}</span></div>`
          : `<div class="metric-row"><span class="metric-label">${label}</span><span class="metric-value">${value}</span></div>`
      )
      .join("") +
    "</div>";
}

// --- Microsim tab ---

function renderMicrosim() {
  const sim = state.analysis.microsim;
  renderMicrosimComparison(sim);
  renderMicrosimChart(sim);
  initSimCanvas();
}

function renderMicrosimComparison(sim) {
  const container = document.getElementById("microsim-comparison");
  const metrics = [
    { name: "Avg Speed", unit: "km/h", before: sim.before.avgSpeedKmh, after: sim.after.avgSpeedKmh, delta: sim.delta.avgSpeedKmh, higherBetter: true },
    { name: "Throughput", unit: "veh/hr", before: sim.before.throughputVehHr, after: sim.after.throughputVehHr, delta: sim.delta.throughputVehHr, higherBetter: true },
    { name: "Total Stops", unit: "", before: sim.before.totalStops, after: sim.after.totalStops, delta: sim.delta.totalStops, higherBetter: false },
    { name: "CO2 Total", unit: "g", before: sim.before.totalCO2Grams, after: sim.after.totalCO2Grams, delta: sim.delta.totalCO2Grams, higherBetter: false },
    { name: "CO2/km", unit: "g/km", before: sim.before.co2GramsPerKm, after: sim.after.co2GramsPerKm, delta: sim.delta.co2GramsPerKm, higherBetter: false },
    { name: "Ped Wait", unit: "s", before: sim.before.avgPedWaitSec, after: sim.after.avgPedWaitSec, delta: sim.delta.avgPedWaitSec, higherBetter: false },
  ];

  const gridHtml =
    '<div class="comparison-grid">' +
    metrics
      .map((m) => {
        const improved = m.higherBetter ? m.delta > 0 : m.delta < 0;
        const deltaClass = m.delta === 0 ? "" : improved ? "delta-good" : "delta-bad";
        const deltaStr = m.delta > 0 ? `+${m.delta}` : `${m.delta}`;
        return `<div class="comparison-card">
          <div class="metric-name">${m.name}</div>
          <div><span class="metric-before">${m.before}</span> -> <span class="metric-after">${m.after}</span> <span style="font-size:11px;color:var(--text-secondary)">${m.unit}</span></div>
          <div class="metric-delta ${deltaClass}">${deltaStr}</div>
        </div>`;
      })
      .join("") +
    "</div>";

  // Honest trade-off note: when any metric worsens after optimization,
  // explain why rather than hiding it.
  const worsened = metrics.filter((m) => {
    const improved = m.higherBetter ? m.delta > 0 : m.delta < 0;
    return m.delta !== 0 && !improved;
  });
  let noteHtml = "";
  if (worsened.length > 0) {
    const names = worsened.map((m) => m.name).join(", ");
    noteHtml = `<p style="font-size:12px;color:var(--text-secondary);margin-top:10px;line-height:1.5">` +
      `Trade-off: ${names} increase${worsened.length === 1 ? "s" : ""} after optimization. ` +
      `Higher served throughput means more vehicles on the road, which can raise total CO2 ` +
      `(induced-demand effect) even when per-km efficiency improves. ` +
      `Pedestrian wait depends on red-time distribution across the cycle and may shift slightly. ` +
      `Baseline is an uncoordinated zero-offset corridor.` +
      `</p>`;
  }

  container.innerHTML = gridHtml + noteHtml;
}

function renderMicrosimChart(sim) {
  const container = document.getElementById("microsim-chart");
  const metrics = [
    { label: "Avg Speed (km/h)", before: sim.before.avgSpeedKmh, after: sim.after.avgSpeedKmh },
    { label: "Throughput (veh/hr)", before: sim.before.throughputVehHr, after: sim.after.throughputVehHr },
    { label: "CO2 (g)", before: sim.before.totalCO2Grams, after: sim.after.totalCO2Grams },
  ];
  const html = metrics
    .map((m) => {
      const max = Math.max(m.before, m.after, 1);
      const beforePct = (m.before / max) * 100;
      const afterPct = (m.after / max) * 100;
      return `
      <div style="margin-bottom:14px">
        <div style="font-size:12px;color:var(--text-secondary);margin-bottom:4px">${m.label}</div>
        <div class="bar-row">
          <span class="bar-label">Before</span>
          <div class="bar-track"><div class="bar-fill" style="width:${beforePct}%;background:var(--chart-bar-2)"></div></div>
          <span class="bar-value">${m.before}</span>
        </div>
        <div class="bar-row" style="margin-top:4px">
          <span class="bar-label">After</span>
          <div class="bar-track"><div class="bar-fill" style="width:${afterPct}%;background:var(--chart-bar-1)"></div></div>
          <span class="bar-value">${m.after}</span>
        </div>
      </div>`;
    })
    .join("");
  container.innerHTML = html;
}

// --- Microsim canvas animation ---

function initSimCanvas() {
  if (!state.analysis) return;
  const modified = state.analysis.modifiedPreset || getPreset(state.activePreset);
  if (!modified) return;
  const geo = state.analysis.corridorGeometry;
  if (!geo) return;

  state.sim.corridor = createCorridor({
    numCells: geo.numCells,
    signalPositions: geo.signalPositions,
    offsets: state.analysis.greenwave.optimized.offsets,
    greens: modified.greenwave.greens,
    cycleLength: geo.cycleLength,
    vMax: geo.vMax,
    p: modified.microsim.p,
    seed: modified.microsim.seed,
  });
  const streams = deriveRngStreams(modified.microsim.seed);
  state.sim.arrivalRand = streams.arrivalRand;
  state.sim.dawdleRand = streams.dawdleRand;
  state.sim.idCounter = { value: 1 };
  state.sim.vehicles = [];
  state.sim.step = 0;
  drawSimCanvas();
}

function drawSimCanvas() {
  const canvas = document.getElementById("microsim-canvas");
  if (!canvas || !state.sim.corridor) return;

  // DPR-aware backing store: size canvas.width/height to CSS size * devicePixelRatio
  // so signals, vehicles, and text render razor-sharp with zero stretching.
  const rect = canvas.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  if (rect.width > 0 && rect.height > 0) {
    const bw = Math.round(rect.width * dpr);
    const bh = Math.round(rect.height * dpr);
    if (canvas.width !== bw || canvas.height !== bh) {
      canvas.width = bw;
      canvas.height = bh;
    }
  }

  const ctx = canvas.getContext("2d");
  // Scale the context so all drawing uses CSS pixel coordinates.
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const W = rect.width > 0 ? rect.width : canvas.width / dpr;
  const H = rect.height > 0 ? rect.height : canvas.height / dpr;
  const corridor = state.sim.corridor;

  const styles = getComputedStyle(document.documentElement);
  const bgColor = styles.getPropertyValue("--surface-2").trim();
  const roadColor = styles.getPropertyValue("--border").trim();
  const textColor = styles.getPropertyValue("--text-secondary").trim();
  const carColor = styles.getPropertyValue("--accent").trim();
  const greenColor = styles.getPropertyValue("--green").trim();
  const redColor = styles.getPropertyValue("--red").trim();

  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = bgColor;
  ctx.fillRect(0, 0, W, H);

  const roadY = H / 2 - 20;
  const roadH = 40;
  const cellW = W / corridor.numCells;

  // Road
  ctx.fillStyle = roadColor;
  ctx.globalAlpha = 0.3;
  ctx.fillRect(0, roadY, W, roadH);
  ctx.globalAlpha = 1;

  // Lane markings
  ctx.strokeStyle = roadColor;
  ctx.setLineDash([8, 8]);
  ctx.beginPath();
  ctx.moveTo(0, roadY + roadH / 2);
  ctx.lineTo(W, roadY + roadH / 2);
  ctx.stroke();
  ctx.setLineDash([]);

  // Signals
  for (let i = 0; i < corridor.numSignals; i++) {
    const x = corridor.signalPositions[i] * cellW;
    const isGreen = isSignalGreen(corridor, i, state.sim.step);
    ctx.fillStyle = isGreen ? greenColor : redColor;
    ctx.fillRect(x - 2, roadY - 16, 4, 12);
    ctx.beginPath();
    ctx.arc(x, roadY - 20, 5, 0, Math.PI * 2);
    ctx.fill();
  }

  // Vehicles
  ctx.fillStyle = carColor;
  for (const v of state.sim.vehicles) {
    if (v.pos >= corridor.numCells) continue;
    const x = v.pos * cellW;
    const y = roadY + (v.id % 2 === 0 ? 8 : roadH - 18);
    ctx.fillRect(x, y, Math.max(3, cellW * 0.8), 10);
  }

  // Step label
  ctx.fillStyle = textColor;
  ctx.font = "12px monospace";
  ctx.fillText(`t=${state.sim.step}s  vehicles=${state.sim.vehicles.length}`, 10, 20);

  const label = document.getElementById("sim-step-label");
  if (label) label.textContent = `Step ${state.sim.step}`;
}

function simStep() {
  if (!state.sim.corridor) return;
  const modified = state.analysis?.modifiedPreset || getPreset(state.activePreset);
  if (!modified) return;
  const ms = modified.microsim;

  state.sim.vehicles = spawnVehicles(
    state.sim.corridor,
    state.sim.vehicles,
    ms.inflowProb,
    state.sim.arrivalRand,
    state.sim.idCounter
  );
  const { vehicles } = stepNaSch(state.sim.corridor, state.sim.vehicles, state.sim.step, state.sim.dawdleRand);
  state.sim.vehicles = vehicles;
  state.sim.step++;
  drawSimCanvas();
}

function playSim() {
  if (state.sim.playing) return;
  state.sim.playing = true;
  state.sim.timer = setInterval(simStep, 200);
}

function pauseSim() {
  state.sim.playing = false;
  if (state.sim.timer) {
    clearInterval(state.sim.timer);
    state.sim.timer = null;
  }
}

function resetSim() {
  pauseSim();
  initSimCanvas();
}

// --- Safety tab ---

function renderSafety() {
  const safety = state.analysis.safety;

  // Score
  const scoreContainer = document.getElementById("safety-score");
  const ratingClass =
    safety.overallRating === "Safe"
      ? "rating-safe"
      : safety.overallRating === "Adequate"
        ? "rating-adequate"
        : safety.overallRating === "Needs Improvement"
          ? "rating-needs"
          : "rating-hazardous";
  scoreContainer.innerHTML = `
    <div class="safety-score-big ${ratingClass}">${safety.safetyScore}</div>
    <div class="safety-rating ${ratingClass}">${safety.overallRating}</div>
  `;

  // Details
  const details = document.getElementById("safety-details");
  const mutcd = safety.mutcd;
  const lpi = safety.lpi;
  const conflicts = safety.conflicts;
  const queue = safety.queue;

  let html = '<div class="safety-detail-grid">';
  html += `<div class="safety-detail"><div class="label">MUTCD Compliance</div><div class="value" style="color:${mutcd.compliant ? "var(--green)" : "var(--red)"}">${mutcd.compliant ? "Compliant" : "Non-compliant"}</div></div>`;
  html += `<div class="safety-detail"><div class="label">Required FDW</div><div class="value">${mutcd.requiredFdw}s (provided: ${mutcd.providedFdw}s)</div></div>`;
  html += `<div class="safety-detail"><div class="label">LPI Score</div><div class="value">${lpi.score}/100 (${lpi.rating})</div></div>`;
  html += `<div class="safety-detail"><div class="label">Conflict Reduction</div><div class="value">${lpi.conflictReductionPct}%</div></div>`;
  html += `<div class="safety-detail"><div class="label">Turning Conflicts/hr</div><div class="value">${conflicts.conflictsPerHr} (with LPI: ${conflicts.withLpiConflictsPerHr})</div></div>`;
  html += `<div class="safety-detail"><div class="label">Exposure Index</div><div class="value">${conflicts.exposureIndex}/100</div></div>`;
  if (queue) {
    html += `<div class="safety-detail"><div class="label">Peak Queue</div><div class="value">${queue.maxQueueM}m / ${queue.storageLengthM}m storage</div></div>`;
    html += `<div class="safety-detail"><div class="label">Queue Contained</div><div class="value" style="color:${queue.contained ? "var(--green)" : "var(--red)"}">${queue.contained ? "Yes" : `No (+${queue.spillbackM}m spillback)`}</div></div>`;
  }
  html += "</div>";
  details.innerHTML = html;

  // Recommendations
  const recList = document.getElementById("safety-recommendations");
  recList.innerHTML = safety.recommendations.map((r) => `<li>${escapeHtml(r)}</li>`).join("");

  // LPI Trade-Off Sweep
  renderLpiSweep();
}

// --- LPI Trade-Off Sweep ---

function renderLpiSweep() {
  if (!state.analysis) return;
  const modified = state.analysis.modifiedPreset || getPreset(state.activePreset);
  if (!modified) return;

  const sweep = lpiTradeoffSweep(modified.safety, modified.webster);
  const activeLpi = state.workbench.lpiSec != null
    ? state.workbench.lpiSec
    : modified.safety.lpiSec;

  renderLpiSweepChart(sweep, activeLpi);
  renderLpiSweepTable(sweep, activeLpi);
}

function renderLpiSweepChart(sweep, activeLpi) {
  const container = document.getElementById("lpi-sweep-chart");
  if (!container) return;

  const W = 900;
  const H = 280;
  const margin = { top: 30, right: 60, bottom: 50, left: 60 };
  const plotW = W - margin.left - margin.right;
  const plotH = H - margin.top - margin.bottom;

  // X scale: LPI values 0-8
  const xMin = 0;
  const xMax = 8;
  const xScale = (lpi) => margin.left + ((lpi - xMin) / (xMax - xMin)) * plotW;

  // Y scale for conflicts (left axis): 0 to max conflicts
  const maxConflicts = Math.max(...sweep.map((d) => d.baseConflictsPerHr), 1);
  const yConfScale = (v) => margin.top + plotH - (v / maxConflicts) * plotH;

  // Y scale for delay (right axis): 0 to max total delay
  const finiteDelays = sweep.map((d) => (d.totalDelaySecPerVeh === Infinity ? 0 : d.totalDelaySecPerVeh));
  const maxDelay = Math.max(...finiteDelays, 1);
  const yDelayScale = (v) => margin.top + plotH - (v / maxDelay) * plotH;

  const parts = [];
  parts.push(`<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="LPI safety vs delay trade-off sweep chart">`);

  // Background
  parts.push(`<rect x="${margin.left}" y="${margin.top}" width="${plotW}" height="${plotH}" fill="var(--surface-2)" stroke="var(--border)"/>`);

  // Grid lines and left axis (conflicts)
  for (let i = 0; i <= 4; i++) {
    const val = (maxConflicts / 4) * i;
    const y = yConfScale(val);
    parts.push(`<line x1="${margin.left}" y1="${y}" x2="${margin.left + plotW}" y2="${y}" stroke="var(--border)" stroke-width="0.5" opacity="0.5"/>`);
    parts.push(`<text x="${margin.left - 8}" y="${y + 4}" text-anchor="end" font-size="10" fill="var(--text-secondary)">${val.toFixed(1)}</text>`);
  }

  // Right axis (delay)
  for (let i = 0; i <= 4; i++) {
    const val = (maxDelay / 4) * i;
    const y = yDelayScale(val);
    parts.push(`<text x="${margin.left + plotW + 8}" y="${y + 4}" text-anchor="start" font-size="10" fill="var(--text-secondary)">${val.toFixed(0)}s</text>`);
  }

  // X axis labels
  for (const lpi of LPI_SWEEP_VALUES) {
    const x = xScale(lpi);
    parts.push(`<text x="${x}" y="${margin.top + plotH + 20}" text-anchor="middle" font-size="11" fill="var(--text-secondary)">${lpi}s</text>`);
  }

  // Conflicts line (left axis, blue)
  const conflictPoints = sweep.map((d) => `${xScale(d.lpiSec).toFixed(1)},${yConfScale(d.conflictsPerHr).toFixed(1)}`);
  parts.push(`<polyline points="${conflictPoints.join(" ")}" fill="none" stroke="var(--chart-bar-1)" stroke-width="2.5"/>`);

  // Conflict data points
  for (const d of sweep) {
    const cx = xScale(d.lpiSec);
    const cy = yConfScale(d.conflictsPerHr);
    const isActive = d.lpiSec === activeLpi;
    const r = isActive ? 7 : 5;
    parts.push(`<circle cx="${cx}" cy="${cy}" r="${r}" fill="var(--chart-bar-1)" stroke="${isActive ? "var(--accent)" : "var(--surface)"}" stroke-width="${isActive ? 3 : 2}"/>`);
    if (isActive) {
      parts.push(`<circle cx="${cx}" cy="${cy}" r="${r + 4}" fill="none" stroke="var(--accent)" stroke-width="1.5" opacity="0.5"/>`);
    }
  }

  // Delay line (right axis, orange/amber)
  const delayPoints = sweep.map((d) => {
    const val = d.totalDelaySecPerVeh === Infinity ? maxDelay : d.totalDelaySecPerVeh;
    return `${xScale(d.lpiSec).toFixed(1)},${yDelayScale(val).toFixed(1)}`;
  });
  parts.push(`<polyline points="${delayPoints.join(" ")}" fill="none" stroke="var(--yellow)" stroke-width="2" stroke-dasharray="6,3"/>`);

  // Delay data points
  for (const d of sweep) {
    const val = d.totalDelaySecPerVeh === Infinity ? maxDelay : d.totalDelaySecPerVeh;
    const cx = xScale(d.lpiSec);
    const cy = yDelayScale(val);
    const isActive = d.lpiSec === activeLpi;
    parts.push(`<rect x="${cx - 4}" y="${cy - 4}" width="8" height="8" fill="var(--yellow)" stroke="${isActive ? "var(--accent)" : "var(--surface)"}" stroke-width="${isActive ? 2.5 : 1.5}"/>`);
  }

  // Axis labels
  parts.push(`<text x="${margin.left + plotW / 2}" y="${H - 8}" text-anchor="middle" font-size="12" fill="var(--text)">LPI Duration (s)</text>`);
  parts.push(`<text x="14" y="${margin.top + plotH / 2}" text-anchor="middle" font-size="11" fill="var(--text)" transform="rotate(-90 14 ${margin.top + plotH / 2})">Conflicts/hr</text>`);
  parts.push(`<text x="${W - 10}" y="${margin.top + plotH / 2}" text-anchor="middle" font-size="11" fill="var(--yellow)" transform="rotate(90 ${W - 10} ${margin.top + plotH / 2})">Delay (s/veh)</text>`);

  parts.push("</svg>");

  // Legend
  const legend = `
    <div class="legend" style="margin-top:8px">
      <span class="legend-item"><span class="legend-swatch" style="background:var(--chart-bar-1);height:3px"></span>Conflicts/hr (left)</span>
      <span class="legend-item"><span class="legend-swatch" style="background:var(--yellow);height:3px"></span>Delay s/veh (right)</span>
      <span class="legend-item"><span class="legend-swatch" style="background:var(--accent);height:12px;width:12px;border-radius:50%"></span>Active LPI</span>
    </div>`;

  container.innerHTML = parts.join("") + legend;
}

function renderLpiSweepTable(sweep, activeLpi) {
  const tbody = document.querySelector("#lpi-sweep-table tbody");
  if (!tbody) return;

  tbody.innerHTML = sweep
    .map((d) => {
      const isActive = d.lpiSec === activeLpi;
      const rowClass = isActive ? ' class="lpi-sweep-active-row"' : "";
      const delayStr = d.totalDelaySecPerVeh === Infinity ? "unbounded" : d.totalDelaySecPerVeh.toFixed(1);
      const addedStr = d.addedDelaySecPerVeh === 0 ? "0.00" : `+${d.addedDelaySecPerVeh.toFixed(2)}`;
      return `<tr${rowClass}>
        <td>${d.lpiSec}s${isActive ? " (active)" : ""}</td>
        <td>${d.conflictsPerHr.toFixed(2)}</td>
        <td>${d.safetyScore.toFixed(1)}</td>
        <td>${d.conflictReductionPct.toFixed(0)}%</td>
        <td>${addedStr}</td>
        <td>${delayStr}</td>
      </tr>`;
    })
    .join("");
}

// ---------------------------------------------------------------------------
// Cycle-Length Sensitivity Curve (v7)
//
// Rendered with pure createElement / createElementNS / textContent only:
// zero raw HTML string injection anywhere in this section, zero hardcoded
// hex colors (all paints reference theme CSS variables), zero unseeded
// randomness.
// ---------------------------------------------------------------------------

const SVG_NS = "http://www.w3.org/2000/svg";

function svgEl(tag, attrs) {
  const el = document.createElementNS(SVG_NS, tag);
  if (attrs) {
    for (const k of Object.keys(attrs)) el.setAttribute(k, String(attrs[k]));
  }
  return el;
}

function svgText(x, y, str, attrs) {
  const t = svgEl("text", { x, y, ...attrs });
  t.textContent = str;
  return t;
}

function fmtDelayValue(v) {
  return v === Infinity ? "unbounded" : Number(v).toFixed(1);
}

/** Engine point for an arbitrary scrubbed cycle length, clamped to the sweep domain. */
function cyclePreviewPoint(websterParams, C) {
  const ctx = cycleSweepContext(websterParams);
  const lo = ctx.candidates[0];
  const hi = ctx.candidates[ctx.candidates.length - 1];
  const clamped = Math.min(Math.max(C, lo), hi);
  return cycleSweepPointAt(ctx, clamped);
}

function renderCycleSweep() {
  if (!state.analysis) return;
  const modified = state.analysis.modifiedPreset || getPreset(state.activePreset);
  if (!modified) return;

  const sweep = cycleLengthSweep(modified.webster);
  const lo = sweep.points[0].cycleLength;
  const hi = sweep.points[sweep.points.length - 1].cycleLength;
  const scrubC =
    state.cyclePreview != null
      ? Math.min(Math.max(state.cyclePreview, lo), hi)
      : Math.min(Math.max(sweep.activeCycleLength, lo), hi);
  const previewPoint =
    state.cyclePreview != null ? cyclePreviewPoint(modified.webster, scrubC) : null;

  renderCycleSweepChart(sweep, previewPoint);
  renderCycleSweepTable(sweep);
  renderCycleSweepTakeaway(sweep);
  renderCyclePreview(sweep, scrubC, modified.webster);
  renderCycleSweepPrint(sweep);
}

function renderCycleSweepChart(sweep, previewPoint) {
  const container = document.getElementById("cycle-sweep-chart");
  if (!container) return;
  container.replaceChildren();

  const W = 900;
  const H = 320;
  const margin = { top: 24, right: 72, bottom: 52, left: 68 };
  const plotW = W - margin.left - margin.right;
  const plotH = H - margin.top - margin.bottom;

  const pts = sweep.points;
  const xMin = pts[0].cycleLength;
  const xMax = pts[pts.length - 1].cycleLength;
  const xSpan = xMax - xMin > 0 ? xMax - xMin : 1;
  const xScale = (c) => margin.left + ((c - xMin) / xSpan) * plotW;

  // Y domain from finite values only; unbounded points clamp to the top edge.
  let yMax = 1;
  for (const p of pts) {
    for (const v of [p.d1, p.d2, p.totalDelay]) {
      if (Number.isFinite(v) && v > yMax) yMax = v;
    }
  }
  yMax = yMax * 1.08;
  const clampY = (v) => (Number.isFinite(v) ? Math.min(v, yMax) : yMax);
  const yScale = (v) => margin.top + plotH - (clampY(v) / yMax) * plotH;

  const svg = svgEl("svg", {
    viewBox: `0 0 ${W} ${H}`,
    role: "img",
    "aria-label": "Cycle-length sensitivity curve: average delay versus cycle length",
    "data-chart": "cycle-sweep",
  });

  svg.appendChild(
    svgEl("rect", {
      x: margin.left,
      y: margin.top,
      width: plotW,
      height: plotH,
      fill: "var(--surface-2)",
      stroke: "var(--border)",
    })
  );

  // Y gridlines and tick labels
  for (let i = 0; i <= 4; i++) {
    const val = (yMax / 4) * i;
    const y = yScale(val);
    svg.appendChild(
      svgEl("line", {
        x1: margin.left,
        y1: y,
        x2: margin.left + plotW,
        y2: y,
        stroke: "var(--border)",
        "stroke-width": 0.5,
        opacity: 0.5,
      })
    );
    svg.appendChild(
      svgText(margin.left - 8, y + 4, val.toFixed(0), {
        "text-anchor": "end",
        "font-size": 10,
        fill: "var(--text-secondary)",
      })
    );
  }

  // X ticks: every 20s inside the domain plus both domain endpoints
  const tickSet = new Set([xMin, xMax]);
  for (let t = Math.ceil(xMin / 20) * 20; t <= xMax; t += 20) tickSet.add(t);
  const ticks = [...tickSet].sort((a, b) => a - b);
  for (const t of ticks) {
    const x = xScale(t);
    svg.appendChild(
      svgEl("line", {
        x1: x,
        y1: margin.top,
        x2: x,
        y2: margin.top + plotH,
        stroke: "var(--border)",
        "stroke-width": 0.5,
        opacity: 0.5,
      })
    );
    svg.appendChild(
      svgText(x, margin.top + plotH + 18, `${Number(t.toFixed(1))}s`, {
        "text-anchor": "middle",
        "font-size": 10,
        fill: "var(--text-secondary)",
      })
    );
  }

  // Axis titles
  svg.appendChild(
    svgText(margin.left + plotW / 2, H - 8, "Cycle length (s)", {
      "text-anchor": "middle",
      "font-size": 12,
      fill: "var(--text)",
    })
  );
  svg.appendChild(
    svgText(16, margin.top + plotH / 2, "Average delay (s/veh)", {
      "text-anchor": "middle",
      "font-size": 12,
      fill: "var(--text)",
      transform: `rotate(-90 16 ${margin.top + plotH / 2})`,
    })
  );

  // The three curves: d1 (rising), d2 (falling), total (U-shape)
  const addCurve = (key, stroke, width, dash) => {
    const pointsStr = pts
      .map((p) => `${xScale(p.cycleLength).toFixed(1)},${yScale(p[key]).toFixed(1)}`)
      .join(" ");
    const pl = svgEl("polyline", {
      points: pointsStr,
      fill: "none",
      stroke,
      "stroke-width": width,
      "stroke-linejoin": "round",
      "stroke-linecap": "round",
    });
    if (dash) pl.setAttribute("stroke-dasharray", dash);
    svg.appendChild(pl);
  };
  addCurve("d1", "var(--chart-bar-1)", 2, null);
  addCurve("d2", "var(--yellow)", 2, "6 3");
  addCurve("totalDelay", "var(--text)", 2.5, null);

  // Small dots on the total curve
  for (const p of pts) {
    svg.appendChild(
      svgEl("circle", {
        cx: xScale(p.cycleLength),
        cy: yScale(p.totalDelay),
        r: 3,
        fill: "var(--text)",
      })
    );
  }

  // Webster optimum marker (diamond) with label
  const opt = pts.find((p) => p.isOptimal);
  if (opt) {
    const cx = xScale(opt.cycleLength);
    const cy = yScale(opt.totalDelay);
    const g = svgEl("g", { "data-marker": "copt" });
    g.appendChild(
      svgEl("rect", {
        x: cx - 6,
        y: cy - 6,
        width: 12,
        height: 12,
        transform: `rotate(45 ${cx} ${cy})`,
        fill: "var(--green)",
        stroke: "var(--surface)",
        "stroke-width": 2,
      })
    );
    g.appendChild(
      svgText(cx, cy - 14, `C_opt ${Number(opt.cycleLength.toFixed(1))}s`, {
        "text-anchor": "middle",
        "font-size": 11,
        "font-weight": 700,
        fill: "var(--text)",
      })
    );
    svg.appendChild(g);
  }

  // Active cycle marker (ring) with label
  const act = pts.find((p) => p.isActive);
  if (act) {
    const cx = xScale(act.cycleLength);
    const cy = yScale(act.totalDelay);
    const g = svgEl("g", { "data-marker": "active" });
    g.appendChild(
      svgEl("circle", {
        cx,
        cy,
        r: 8,
        fill: "none",
        stroke: "var(--accent)",
        "stroke-width": 3,
      })
    );
    const labelY = opt && act === opt ? cy + 26 : cy - 14;
    g.appendChild(
      svgText(cx, labelY, `Active ${Number(act.cycleLength.toFixed(1))}s`, {
        "text-anchor": "middle",
        "font-size": 11,
        "font-weight": 700,
        fill: "var(--text)",
      })
    );
    svg.appendChild(g);
  }

  // Scrubbed preview guide (only after the user moves the slider)
  if (previewPoint) {
    const px = xScale(previewPoint.cycleLength);
    const py = yScale(previewPoint.totalDelay);
    const g = svgEl("g", { "data-marker": "preview" });
    g.appendChild(
      svgEl("line", {
        x1: px,
        y1: margin.top,
        x2: px,
        y2: margin.top + plotH,
        stroke: "var(--accent)",
        "stroke-width": 1.5,
        "stroke-dasharray": "4 3",
        opacity: 0.9,
      })
    );
    g.appendChild(
      svgEl("circle", {
        cx: px,
        cy: py,
        r: 5,
        fill: "var(--accent)",
        stroke: "var(--surface)",
        "stroke-width": 2,
      })
    );
    svg.appendChild(g);
  }

  container.appendChild(svg);

  // Legend (HTML, built with safe DOM calls)
  const legend = document.createElement("div");
  legend.className = "legend";
  const items = [
    ["var(--chart-bar-1)", "Uniform delay d1"],
    ["var(--yellow)", "Overflow delay d2"],
    ["var(--text)", "Total average delay"],
    ["var(--green)", "Webster optimum C_opt"],
    ["var(--accent)", "Active cycle"],
  ];
  for (const [color, label] of items) {
    const item = document.createElement("span");
    item.className = "legend-item";
    const swatch = document.createElement("span");
    swatch.className = "legend-swatch";
    swatch.style.background = color;
    item.appendChild(swatch);
    const text = document.createElement("span");
    text.textContent = label;
    item.appendChild(text);
    legend.appendChild(item);
  }
  container.appendChild(legend);
}

function renderCycleSweepTable(sweep) {
  const tbody = document.querySelector("#cycle-sweep-table tbody");
  if (!tbody) return;
  tbody.replaceChildren();

  for (const p of sweep.points) {
    const tr = document.createElement("tr");
    if (p.isActive) tr.className = "sweep-active-row";
    const marker =
      p.isOptimal && p.isActive
        ? "C_opt + Active"
        : p.isOptimal
          ? "C_opt"
          : p.isActive
            ? "Active"
            : p === sweep.minPoint
              ? "Sweep min"
              : "";
    const cells = [
      Number(p.cycleLength.toFixed(1)),
      fmtDelayValue(p.d1),
      fmtDelayValue(p.d2),
      fmtDelayValue(p.totalDelay),
      p.los,
      marker,
    ];
    for (const c of cells) {
      const td = document.createElement("td");
      td.textContent = String(c);
      tr.appendChild(td);
    }
    tbody.appendChild(tr);
  }
}

function renderCycleSweepTakeaway(sweep) {
  const el = document.getElementById("cycle-sweep-takeaway");
  if (!el) return;
  el.textContent = cycleSweepTakeaway(sweep);
}

function renderCyclePreview(sweep, scrubC, websterParams) {
  const slider = document.getElementById("cycle-preview-slider");
  const readout = document.getElementById("cycle-preview-readout");
  if (!slider || !readout) return;

  const lo = sweep.points[0].cycleLength;
  const hi = sweep.points[sweep.points.length - 1].cycleLength;
  slider.min = String(Math.floor(lo));
  slider.max = String(Math.ceil(hi));
  slider.value = String(Math.round(scrubC));

  const pt = cyclePreviewPoint(websterParams, scrubC);
  readout.textContent = `C = ${fmtDelayValue(pt.cycleLength)}s: d1 ${fmtDelayValue(pt.d1)} + d2 ${fmtDelayValue(pt.d2)} = ${fmtDelayValue(pt.totalDelay)} s/veh (LOS ${pt.los})`;
}

function initCyclePreview() {
  const slider = document.getElementById("cycle-preview-slider");
  if (!slider) return;
  slider.addEventListener("input", () => {
    state.cyclePreview = Number(slider.value);
    renderCycleSweep();
  });
}

/**
 * Print-only condensed cycle sweep summary for the municipal audit sheet.
 * Kept to one heading plus one summary line (no table) so the audit sheet
 * stays on a single printed page. Built with safe DOM calls and inserted
 * before the Recommendations heading (renumbered to section 7).
 */
function renderCycleSweepPrint(sweep) {
  const container = document.getElementById("print-audit-content");
  if (!container) return;
  const existing = document.getElementById("cycle-sweep-print");
  if (existing) existing.remove();

  const gridMin = sweep.points.find((p) => p.cycleLength === CYCLE_SWEEP_MIN) || sweep.points[0];
  const gridMax =
    sweep.points.find((p) => p.cycleLength === CYCLE_SWEEP_MAX) ||
    sweep.points[sweep.points.length - 1];
  const opt = sweep.points.find((p) => p.isOptimal);
  const act = sweep.points.find((p) => p.isActive);

  const parts = [];
  if (opt) {
    parts.push(`C_opt ${fmtDelayValue(opt.cycleLength)}s (${fmtDelayValue(opt.totalDelay)} s/veh)`);
  }
  if (act) {
    parts.push(`active ${fmtDelayValue(act.cycleLength)}s (${fmtDelayValue(act.totalDelay)} s/veh)`);
  }
  if (sweep.minPoint) {
    parts.push(
      `sweep min ${fmtDelayValue(sweep.minPoint.totalDelay)} s/veh at ${fmtDelayValue(sweep.minPoint.cycleLength)}s`
    );
  }
  parts.push(`${fmtDelayValue(gridMin.cycleLength)}s: ${fmtDelayValue(gridMin.totalDelay)} s/veh`);
  parts.push(`${fmtDelayValue(gridMax.cycleLength)}s: ${fmtDelayValue(gridMax.totalDelay)} s/veh`);
  if (sweep.oversaturated) {
    parts.push(`OVERSATURATED (Y = ${sweep.sumY} >= 1), no finite optimum`);
  }

  const section = document.createElement("section");
  section.id = "cycle-sweep-print";
  const h2 = document.createElement("h2");
  h2.textContent = "6. Cycle-Length Sensitivity";
  section.appendChild(h2);
  const summary = document.createElement("div");
  summary.className = "print-summary";
  summary.textContent = parts.join(" | ");
  section.appendChild(summary);

  const recsHeading = container.querySelector("#print-recs-heading");
  if (recsHeading) {
    container.insertBefore(section, recsHeading);
  } else {
    container.appendChild(section);
  }
}

// ---------------------------------------------------------------------------
// Multi-Policy Comparison & Pareto Frontier (v8)
//
// Rendered with pure createElement / createElementNS / textContent only:
// zero raw HTML string injection with dynamic data, zero hardcoded hex
// colors (all paints reference theme CSS variables), zero unseeded
// randomness. Every metric comes from src/engine/policypareto.js which
// calls the existing webster / safety / scenario / microsim engine
// functions. Clicking a policy button snaps the live intersection to that
// policy's timing plan via the workbench fixedCycleLength + lpiSec
// overrides.
// ---------------------------------------------------------------------------

function renderPolicies() {
  if (!state.analysis) return;
  const modified = state.analysis.modifiedPreset || getPreset(state.activePreset);
  if (!modified) return;

  const sweep = policySweep(modified.webster, modified.safety);
  state.policySweep = sweep;

  renderPolicyButtons(sweep);
  renderParetoChart(sweep);
  renderPolicyMatrix(sweep);
  renderPolicyDeltaReadout(sweep);
  renderPolicyPrint(sweep);
}

/**
 * Apply a policy to the live intersection: set the workbench fixed cycle
 * length and LPI overrides, then rerun the full analysis pipeline.
 */
function applyPolicy(policyId) {
  const policy = getPolicy(policyId);
  if (!policy) return;
  cancelDemo();
  state.workbench.fixedCycleLength = policy.fixedCycleLength;
  state.workbench.lpiSec = policy.lpiSec;
  state.workbench.activePolicyId = policyId;
  syncWorkbenchFromPreset();
  rerunAnalysis();
}

function renderPolicyButtons(sweep) {
  const container = document.getElementById("policy-buttons");
  if (!container) return;
  container.replaceChildren();

  const activeId = state.workbench.activePolicyId;
  for (const policy of POLICIES) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "btn policy-btn";
    btn.setAttribute("data-policy", policy.id);
    btn.setAttribute("aria-pressed", String(policy.id === activeId));
    if (policy.id === activeId) btn.classList.add("policy-btn-active");
    btn.title = policy.description;

    const nameSpan = document.createElement("span");
    nameSpan.className = "policy-btn-name";
    nameSpan.textContent = policy.shortName;
    btn.appendChild(nameSpan);

    const point = sweep.points.find((p) => p.policyId === policy.id);
    if (point) {
      const metaSpan = document.createElement("span");
      metaSpan.className = "policy-btn-meta";
      const delayStr = point.unbounded ? "unbounded" : `${point.delaySecPerVeh.toFixed(1)}s`;
      metaSpan.textContent = `${delayStr} / ${point.safetyScore.toFixed(0)} safe`;
      btn.appendChild(metaSpan);
    }

    btn.addEventListener("click", () => applyPolicy(policy.id));
    container.appendChild(btn);
  }
}

function renderParetoChart(sweep) {
  const container = document.getElementById("pareto-chart");
  if (!container) return;
  container.replaceChildren();

  const W = 900;
  const H = 380;
  const margin = { top: 30, right: 40, bottom: 56, left: 72 };
  const plotW = W - margin.left - margin.right;
  const plotH = H - margin.top - margin.bottom;

  const pts = sweep.points;

  // X domain: delay (s/veh). Clamp Infinity to a visible max.
  const finiteDelays = pts.filter((p) => Number.isFinite(p.delaySecPerVeh)).map((p) => p.delaySecPerVeh);
  const xMin = finiteDelays.length > 0 ? Math.min(...finiteDelays) : 0;
  const xMaxRaw = finiteDelays.length > 0 ? Math.max(...finiteDelays) : 1;
  const hasUnbounded = pts.some((p) => !Number.isFinite(p.delaySecPerVeh));
  const xMax = hasUnbounded ? xMaxRaw * 1.5 : xMaxRaw * 1.08 || 1;
  const xSpan = xMax - xMin > 0 ? xMax - xMin : 1;
  const xScale = (v) =>
    margin.left + ((Number.isFinite(v) ? Math.min(v, xMax) : xMax) - xMin) / xSpan * plotW;

  // Y domain: safety score (0-100), inverted so higher safety is higher on chart.
  const yMin = 0;
  const yMax = 100;
  const yScale = (v) => margin.top + plotH - ((v - yMin) / (yMax - yMin)) * plotH;

  // CO2 bubble radius: scale by co2GramsPerVeh relative to max finite CO2.
  const finiteCo2 = pts.filter((p) => Number.isFinite(p.co2GramsPerVeh)).map((p) => p.co2GramsPerVeh);
  const maxCo2 = finiteCo2.length > 0 ? Math.max(...finiteCo2) : 1;
  const minCo2 = finiteCo2.length > 0 ? Math.min(...finiteCo2) : 0;
  const co2Span = maxCo2 - minCo2 > 0 ? maxCo2 - minCo2 : 1;
  const bubbleR = (co2) => {
    if (!Number.isFinite(co2)) return 14;
    return 6 + ((co2 - minCo2) / co2Span) * 10;
  };

  const svg = svgEl("svg", {
    viewBox: `0 0 ${W} ${H}`,
    role: "img",
    "aria-label": "Pareto trade-off frontier: vehicle delay versus pedestrian safety score, bubble size encodes CO2 emissions",
    "data-chart": "pareto-frontier",
  });

  // Plot background
  svg.appendChild(
    svgEl("rect", {
      x: margin.left,
      y: margin.top,
      width: plotW,
      height: plotH,
      fill: "var(--surface-2)",
      stroke: "var(--border)",
    })
  );

  // Y gridlines + labels (safety score)
  for (let i = 0; i <= 5; i++) {
    const val = (yMax / 5) * i;
    const y = yScale(val);
    svg.appendChild(
      svgEl("line", {
        x1: margin.left,
        y1: y,
        x2: margin.left + plotW,
        y2: y,
        stroke: "var(--border)",
        "stroke-width": 0.5,
        opacity: 0.5,
      })
    );
    svg.appendChild(
      svgText(margin.left - 8, y + 4, val.toFixed(0), {
        "text-anchor": "end",
        "font-size": 10,
        fill: "var(--text-secondary)",
      })
    );
  }

  // X gridlines + labels (delay)
  const xTickCount = 5;
  for (let i = 0; i <= xTickCount; i++) {
    const val = xMin + (xSpan / xTickCount) * i;
    const x = xScale(val);
    svg.appendChild(
      svgEl("line", {
        x1: x,
        y1: margin.top,
        x2: x,
        y2: margin.top + plotH,
        stroke: "var(--border)",
        "stroke-width": 0.5,
        opacity: 0.5,
      })
    );
    svg.appendChild(
      svgText(x, margin.top + plotH + 18, val.toFixed(0), {
        "text-anchor": "middle",
        "font-size": 10,
        fill: "var(--text-secondary)",
      })
    );
  }

  // Axis titles
  svg.appendChild(
    svgText(margin.left + plotW / 2, H - 8, "Vehicle Delay (s/veh)", {
      "text-anchor": "middle",
      "font-size": 12,
      fill: "var(--text)",
    })
  );
  svg.appendChild(
    svgText(16, margin.top + plotH / 2, "Pedestrian Safety Score (0-100)", {
      "text-anchor": "middle",
      "font-size": 12,
      fill: "var(--text)",
      transform: `rotate(-90 16 ${margin.top + plotH / 2})`,
    })
  );

  // Pareto frontier connecting line (sorted by delay ascending)
  const frontierSorted = [...sweep.frontier].sort((a, b) => {
    const da = Number.isFinite(a.delaySecPerVeh) ? a.delaySecPerVeh : Infinity;
    const db = Number.isFinite(b.delaySecPerVeh) ? b.delaySecPerVeh : Infinity;
    return da - db;
  });
  if (frontierSorted.length > 1) {
    const frontierPath = frontierSorted
      .map((p, i) => `${i === 0 ? "M" : "L"}${xScale(p.delaySecPerVeh).toFixed(1)},${yScale(p.safetyScore).toFixed(1)}`)
      .join(" ");
    svg.appendChild(
      svgEl("path", {
        d: frontierPath,
        fill: "none",
        stroke: "var(--green)",
        "stroke-width": 2,
        "stroke-dasharray": "6 3",
        opacity: 0.7,
        "data-frontier-line": "true",
      })
    );
  }

  // Policy points as bubbles
  const activeId = state.workbench.activePolicyId;
  for (const p of pts) {
    const cx = xScale(p.delaySecPerVeh);
    const cy = yScale(p.safetyScore);
    const r = bubbleR(p.co2GramsPerVeh);
    const isActive = p.policyId === activeId;
    const isPareto = p.isParetoOptimal;

    const g = svgEl("g", {
      "data-policy-point": p.policyId,
      "data-pareto": String(isPareto),
      "data-active": String(isActive),
    });

    // Outer ring for Pareto-optimal points
    if (isPareto) {
      g.appendChild(
        svgEl("circle", {
          cx,
          cy,
          r: r + 4,
          fill: "none",
          stroke: "var(--green)",
          "stroke-width": 2,
          opacity: 0.6,
        })
      );
    }

    // Main bubble
    g.appendChild(
      svgEl("circle", {
        cx,
        cy,
        r,
        fill: isActive ? "var(--accent)" : isPareto ? "var(--chart-bar-1)" : "var(--chart-bar-2)",
        stroke: isActive ? "var(--accent)" : "var(--surface)",
        "stroke-width": isActive ? 3 : 2,
        opacity: isActive ? 1 : 0.85,
      })
    );

    // Active ring
    if (isActive) {
      g.appendChild(
        svgEl("circle", {
          cx,
          cy,
          r: r + 7,
          fill: "none",
          stroke: "var(--accent)",
          "stroke-width": 2,
          "stroke-dasharray": "4 2",
        })
      );
    }

    // Policy label
    const labelY = cy - r - 8;
    g.appendChild(
      svgText(cx, labelY, p.shortName, {
        "text-anchor": "middle",
        "font-size": 10,
        "font-weight": isActive ? 700 : 400,
        fill: "var(--text)",
      })
    );

    svg.appendChild(g);
  }

  container.appendChild(svg);

  // Legend (safe DOM)
  const legend = document.createElement("div");
  legend.className = "legend";
  const items = [
    ["var(--chart-bar-1)", "Pareto-optimal policy"],
    ["var(--chart-bar-2)", "Dominated policy"],
    ["var(--accent)", "Active policy"],
    ["var(--green)", "Pareto frontier"],
  ];
  for (const [color, label] of items) {
    const item = document.createElement("span");
    item.className = "legend-item";
    const swatch = document.createElement("span");
    swatch.className = "legend-swatch";
    swatch.style.background = color;
    swatch.style.height = "12px";
    swatch.style.width = "12px";
    swatch.style.borderRadius = "50%";
    item.appendChild(swatch);
    const text = document.createElement("span");
    text.textContent = label;
    item.appendChild(text);
    legend.appendChild(item);
  }
  const co2Note = document.createElement("span");
  co2Note.className = "legend-item";
  co2Note.textContent = "Bubble size = CO2 (g/veh), larger = more emissions";
  legend.appendChild(co2Note);
  container.appendChild(legend);
}

function renderPolicyMatrix(sweep) {
  const tbody = document.querySelector("#policy-matrix-table tbody");
  if (!tbody) return;
  tbody.replaceChildren();

  const activeId = state.workbench.activePolicyId;
  for (const p of sweep.points) {
    const tr = document.createElement("tr");
    if (p.policyId === activeId) tr.className = "policy-active-row";
    tr.setAttribute("data-policy-row", p.policyId);

    const cells = [
      p.name,
      Number(p.cycleLength.toFixed(1)),
      p.lpiSec,
      p.unbounded ? "unbounded" : p.delaySecPerVeh.toFixed(1),
      p.safetyScore.toFixed(1),
      Number.isFinite(p.co2GramsPerVeh) ? p.co2GramsPerVeh.toFixed(1) : "unbounded",
      p.los,
      p.isParetoOptimal ? "Frontier" : p.dominatedBy.length > 0 ? `Dominated by ${p.dominatedBy.length}` : "",
    ];
    for (const c of cells) {
      const td = document.createElement("td");
      td.textContent = String(c);
      tr.appendChild(td);
    }

    // Click row to apply policy
    tr.addEventListener("click", () => applyPolicy(p.policyId));
    tr.style.cursor = "pointer";
    tbody.appendChild(tr);
  }
}

function renderPolicyDeltaReadout(sweep) {
  const container = document.getElementById("policy-delta-readout");
  if (!container) return;
  container.replaceChildren();

  const activeId = state.workbench.activePolicyId;
  if (!activeId) {
    const hint = document.createElement("p");
    hint.className = "policy-delta-hint";
    hint.textContent =
      "Click any policy button above or any row in the matrix to snap the live intersection to that timing plan. The honest trade-off delta will appear here.";
    container.appendChild(hint);
    return;
  }

  const activePoint = sweep.points.find((p) => p.policyId === activeId);
  if (!activePoint) return;

  // Find the best alternative to compare against (the Pareto frontier point
  // with the lowest delay that is not the active policy).
  const alternatives = sweep.frontier.filter((p) => p.policyId !== activeId);
  if (alternatives.length === 0) {
    const p = document.createElement("p");
    p.className = "policy-delta-summary";
    p.textContent = `${activePoint.name} is the only Pareto-optimal policy for this demand. No trade-off alternative exists.`;
    container.appendChild(p);
    return;
  }

  // Compare against the frontier point with the best (lowest) delay
  const compareTarget = alternatives.reduce((best, p) =>
    (Number.isFinite(p.delaySecPerVeh) ? p.delaySecPerVeh : Infinity) <
    (Number.isFinite(best.delaySecPerVeh) ? best.delaySecPerVeh : Infinity)
      ? p
      : best
  );

  const delta = policyDelta(compareTarget, activePoint);

  const summary = document.createElement("p");
  summary.className = "policy-delta-summary";
  summary.textContent = delta.summary;
  container.appendChild(summary);

  const detail = document.createElement("p");
  detail.className = "policy-delta-detail";
  const parts = [];
  if (Number.isFinite(delta.delayDelta)) {
    const sign = delta.delayDelta > 0 ? "+" : "";
    parts.push(`Delay ${sign}${delta.delayDelta.toFixed(1)} s/veh vs ${compareTarget.shortName}`);
  } else {
    parts.push(`Delay ${delta.delayDelta === Infinity ? "unbounded" : "improved to finite"} vs ${compareTarget.shortName}`);
  }
  const safetySign = delta.safetyDelta > 0 ? "+" : "";
  parts.push(`Safety ${safetySign}${delta.safetyDelta.toFixed(1)} pts`);
  if (Number.isFinite(delta.co2Delta)) {
    const co2Sign = delta.co2Delta > 0 ? "+" : "";
    parts.push(`CO2 ${co2Sign}${delta.co2Delta.toFixed(1)} g/veh`);
  }
  detail.textContent = parts.join(" | ");
  container.appendChild(detail);
}

/**
 * Print-only condensed policy comparison summary for the municipal audit
 * sheet. Inserted before the Recommendations heading. Built with safe DOM.
 */
function renderPolicyPrint(sweep) {
  const container = document.getElementById("print-audit-content");
  if (!container) return;
  const existing = document.getElementById("policy-print");
  if (existing) existing.remove();

  const activeId = state.workbench.activePolicyId;
  const activePoint = activeId ? sweep.points.find((p) => p.policyId === activeId) : null;

  const parts = [];
  parts.push(`${sweep.frontier.length} of ${sweep.points.length} policies on the Pareto frontier`);
  if (sweep.bestDelay) {
    parts.push(`lowest delay: ${sweep.bestDelay.shortName} (${Number.isFinite(sweep.bestDelay.delaySecPerVeh) ? sweep.bestDelay.delaySecPerVeh.toFixed(1) : "unbounded"} s/veh)`);
  }
  if (sweep.bestSafety) {
    parts.push(`highest safety: ${sweep.bestSafety.shortName} (${sweep.bestSafety.safetyScore.toFixed(1)} pts)`);
  }
  if (sweep.bestCo2) {
    parts.push(`lowest CO2: ${sweep.bestCo2.shortName} (${Number.isFinite(sweep.bestCo2.co2GramsPerVeh) ? sweep.bestCo2.co2GramsPerVeh.toFixed(1) : "unbounded"} g/veh)`);
  }
  if (activePoint) {
    parts.push(`ACTIVE: ${activePoint.name} (delay ${Number.isFinite(activePoint.delaySecPerVeh) ? activePoint.delaySecPerVeh.toFixed(1) : "unbounded"} s/veh, safety ${activePoint.safetyScore.toFixed(1)}, CO2 ${Number.isFinite(activePoint.co2GramsPerVeh) ? activePoint.co2GramsPerVeh.toFixed(1) : "unbounded"} g/veh)`);
  }

  // Build a compact table of all policies
  const section = document.createElement("section");
  section.id = "policy-print";
  const h2 = document.createElement("h2");
  h2.textContent = "7. Multi-Policy Pareto Comparison";
  section.appendChild(h2);

  const summary = document.createElement("div");
  summary.className = "print-summary";
  summary.textContent = parts.join(" | ");
  section.appendChild(summary);

  const table = document.createElement("table");
  const thead = document.createElement("thead");
  const headRow = document.createElement("tr");
  for (const h of ["Policy", "Cycle (s)", "LPI (s)", "Delay (s/veh)", "Safety", "CO2 (g/veh)", "Pareto"]) {
    const th = document.createElement("th");
    th.textContent = h;
    headRow.appendChild(th);
  }
  thead.appendChild(headRow);
  table.appendChild(thead);

  const tbody = document.createElement("tbody");
  for (const p of sweep.points) {
    const tr = document.createElement("tr");
    const cells = [
      p.shortName + (p.policyId === activeId ? " (active)" : ""),
      Number(p.cycleLength.toFixed(1)),
      p.lpiSec,
      p.unbounded ? "unbounded" : p.delaySecPerVeh.toFixed(1),
      p.safetyScore.toFixed(1),
      Number.isFinite(p.co2GramsPerVeh) ? p.co2GramsPerVeh.toFixed(1) : "unbounded",
      p.isParetoOptimal ? "Yes" : "No",
    ];
    for (const c of cells) {
      const td = document.createElement("td");
      td.textContent = String(c);
      tr.appendChild(td);
    }
    tbody.appendChild(tr);
  }
  table.appendChild(tbody);
  section.appendChild(table);

  // Insert before Recommendations heading (renumbered to section 8)
  const recsHeading = container.querySelector("#print-recs-heading");
  if (recsHeading) {
    recsHeading.textContent = "8. Recommendations";
    container.insertBefore(section, recsHeading);
  } else {
    container.appendChild(section);
  }
}

function initPolicyButtons() {
  // Delegated listener on the policy buttons container. Buttons are
  // re-rendered on every analysis update, so we listen on the parent.
  const container = document.getElementById("policy-buttons");
  if (!container) return;
  container.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-policy]");
    if (!btn) return;
    applyPolicy(btn.getAttribute("data-policy"));
  });
}

// ---------------------------------------------------------------------------
// Emergency Vehicle Preemption & Transit Signal Priority Lab (v9)
//
// Rendered with pure createElement / createElementNS / textContent only:
// zero raw HTML string injection with dynamic data, zero hardcoded hex
// colors (all paints reference theme CSS variables), zero unseeded
// randomness. Every metric comes from src/engine/preemption.js which
// calls the existing webster / safety / microsim engine functions.
// ---------------------------------------------------------------------------

const PREEMPTION_MODE_LABELS = {
  "none": "None",
  "green-extension": "Green Extension",
  "early-green": "Early Green",
};

function renderPreemption() {
  if (!state.analysis) return;
  const modified = state.analysis.modifiedPreset || getPreset(state.activePreset);
  if (!modified) return;

  renderPreemptionModeButtons();
  renderPreemptionPrioritySelect(modified);
  renderPreemptionDurationSlider();
  renderPreemptionImpact(modified);
  renderPreemptionChart(modified);
  renderPreemptionTable(modified);
  renderPreemptionPrint(modified);
}

function renderPreemptionModeButtons() {
  const container = document.getElementById("preemption-mode-buttons");
  if (!container) return;
  container.replaceChildren();

  for (const mode of PREEMPTION_MODES) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "preemption-mode-btn";
    btn.setAttribute("data-preemption-mode", mode);
    btn.setAttribute("aria-pressed", String(state.preemption.mode === mode));
    if (state.preemption.mode === mode) btn.classList.add("active");
    btn.textContent = PREEMPTION_MODE_LABELS[mode] || mode;
    btn.addEventListener("click", () => {
      state.preemption.mode = mode;
      renderPreemption();
    });
    container.appendChild(btn);
  }
}

function renderPreemptionPrioritySelect(modified) {
  const select = document.getElementById("preemption-priority-select");
  if (!select) return;
  select.replaceChildren();

  const phases = modified.webster.phases;
  for (let i = 0; i < phases.length; i++) {
    const opt = document.createElement("option");
    opt.value = String(i);
    opt.textContent = phases[i].name;
    if (i === state.preemption.priorityPhaseIdx) opt.selected = true;
    select.appendChild(opt);
  }
  // Clamp the stored index in case the preset changed phase count.
  if (state.preemption.priorityPhaseIdx >= phases.length) {
    state.preemption.priorityPhaseIdx = 0;
    select.value = "0";
  }
}

function renderPreemptionDurationSlider() {
  const slider = document.getElementById("preemption-duration-slider");
  const valueEl = document.getElementById("preemption-duration-value");
  if (!slider || !valueEl) return;
  slider.value = String(state.preemption.durationSec);
  valueEl.textContent = `${state.preemption.durationSec}s`;
}

function renderPreemptionImpact(modified) {
  const container = document.getElementById("preemption-impact-summary");
  const takeawayEl = document.getElementById("preemption-takeaway");
  if (!container) return;
  container.replaceChildren();

  const impact = preemptionImpact(modified.webster, modified.safety, {
    mode: state.preemption.mode,
    durationSec: state.preemption.durationSec,
    priorityPhaseIdx: state.preemption.priorityPhaseIdx,
  });

  const fmt = (v, d = 1) => (v === Infinity ? "unbounded" : Number(v).toFixed(d));

  const cards = [
    {
      label: "Priority Savings",
      value: `${fmt(impact.prioritySavingsSec)}s`,
      sub: `avg red wait ${fmt(impact.priorityAvgRedWaitSec)}s`,
      tone: impact.prioritySavingsSec > 0 ? "good" : "",
    },
    {
      label: "Delay Delta",
      value: impact.delayDeltaSecPerVeh > 0 ? `+${fmt(impact.delayDeltaSecPerVeh)}` : fmt(impact.delayDeltaSecPerVeh),
      sub: "s/veh non-priority",
      tone: impact.delayDeltaSecPerVeh > 0 ? "bad" : impact.delayDeltaSecPerVeh < 0 ? "good" : "",
    },
    {
      label: "Ped Clearance",
      value: impact.pedClearanceOk ? "OK" : "SHORT",
      sub: impact.pedClearanceOk
        ? `${fmt(impact.pedClearanceRemainingSec)}s vs ${fmt(impact.pedClearanceRequiredSec)}s req`
        : `-${fmt(impact.pedClearanceShortfallSec)}s shortfall`,
      tone: impact.pedClearanceOk ? "good" : "bad",
    },
    {
      label: "Queue Recovery",
      value: impact.maxQueueRecoverySec === Infinity ? "unbounded" : `${fmt(impact.maxQueueRecoverySec)}s`,
      sub: `${fmt(impact.maxExtraQueueVeh, 2)} extra veh`,
      tone: impact.maxQueueRecoverySec === Infinity ? "bad" : impact.maxQueueRecoverySec > 30 ? "ok" : "good",
    },
    {
      label: "CO2 Delta",
      value: impact.idleCo2DeltaGramsPerVeh > 0 ? `+${fmt(impact.idleCo2DeltaGramsPerVeh, 2)}` : fmt(impact.idleCo2DeltaGramsPerVeh, 2),
      sub: "g/veh idle",
      tone: impact.idleCo2DeltaGramsPerVeh > 0 ? "bad" : "good",
    },
  ];

  for (const card of cards) {
    const div = document.createElement("div");
    div.className = `preemption-impact-card${card.tone ? ` tone-${card.tone}` : ""}`;
    const label = document.createElement("div");
    label.className = "impact-label";
    label.textContent = card.label;
    const value = document.createElement("div");
    value.className = "impact-value";
    value.textContent = card.value;
    const sub = document.createElement("div");
    sub.className = "impact-sub";
    sub.textContent = card.sub;
    div.appendChild(label);
    div.appendChild(value);
    div.appendChild(sub);
    container.appendChild(div);
  }

  if (takeawayEl) {
    takeawayEl.textContent = preemptionTakeaway(impact);
  }
}

function renderPreemptionChart(modified) {
  const container = document.getElementById("preemption-chart");
  if (!container) return;
  container.replaceChildren();

  const mode = state.preemption.mode === "none" ? "green-extension" : state.preemption.mode;
  const sweep = preemptionSweep(modified.webster, modified.safety, {
    mode,
    priorityPhaseIdx: state.preemption.priorityPhaseIdx,
  });

  const W = 900;
  const H = 300;
  const margin = { top: 24, right: 72, bottom: 52, left: 68 };
  const plotW = W - margin.left - margin.right;
  const plotH = H - margin.top - margin.bottom;

  const xMin = 0;
  const xMax = 30;
  const xScale = (d) => margin.left + ((d - xMin) / (xMax - xMin)) * plotW;

  // Y domain: delay delta (left axis) and priority savings (right axis).
  let yMaxLeft = 1;
  let yMaxRight = 1;
  for (const p of sweep) {
    if (Number.isFinite(p.delayDeltaSecPerVeh) && p.delayDeltaSecPerVeh > yMaxLeft) {
      yMaxLeft = p.delayDeltaSecPerVeh;
    }
    if (Number.isFinite(p.prioritySavingsSec) && p.prioritySavingsSec > yMaxRight) {
      yMaxRight = p.prioritySavingsSec;
    }
  }
  yMaxLeft = yMaxLeft * 1.15;
  yMaxRight = yMaxRight * 1.15;
  const yScaleLeft = (v) => margin.top + plotH - (Math.min(Math.max(v, 0), yMaxLeft) / yMaxLeft) * plotH;
  const yScaleRight = (v) => margin.top + plotH - (Math.min(Math.max(v, 0), yMaxRight) / yMaxRight) * plotH;

  const svg = svgEl("svg", {
    viewBox: `0 0 ${W} ${H}`,
    role: "img",
    "aria-label": "Preemption duration sweep: non-priority delay delta and priority vehicle savings versus preemption duration",
    "data-chart": "preemption-sweep",
  });

  svg.appendChild(
    svgEl("rect", {
      x: margin.left,
      y: margin.top,
      width: plotW,
      height: plotH,
      fill: "var(--surface-2)",
      stroke: "var(--border)",
    })
  );

  // Y gridlines (left axis: delay delta)
  for (let i = 0; i <= 4; i++) {
    const val = (yMaxLeft / 4) * i;
    const y = yScaleLeft(val);
    svg.appendChild(
      svgEl("line", {
        x1: margin.left, y1: y, x2: margin.left + plotW, y2: y,
        stroke: "var(--border)", "stroke-width": 0.5, opacity: 0.5,
      })
    );
    svg.appendChild(
      svgText(margin.left - 8, y + 4, val.toFixed(1), {
        "text-anchor": "end", "font-size": 10, fill: "var(--text-secondary)",
      })
    );
  }

  // Right axis labels (priority savings)
  for (let i = 0; i <= 4; i++) {
    const val = (yMaxRight / 4) * i;
    const y = yScaleRight(val);
    svg.appendChild(
      svgText(margin.left + plotW + 8, y + 4, val.toFixed(0) + "s", {
        "text-anchor": "start", "font-size": 10, fill: "var(--text-secondary)",
      })
    );
  }

  // X ticks
  for (let d = 0; d <= 30; d += 5) {
    const x = xScale(d);
    svg.appendChild(
      svgEl("line", {
        x1: x, y1: margin.top, x2: x, y2: margin.top + plotH,
        stroke: "var(--border)", "stroke-width": 0.5, opacity: 0.5,
      })
    );
    svg.appendChild(
      svgText(x, margin.top + plotH + 18, `${d}s`, {
        "text-anchor": "middle", "font-size": 10, fill: "var(--text-secondary)",
      })
    );
  }

  // Axis titles
  svg.appendChild(
    svgText(margin.left + plotW / 2, H - 8, "Preemption duration (s)", {
      "text-anchor": "middle", "font-size": 12, fill: "var(--text)",
    })
  );
  svg.appendChild(
    svgText(16, margin.top + plotH / 2, "Delay delta (s/veh)", {
      "text-anchor": "middle", "font-size": 12, fill: "var(--text)",
      transform: `rotate(-90 16 ${margin.top + plotH / 2})`,
    })
  );

  // Delay delta curve (left axis, red)
  const delayPoints = sweep
    .map((p) => {
      const v = Number.isFinite(p.delayDeltaSecPerVeh) ? p.delayDeltaSecPerVeh : yMaxLeft;
      return `${xScale(p.durationSec).toFixed(1)},${yScaleLeft(v).toFixed(1)}`;
    })
    .join(" ");
  svg.appendChild(
    svgEl("polyline", {
      points: delayPoints, fill: "none", stroke: "var(--red)",
      "stroke-width": 2.5, "stroke-linejoin": "round", "stroke-linecap": "round",
    })
  );

  // Priority savings curve (right axis, green)
  const savingsPoints = sweep
    .map((p) => `${xScale(p.durationSec).toFixed(1)},${yScaleRight(p.prioritySavingsSec).toFixed(1)}`)
    .join(" ");
  svg.appendChild(
    svgEl("polyline", {
      points: savingsPoints, fill: "none", stroke: "var(--green)",
      "stroke-width": 2.5, "stroke-linejoin": "round", "stroke-linecap": "round",
      "stroke-dasharray": "6 3",
    })
  );

  // Data point markers
  for (const p of sweep) {
    const isActive = p.durationSec === state.preemption.durationSec;
    // Delay delta point
    const dv = Number.isFinite(p.delayDeltaSecPerVeh) ? p.delayDeltaSecPerVeh : yMaxLeft;
    svg.appendChild(
      svgEl("circle", {
        cx: xScale(p.durationSec), cy: yScaleLeft(dv),
        r: isActive ? 6 : 4,
        fill: "var(--red)",
        stroke: isActive ? "var(--accent)" : "var(--surface)",
        "stroke-width": isActive ? 3 : 2,
      })
    );
    // Savings point
    svg.appendChild(
      svgEl("circle", {
        cx: xScale(p.durationSec), cy: yScaleRight(p.prioritySavingsSec),
        r: isActive ? 6 : 4,
        fill: "var(--green)",
        stroke: isActive ? "var(--accent)" : "var(--surface)",
        "stroke-width": isActive ? 3 : 2,
      })
    );
  }

  // Ped clearance violation markers (early-green mode)
  if (mode === "early-green") {
    for (const p of sweep) {
      if (!p.pedClearanceOk) {
        const x = xScale(p.durationSec);
        svg.appendChild(
          svgEl("rect", {
            x: x - 5, y: margin.top + 4, width: 10, height: 10,
            fill: "var(--red)", stroke: "var(--surface)", "stroke-width": 1.5,
          })
        );
        svg.appendChild(
          svgText(x, margin.top + 26, "PED", {
            "text-anchor": "middle", "font-size": 9, "font-weight": 700, fill: "var(--red)",
          })
        );
      }
    }
  }

  container.appendChild(svg);

  // Legend
  const legend = document.createElement("div");
  legend.className = "legend";
  const items = [
    ["var(--red)", "Non-priority delay delta (left)"],
    ["var(--green)", "Priority vehicle savings (right)"],
    ["var(--accent)", "Active duration"],
  ];
  for (const [color, label] of items) {
    const item = document.createElement("span");
    item.className = "legend-item";
    const swatch = document.createElement("span");
    swatch.className = "legend-swatch";
    swatch.style.background = color;
    item.appendChild(swatch);
    const text = document.createElement("span");
    text.textContent = label;
    item.appendChild(text);
    legend.appendChild(item);
  }
  if (mode === "early-green") {
    const pedItem = document.createElement("span");
    pedItem.className = "legend-item";
    const pedSwatch = document.createElement("span");
    pedSwatch.className = "legend-swatch";
    pedSwatch.style.background = "var(--red)";
    pedSwatch.style.height = "10px";
    pedSwatch.style.width = "10px";
    pedItem.appendChild(pedSwatch);
    const pedText = document.createElement("span");
    pedText.textContent = "Ped clearance violation";
    pedItem.appendChild(pedText);
    legend.appendChild(pedItem);
  }
  container.appendChild(legend);
}

function renderPreemptionTable(modified) {
  const tbody = document.querySelector("#preemption-table tbody");
  if (!tbody) return;
  tbody.replaceChildren();

  const mode = state.preemption.mode === "none" ? "green-extension" : state.preemption.mode;
  const sweep = preemptionSweep(modified.webster, modified.safety, {
    mode,
    priorityPhaseIdx: state.preemption.priorityPhaseIdx,
  });

  const fmt = (v, d = 1) => (v === Infinity ? "unbounded" : Number(v).toFixed(d));

  for (const p of sweep) {
    const tr = document.createElement("tr");
    if (p.durationSec === state.preemption.durationSec) {
      tr.className = "preemption-active-row";
    }
    const pedCell = document.createElement("td");
    if (p.pedClearanceOk) {
      pedCell.className = "preemption-ped-ok";
      pedCell.textContent = "OK";
    } else {
      pedCell.className = "preemption-ped-bad";
      pedCell.textContent = `-${fmt(p.pedClearanceShortfallSec)}s`;
    }

    const cells = [
      `${p.durationSec}s`,
      p.delayDeltaSecPerVeh > 0 ? `+${fmt(p.delayDeltaSecPerVeh)}` : fmt(p.delayDeltaSecPerVeh),
      fmt(p.prioritySavingsSec),
      null, // ped cell inserted separately
      p.maxQueueRecoverySec === Infinity ? "unbounded" : fmt(p.maxQueueRecoverySec),
      p.idleCo2DeltaGramsPerVeh > 0 ? `+${fmt(p.idleCo2DeltaGramsPerVeh, 2)}` : fmt(p.idleCo2DeltaGramsPerVeh, 2),
    ];

    for (let i = 0; i < cells.length; i++) {
      if (i === 3) {
        tr.appendChild(pedCell);
        continue;
      }
      const td = document.createElement("td");
      td.textContent = String(cells[i]);
      tr.appendChild(td);
    }
    tbody.appendChild(tr);
  }
}

function renderPreemptionPrint(modified) {
  const container = document.getElementById("print-audit-content");
  if (!container) return;
  const existing = document.getElementById("preemption-print");
  if (existing) existing.remove();

  const impact = preemptionImpact(modified.webster, modified.safety, {
    mode: state.preemption.mode,
    durationSec: state.preemption.durationSec,
    priorityPhaseIdx: state.preemption.priorityPhaseIdx,
  });

  if (impact.mode === "none" || impact.durationSec <= 0) return;

  const fmt = (v, d = 1) => (v === Infinity ? "unbounded" : Number(v).toFixed(d));
  const modeLabel = PREEMPTION_MODE_LABELS[impact.mode] || impact.mode;

  const parts = [];
  parts.push(`${modeLabel} ${fmt(impact.durationSec)}s on ${impact.priorityPhaseName}`);
  parts.push(`priority saves ${fmt(impact.prioritySavingsSec)}s`);
  parts.push(`non-priority delay ${impact.delayDeltaSecPerVeh > 0 ? "+" : ""}${fmt(impact.delayDeltaSecPerVeh)} s/veh`);
  parts.push(`ped clearance ${impact.pedClearanceOk ? "OK" : `SHORT ${fmt(impact.pedClearanceShortfallSec)}s`}`);
  parts.push(`queue recovery ${impact.maxQueueRecoverySec === Infinity ? "unbounded" : fmt(impact.maxQueueRecoverySec) + "s"}`);

  const section = document.createElement("section");
  section.id = "preemption-print";
  const h2 = document.createElement("h2");
  h2.textContent = "9. Preemption Impact Summary";
  section.appendChild(h2);
  const summary = document.createElement("div");
  summary.className = "print-summary";
  summary.textContent = parts.join(" | ");
  section.appendChild(summary);

  const recsHeading = container.querySelector("#print-recs-heading");
  if (recsHeading) {
    recsHeading.textContent = "10. Recommendations";
    container.insertBefore(section, recsHeading);
  } else {
    container.appendChild(section);
  }
}

function initPreemptionControls() {
  const slider = document.getElementById("preemption-duration-slider");
  if (slider) {
    slider.addEventListener("input", () => {
      state.preemption.durationSec = clampDuration(Number(slider.value));
      const valueEl = document.getElementById("preemption-duration-value");
      if (valueEl) valueEl.textContent = `${state.preemption.durationSec}s`;
      renderPreemption();
    });
  }

  const select = document.getElementById("preemption-priority-select");
  if (select) {
    select.addEventListener("change", () => {
      state.preemption.priorityPhaseIdx = Number(select.value);
      renderPreemption();
    });
  }
}

// ---------------------------------------------------------------------------
// Export handlers
// ---------------------------------------------------------------------------

function initExportButtons() {
  document.querySelectorAll("[data-export]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const kind = btn.getAttribute("data-export");
      handleExport(kind);
    });
  });
}

function handleExport(kind) {
  if (!state.analysis) return;
  const a = state.analysis;
  const presetName = a.preset.name.replace(/[^a-z0-9]+/gi, "-").toLowerCase();

  switch (kind) {
    case "timing-csv":
      downloadFile(`${presetName}-timing.csv`, timingPlanToCSV(a.timingPlan), "text/csv");
      break;
    case "timing-html":
      downloadFile(`${presetName}-timing-plan.html`, timingPlanToHTML(a.timingPlan, `Timing Plan: ${a.preset.name}`), "text/html");
      break;
    case "greenwave-csv":
      downloadFile(`${presetName}-greenwave.csv`, greenwaveToCSV(a.greenwave), "text/csv");
      break;
    case "microsim-csv":
      downloadFile(`${presetName}-microsim-before.csv`, microsimSummaryToCSV(a.microsim.before), "text/csv");
      downloadFile(`${presetName}-microsim-after.csv`, microsimSummaryToCSV(a.microsim.after), "text/csv");
      break;
    case "full-json":
      downloadFile(`${presetName}-analysis.json`, toJSON(a), "application/json");
      break;
    case "report-html":
      downloadFile(`${presetName}-report.html`, corridorReportToHTML(a), "text/html");
      break;
    case "preemption-csv": {
      const modified = a.modifiedPreset || getPreset(state.activePreset);
      if (!modified) break;
      const mode = state.preemption.mode === "none" ? "green-extension" : state.preemption.mode;
      const sweep = preemptionSweep(modified.webster, modified.safety, {
        mode,
        priorityPhaseIdx: state.preemption.priorityPhaseIdx,
      });
      const rows = sweep.map((p) => ({
        mode: p.mode,
        duration_s: p.durationSec,
        priority_phase: p.priorityPhaseName,
        delay_delta_s_per_veh: p.delayDeltaSecPerVeh === Infinity ? "unbounded" : p.delayDeltaSecPerVeh,
        priority_savings_s: p.prioritySavingsSec,
        ped_clearance_ok: p.pedClearanceOk ? "yes" : "no",
        ped_clearance_shortfall_s: p.pedClearanceShortfallSec,
        queue_recovery_s: p.maxQueueRecoverySec === Infinity ? "unbounded" : p.maxQueueRecoverySec,
        extra_queue_veh: p.maxExtraQueueVeh,
        co2_delta_g_per_veh: p.idleCo2DeltaGramsPerVeh,
      }));
      downloadFile(`${presetName}-preemption.csv`, toCSV(rows), "text/csv");
      break;
    }
  }
}

// ---------------------------------------------------------------------------
// Product walkthrough
// ---------------------------------------------------------------------------

/**
 * Cancel any active walkthrough: remove the overlay and clear state.
 * Called when the user clicks a tab or preset during the walkthrough.
 */
function cancelDemo() {
  if (!state.demo.active) return;
  state.demo.active = false;
  state.demo.step = 0;
  const overlay = document.querySelector(".demo-overlay");
  if (overlay) overlay.remove();
}

const DEMO_STEPS = [
  {
    tab: "webster",
    title: "Step 1: Webster Signal Timing",
    text: "We start with the Webster optimal cycle length formula. The engine computes C_opt = (1.5L + 5) / (1 - Y), allocates green time proportional to critical flow ratios, and reports HCM Level of Service for each phase. Notice the delay breakdown: uniform delay (d1) plus overflow delay (d2).",
  },
  {
    tab: "greenwave",
    title: "Step 2: Green-Wave Progression",
    text: "Next, the corridor offset optimizer. The time-space diagram shows vehicle trajectories through the corridor. Gray lines are the 'before' case: an uncoordinated corridor with zero-offset (simultaneous) signals. Blue lines are after optimization. The green bands show when each signal is green. Optimized offsets let platoons ride the green wave.",
  },
  {
    tab: "microsim",
    title: "Step 3: Corridor Microsimulation",
    text: "Now we run a seeded continuous-position Nagel-Schreckenberg-inspired microsimulation. Every run is deterministic: same seed produces byte-identical telemetry. Press Play to watch vehicles navigate the corridor. The comparison shows before vs after: speed, throughput, stops, CO2 emissions, and pedestrian wait time.",
  },
  {
    tab: "safety",
    title: "Step 4: School-Zone Safety",
    text: "Finally, the school-zone safety audit. We check MUTCD pedestrian clearance requirements (FDW = W / 1.0668 m/s, exact 3.5 ft/s), evaluate Leading Pedestrian Interval benefits, quantify turning-vehicle conflict exposure, and verify peak queue containment. The recommendations panel suggests concrete improvements.",
  },
  {
    tab: "webster",
    title: "Walkthrough Complete",
    text: "That is the full SignalFlow workflow: Webster timing, green-wave optimization, deterministic microsimulation, and safety audit. Try different presets using the buttons at the top, toggle the theme, and export results as CSV, JSON, or printable reports. Everything runs offline with zero external dependencies.",
  },
];

function initDemo() {
  document.getElementById("demo-btn").addEventListener("click", () => {
    state.demo.active = true;
    state.demo.step = 0;
    showDemoStep();
  });
}

function showDemoStep() {
  // Remove existing overlay
  const existing = document.querySelector(".demo-overlay");
  if (existing) existing.remove();

  const step = DEMO_STEPS[state.demo.step];
  switchTab(step.tab);

  const overlay = document.createElement("div");
  overlay.className = "demo-overlay";
  const isLast = state.demo.step === DEMO_STEPS.length - 1;
  overlay.innerHTML = `
    <div class="demo-box">
      <div class="demo-content">
        <div class="demo-step-dots">
          ${DEMO_STEPS.map((_, i) => `<span class="demo-dot ${i === state.demo.step ? "active" : ""}"></span>`).join("")}
        </div>
        <h3>${step.title}</h3>
        <p>${step.text}</p>
      </div>
      <div class="demo-actions">
        <button class="btn" id="demo-close" type="button">${isLast ? "Close" : "Skip"}</button>
        ${isLast ? "" : '<button class="btn btn-accent" id="demo-next" type="button">Next</button>'}
      </div>
    </div>`;
  // Insert directly after #verdict-strip so that on mobile (where CSS makes
  // .demo-overlay position: static) the card renders in normal document flow
  // below the verdict strip with zero overlap. On desktop the overlay is
  // position: fixed and docked to the viewport bottom, so DOM position does
  // not affect its visual placement.
  const verdictStrip = document.getElementById("verdict-strip");
  if (verdictStrip && verdictStrip.parentNode) {
    verdictStrip.parentNode.insertBefore(overlay, verdictStrip.nextSibling);
  } else {
    document.body.appendChild(overlay);
  }

  document.getElementById("demo-close").addEventListener("click", () => {
    cancelDemo();
  });
  const nextBtn = document.getElementById("demo-next");
  if (nextBtn) {
    nextBtn.addEventListener("click", () => {
      state.demo.step++;
      showDemoStep();
    });
  }
}

// ---------------------------------------------------------------------------
// Simulation controls
// ---------------------------------------------------------------------------

function initSimControls() {
  document.getElementById("sim-play").addEventListener("click", playSim);
  document.getElementById("sim-pause").addEventListener("click", pauseSim);
  document.getElementById("sim-reset").addEventListener("click", resetSim);
}

// ---------------------------------------------------------------------------
// Init
// ---------------------------------------------------------------------------

async function init() {
  initTheme();
  initTabs();
  initPresets();
  initWorkbench();
  initExportButtons();
  initDemo();
  initSimControls();
  initCopyLink();
  initCyclePreview();
  initPolicyButtons();
  initPreemptionControls();
  document.getElementById("theme-toggle").addEventListener("click", toggleTheme);

  // Native Cmd+P / Ctrl+P: ensure the print audit sheet is fully rendered
  // (including the policy Pareto summary) before the print dialog opens.
  window.addEventListener("beforeprint", () => {
    if (state.analysis) {
      renderPrintAudit();
      renderCycleSweep();
      renderPolicies();
      renderPreemption();
    }
  });

  // Register service worker for offline-first caching.
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("./sw.js").catch(() => {
      // Registration failure is non-fatal; the app still works online.
    });
  }

  // Restore scenario from URL hash if present (graceful on malformed input).
  const restored = restoreScenarioFromHash();

  await loadPreset(state.activePreset, restored);
}

init();
