import assert from "node:assert/strict";
import { test } from "node:test";
import { formatTimestamp } from "../types.ts";

test("formatTimestamp outputs fixed UTC ISO 8601 format", () => {
  const timestamp = Date.UTC(2024, 2, 15, 14, 30);
  const result = formatTimestamp(timestamp);
  assert.equal(result, "2024-03-15T14:30Z");
});

test("formatTimestamp pads single-digit month and day", () => {
  const timestamp = Date.UTC(2024, 0, 5, 9, 5);
  const result = formatTimestamp(timestamp);
  assert.equal(result, "2024-01-05T09:05Z");
});

test("formatTimestamp is locale-independent", () => {
  const timestamp = Date.UTC(2024, 11, 31, 23, 59);
  const result = formatTimestamp(timestamp);
  assert.equal(result, "2024-12-31T23:59Z");
});

test("formatTimestamp produces byte-identical output for same timestamp", () => {
  const timestamp = Date.UTC(2024, 5, 15, 12, 0);
  const result1 = formatTimestamp(timestamp);
  const result2 = formatTimestamp(timestamp);
  assert.equal(result1, result2);
  assert.equal(result1, "2024-06-15T12:00Z");
});
