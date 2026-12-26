import { test } from "node:test";
import assert from "node:assert/strict";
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

// ---------------------------------------------------------------------------
// Constants tests
// ---------------------------------------------------------------------------

test("PED_WALK_SPEED_FTS is 3.5 (MUTCD)", () => {
  assert.equal(PED_WALK_SPEED_FTS, 3.5);
});

test("PED_WALK_SPEED_MS is 1.0668 (MUTCD exact: 3.5 ft/s)", () => {
  assert.equal(PED_WALK_SPEED_MS, 1.0668);
});

test("LPI_MIN is 3", () => {
  assert.equal(LPI_MIN, 3);
});

test("LPI_MAX is 7", () => {
  assert.equal(LPI_MAX, 7);
});

test("LPI_DEFAULT is within [LPI_MIN, LPI_MAX]", () => {
  assert.ok(LPI_DEFAULT >= LPI_MIN && LPI_DEFAULT <= LPI_MAX);
});

// ---------------------------------------------------------------------------
// pedClearanceTime tests (MUTCD: FDW = W / v_ped)
// ---------------------------------------------------------------------------

test("pedClearanceTime: basic calculation FDW = W / v", () => {
  // W = 21.4 m, v = 1.0668 m/s -> FDW = 20.06 s, rounds to 20.1
  const r = pedClearanceTime(21.4);
  assert.ok(Math.abs(r.fdwSec - 21.4 / 1.0668) < 0.06);
});

test("pedClearanceTime: 10m crossing", () => {
  const r = pedClearanceTime(10);
  assert.ok(Math.abs(r.fdwSec - 10 / 1.0668) < 0.06); // rounded to 1 decimal
});

test("pedClearanceTime: includes 7s walk interval", () => {
  const r = pedClearanceTime(15);
  assert.equal(r.walkIntervalSec, 7);
});

test("pedClearanceTime: total = walk + fdw", () => {
  const r = pedClearanceTime(15);
  assert.ok(Math.abs(r.totalPedTimeSec - (r.walkIntervalSec + r.fdwSec)) < 0.01);
});

test("pedClearanceTime: custom ped speed", () => {
  const r = pedClearanceTime(10, 1.2);
  assert.ok(Math.abs(r.fdwSec - 10 / 1.2) < 0.06); // rounded to 1 decimal
});

test("pedClearanceTime: throws on zero width", () => {
  assert.throws(() => pedClearanceTime(0));
});

test("pedClearanceTime: throws on negative width", () => {
  assert.throws(() => pedClearanceTime(-5));
});

test("pedClearanceTime: throws on zero ped speed", () => {
  assert.throws(() => pedClearanceTime(10, 0));
});

test("pedClearanceTime: wider crossing needs more time", () => {
  const narrow = pedClearanceTime(10);
  const wide = pedClearanceTime(30);
  assert.ok(wide.fdwSec > narrow.fdwSec);
});

test("pedClearanceTime: deterministic", () => {
  const r1 = pedClearanceTime(18);
  const r2 = pedClearanceTime(18);
  assert.deepEqual(r1, r2);
});

// ---------------------------------------------------------------------------
// pedClearanceTimeFt tests
// ---------------------------------------------------------------------------

test("pedClearanceTimeFt: converts feet correctly", () => {
  // 60 ft at 3.5 ft/s = 17.14 s
  const r = pedClearanceTimeFt(60);
  assert.ok(Math.abs(r.fdwSec - 60 / 3.5) < 0.1);
});

test("pedClearanceTimeFt: matches metric equivalent", () => {
  const ft = pedClearanceTimeFt(30);
  const m = pedClearanceTime(30 * 0.3048, 3.5 * 0.3048);
  assert.ok(Math.abs(ft.fdwSec - m.fdwSec) < 0.01);
});

// ---------------------------------------------------------------------------
// checkMutcdCompliance tests
// ---------------------------------------------------------------------------

test("checkMutcdCompliance: compliant when times sufficient", () => {
  // 15m crossing needs FDW = 14.06s; provide 20s FDW and 7s walk
  const r = checkMutcdCompliance(15, 7, 20);
  assert.equal(r.compliant, true);
  assert.equal(r.shortfallSec, 0);
});

test("checkMutcdCompliance: non-compliant when FDW too short", () => {
  // 20m crossing needs FDW = 18.75s; provide only 10s
  const r = checkMutcdCompliance(20, 7, 10);
  assert.equal(r.compliant, false);
  assert.ok(r.shortfallSec > 0);
});

test("checkMutcdCompliance: non-compliant when walk too short", () => {
  const r = checkMutcdCompliance(10, 4, 15);
  assert.equal(r.compliant, false);
});

test("checkMutcdCompliance: exact minimum is compliant", () => {
  const required = pedClearanceTime(15);
  const r = checkMutcdCompliance(15, 7, required.fdwSec);
  assert.equal(r.compliant, true);
});

test("checkMutcdCompliance: reports required and provided values", () => {
  const r = checkMutcdCompliance(15, 7, 10);
  assert.equal(r.providedFdw, 10);
  assert.equal(r.providedWalk, 7);
  assert.ok(r.requiredFdw > 0);
  assert.equal(r.requiredWalk, 7);
});

test("checkMutcdCompliance: shortfall accumulates walk + fdw deficits", () => {
  const r = checkMutcdCompliance(20, 5, 10);
  // walk shortfall = 2, fdw shortfall = 18.75 - 10 = 8.75
  assert.ok(r.shortfallSec > 10);
});

// ---------------------------------------------------------------------------
// lpiConflictScore tests
// ---------------------------------------------------------------------------

test("lpiConflictScore: zero LPI gives lower score than with LPI", () => {
  const base = { turningVehiclesPerHr: 100, crossingWidthM: 15, pedVolumePerHr: 200 };
  const noLpi = lpiConflictScore({ ...base, lpiSec: 0 }).score;
  const withLpi = lpiConflictScore({ ...base, lpiSec: 5 }).score;
  assert.ok(noLpi < withLpi, `no-LPI score ${noLpi} should be < with-LPI score ${withLpi}`);
});

test("lpiConflictScore: zero LPI with high turning and wide crossing gives low score", () => {
  const r = lpiConflictScore({
    lpiSec: 0,
    turningVehiclesPerHr: 400,
    crossingWidthM: 25,
    pedVolumePerHr: 200,
  });
  assert.ok(r.score <= 35, `expected low score, got ${r.score}`);
});

test("lpiConflictScore: max LPI gives high score", () => {
  const r = lpiConflictScore({
    lpiSec: 7,
    turningVehiclesPerHr: 200,
    crossingWidthM: 15,
    pedVolumePerHr: 500,
  });
  assert.ok(r.score >= 80);
});

test("lpiConflictScore: score in [0, 100]", () => {
  for (let lpi = 0; lpi <= 10; lpi++) {
    const r = lpiConflictScore({
      lpiSec: lpi,
      turningVehiclesPerHr: 150,
      crossingWidthM: 18,
      pedVolumePerHr: 300,
    });
    assert.ok(r.score >= 0 && r.score <= 100, `score ${r.score} out of range for LPI=${lpi}`);
  }
});

test("lpiConflictScore: score increases with LPI duration", () => {
  const base = { turningVehiclesPerHr: 150, crossingWidthM: 15, pedVolumePerHr: 300 };
  const s3 = lpiConflictScore({ ...base, lpiSec: 3 }).score;
  const s5 = lpiConflictScore({ ...base, lpiSec: 5 }).score;
  const s7 = lpiConflictScore({ ...base, lpiSec: 7 }).score;
  assert.ok(s3 < s5);
  assert.ok(s5 < s7);
});

test("lpiConflictScore: conflict reduction capped at 60%", () => {
  const r = lpiConflictScore({
    lpiSec: 20, // way over max
    turningVehiclesPerHr: 200,
    crossingWidthM: 15,
    pedVolumePerHr: 500,
  });
  assert.ok(r.conflictReductionPct <= 60);
});

test("lpiConflictScore: conflict reduction is 8% per second", () => {
  const r = lpiConflictScore({
    lpiSec: 4,
    turningVehiclesPerHr: 100,
    crossingWidthM: 15,
    pedVolumePerHr: 200,
  });
  assert.equal(r.conflictReductionPct, 32);
});

test("lpiConflictScore: rating thresholds", () => {
  // No LPI + high turning + wide crossing = low rating
  const worstBase = { turningVehiclesPerHr: 400, crossingWidthM: 25, pedVolumePerHr: 10 };
  const worst = lpiConflictScore({ ...worstBase, lpiSec: 0 });
  assert.ok(worst.score < 50, `expected low score, got ${worst.score}`);
  // Max LPI + low turning + narrow crossing = Excellent
  const bestBase = { turningVehiclesPerHr: 10, crossingWidthM: 8, pedVolumePerHr: 500 };
  assert.equal(lpiConflictScore({ ...bestBase, lpiSec: 7 }).rating, "Excellent");
});

test("lpiConflictScore: LPI clamped to max 7", () => {
  const r = lpiConflictScore({
    lpiSec: 15,
    turningVehiclesPerHr: 100,
    crossingWidthM: 15,
    pedVolumePerHr: 200,
  });
  assert.equal(r.lpiSec, 7);
});

test("lpiConflictScore: more turning vehicles DECREASES score (monotonicity)", () => {
  const base = { lpiSec: 4, crossingWidthM: 15, pedVolumePerHr: 300 };
  const low = lpiConflictScore({ ...base, turningVehiclesPerHr: 50 }).score;
  const high = lpiConflictScore({ ...base, turningVehiclesPerHr: 200 }).score;
  assert.ok(high < low, `turning=200 score ${high} should be < turning=50 score ${low}`);
});

test("lpiConflictScore: MONOTONICITY - raising turning volume 100->400 with LPI=0 lowers score", () => {
  const base = { lpiSec: 0, crossingWidthM: 15, pedVolumePerHr: 300 };
  const s100 = lpiConflictScore({ ...base, turningVehiclesPerHr: 100 }).score;
  const s200 = lpiConflictScore({ ...base, turningVehiclesPerHr: 200 }).score;
  const s300 = lpiConflictScore({ ...base, turningVehiclesPerHr: 300 }).score;
  const s400 = lpiConflictScore({ ...base, turningVehiclesPerHr: 400 }).score;
  assert.ok(s100 > s200, `${s100} should be > ${s200}`);
  assert.ok(s200 > s300, `${s200} should be > ${s300}`);
  assert.ok(s300 > s400, `${s300} should be > ${s400}`);
});

test("lpiConflictScore: MONOTONICITY - raising turning volume lowers score at every LPI level", () => {
  for (const lpi of [0, 3, 5, 7]) {
    const base = { lpiSec: lpi, crossingWidthM: 15, pedVolumePerHr: 300 };
    let prev = Infinity;
    for (const tv of [0, 50, 100, 200, 300, 400, 500]) {
      const s = lpiConflictScore({ ...base, turningVehiclesPerHr: tv }).score;
      assert.ok(s <= prev, `LPI=${lpi} turning=${tv}: score ${s} > previous ${prev}`);
      prev = s;
    }
  }
});

test("schoolZoneSafetyAudit: MONOTONICITY - higher turning volume lowers overall safety score", () => {
  const base = {
    crossingWidthM: 15,
    walkSec: 7,
    fdwSec: 15,
    lpiSec: 0,
    pedVolumePerHr: 300,
  };
  const s100 = schoolZoneSafetyAudit({ ...base, turningVehiclesPerHr: 100 }).safetyScore;
  const s400 = schoolZoneSafetyAudit({ ...base, turningVehiclesPerHr: 400 }).safetyScore;
  assert.ok(s400 < s100, `turning=400 score ${s400} should be < turning=100 score ${s100}`);
});

test("lpiConflictScore: deterministic", () => {
  const params = { lpiSec: 4, turningVehiclesPerHr: 150, crossingWidthM: 15, pedVolumePerHr: 300 };
  assert.deepEqual(lpiConflictScore(params), lpiConflictScore(params));
});

// ---------------------------------------------------------------------------
// turningConflictExposure tests
// ---------------------------------------------------------------------------

test("turningConflictExposure: zero volumes give zero conflicts", () => {
  const r = turningConflictExposure({
    turningVehiclesPerHr: 0,
    pedVolumePerHr: 0,
    lpiSec: 0,
    crossingWidthM: 15,
  });
  assert.equal(r.conflictsPerHr, 0);
});

test("turningConflictExposure: conflicts scale with product of volumes", () => {
  const r1 = turningConflictExposure({
    turningVehiclesPerHr: 100,
    pedVolumePerHr: 100,
    lpiSec: 0,
    crossingWidthM: 15,
  });
  const r2 = turningConflictExposure({
    turningVehiclesPerHr: 200,
    pedVolumePerHr: 100,
    lpiSec: 0,
    crossingWidthM: 15,
  });
  assert.ok(Math.abs(r2.conflictsPerHr - 2 * r1.conflictsPerHr) < 0.01);
});

test("turningConflictExposure: LPI reduces conflicts", () => {
  const base = { turningVehiclesPerHr: 150, pedVolumePerHr: 300, crossingWidthM: 15 };
  const noLpi = turningConflictExposure({ ...base, lpiSec: 0 });
  const withLpi = turningConflictExposure({ ...base, lpiSec: 5 });
  assert.ok(withLpi.withLpiConflictsPerHr < noLpi.conflictsPerHr);
});

test("turningConflictExposure: LPI reduction capped at 60%", () => {
  const r = turningConflictExposure({
    turningVehiclesPerHr: 150,
    pedVolumePerHr: 300,
    lpiSec: 20,
    crossingWidthM: 15,
  });
  assert.ok(r.lpiReductionPct <= 60);
});

test("turningConflictExposure: exposure index in [0, 100]", () => {
  const r = turningConflictExposure({
    turningVehiclesPerHr: 500,
    pedVolumePerHr: 1000,
    lpiSec: 0,
    crossingWidthM: 30,
  });
  assert.ok(r.exposureIndex >= 0 && r.exposureIndex <= 100);
});

test("turningConflictExposure: wider crossing increases conflicts", () => {
  const base = { turningVehiclesPerHr: 150, pedVolumePerHr: 300, lpiSec: 0 };
  const narrow = turningConflictExposure({ ...base, crossingWidthM: 10 });
  const wide = turningConflictExposure({ ...base, crossingWidthM: 25 });
  assert.ok(wide.conflictsPerHr > narrow.conflictsPerHr);
});

// ---------------------------------------------------------------------------
// schoolPeakQueueContainment tests
// ---------------------------------------------------------------------------

test("schoolPeakQueueContainment: contained when storage sufficient", () => {
  const r = schoolPeakQueueContainment({
    arrivalRateVehHr: 500,
    serviceRateVehHr: 600,
    peakDurationMin: 15,
    storageLengthM: 200,
  });
  assert.equal(r.contained, true);
  assert.equal(r.spillbackM, 0);
});

test("schoolPeakQueueContainment: spillback when arrivals exceed service", () => {
  const r = schoolPeakQueueContainment({
    arrivalRateVehHr: 1200,
    serviceRateVehHr: 600,
    peakDurationMin: 30,
    storageLengthM: 50,
  });
  assert.equal(r.contained, false);
  assert.ok(r.spillbackM > 0);
});

test("schoolPeakQueueContainment: queue grows with peak duration", () => {
  const base = { arrivalRateVehHr: 1000, serviceRateVehHr: 700, storageLengthM: 500 };
  const short = schoolPeakQueueContainment({ ...base, peakDurationMin: 10 });
  const long = schoolPeakQueueContainment({ ...base, peakDurationMin: 30 });
  assert.ok(long.maxQueueVeh > short.maxQueueVeh);
});

test("schoolPeakQueueContainment: utilization percentage correct", () => {
  const r = schoolPeakQueueContainment({
    arrivalRateVehHr: 800,
    serviceRateVehHr: 700,
    peakDurationMin: 20,
    storageLengthM: 100,
  });
  assert.ok(Math.abs(r.utilizationPct - (r.maxQueueM / 100) * 100) < 0.1);
});

test("schoolPeakQueueContainment: clearance time positive", () => {
  const r = schoolPeakQueueContainment({
    arrivalRateVehHr: 900,
    serviceRateVehHr: 600,
    peakDurationMin: 15,
    storageLengthM: 200,
  });
  assert.ok(r.clearanceTimeMin > 0);
});

test("schoolPeakQueueContainment: service >= arrivals gives small queue", () => {
  const r = schoolPeakQueueContainment({
    arrivalRateVehHr: 500,
    serviceRateVehHr: 800,
    peakDurationMin: 20,
    storageLengthM: 200,
  });
  // Only the statistical buffer contributes
  assert.ok(r.maxQueueVeh < 50);
});

test("schoolPeakQueueContainment: deterministic", () => {
  const params = {
    arrivalRateVehHr: 900,
    serviceRateVehHr: 700,
    peakDurationMin: 20,
    storageLengthM: 120,
  };
  assert.deepEqual(schoolPeakQueueContainment(params), schoolPeakQueueContainment(params));
});

// ---------------------------------------------------------------------------
// schoolZoneSafetyAudit tests
// ---------------------------------------------------------------------------

const auditParams = {
  crossingWidthM: 18,
  walkSec: 7,
  fdwSec: 14,
  lpiSec: 4,
  turningVehiclesPerHr: 180,
  pedVolumePerHr: 450,
  arrivalRateVehHr: 900,
  serviceRateVehHr: 700,
  peakDurationMin: 20,
  storageLengthM: 120,
};

test("schoolZoneSafetyAudit: returns complete audit", () => {
  const audit = schoolZoneSafetyAudit(auditParams);
  assert.ok("clearance" in audit);
  assert.ok("mutcd" in audit);
  assert.ok("lpi" in audit);
  assert.ok("conflicts" in audit);
  assert.ok("queue" in audit);
  assert.ok("safetyScore" in audit);
  assert.ok("overallRating" in audit);
  assert.ok("recommendations" in audit);
});

test("schoolZoneSafetyAudit: safety score in [0, 100]", () => {
  const audit = schoolZoneSafetyAudit(auditParams);
  assert.ok(audit.safetyScore >= 0 && audit.safetyScore <= 100);
});

test("schoolZoneSafetyAudit: overall rating is valid", () => {
  const audit = schoolZoneSafetyAudit(auditParams);
  assert.ok(["Safe", "Adequate", "Needs Improvement", "Hazardous"].includes(audit.overallRating));
});

test("schoolZoneSafetyAudit: good params give Safe or Adequate", () => {
  const audit = schoolZoneSafetyAudit({
    crossingWidthM: 12,
    walkSec: 7,
    fdwSec: 15,
    lpiSec: 6,
    turningVehiclesPerHr: 60,
    pedVolumePerHr: 600,
  });
  assert.ok(["Safe", "Adequate"].includes(audit.overallRating));
});

test("schoolZoneSafetyAudit: bad params give poor rating", () => {
  const audit = schoolZoneSafetyAudit({
    crossingWidthM: 30,
    walkSec: 4,
    fdwSec: 5,
    lpiSec: 0,
    turningVehiclesPerHr: 400,
    pedVolumePerHr: 800,
  });
  assert.ok(["Needs Improvement", "Hazardous"].includes(audit.overallRating));
});

test("schoolZoneSafetyAudit: queue null when queue params absent", () => {
  const audit = schoolZoneSafetyAudit({
    crossingWidthM: 15,
    walkSec: 7,
    fdwSec: 16,
    lpiSec: 4,
    turningVehiclesPerHr: 100,
    pedVolumePerHr: 200,
  });
  assert.equal(audit.queue, null);
});

test("schoolZoneSafetyAudit: queue present when params provided", () => {
  const audit = schoolZoneSafetyAudit(auditParams);
  assert.notEqual(audit.queue, null);
  assert.ok("contained" in audit.queue);
});

test("schoolZoneSafetyAudit: recommendations non-empty", () => {
  const audit = schoolZoneSafetyAudit(auditParams);
  assert.ok(Array.isArray(audit.recommendations));
  assert.ok(audit.recommendations.length > 0);
});

test("schoolZoneSafetyAudit: deterministic", () => {
  const a1 = schoolZoneSafetyAudit(auditParams);
  const a2 = schoolZoneSafetyAudit(auditParams);
  assert.deepEqual(a1, a2);
});

test("schoolZoneSafetyAudit: MUTCD non-compliance lowers score", () => {
  const good = schoolZoneSafetyAudit({ ...auditParams, fdwSec: 20 });
  const bad = schoolZoneSafetyAudit({ ...auditParams, fdwSec: 5 });
  assert.ok(good.safetyScore > bad.safetyScore);
});

// ---------------------------------------------------------------------------
// buildRecommendations tests
// ---------------------------------------------------------------------------

test("buildRecommendations: recommends FDW fix when non-compliant", () => {
  const mutcd = { compliant: false, shortfallSec: 5, requiredFdw: 20, providedFdw: 15 };
  const lpi = { lpiSec: 4, score: 70 };
  const conflicts = { exposureIndex: 30, conflictsPerHr: 5 };
  const recs = buildRecommendations(mutcd, lpi, conflicts, null);
  assert.ok(recs.some((r) => r.includes("clearance") || r.includes("FDW")));
});

test("buildRecommendations: recommends LPI when absent", () => {
  const mutcd = { compliant: true, shortfallSec: 0, requiredFdw: 15, providedFdw: 16 };
  const lpi = { lpiSec: 0, score: 10 };
  const conflicts = { exposureIndex: 30, conflictsPerHr: 5 };
  const recs = buildRecommendations(mutcd, lpi, conflicts, null);
  assert.ok(recs.some((r) => r.includes("Leading Pedestrian Interval")));
});

test("buildRecommendations: recommends turn restrictions on high exposure", () => {
  const mutcd = { compliant: true, shortfallSec: 0, requiredFdw: 15, providedFdw: 16 };
  const lpi = { lpiSec: 5, score: 70 };
  const conflicts = { exposureIndex: 80, conflictsPerHr: 45 };
  const recs = buildRecommendations(mutcd, lpi, conflicts, null);
  assert.ok(recs.some((r) => r.includes("turn") || r.includes("Turn")));
});

test("buildRecommendations: recommends queue mitigation on spillback", () => {
  const mutcd = { compliant: true, shortfallSec: 0, requiredFdw: 15, providedFdw: 16 };
  const lpi = { lpiSec: 5, score: 70 };
  const conflicts = { exposureIndex: 30, conflictsPerHr: 5 };
  const queue = { contained: false, spillbackM: 30 };
  const recs = buildRecommendations(mutcd, lpi, conflicts, queue);
  assert.ok(recs.some((r) => r.includes("spillback") || r.includes("queue") || r.includes("Queue")));
});

test("buildRecommendations: positive message when no issues", () => {
  const mutcd = { compliant: true, shortfallSec: 0, requiredFdw: 15, providedFdw: 16 };
  const lpi = { lpiSec: 5, score: 75 };
  const conflicts = { exposureIndex: 20, conflictsPerHr: 3 };
  const queue = { contained: true, spillbackM: 0 };
  const recs = buildRecommendations(mutcd, lpi, conflicts, queue);
  assert.ok(recs.some((r) => r.includes("No critical issues")));
});
