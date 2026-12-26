import { test } from "node:test";
import assert from "node:assert/strict";
import {
  PRESETS,
  getPreset,
  listPresets,
  analyzePreset,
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
} from "../src/engine/export.js";

// ---------------------------------------------------------------------------
// Presets tests
// ---------------------------------------------------------------------------

test("PRESETS: has exactly 4 presets", () => {
  assert.equal(Object.keys(PRESETS).length, 4);
});

test("PRESETS: all required preset IDs exist", () => {
  const ids = ["high-school-dropoff", "downtown-greenwave", "rush-hour-bottleneck", "vision-zero"];
  for (const id of ids) {
    assert.ok(PRESETS[id], `missing preset: ${id}`);
  }
});

test("PRESETS: each preset has required fields", () => {
  for (const [id, p] of Object.entries(PRESETS)) {
    assert.ok(p.id, `${id}: missing id`);
    assert.ok(p.name, `${id}: missing name`);
    assert.ok(p.description, `${id}: missing description`);
    assert.ok(p.category, `${id}: missing category`);
    assert.ok(p.webster, `${id}: missing webster`);
    assert.ok(p.greenwave, `${id}: missing greenwave`);
    assert.ok(p.microsim, `${id}: missing microsim`);
    assert.ok(p.safety, `${id}: missing safety`);
  }
});

test("PRESETS: greenwave configs are valid (3-6 intersections)", () => {
  for (const [id, p] of Object.entries(PRESETS)) {
    const n = p.greenwave.numIntersections;
    assert.ok(n >= 3 && n <= 6, `${id}: numIntersections ${n} out of range`);
    assert.equal(p.greenwave.spacings.length, n - 1, `${id}: spacings length mismatch`);
    assert.equal(p.greenwave.greens.length, n, `${id}: greens length mismatch`);
  }
});

test("PRESETS: derived microsim signal positions match intersection count", async () => {
  const { deriveMicrosimCorridor } = await import("../src/engine/presets.js");
  const { intersectionTimingPlan } = await import("../src/engine/webster.js");
  for (const [id, p] of Object.entries(PRESETS)) {
    const C = intersectionTimingPlan(p.webster).cycleLength;
    const geo = deriveMicrosimCorridor(p, C);
    assert.equal(
      geo.signalPositions.length,
      p.greenwave.numIntersections,
      `${id}: signal count mismatch`
    );
  }
});

test("PRESETS: derived microsim signal positions within numCells", async () => {
  const { deriveMicrosimCorridor } = await import("../src/engine/presets.js");
  const { intersectionTimingPlan } = await import("../src/engine/webster.js");
  for (const [id, p] of Object.entries(PRESETS)) {
    const C = intersectionTimingPlan(p.webster).cycleLength;
    const geo = deriveMicrosimCorridor(p, C);
    for (const pos of geo.signalPositions) {
      assert.ok(pos >= 0 && pos < geo.numCells, `${id}: signal at ${pos} out of range [0, ${geo.numCells})`);
    }
  }
});

test("PRESETS: derived microsim vMax matches greenwave cruise speed", async () => {
  const { deriveMicrosimCorridor } = await import("../src/engine/presets.js");
  const { intersectionTimingPlan } = await import("../src/engine/webster.js");
  const { CELL_LENGTH_M } = await import("../src/engine/microsim.js");
  for (const [id, p] of Object.entries(PRESETS)) {
    const C = intersectionTimingPlan(p.webster).cycleLength;
    const geo = deriveMicrosimCorridor(p, C);
    const expectedVMax = p.greenwave.cruiseSpeed / CELL_LENGTH_M;
    assert.ok(
      Math.abs(geo.vMax - expectedVMax) < 0.001,
      `${id}: vMax ${geo.vMax} != expected ${expectedVMax}`
    );
  }
});

test("PRESETS: derived microsim signal spacing matches greenwave spacing", async () => {
  const { deriveMicrosimCorridor } = await import("../src/engine/presets.js");
  const { intersectionTimingPlan } = await import("../src/engine/webster.js");
  const { CELL_LENGTH_M } = await import("../src/engine/microsim.js");
  for (const [id, p] of Object.entries(PRESETS)) {
    const C = intersectionTimingPlan(p.webster).cycleLength;
    const geo = deriveMicrosimCorridor(p, C);
    for (let k = 1; k < geo.signalPositions.length; k++) {
      const cellSpacing = geo.signalPositions[k] - geo.signalPositions[k - 1];
      const meterSpacing = cellSpacing * CELL_LENGTH_M;
      const expected = p.greenwave.spacings[k - 1];
      assert.ok(
        Math.abs(meterSpacing - expected) <= CELL_LENGTH_M,
        `${id}: spacing ${k} is ${meterSpacing}m, expected ~${expected}m`
      );
    }
  }
});

test("getPreset: returns preset by id", () => {
  const p = getPreset("downtown-greenwave");
  assert.equal(p.name, "Downtown 4-Signal Green-Wave");
});

test("getPreset: returns undefined for unknown id", () => {
  assert.equal(getPreset("nonexistent"), undefined);
});

test("listPresets: returns 4 summaries", () => {
  const list = listPresets();
  assert.equal(list.length, 4);
  for (const item of list) {
    assert.ok("id" in item);
    assert.ok("name" in item);
    assert.ok("description" in item);
    assert.ok("category" in item);
  }
});

test("listPresets: includes all preset names", () => {
  const names = listPresets().map((p) => p.name);
  assert.ok(names.includes("High School Drop-Off Arterial"));
  assert.ok(names.includes("Downtown 4-Signal Green-Wave"));
  assert.ok(names.includes("Oversaturated Rush-Hour Bottleneck"));
  assert.ok(names.includes("Vision Zero Pedestrian-First Corridor"));
});

// ---------------------------------------------------------------------------
// analyzePreset tests
// ---------------------------------------------------------------------------

test("analyzePreset: returns complete analysis for each preset", async () => {
  for (const id of Object.keys(PRESETS)) {
    const result = await analyzePreset(id);
    assert.ok(result.preset, `${id}: missing preset`);
    assert.ok(result.timingPlan, `${id}: missing timingPlan`);
    assert.ok(result.greenwave, `${id}: missing greenwave`);
    assert.ok(result.microsim, `${id}: missing microsim`);
    assert.ok(result.safety, `${id}: missing safety`);
  }
});

test("analyzePreset: throws on unknown preset", async () => {
  await assert.rejects(() => analyzePreset("nonexistent"));
});

test("analyzePreset: deterministic across calls", async () => {
  const r1 = await analyzePreset("downtown-greenwave");
  const r2 = await analyzePreset("downtown-greenwave");
  assert.deepEqual(r1, r2);
});

test("analyzePreset: timing plan has valid cycle length", async () => {
  const result = await analyzePreset("downtown-greenwave");
  assert.ok(result.timingPlan.cycleLength >= 40);
  assert.ok(result.timingPlan.cycleLength <= 150);
});

test("analyzePreset: microsim comparison has before/after/delta", async () => {
  const result = await analyzePreset("downtown-greenwave");
  assert.ok(result.microsim.before);
  assert.ok(result.microsim.after);
  assert.ok(result.microsim.delta);
});

test("analyzePreset: safety audit has score and rating", async () => {
  const result = await analyzePreset("vision-zero");
  assert.ok(typeof result.safety.safetyScore === "number");
  assert.ok(typeof result.safety.overallRating === "string");
});

test("analyzePreset: vision-zero scores higher safety than rush-hour", async () => {
  const vz = await analyzePreset("vision-zero");
  const rh = await analyzePreset("rush-hour-bottleneck");
  assert.ok(vz.safety.safetyScore > rh.safety.safetyScore);
});

// ---------------------------------------------------------------------------
// toCSV tests
// ---------------------------------------------------------------------------

test("toCSV: basic conversion", () => {
  const rows = [
    { a: 1, b: 2 },
    { a: 3, b: 4 },
  ];
  const csv = toCSV(rows);
  assert.equal(csv, "a,b\n1,2\n3,4");
});

test("toCSV: empty array gives empty string", () => {
  assert.equal(toCSV([]), "");
});

test("toCSV: custom column order", () => {
  const rows = [{ a: 1, b: 2 }];
  const csv = toCSV(rows, ["b", "a"]);
  assert.equal(csv, "b,a\n2,1");
});

test("toCSV: quotes values containing commas", () => {
  const rows = [{ a: "hello, world", b: 1 }];
  const csv = toCSV(rows);
  assert.ok(csv.includes('"hello, world"'));
});

test("toCSV: escapes double quotes", () => {
  const rows = [{ a: 'say "hi"', b: 1 }];
  const csv = toCSV(rows);
  assert.ok(csv.includes('"say ""hi"""'));
});

test("toCSV: null and undefined become empty", () => {
  const rows = [{ a: null, b: undefined, c: 1 }];
  const csv = toCSV(rows);
  assert.equal(csv, "a,b,c\n,,1");
});

test("toCSV: handles newlines in values", () => {
  const rows = [{ a: "line1\nline2" }];
  const csv = toCSV(rows);
  assert.ok(csv.includes('"line1\nline2"'));
});

// ---------------------------------------------------------------------------
// toCSV formula injection prevention tests
// ---------------------------------------------------------------------------

test("toCSV: neutralizes cells starting with = (formula injection)", () => {
  const rows = [{ a: "=CMD(|calc)", b: 1 }];
  const csv = toCSV(rows);
  assert.ok(csv.includes("'=CMD(|calc)"), `expected quote prefix, got: ${csv}`);
  assert.ok(!csv.includes("\n=CMD"), "raw = formula should not appear unprefixed");
});

test("toCSV: neutralizes cells starting with + (formula injection)", () => {
  const rows = [{ a: "+1+1", b: 2 }];
  const csv = toCSV(rows);
  assert.ok(csv.includes("'+1+1"), `expected quote prefix, got: ${csv}`);
});

test("toCSV: neutralizes cells starting with - that are not numeric (formula injection)", () => {
  const rows = [{ a: "-1+1", b: 2 }];
  const csv = toCSV(rows);
  assert.ok(csv.includes("'-1+1"), `expected quote prefix, got: ${csv}`);
});

test("toCSV: neutralizes cells starting with @ (formula injection)", () => {
  const rows = [{ a: "@SUM(A1)", b: 2 }];
  const csv = toCSV(rows);
  assert.ok(csv.includes("'@SUM(A1)"), `expected quote prefix, got: ${csv}`);
});

test("toCSV: neutralizes cells with leading whitespace before = (formula injection)", () => {
  const rows = [{ a: "  =1+1", b: 2 }];
  const csv = toCSV(rows);
  assert.ok(csv.includes("'  =1+1"), `expected quote prefix, got: ${csv}`);
});

test("toCSV: neutralizes cells with leading tab before = (formula injection)", () => {
  const rows = [{ a: "\t=1+1", b: 2 }];
  const csv = toCSV(rows);
  assert.ok(csv.includes("'\t=1+1"), `expected quote prefix, got: ${csv}`);
});

test("toCSV: does NOT prefix numeric-typed negative numbers", () => {
  const rows = [{ a: -12.3, b: 42 }];
  const csv = toCSV(rows);
  assert.ok(csv.includes("-12.3"), `numeric -12.3 should not be prefixed, got: ${csv}`);
  assert.ok(!csv.includes("'-12.3"), `numeric -12.3 should not have quote prefix, got: ${csv}`);
});

test("toCSV: does NOT prefix numeric-typed positive numbers", () => {
  const rows = [{ a: 42, b: 3.14 }];
  const csv = toCSV(rows);
  assert.equal(csv, "a,b\n42,3.14");
});

test("toCSV: formula-prefixed cell with comma gets quoted after prefixing", () => {
  const rows = [{ a: "=SUM(A1,A2)", b: 1 }];
  const csv = toCSV(rows);
  // The prefixed value contains a comma, so it must be quoted
  assert.ok(csv.includes("\"'=SUM(A1,A2)\""), `expected quoted prefixed value, got: ${csv}`);
});

test("toCSV: normal strings without dangerous leading chars are unchanged", () => {
  const rows = [{ a: "hello", b: "world" }];
  const csv = toCSV(rows);
  assert.equal(csv, "a,b\nhello,world");
});

test("toCSV: string that starts with digit is not prefixed", () => {
  const rows = [{ a: "123abc", b: 1 }];
  const csv = toCSV(rows);
  assert.ok(csv.includes("123abc"), `got: ${csv}`);
  assert.ok(!csv.includes("'123abc"), `should not be prefixed, got: ${csv}`);
});

// ---------------------------------------------------------------------------
// timingPlanToCSV tests
// ---------------------------------------------------------------------------

test("timingPlanToCSV: produces valid CSV from timing plan", async () => {
  const result = await analyzePreset("downtown-greenwave");
  const csv = timingPlanToCSV(result.timingPlan);
  const lines = csv.split("\n");
  assert.ok(lines.length > 1);
  assert.ok(lines[0].includes("phase"));
  assert.ok(lines[0].includes("los"));
});

test("timingPlanToCSV: row count matches phase count", async () => {
  const result = await analyzePreset("downtown-greenwave");
  const csv = timingPlanToCSV(result.timingPlan);
  const lines = csv.split("\n");
  assert.equal(lines.length - 1, result.timingPlan.phases.length);
});

// ---------------------------------------------------------------------------
// microsimSummaryToCSV tests
// ---------------------------------------------------------------------------

test("microsimSummaryToCSV: single row CSV", async () => {
  const result = await analyzePreset("downtown-greenwave");
  const csv = microsimSummaryToCSV(result.microsim.before);
  const lines = csv.split("\n");
  assert.equal(lines.length, 2); // header + 1 row
});

// ---------------------------------------------------------------------------
// greenwaveToCSV tests
// ---------------------------------------------------------------------------

test("greenwaveToCSV: one row per intersection", async () => {
  const result = await analyzePreset("downtown-greenwave");
  const csv = greenwaveToCSV(result.greenwave);
  const lines = csv.split("\n");
  assert.equal(lines.length - 1, result.greenwave.corridor.numIntersections);
});

test("greenwaveToCSV: header has expected columns", async () => {
  const result = await analyzePreset("downtown-greenwave");
  const csv = greenwaveToCSV(result.greenwave);
  const header = csv.split("\n")[0];
  assert.ok(header.includes("intersection"));
  assert.ok(header.includes("distance_m"));
  assert.ok(header.includes("offset_optimized_s"));
});

// ---------------------------------------------------------------------------
// toJSON tests
// ---------------------------------------------------------------------------

test("toJSON: produces valid JSON", () => {
  const data = { a: 1, b: [2, 3], c: { d: "x" } };
  const json = toJSON(data);
  assert.deepEqual(JSON.parse(json), data);
});

test("toJSON: pretty-printed with 2 spaces", () => {
  const json = toJSON({ a: 1 });
  assert.ok(json.includes("\n"));
});

test("toJSON: deterministic", () => {
  const data = { x: 1, y: 2 };
  assert.equal(toJSON(data), toJSON(data));
});

// ---------------------------------------------------------------------------
// escapeHtml tests
// ---------------------------------------------------------------------------

test("escapeHtml: escapes < and >", () => {
  assert.equal(escapeHtml("<script>"), "&lt;script&gt;");
});

test("escapeHtml: escapes ampersand", () => {
  assert.equal(escapeHtml("a & b"), "a &amp; b");
});

test("escapeHtml: escapes double quotes", () => {
  assert.equal(escapeHtml('say "hi"'), "say &quot;hi&quot;");
});

test("escapeHtml: escapes single quotes", () => {
  assert.equal(escapeHtml("it's"), "it&#39;s");
});

test("escapeHtml: handles non-string input", () => {
  assert.equal(escapeHtml(42), "42");
});

test("escapeHtml: empty string", () => {
  assert.equal(escapeHtml(""), "");
});

// ---------------------------------------------------------------------------
// timingPlanToHTML tests
// ---------------------------------------------------------------------------

test("timingPlanToHTML: produces valid HTML document", async () => {
  const result = await analyzePreset("downtown-greenwave");
  const html = timingPlanToHTML(result.timingPlan, "Test Plan");
  assert.ok(html.startsWith("<!DOCTYPE html>"));
  assert.ok(html.includes("</html>"));
  assert.ok(html.includes("Test Plan"));
});

test("timingPlanToHTML: contains no external URLs", async () => {
  const result = await analyzePreset("downtown-greenwave");
  const html = timingPlanToHTML(result.timingPlan);
  assert.ok(!html.includes("http://"));
  assert.ok(!html.includes("https://"));
  assert.ok(!html.includes("//cdn"));
});

test("timingPlanToHTML: includes all phases", async () => {
  const result = await analyzePreset("downtown-greenwave");
  const html = timingPlanToHTML(result.timingPlan);
  for (const phase of result.timingPlan.phases) {
    assert.ok(html.includes(escapeHtml(phase.name)));
  }
});

test("timingPlanToHTML: includes cycle length", async () => {
  const result = await analyzePreset("downtown-greenwave");
  const html = timingPlanToHTML(result.timingPlan);
  assert.ok(html.includes(`${result.timingPlan.cycleLength}s`));
});

test("timingPlanToHTML: escapes HTML in phase names", () => {
  const fakePlan = {
    cycleLength: 80,
    effectiveGreen: 70,
    totalLostTime: 10,
    intersectionLos: "C",
    intersectionDelay: 25,
    Y: 0.6,
    oversaturated: false,
    phases: [
      {
        name: "<b>Bold</b>",
        q: 800,
        s: 1800,
        g: 40,
        capacity: 900,
        X: 0.89,
        delay: 25,
        los: "C",
        queue95: 5,
      },
    ],
  };
  const html = timingPlanToHTML(fakePlan);
  assert.ok(!html.includes("<b>Bold</b>"));
  assert.ok(html.includes("&lt;b&gt;Bold&lt;/b&gt;"));
});

// ---------------------------------------------------------------------------
// corridorReportToHTML tests
// ---------------------------------------------------------------------------

test("corridorReportToHTML: produces complete report", async () => {
  const result = await analyzePreset("downtown-greenwave");
  const html = corridorReportToHTML(result);
  assert.ok(html.startsWith("<!DOCTYPE html>"));
  assert.ok(html.includes("SignalFlow Corridor Report"));
  assert.ok(html.includes(result.preset.name));
});

test("corridorReportToHTML: contains no external URLs", async () => {
  const result = await analyzePreset("downtown-greenwave");
  const html = corridorReportToHTML(result);
  assert.ok(!html.includes("http://"));
  assert.ok(!html.includes("https://"));
});

test("corridorReportToHTML: includes all four sections", async () => {
  const result = await analyzePreset("downtown-greenwave");
  const html = corridorReportToHTML(result);
  assert.ok(html.includes("Signal Timing"));
  assert.ok(html.includes("Green-Wave"));
  assert.ok(html.includes("Microsimulation"));
  assert.ok(html.includes("School-Zone Safety"));
});

test("corridorReportToHTML: includes recommendations", async () => {
  const result = await analyzePreset("high-school-dropoff");
  const html = corridorReportToHTML(result);
  for (const rec of result.safety.recommendations) {
    assert.ok(html.includes(escapeHtml(rec)));
  }
});

test("corridorReportToHTML: deterministic", async () => {
  const r1 = await analyzePreset("downtown-greenwave");
  const r2 = await analyzePreset("downtown-greenwave");
  assert.equal(corridorReportToHTML(r1), corridorReportToHTML(r2));
});
