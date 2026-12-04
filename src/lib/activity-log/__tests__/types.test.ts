import assert from "node:assert/strict";
import { test } from "node:test";
import { formatTimestamp, formatLocalDate, formatTimezoneOffset, isSameLocalDay } from "../types.ts";

test("formatTimestamp outputs local time with UTC offset", () => {
  const timestamp = new Date(2024, 2, 15, 20, 30).getTime();
  const result = formatTimestamp(timestamp);
  assert.match(result, /^2024-03-15 20:30 \(UTC[+-]\d{2}:\d{2}\)$/);
});

test("formatTimestamp pads single-digit hours and minutes", () => {
  const timestamp = new Date(2024, 0, 5, 9, 5).getTime();
  const result = formatTimestamp(timestamp);
  assert.match(result, /^2024-01-05 09:05 \(UTC[+-]\d{2}:\d{2}\)$/);
});

test("formatTimestamp produces byte-identical output for same timestamp", () => {
  const timestamp = new Date(2024, 5, 15, 12, 0).getTime();
  const result1 = formatTimestamp(timestamp);
  const result2 = formatTimestamp(timestamp);
  assert.equal(result1, result2);
});

test("formatLocalDate outputs YYYY-MM-DD in local time", () => {
  const date = new Date(2024, 2, 15, 20, 30);
  const result = formatLocalDate(date);
  assert.equal(result, "2024-03-15");
});

test("formatLocalDate pads single-digit month and day", () => {
  const date = new Date(2024, 0, 5, 9, 5);
  const result = formatLocalDate(date);
  assert.equal(result, "2024-01-05");
});

test("formatTimezoneOffset formats offset correctly", () => {
  const date = new Date();
  const result = formatTimezoneOffset(date);
  assert.match(result, /^UTC[+-]\d{2}:\d{2}$/);
});

test("isSameLocalDay returns true for same local day", () => {
  const morning = new Date(2024, 2, 15, 8, 0).getTime();
  const evening = new Date(2024, 2, 15, 22, 0).getTime();
  assert.ok(isSameLocalDay(morning, evening));
});

test("isSameLocalDay returns false for different local days", () => {
  const today = new Date(2024, 2, 15, 22, 0).getTime();
  const tomorrow = new Date(2024, 2, 16, 8, 0).getTime();
  assert.ok(!isSameLocalDay(today, tomorrow));
});
