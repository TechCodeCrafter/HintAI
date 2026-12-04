import assert from "node:assert/strict";
import { test } from "node:test";
import {
  commitsFromLast24Hours,
  filterCommitsByAuthor,
  commitsFromMostRecentDay,
  parseAuthor,
  extractUniqueAuthors,
  notesFromLast24Hours,
  notesHaveTodayContent,
  notesHaveBlockerContent,
  enforceNoInvention,
  extractTokens,
  hasTokenOverlap,
  commitSubjectsFallback,
} from "../generate.ts";
import type { RepoCommit } from "../types.ts";

const now = Date.now();

function makeCommit(overrides: Partial<RepoCommit> & { sha: string }): RepoCommit {
  return {
    sha: overrides.sha,
    message: overrides.message ?? "Test commit",
    author: overrides.author ?? "Dev <dev@example.com>",
    date: overrides.date ?? new Date(now - 2 * 60 * 60 * 1000).toISOString(),
    files: overrides.files ?? ["src/index.ts"],
  };
}

test("commitsFromLast24Hours filters commits by date", () => {
  const commits: RepoCommit[] = [
    makeCommit({ sha: "abc123", date: new Date(now - 2 * 60 * 60 * 1000).toISOString() }),
    makeCommit({ sha: "def456", date: new Date(now - 48 * 60 * 60 * 1000).toISOString() }),
  ];

  const recent = commitsFromLast24Hours(commits, now);

  assert.equal(recent.length, 1);
  assert.equal(recent[0].sha, "abc123");
});

test("commitsFromLast24Hours returns empty array when no recent commits", () => {
  const commits: RepoCommit[] = [
    makeCommit({ sha: "abc123", date: new Date(now - 48 * 60 * 60 * 1000).toISOString() }),
  ];

  const recent = commitsFromLast24Hours(commits, now);

  assert.equal(recent.length, 0);
});

test("commitsFromLast24Hours handles edge case at exactly 24 hours", () => {
  const commits: RepoCommit[] = [
    makeCommit({ sha: "edge", date: new Date(now - 24 * 60 * 60 * 1000 + 1000).toISOString() }),
  ];

  const recent = commitsFromLast24Hours(commits, now);

  assert.equal(recent.length, 1);
});

test("parseAuthor extracts name and email from git author string", () => {
  const result = parseAuthor("Alice Smith <alice@example.com>");

  assert.equal(result.name, "Alice Smith");
  assert.equal(result.email, "alice@example.com");
  assert.equal(result.raw, "Alice Smith <alice@example.com>");
});

test("parseAuthor handles plain email as author", () => {
  const result = parseAuthor("alice@example.com");

  assert.equal(result.name, "alice@example.com");
  assert.equal(result.email, "alice@example.com");
});

test("parseAuthor handles name without email", () => {
  const result = parseAuthor("Alice Smith");

  assert.equal(result.name, "Alice Smith");
  assert.equal(result.email, "");
});

test("filterCommitsByAuthor exact match on email (not substring)", () => {
  const commits: RepoCommit[] = [
    makeCommit({ sha: "1", author: "Alice <alice@example.com>" }),
    makeCommit({ sha: "2", author: "Bob <bob@example.com>" }),
    makeCommit({ sha: "3", author: "Alice Work <alice@work.example.com>" }),
  ];

  const filtered = filterCommitsByAuthor(commits, "alice@example.com", true);

  assert.equal(filtered.length, 1);
  assert.equal(filtered[0].sha, "1");
});

test("filterCommitsByAuthor exact match on name (not substring)", () => {
  const commits: RepoCommit[] = [
    makeCommit({ sha: "1", author: "Alice <alice@example.com>" }),
    makeCommit({ sha: "2", author: "Alice Smith <alice2@example.com>" }),
    makeCommit({ sha: "3", author: "Bob <bob@example.com>" }),
  ];

  const filtered = filterCommitsByAuthor(commits, "Alice", false);

  assert.equal(filtered.length, 1);
  assert.equal(filtered[0].sha, "1");
});

test("filterCommitsByAuthor is case-insensitive", () => {
  const commits: RepoCommit[] = [
    makeCommit({ sha: "1", author: "Alice <ALICE@Example.COM>" }),
    makeCommit({ sha: "2", author: "Bob <bob@example.com>" }),
  ];

  const filtered = filterCommitsByAuthor(commits, "alice@example.com", true);

  assert.equal(filtered.length, 1);
  assert.equal(filtered[0].sha, "1");
});

test("extractUniqueAuthors deduplicates by email", () => {
  const commits: RepoCommit[] = [
    makeCommit({ sha: "1", author: "Alice <alice@example.com>" }),
    makeCommit({ sha: "2", author: "Alice Smith <alice@example.com>" }),
    makeCommit({ sha: "3", author: "Bob <bob@example.com>" }),
  ];

  const authors = extractUniqueAuthors(commits);

  assert.equal(authors.length, 2);
  const emails = authors.map((a) => a.email.toLowerCase()).sort();
  assert.deepEqual(emails, ["alice@example.com", "bob@example.com"]);
});

test("commitsFromMostRecentDay returns commits from the most recent calendar day", () => {
  const twoDaysAgo = new Date(now - 2 * 24 * 60 * 60 * 1000);
  const oneDayAgo = new Date(now - 1 * 24 * 60 * 60 * 1000);

  const commits: RepoCommit[] = [
    makeCommit({ sha: "1", date: twoDaysAgo.toISOString() }),
    makeCommit({ sha: "2", date: oneDayAgo.toISOString() }),
    makeCommit({ sha: "3", date: new Date(oneDayAgo.getTime() + 60 * 60 * 1000).toISOString() }),
  ];

  const result = commitsFromMostRecentDay(commits);

  assert.ok(result);
  assert.equal(result.commits.length, 2);
  assert.ok(result.commits.every((c) => c.sha === "2" || c.sha === "3"));
});

test("commitsFromMostRecentDay returns null for empty commits", () => {
  const result = commitsFromMostRecentDay([]);
  assert.equal(result, null);
});

test("author filter prevents writing teammates work as I - exact match", () => {
  const commits: RepoCommit[] = [
    makeCommit({ sha: "mine", author: "Me <me@example.com>", message: "My feature" }),
    makeCommit({ sha: "theirs", author: "Teammate <team@example.com>", message: "Their feature" }),
  ];

  const myCommits = filterCommitsByAuthor(commits, "me@example.com", true);

  assert.equal(myCommits.length, 1);
  assert.equal(myCommits[0].sha, "mine");
  assert.ok(!myCommits.some((c) => c.author.includes("Teammate")));
});

test("notesFromLast24Hours filters notes by createdAt", () => {
  const notes = [
    { content: "Recent note", createdAt: now - 2 * 60 * 60 * 1000 },
    { content: "Old note", createdAt: now - 48 * 60 * 60 * 1000 },
  ];

  const recent = notesFromLast24Hours(notes, now);

  assert.equal(recent.length, 1);
  assert.equal(recent[0].content, "Recent note");
});

test("notesFromLast24Hours returns empty for undefined input", () => {
  const recent = notesFromLast24Hours(undefined, now);
  assert.deepEqual(recent, []);
});

test("notesFromLast24Hours excludes notes exactly at 24h boundary", () => {
  const notes = [
    { content: "Just inside", createdAt: now - 24 * 60 * 60 * 1000 + 1000 },
    { content: "Just outside", createdAt: now - 24 * 60 * 60 * 1000 - 1000 },
  ];

  const recent = notesFromLast24Hours(notes, now);

  assert.equal(recent.length, 1);
  assert.equal(recent[0].content, "Just inside");
});

test("notesHaveTodayContent detects today/plan keywords", () => {
  assert.ok(notesHaveTodayContent([{ content: "Will work on auth today", createdAt: now }]));
  assert.ok(notesHaveTodayContent([{ content: "Planning to fix bugs", createdAt: now }]));
  assert.ok(notesHaveTodayContent([{ content: "TODO: review PR", createdAt: now }]));
  assert.ok(notesHaveTodayContent([{ content: "Need to deploy", createdAt: now }]));
  assert.ok(!notesHaveTodayContent([{ content: "Fixed the bug yesterday", createdAt: now }]));
  assert.ok(!notesHaveTodayContent([]));
  assert.ok(!notesHaveTodayContent(undefined));
});

test("notesHaveBlockerContent detects blocker/issue keywords", () => {
  assert.ok(notesHaveBlockerContent([{ content: "Blocked on API access", createdAt: now }]));
  assert.ok(notesHaveBlockerContent([{ content: "Issue with the deployment", createdAt: now }]));
  assert.ok(notesHaveBlockerContent([{ content: "Question about the design", createdAt: now }]));
  assert.ok(notesHaveBlockerContent([{ content: "Stuck on a bug", createdAt: now }]));
  assert.ok(!notesHaveBlockerContent([{ content: "Everything is going well", createdAt: now }]));
  assert.ok(!notesHaveBlockerContent([]));
  assert.ok(!notesHaveBlockerContent(undefined));
});

test("extractTokens removes stopwords and short words", () => {
  const tokens = extractTokens("I am working on the authentication feature for API");
  assert.ok(tokens.has("authentication"));
  assert.ok(tokens.has("feature"));
  assert.ok(!tokens.has("the"));
  assert.ok(!tokens.has("on"));
  assert.ok(!tokens.has("am"));
});

test("hasTokenOverlap returns true when ≥70% tokens match source", () => {
  // "authentication module" - both tokens appear in source
  assert.ok(hasTokenOverlap(
    "authentication module",
    ["feat: add authentication module"],
  ));
});

test("hasTokenOverlap returns false when <70% tokens match", () => {
  // "Implemented the authentication module" has tokens: implemented, authentication, module
  // Only 2 of 3 (66%) match source - should fail 70% threshold
  assert.ok(!hasTokenOverlap(
    "Implemented the authentication module",
    ["feat: add authentication module"],
  ));
});

test("hasTokenOverlap rejects 50%-invented line", () => {
  // "Fixed the authentication bug" has tokens: fixed, authentication, bug (3 tokens)
  // Only "authentication" matches source (1/3 = 33%) - should fail
  assert.ok(!hasTokenOverlap(
    "Fixed the authentication bug",
    ["feat: add authentication module"],
  ));
});

test("hasTokenOverlap returns false when no overlap", () => {
  assert.ok(!hasTokenOverlap(
    "Worked on something completely different",
    ["feat: add authentication module"],
  ));
});

test("commitSubjectsFallback returns semicolon-separated list", () => {
  const commits = [
    makeCommit({ sha: "1", message: "feat: add auth" }),
    makeCommit({ sha: "2", message: "fix: bug in login" }),
  ];
  const result = commitSubjectsFallback(commits);
  assert.ok(result.includes("feat: add auth"));
  assert.ok(result.includes("fix: bug in login"));
  assert.ok(result.includes(";"));
});

test("commitSubjectsFallback returns message for empty commits", () => {
  assert.equal(commitSubjectsFallback([]), "No commits to report.");
});

test("enforceNoInvention parses labeled lines by label not position", () => {
  const model = "Today: Review PRs\nYesterday: Fixed auth bug\nBlockers: Waiting on design";
  const result = enforceNoInvention(model, true, true);
  const lines = result.split("\n");

  assert.equal(lines.length, 3);
  assert.equal(lines[0], "Fixed auth bug");
  assert.ok(lines[1].includes("Review PRs"));
  assert.ok(lines[2].includes("Waiting on design"));
});

test("enforceNoInvention replaces line 2 with placeholder when no today content", () => {
  const model = "I worked on the API.\nI will finish the feature.\nNo blockers.";
  const result = enforceNoInvention(model, false, true);
  const lines = result.split("\n");

  assert.equal(lines.length, 3);
  assert.equal(lines[1], "Today: …");
});

test("enforceNoInvention replaces line 3 with placeholder when no blocker content", () => {
  const model = "I worked on the API.\nI will finish the feature.\nSome random blocker text.";
  const result = enforceNoInvention(model, true, false);
  const lines = result.split("\n");

  assert.equal(lines.length, 3);
  assert.equal(lines[2], "Blockers: …");
});

test("enforceNoInvention pads short output to 3 lines", () => {
  const model = "I worked on the API.";
  const result = enforceNoInvention(model, false, false);
  const lines = result.split("\n");

  assert.equal(lines.length, 3);
  assert.equal(lines[1], "Today: …");
  assert.equal(lines[2], "Blockers: …");
});

test("enforceNoInvention with input validates token overlap at 70%", () => {
  const commits = [makeCommit({ sha: "1", message: "feat: add authentication module" })];
  const notes = [{ content: "Review API changes today", createdAt: now }];

  // "authentication module" has 100% overlap with commit
  // "API changes" has 100% overlap with note
  const model = "Yesterday: authentication module\nToday: API changes\nBlockers: …";
  const result = enforceNoInvention(model, true, false, {
    commits,
    notes,
    hasTodayContent: true,
    hasBlockerContent: false,
  });
  const lines = result.split("\n");

  assert.equal(lines.length, 3);
  assert.ok(lines[0].includes("authentication"));
  assert.ok(lines[1].includes("API") || lines[1].includes("changes"));
  assert.equal(lines[2], "Blockers: …");
});

test("enforceNoInvention falls back to commit subjects when no overlap", () => {
  const commits = [makeCommit({ sha: "1", message: "feat: add authentication module" })];
  const notes: Array<{ content: string; createdAt: number }> = [];

  const model = "Yesterday: Invented something not in commits\nToday: …\nBlockers: …";
  const result = enforceNoInvention(model, false, false, {
    commits,
    notes,
    hasTodayContent: false,
    hasBlockerContent: false,
  });
  const lines = result.split("\n");

  assert.equal(lines.length, 3);
  assert.ok(lines[0].includes("feat: add authentication module"));
});

test("enforceNoInvention outputs exactly 3 lines with Today/Blockers labels", () => {
  const model = "Line 1.\nLine 2.\nLine 3.\nLine 4.";
  const result = enforceNoInvention(model, true, true);
  const lines = result.split("\n");

  assert.equal(lines.length, 3);
  assert.ok(lines[1].startsWith("Today:"));
  assert.ok(lines[2].startsWith("Blockers:"));
});

test("enforceNoInvention empty line 1 with commits -> commitSubjectsFallback, not 'No commits'", () => {
  const commits = [makeCommit({ sha: "1", message: "feat: add auth" })];
  const notes: Array<{ content: string; createdAt: number }> = [];

  // Empty model output for yesterday
  const model = "Yesterday:\nToday: …\nBlockers: …";
  const result = enforceNoInvention(model, false, false, {
    commits,
    notes,
    hasTodayContent: false,
    hasBlockerContent: false,
  });
  const lines = result.split("\n");

  assert.equal(lines.length, 3);
  assert.ok(lines[0].includes("feat: add auth"), "should use commit subject fallback");
  assert.ok(!lines[0].includes("No commits"), "should never say 'No commits to report.'");
});

test("enforceNoInvention rejects 50%-invented line and falls back", () => {
  const commits = [makeCommit({ sha: "1", message: "fix: resolve login bug" })];
  const notes: Array<{ content: string; createdAt: number }> = [];

  // "Fixed bug in authentication flow" - only "bug" matches (1/4 = 25%), below 70%
  const model = "Yesterday: Fixed bug in authentication flow\nToday: …\nBlockers: …";
  const result = enforceNoInvention(model, false, false, {
    commits,
    notes,
    hasTodayContent: false,
    hasBlockerContent: false,
  });
  const lines = result.split("\n");

  assert.equal(lines.length, 3);
  // Should fall back to commit subjects since invented line fails overlap
  assert.ok(lines[0].includes("fix: resolve login bug"), "should fall back to commit subjects");
});

test("enforceNoInvention parses model with required labels", () => {
  const commits = [makeCommit({ sha: "1", message: "feat: add authentication" })];
  const notes = [{ content: "Planning to review code today", createdAt: now }];

  // Model now outputs with labels as required by prompt
  const model = "Yesterday: authentication feature\nToday: review code\nBlockers: …";
  const result = enforceNoInvention(model, true, false, {
    commits,
    notes,
    hasTodayContent: true,
    hasBlockerContent: false,
  });
  const lines = result.split("\n");

  assert.equal(lines.length, 3);
  // Labels stripped for line 1, kept for Today/Blockers
  assert.ok(!lines[0].startsWith("Yesterday:"), "Yesterday label stripped for display");
  assert.ok(lines[1].startsWith("Today:"), "Today label kept");
  assert.ok(lines[2].startsWith("Blockers:"), "Blockers label kept");
});
