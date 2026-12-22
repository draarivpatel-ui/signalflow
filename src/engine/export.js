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
        <td>${p.g.toFixed(1)}</td>
        <td>${p.capacity.toFixed(0)}</td>
        <td>${p.X.toFixed(3)}</td>
        <td>${p.delay.toFixed(1)}</td>
        <td class="los-${p.los.toLowerCase()}">${p.los}</td>
        <td>${p.queue95.toFixed(1)}</td>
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
    Cycle Length: ${timingPlan.cycleLength}s &nbsp;|&nbsp;
    Effective Green: ${timingPlan.effectiveGreen}s &nbsp;|&nbsp;
    Lost Time: ${timingPlan.totalLostTime}s &nbsp;|&nbsp;
    Intersection LOS: <strong>${timingPlan.intersectionLos}</strong>
    (${timingPlan.intersectionDelay}s avg delay)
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
    <strong>Summary:</strong> Cycle ${timingPlan.cycleLength}s,
    ${timingPlan.phases.length} phases,
    sum of critical flow ratios Y = ${timingPlan.Y}.
    ${timingPlan.oversaturated ? "WARNING: Intersection is oversaturated (Y >= 1)." : ""}
  </div>
</body>
</html>`;
}

/**
 * Generate a full corridor report as HTML.
 * @param {object} analysis - full preset analysis
 * @returns {string} HTML document string
 */
export function corridorReportToHTML(analysis) {
  const { preset, timingPlan, greenwave: gw, microsim: sim, safety } = analysis;
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>SignalFlow Report: ${escapeHtml(preset.name)}</title>
<style>
  body { font-family: Georgia, serif; max-width: 960px; margin: 40px auto; color: #1a1a1a; line-height: 1.5; }
  h1 { border-bottom: 3px solid #1a1a1a; padding-bottom: 8px; }
  h2 { margin-top: 32px; border-bottom: 1px solid #ccc; padding-bottom: 4px; }
  table { width: 100%; border-collapse: collapse; margin: 12px 0; }
  th, td { border: 1px solid #ccc; padding: 6px 10px; text-align: right; font-size: 14px; }
  th { background: #f0f0f0; }
  td:first-child, th:first-child { text-align: left; }
  .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; }
  .card { border: 1px solid #ddd; padding: 12px; }
  .good { color: #166534; } .bad { color: #991b1b; }
  @media print { body { margin: 0; } .grid { grid-template-columns: 1fr 1fr; } }
</style>
</head>
<body>
<h1>SignalFlow Corridor Report</h1>
<p><strong>${escapeHtml(preset.name)}</strong></p>
<p>${escapeHtml(preset.description)}</p>

<h2>1. Signal Timing (Webster)</h2>
<p>Cycle: ${timingPlan.cycleLength}s | LOS: ${timingPlan.intersectionLos} | Avg Delay: ${timingPlan.intersectionDelay}s/veh</p>
${timingPlanToCSV(timingPlan)}

<h2>2. Green-Wave Progression</h2>
<div class="grid">
  <div class="card"><strong>Before (simultaneous)</strong><br>
    Bandwidth: ${gw.before.bandwidth}s | Avg stops: ${gw.before.avgStops} | Avg delay: ${gw.before.avgDelay}s</div>
  <div class="card"><strong>After (optimized)</strong><br>
    Bandwidth: ${gw.optimized.bandwidth}s | Avg stops: ${gw.optimized.avgStops} | Avg delay: ${gw.optimized.avgDelay}s</div>
</div>

<h2>3. Microsimulation (Seeded NaSch)</h2>
<div class="grid">
  <div class="card"><strong>Before</strong><br>
    Speed: ${sim.before.avgSpeedKmh} km/h | Throughput: ${sim.before.throughputVehHr} veh/hr<br>
    Stops: ${sim.before.totalStops} | CO2: ${sim.before.totalCO2Grams} g</div>
  <div class="card"><strong>After</strong><br>
    Speed: ${sim.after.avgSpeedKmh} km/h | Throughput: ${sim.after.throughputVehHr} veh/hr<br>
    Stops: ${sim.after.totalStops} | CO2: ${sim.after.totalCO2Grams} g</div>
</div>

<h2>4. School-Zone Safety</h2>
<p>Safety Score: ${safety.safetyScore}/100 (${safety.overallRating})</p>
<p>MUTCD Compliant: ${safety.mutcd.compliant ? "Yes" : "No"} |
   LPI Score: ${safety.lpi.score} (${safety.lpi.rating}) |
   Conflict Reduction: ${safety.lpi.conflictReductionPct}%</p>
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
