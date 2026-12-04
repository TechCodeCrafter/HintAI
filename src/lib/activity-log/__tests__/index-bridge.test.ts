import assert from "node:assert/strict";
import { test } from "node:test";
import {
  activityLogPath,
  isActivityLogPath,
  entriesToPackFiles,
  mergeActivityLogIntoFiles,
  ACTIVITY_LOG_LABEL,
} from "../index-bridge.ts";
import { newActivityLogEntry } from "../types.ts";
import type { RepoFile } from "../../repo/types.ts";
import { citationChipText } from "../../search/cite.ts";
import type { FileCitation } from "../../repo/types.ts";

test("activityLogPath formats date correctly", () => {
  const date = new Date("2024-03-15T10:30:00Z");
  assert.equal(activityLogPath(date), "activity-log/2024-03-15.md");
});

test("isActivityLogPath identifies activity log paths", () => {
  assert.equal(isActivityLogPath("activity-log/2024-03-15.md"), true);
  assert.equal(isActivityLogPath("activity-log/2024-01-01.md"), true);
  assert.equal(isActivityLogPath("src/index.ts"), false);
  assert.equal(isActivityLogPath("activity-log/"), false);
  assert.equal(isActivityLogPath("activity-log.md"), false);
});

test("entriesToPackFiles groups entries by date", () => {
  const now = Date.now();
  const yesterday = now - 24 * 60 * 60 * 1000;

  const entries = [
    { ...newActivityLogEntry("Entry 1"), createdAt: now },
    { ...newActivityLogEntry("Entry 2"), createdAt: now - 1000 },
    { ...newActivityLogEntry("Yesterday entry"), createdAt: yesterday },
  ];

  const files = entriesToPackFiles(entries);

  assert.equal(files.length, 2);
  assert.ok(files.every((f) => f.language === "markdown"));
  assert.ok(files.every((f) => isActivityLogPath(f.path)));
});

test("entriesToPackFiles returns empty array for no entries", () => {
  const files = entriesToPackFiles([]);
  assert.equal(files.length, 0);
});

test("entriesToPackFiles includes entry content in file", () => {
  const entry = newActivityLogEntry("Fixed a tricky bug in the auth flow");
  const files = entriesToPackFiles([entry]);

  assert.equal(files.length, 1);
  assert.ok(files[0].content.includes("Fixed a tricky bug in the auth flow"));
  assert.ok(files[0].content.includes("# Activity Log"));
});

test("mergeActivityLogIntoFiles replaces old activity log files", () => {
  const existing: RepoFile[] = [
    { path: "src/index.ts", language: "typescript", content: "// code" },
    { path: "activity-log/2024-03-14.md", language: "markdown", content: "# Old" },
    { path: "README.md", language: "markdown", content: "# Project" },
  ];

  const newLogFiles: RepoFile[] = [
    { path: "activity-log/2024-03-15.md", language: "markdown", content: "# New" },
  ];

  const merged = mergeActivityLogIntoFiles(existing, newLogFiles);

  assert.equal(merged.length, 3);
  assert.ok(merged.some((f) => f.path === "src/index.ts"));
  assert.ok(merged.some((f) => f.path === "README.md"));
  assert.ok(merged.some((f) => f.path === "activity-log/2024-03-15.md"));
  assert.ok(!merged.some((f) => f.path === "activity-log/2024-03-14.md"));
});

test("mergeActivityLogIntoFiles preserves non-activity-log files", () => {
  const existing: RepoFile[] = [
    { path: "src/app.ts", language: "typescript", content: "app code" },
    { path: "docs/guide.md", language: "markdown", content: "guide" },
  ];

  const newLogFiles: RepoFile[] = [
    { path: "activity-log/2024-03-15.md", language: "markdown", content: "log" },
  ];

  const merged = mergeActivityLogIntoFiles(existing, newLogFiles);

  assert.equal(merged.length, 3);
  assert.ok(merged.some((f) => f.path === "src/app.ts"));
  assert.ok(merged.some((f) => f.path === "docs/guide.md"));
  assert.ok(merged.some((f) => f.path === "activity-log/2024-03-15.md"));
});

test("empty entries clears all activity-log files from pack", () => {
  const existing: RepoFile[] = [
    { path: "src/index.ts", language: "typescript", content: "// code" },
    { path: "activity-log/2024-03-14.md", language: "markdown", content: "# Day 1" },
    { path: "activity-log/2024-03-15.md", language: "markdown", content: "# Day 2" },
    { path: "README.md", language: "markdown", content: "# Project" },
  ];

  // Empty array removes all activity-log files
  const merged = mergeActivityLogIntoFiles(existing, []);

  assert.equal(merged.length, 2, "should only have non-activity-log files");
  assert.ok(merged.some((f) => f.path === "src/index.ts"));
  assert.ok(merged.some((f) => f.path === "README.md"));
  assert.ok(!merged.some((f) => isActivityLogPath(f.path)), "no activity-log files remain");
});

test("deleting last entry removes activity-log files from pack", () => {
  const existing: RepoFile[] = [
    { path: "src/index.ts", language: "typescript", content: "// code" },
    { path: "activity-log/2024-03-15.md", language: "markdown", content: "# Log" },
  ];

  // After deleting the last entry, entriesToPackFiles returns []
  const afterDelete = entriesToPackFiles([]);
  const merged = mergeActivityLogIntoFiles(existing, afterDelete);

  assert.equal(merged.length, 1);
  assert.equal(merged[0].path, "src/index.ts");
  assert.ok(!merged.some((f) => isActivityLogPath(f.path)));
});

test("activity log citations show 'Your note' label", () => {
  const activityLogCitation: FileCitation = {
    kind: "file",
    path: "activity-log/2024-03-15.md",
    line: 5,
    label: "activity-log/2024-03-15.md:5",
  };
  
  const regularCitation: FileCitation = {
    kind: "file",
    path: "src/index.ts",
    line: 10,
    label: "src/index.ts:10",
  };
  
  const activityChip = citationChipText(activityLogCitation);
  const regularChip = citationChipText(regularCitation);
  
  assert.ok(activityChip.includes(ACTIVITY_LOG_LABEL), 
    `activity log citation should show "${ACTIVITY_LOG_LABEL}" label`);
  assert.ok(!regularChip.includes(ACTIVITY_LOG_LABEL),
    "regular citation should not show activity log label");
});

test("ACTIVITY_LOG_LABEL is 'Your note'", () => {
  assert.equal(ACTIVITY_LOG_LABEL, "Your note");
});
