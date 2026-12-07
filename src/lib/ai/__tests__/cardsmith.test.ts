import assert from "node:assert/strict";
import { test } from "node:test";

import { normalizePolicy, type SpeakPolicy } from "../speak-policy.ts";

test("normalizePolicy preserves extract policy", () => {
  assert.equal(normalizePolicy("extract"), "extract");
});

test("normalizePolicy preserves synthesize policy", () => {
  assert.equal(normalizePolicy("synthesize"), "synthesize");
});

test("normalizePolicy preserves explain policy", () => {
  assert.equal(normalizePolicy("explain"), "explain");
});

test("normalizePolicy preserves reasoning policy", () => {
  assert.equal(normalizePolicy("reasoning"), "reasoning", "reasoning policy must pass through unchanged");
});

test("normalizePolicy preserves assist policy", () => {
  assert.equal(normalizePolicy("assist"), "assist");
});

test("normalizePolicy defaults unknown policy to extract", () => {
  assert.equal(normalizePolicy("bogus"), "extract");
});

test("normalizePolicy defaults undefined to extract", () => {
  assert.equal(normalizePolicy(undefined), "extract");
});

test("normalizePolicy defaults null to extract", () => {
  assert.equal(normalizePolicy(null), "extract");
});
