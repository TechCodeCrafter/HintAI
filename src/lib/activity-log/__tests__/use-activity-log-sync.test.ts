import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

// Read the source file to verify the race condition protection exists
const source = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), "../use-activity-log-sync.ts"),
  "utf8"
);

test("loadActivityLogForSpace checks if space changed after await", () => {
  // The function must check currentSpaceId !== spaceId after the await
  // to prevent space A's notes from merging into space B
  assert.ok(
    source.includes("currentSpaceId !== spaceId"),
    "loadActivityLogForSpace must check if space changed after await"
  );
});

test("loadActivityLogForSpace uses epoch token to detect stale loads", () => {
  // The function must use an epoch/request token to detect when a newer
  // load was started, so stale loads are discarded
  assert.ok(
    source.includes("requestEpoch") && source.includes("loadEpoch"),
    "loadActivityLogForSpace must use epoch token to detect stale loads"
  );
});

test("loadActivityLogForSpace bails before updateActivityLogFiles if stale", () => {
  // After the checks, it must return early before calling updateActivityLogFiles
  // The pattern should be: check -> return; then updateActivityLogFiles
  const checksBeforeUpdate = 
    source.indexOf("currentSpaceId !== spaceId") < source.indexOf("updateActivityLogFiles") &&
    source.indexOf("requestEpoch") < source.indexOf("updateActivityLogFiles");
  
  assert.ok(
    checksBeforeUpdate,
    "Race condition checks must happen before updateActivityLogFiles call"
  );
});

test("useActivityLogSync increments epoch on each load", () => {
  // The hook must increment the epoch before starting a load
  assert.ok(
    source.includes("++loadEpoch") || source.includes("loadEpoch++") || source.includes("loadEpoch + 1"),
    "useActivityLogSync must increment epoch on each load"
  );
});
