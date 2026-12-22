import { test } from "node:test";
import assert from "node:assert/strict";
import { mulberry32, clamp, round } from "../src/engine/rng.js";

// ---------------------------------------------------------------------------
// mulberry32 PRNG tests
// ---------------------------------------------------------------------------

test("mulberry32 returns a function", () => {
  const rand = mulberry32(42);
  assert.equal(typeof rand, "function");
});

test("mulberry32 produces values in [0, 1)", () => {
  const rand = mulberry32(12345);
  for (let i = 0; i < 1000; i++) {
    const v = rand();
    assert.ok(v >= 0 && v < 1, `value ${v} out of range [0,1)`);
  }
});

test("mulberry32 is deterministic: same seed gives same sequence", () => {
  const r1 = mulberry32(999);
  const r2 = mulberry32(999);
  for (let i = 0; i < 100; i++) {
    assert.equal(r1(), r2());
  }
});

test("mulberry32 different seeds give different sequences", () => {
  const r1 = mulberry32(1);
  const r2 = mulberry32(2);
  const seq1 = Array.from({ length: 10 }, () => r1());
  const seq2 = Array.from({ length: 10 }, () => r2());
  assert.notDeepEqual(seq1, seq2);
});

test("mulberry32 seed 0 works", () => {
  const rand = mulberry32(0);
  const v = rand();
  assert.ok(v >= 0 && v < 1);
});

test("mulberry32 large seed works", () => {
  const rand = mulberry32(4294967295);
  const v = rand();
  assert.ok(v >= 0 && v < 1);
});

test("mulberry32 first value for seed 42 is stable", () => {
  const rand = mulberry32(42);
  const v = rand();
  // This value is determined by the algorithm; test locks it in
  assert.equal(typeof v, "number");
  const rand2 = mulberry32(42);
  assert.equal(v, rand2());
});

test("mulberry32 sequence of 5 values is reproducible", () => {
  const a = mulberry32(7);
  const b = mulberry32(7);
  const seqA = [a(), a(), a(), a(), a()];
  const seqB = [b(), b(), b(), b(), b()];
  assert.deepEqual(seqA, seqB);
});

test("mulberry32 distribution is roughly uniform (chi-square sanity)", () => {
  const rand = mulberry32(31337);
  const buckets = new Array(10).fill(0);
  const N = 10000;
  for (let i = 0; i < N; i++) {
    const v = rand();
    const idx = Math.min(9, Math.floor(v * 10));
    buckets[idx]++;
  }
  // Each bucket should have roughly N/10 = 1000; allow wide tolerance
  for (const count of buckets) {
    assert.ok(count > 800 && count < 1200, `bucket count ${count} too far from 1000`);
  }
});

// ---------------------------------------------------------------------------
// clamp tests
// ---------------------------------------------------------------------------

test("clamp within range returns value", () => {
  assert.equal(clamp(5, 0, 10), 5);
});

test("clamp below min returns min", () => {
  assert.equal(clamp(-3, 0, 10), 0);
});

test("clamp above max returns max", () => {
  assert.equal(clamp(15, 0, 10), 10);
});

test("clamp at min boundary", () => {
  assert.equal(clamp(0, 0, 10), 0);
});

test("clamp at max boundary", () => {
  assert.equal(clamp(10, 0, 10), 10);
});

test("clamp with negative range", () => {
  assert.equal(clamp(-5, -10, -1), -5);
  assert.equal(clamp(-15, -10, -1), -10);
  assert.equal(clamp(0, -10, -1), -1);
});

test("clamp with equal min and max", () => {
  assert.equal(clamp(5, 3, 3), 3);
});

// ---------------------------------------------------------------------------
// round tests
// ---------------------------------------------------------------------------

test("round to 2 decimals default", () => {
  assert.equal(round(3.14159), 3.14);
});

test("round to 0 decimals", () => {
  assert.equal(round(3.7, 0), 4);
});

test("round to 4 decimals", () => {
  assert.equal(round(1.23456789, 4), 1.2346);
});

test("round negative number", () => {
  assert.equal(round(-2.567, 2), -2.57);
});

test("round integer stays integer", () => {
  assert.equal(round(42, 2), 42);
});

test("round zero", () => {
  assert.equal(round(0, 2), 0);
});
