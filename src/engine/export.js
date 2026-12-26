/**
 * CSV/JSON export and printable traffic timing plan generator.
 * All exports are deterministic strings - no external dependencies.
 */

/**
 * Convert an array of objects to CSV string.
 * @param {object[]} rows
 * @param {string[]} [columns] - column order; defaults to keys of first row
 * @returns {string} CSV content
 */
export function toCSV(rows, columns) {
  if (!Array.isArray(rows) || rows.length === 0) return "";
  const cols = columns || Object.keys(rows[0]);
  const header = cols.join(",");
  const lines = rows.map((row) =>
    cols
      .map((col) => {
        const val = row[col];
        if (val === null || val === undefined) return "";
        const str = String(val);

        // CSV formula injection prevention (OWASP): string cells whose first
        // non-whitespace character is =, +, -, or @ get a single-quote prefix
        // so spreadsheet applications treat them as text, not formulas.
        // Numeric-typed values (e.g. -12.3) are always safe and never prefixed.
        if (typeof val === "string") {
          const firstChar = str.replace(/^[\s]+/, "")[0] || "";
          if (firstChar === "=" || firstChar === "+" || firstChar === "-" || firstChar === "@") {
            const safe = "'" + str;
            if (safe.includes(",") || safe.includes('"') || safe.includes("\n")) {
              return '"' + safe.replace(/"/g, '""') + '"';
            }
            return safe;
          }
        }

        // Quote if contains comma, quote, or newline
        if (str.includes(",") || str.includes('"') || str.includes("\n")) {
          return '"' + str.replace(/"/g, '""') + '"';
        }
        return str;
      })
      .join(",")
  );
  return [header, ...lines].join("\n");
}

/**
 * Convert timing plan to CSV rows.
 * @param {object} timingPlan - from intersectionTimingPlan
 * @returns {string} CSV
 */
export function timingPlanToCSV(timingPlan) {
  const rows = timingPlan.phases.map((p) => ({
    phase: p.name,
    flow_veh_hr: p.q,
    sat_flow_veh_hr: p.s,
    green_s: p.g,
    cycle_s: p.C,
    capacity_veh_hr: p.capacity,
    degree_of_saturation: p.X,
    uniform_delay_s: p.d1,
    overflow_delay_s: p.d2,
    total_delay_s: p.delay,
    los: p.los,
    queue_95_veh: p.queue95,
    spillback_m: p.spillbackM,
  }));
  return toCSV(rows);
}

/**
 * Convert microsim summary to CSV.
 * @param {object} summary
 * @returns {string} CSV (single row)
 */
export function microsimSummaryToCSV(summary) {
  return toCSV([summary]);
}

/**
 * Convert green-wave analysis to CSV.
 * @param {object} gwAnalysis
 * @returns {string} CSV
 */
export function greenwaveToCSV(gwAnalysis) {
  const rows = [];
  const n = gwAnalysis.corridor.numIntersections;
  for (let i = 0; i < n; i++) {
    rows.push({
      intersection: i + 1,
      distance_m: gwAnalysis.corridor.cumulativeDistances[i],
      offset_before_s: gwAnalysis.before.offsets[i],
      offset_optimized_s: gwAnalysis.optimized.offsets[i],
      offset_ideal_s: gwAnalysis.ideal.offsets[i],
    });
  }
  return toCSV(rows);
}

/**
 * Export any analysis result as JSON string.
 * @param {object} data
 * @returns {string} pretty-printed JSON
 */
export function toJSON(data) {
  return JSON.stringify(data, null, 2);
}

/**
 * Generate a printable traffic timing plan as an HTML string.
 * Self-contained inline styles, no external resources.
 * @param {object} timingPlan - from intersectionTimingPlan
 * @param {string} [title] - plan title
 * @returns {string} HTML document string
 */
export function timingPlanToHTML(timingPlan, title = "Traffic Signal Timing Plan") {
  const rows = timingPlan.phases
    .map(
      (p) => `      <tr>
        <td>${escapeHtml(p.name)}</td>
        <td>${p.q}</td>
        <td>${p.s}</td>
        <td>${Number(p.g).toFixed(1)}</td>
        <td>${Number(p.capacity).toFixed(0)}</td>
        <td>${p.X === Infinity ? "∞" : Number(p.X).toFixed(3)}</td>
        <td>${p.delay === Infinity ? "∞" : Number(p.delay).toFixed(1)}</td>
        <td class="los-${p.los.toLowerCase()}">${p.los}</td>
        <td>${p.queue95 === Infinity ? "∞" : Number(p.queue95).toFixed(1)}</td>
      </tr>`
    )
    .join("\n");

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${escapeHtml(title)}</title>
<style>
  body { font-family: Georgia, serif; max-width: 900px; margin: 40px auto; color: #1a1a1a; }
  h1 { border-bottom: 3px solid #1a1a1a; padding-bottom: 8px; }
  .meta { color: #555; margin-bottom: 24px; }
  table { width: 100%; border-collapse: collapse; margin: 16px 0; }
  th, td { border: 1px solid #ccc; padding: 8px 10px; text-align: right; }
  th { background: #f0f0f0; text-align: center; }
  td:first-child, th:first-child { text-align: left; }
  .los-a { background: #d4edda; } .los-b { background: #e2f0d9; }
  .los-c { background: #fff3cd; } .los-d { background: #ffe5d0; }
  .los-e { background: #f8d7da; } .los-f { background: #f5c6cb; font-weight: bold; }
  .summary { background: #f8f8f8; border: 1px solid #ddd; padding: 16px; margin-top: 24px; }
  @media print { body { margin: 0; } }
</style>
</head>
<body>
  <h1>${escapeHtml(title)}</h1>
  <div class="meta">
    Cycle Length: ${Number(timingPlan.cycleLength).toFixed(1)}s &nbsp;|&nbsp;
    Effective Green: ${Number(timingPlan.effectiveGreen).toFixed(1)}s &nbsp;|&nbsp;
    Lost Time: ${timingPlan.totalLostTime}s &nbsp;|&nbsp;
    Intersection LOS: <strong>${timingPlan.intersectionLos}</strong>
    (${timingPlan.intersectionDelay === Infinity ? "∞" : Number(timingPlan.intersectionDelay).toFixed(1)}s avg delay)
  </div>
  <table>
    <thead>
      <tr>
        <th>Phase</th><th>Flow (veh/hr)</th><th>Sat Flow (veh/hr)</th>
        <th>Green (s)</th><th>Capacity (veh/hr)</th><th>X</th>
        <th>Delay (s/veh)</th><th>LOS</th><th>Q95 (veh)</th>
      </tr>
    </thead>
    <tbody>
${rows}
    </tbody>
  </table>
  <div class="summary">
    <strong>Summary:</strong> Cycle ${Number(timingPlan.cycleLength).toFixed(1)}s,
    ${timingPlan.phases.length} phases,
    sum of critical flow ratios Y = ${timingPlan.Y}.
    ${timingPlan.oversaturated ? "WARNING: Intersection is oversaturated (Y >= 1)." : ""}
  </div>
</body>
</html>`;
}

/**
 * Generate a full corridor report as HTML with clean human-readable sections.
 * @param {object} analysis - full preset analysis
 * @returns {string} HTML document string
 */
export function corridorReportToHTML(analysis) {
  const { preset, timingPlan, greenwave: gw, microsim: sim, safety } = analysis;

  const timingRows = timingPlan.phases
    .map(
      (p) => `      <tr>
        <td>${escapeHtml(p.name)}</td>
        <td>${p.q}</td>
        <td>${p.s}</td>
        <td>${Number(p.g).toFixed(1)}</td>
        <td>${Number(p.capacity).toFixed(0)}</td>
        <td>${p.X === Infinity ? "∞" : Number(p.X).toFixed(3)}</td>
        <td>${p.delay === Infinity ? "∞" : Number(p.delay).toFixed(1)}</td>
        <td class="los-${p.los.toLowerCase()}">${p.los}</td>
      </tr>`
    )
    .join("\n");

  const offsetRows = gw.corridor.cumulativeDistances
    .map(
      (d, i) => `      <tr>
        <td>Intersection ${i + 1}</td>
        <td>${d}</td>
        <td>${gw.before.offsets[i]}</td>
        <td>${gw.optimized.offsets[i]}</td>
      </tr>`
    )
    .join("\n");

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>SignalFlow Report: ${escapeHtml(preset.name)}</title>
<style>
  body { font-family: Georgia, serif; max-width: 960px; margin: 40px auto; color: #1a1a1a; line-height: 1.6; }
  h1 { border-bottom: 3px solid #1a1a1a; padding-bottom: 8px; }
  h2 { margin-top: 32px; border-bottom: 1px solid #ccc; padding-bottom: 4px; color: #1a1a1a; }
  table { width: 100%; border-collapse: collapse; margin: 12px 0; }
  th, td { border: 1px solid #ccc; padding: 6px 10px; text-align: right; font-size: 14px; }
  th { background: #f0f0f0; text-align: center; }
  td:first-child, th:first-child { text-align: left; }
  .los-a { background: #d4edda; } .los-b { background: #e2f0d9; }
  .los-c { background: #fff3cd; } .los-d { background: #ffe5d0; }
  .los-e { background: #f8d7da; } .los-f { background: #f5c6cb; font-weight: bold; }
  .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; margin: 12px 0; }
  .card { border: 1px solid #ddd; padding: 14px 16px; border-radius: 6px; background: #fafafa; }
  .card h3 { margin: 0 0 8px; font-size: 15px; }
  .card .metric { display: flex; justify-content: space-between; padding: 3px 0; font-size: 14px; }
  .card .metric .v { font-weight: 700; font-variant-numeric: tabular-nums; }
  .good { color: #166534; } .bad { color: #991b1b; }
  .summary-banner { background: #f0f0f0; border: 1px solid #ccc; padding: 12px 16px; border-radius: 6px; margin: 12px 0; font-size: 15px; }
  ul { padding-left: 22px; }
  li { margin-bottom: 6px; }
  @media print { body { margin: 0; } }
</style>
</head>
<body>
<h1>SignalFlow Corridor Report</h1>

<h2>1. Signal Timing (Webster Method)</h2>
<div class="summary-banner">
  Cycle Length: <strong>${Number(timingPlan.cycleLength).toFixed(1)}s</strong> &nbsp;|&nbsp;
  Effective Green: <strong>${Number(timingPlan.effectiveGreen).toFixed(1)}s</strong> &nbsp;|&nbsp;
  Lost Time: <strong>${timingPlan.totalLostTime}s</strong> &nbsp;|&nbsp;
  Sum of Flow Ratios (Y): <strong>${timingPlan.Y}</strong> &nbsp;|&nbsp;
  Intersection LOS: <strong>${timingPlan.intersectionLos}</strong>
  (${timingPlan.intersectionDelay === Infinity ? "∞" : Number(timingPlan.intersectionDelay).toFixed(1)}s avg delay)
  ${timingPlan.oversaturated ? ' &nbsp;<span class="bad"><strong>WARNING: Oversaturated (Y &gt;= 1)</strong></span>' : ""}
</div>
<table>
  <thead>
    <tr>
      <th>Phase</th><th>Flow (veh/hr)</th><th>Sat Flow (veh/hr)</th>
      <th>Green (s)</th><th>Capacity (veh/hr)</th><th>X</th>
      <th>Delay (s/veh)</th><th>LOS</th>
    </tr>
  </thead>
  <tbody>
${timingRows}
  </tbody>
</table>

<h2>2. Green-Wave Progression</h2>
<div class="grid">
  <div class="card">
    <h3>Before (Simultaneous Offsets)</h3>
    <div class="metric"><span>Bandwidth</span><span class="v">${gw.before.bandwidth}s</span></div>
    <div class="metric"><span>Efficiency</span><span class="v">${(gw.before.efficiency * 100).toFixed(1)}%</span></div>
    <div class="metric"><span>Avg Stops per Vehicle</span><span class="v">${gw.before.avgStops}</span></div>
    <div class="metric"><span>Avg Delay per Vehicle</span><span class="v">${gw.before.avgDelay}s</span></div>
  </div>
  <div class="card">
    <h3>After (Optimized Offsets)</h3>
    <div class="metric"><span>Bandwidth</span><span class="v good">${gw.optimized.bandwidth}s</span></div>
    <div class="metric"><span>Efficiency</span><span class="v good">${(gw.optimized.efficiency * 100).toFixed(1)}%</span></div>
    <div class="metric"><span>Avg Stops per Vehicle</span><span class="v good">${gw.optimized.avgStops}</span></div>
    <div class="metric"><span>Avg Delay per Vehicle</span><span class="v good">${gw.optimized.avgDelay}s</span></div>
  </div>
</div>
<table>
  <thead>
    <tr><th>Intersection</th><th>Distance (m)</th><th>Offset Before (s)</th><th>Offset Optimized (s)</th></tr>
  </thead>
  <tbody>
${offsetRows}
  </tbody>
</table>

<h2>3. Corridor Microsimulation (Continuous-Position NaSch-Inspired)</h2>
<div class="grid">
  <div class="card">
    <h3>Before (Uncoordinated)</h3>
    <div class="metric"><span>Average Speed</span><span class="v">${sim.before.avgSpeedKmh} km/h</span></div>
    <div class="metric"><span>Throughput</span><span class="v">${sim.before.throughputVehHr} veh/hr</span></div>
    <div class="metric"><span>Total Stops</span><span class="v">${sim.before.totalStops}</span></div>
    <div class="metric"><span>Total CO2</span><span class="v">${sim.before.totalCO2Grams} g</span></div>
    <div class="metric"><span>CO2 per km</span><span class="v">${sim.before.co2GramsPerKm} g/km</span></div>
    <div class="metric"><span>Avg Pedestrian Wait</span><span class="v">${sim.before.avgPedWaitSec}s</span></div>
  </div>
  <div class="card">
    <h3>After (Optimized)</h3>
    <div class="metric"><span>Average Speed</span><span class="v good">${sim.after.avgSpeedKmh} km/h</span></div>
    <div class="metric"><span>Throughput</span><span class="v good">${sim.after.throughputVehHr} veh/hr</span></div>
    <div class="metric"><span>Total Stops</span><span class="v good">${sim.after.totalStops}</span></div>
    <div class="metric"><span>Total CO2</span><span class="v good">${sim.after.totalCO2Grams} g</span></div>
    <div class="metric"><span>CO2 per km</span><span class="v good">${sim.after.co2GramsPerKm} g/km</span></div>
    <div class="metric"><span>Avg Pedestrian Wait</span><span class="v good">${sim.after.avgPedWaitSec}s</span></div>
  </div>
</div>

<h2>4. School-Zone Safety Audit</h2>
<div class="summary-banner">
  Safety Score: <strong>${safety.safetyScore}/100</strong> (${safety.overallRating}) &nbsp;|&nbsp;
  MUTCD Compliant: <strong>${safety.mutcd.compliant ? "Yes" : "No"}</strong> &nbsp;|&nbsp;
  LPI Score: <strong>${safety.lpi.score}</strong> (${safety.lpi.rating}) &nbsp;|&nbsp;
  Conflict Reduction: <strong>${safety.lpi.conflictReductionPct}%</strong>
</div>
<table>
  <thead><tr><th>Metric</th><th>Value</th></tr></thead>
  <tbody>
    <tr><td>Crossing Width</td><td>${safety.crossingWidthM} m</td></tr>
    <tr><td>Required FDW (MUTCD)</td><td>${safety.mutcd.requiredFdw}s</td></tr>
    <tr><td>Provided FDW</td><td>${safety.mutcd.providedFdw}s</td></tr>
    <tr><td>Turning Conflicts per Hour (base)</td><td>${safety.conflicts.conflictsPerHr}</td></tr>
    <tr><td>Turning Conflicts per Hour (with LPI)</td><td>${safety.conflicts.withLpiConflictsPerHr}</td></tr>
    ${safety.queue ? `<tr><td>Peak Queue</td><td>${safety.queue.maxQueueM}m / ${safety.queue.storageLengthM}m storage</td></tr>
    <tr><td>Queue Contained</td><td>${safety.queue.contained ? "Yes" : `No (+${safety.queue.spillbackM}m spillback)`}</td></tr>` : ""}
  </tbody>
</table>
<h3>Recommendations</h3>
<ul>
${safety.recommendations.map((r) => `<li>${escapeHtml(r)}</li>`).join("\n")}
</ul>

<p style="margin-top:40px;color:#888;font-size:12px;">
Generated by SignalFlow - offline-first traffic signal workbench. All computations deterministic.
</p>
</body>
</html>`;
}

/** Escape HTML special characters. */
export function escapeHtml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Trigger a browser download of text content.
 * Only called from UI code (uses DOM APIs).
 * @param {string} filename
 * @param {string} content
 * @param {string} mimeType
 */
export function downloadFile(filename, content, mimeType = "text/plain") {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
