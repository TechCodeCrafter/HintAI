import assert from "node:assert/strict";
import { test } from "node:test";
import {
  COMMIT_FILE,
  commitLogToMarkdown,
  ignoreWatchPath,
  logArgv,
  parseArgs,
  syncArgv,
} from "./mirror-sync-lib.mjs";

test("parseArgs defaults to 30 minutes and accepts one shot", () => {
  assert.equal(parseArgs(["--folder", "/tmp/repo"]).intervalMinutes, 30);
  assert.equal(parseArgs(["--folder", "/tmp/repo", "--once"]).once, true);
  assert.throws(() => parseArgs(["--folder", "/tmp/repo", "--interval", "0"]));
});

test("git commands carry no credential flags", () => {
  const flat = [...syncArgv("/mirror").flat(), ...logArgv("/mirror")].join(" ");
  assert.match(flat, /fetch --prune/);
  assert.match(flat, /pull --ff-only/);
  assert.doesNotMatch(flat, /token|password|ssh-key|Authorization/i);
});

test("commit log becomes a markdown source without author email", () => {
  const text = commitLogToMarkdown(
    "payments",
    "COMMIT abc1234 2026-12-08\nFix the retry cap\n\nThe gateway stalls.\n---\nsrc/retry.ts\n",
  );
  assert.match(text, /# Commit messages/);
  assert.match(text, /## abc1234 2026-12-08/);
  assert.match(text, /Fix the retry cap/);
  assert.match(text, /src\/retry.ts/);
  assert.equal(text.includes("@"), false);
});

test("the watcher ignores git internals and the generated commit file", () => {
  assert.equal(ignoreWatchPath(".git/config"), true);
  assert.equal(ignoreWatchPath(COMMIT_FILE), true);
  assert.equal(ignoreWatchPath("src/retry.ts"), false);
});
