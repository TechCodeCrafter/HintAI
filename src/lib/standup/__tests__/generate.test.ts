import assert from "node:assert/strict";
import { test } from "node:test";
import { commitsFromLast24Hours } from "../generate.ts";
import type { StandupInput } from "../types.ts";

test("commitsFromLast24Hours filters commits by date", () => {
  const now = Date.now();
  const commits: StandupInput["commits"] = [
    {
      sha: "abc123",
      message: "Recent commit",
      author: "dev",
      date: new Date(now - 2 * 60 * 60 * 1000).toISOString(), // 2 hours ago
      files: ["src/index.ts"],
    },
    {
      sha: "def456",
      message: "Old commit",
      author: "dev",
      date: new Date(now - 48 * 60 * 60 * 1000).toISOString(), // 48 hours ago
      files: ["src/old.ts"],
    },
  ];

  const recent = commitsFromLast24Hours(commits);
  
  assert.equal(recent.length, 1);
  assert.equal(recent[0].sha, "abc123");
});

test("commitsFromLast24Hours returns empty array when no recent commits", () => {
  const now = Date.now();
  const commits: StandupInput["commits"] = [
    {
      sha: "abc123",
      message: "Old commit",
      author: "dev",
      date: new Date(now - 48 * 60 * 60 * 1000).toISOString(),
      files: ["src/index.ts"],
    },
  ];

  const recent = commitsFromLast24Hours(commits);
  
  assert.equal(recent.length, 0);
});

test("commitsFromLast24Hours handles edge case at exactly 24 hours", () => {
  const now = Date.now();
  const commits: StandupInput["commits"] = [
    {
      sha: "edge",
      message: "Edge case",
      author: "dev",
      date: new Date(now - 24 * 60 * 60 * 1000 + 1000).toISOString(), // Just under 24h
      files: ["src/edge.ts"],
    },
  ];

  const recent = commitsFromLast24Hours(commits);
  
  assert.equal(recent.length, 1);
});
