import assert from "node:assert/strict";
import { test } from "node:test";
import { 
  commitsFromLast24Hours,
  filterCommitsByAuthor,
  detectAuthor,
  commitsFromMostRecentDay,
} from "../generate.ts";
import type { RepoCommit } from "../types.ts";

const now = Date.now();

function makeCommit(overrides: Partial<RepoCommit> & { sha: string }): RepoCommit {
  return {
    sha: overrides.sha,
    message: overrides.message ?? "Test commit",
    author: overrides.author ?? "dev@example.com",
    date: overrides.date ?? new Date(now - 2 * 60 * 60 * 1000).toISOString(),
    files: overrides.files ?? ["src/index.ts"],
  };
}

test("commitsFromLast24Hours filters commits by date", () => {
  const commits: RepoCommit[] = [
    makeCommit({ sha: "abc123", date: new Date(now - 2 * 60 * 60 * 1000).toISOString() }),
    makeCommit({ sha: "def456", date: new Date(now - 48 * 60 * 60 * 1000).toISOString() }),
  ];

  const recent = commitsFromLast24Hours(commits);
  
  assert.equal(recent.length, 1);
  assert.equal(recent[0].sha, "abc123");
});

test("commitsFromLast24Hours returns empty array when no recent commits", () => {
  const commits: RepoCommit[] = [
    makeCommit({ sha: "abc123", date: new Date(now - 48 * 60 * 60 * 1000).toISOString() }),
  ];

  const recent = commitsFromLast24Hours(commits);
  
  assert.equal(recent.length, 0);
});

test("commitsFromLast24Hours handles edge case at exactly 24 hours", () => {
  const commits: RepoCommit[] = [
    makeCommit({ sha: "edge", date: new Date(now - 24 * 60 * 60 * 1000 + 1000).toISOString() }),
  ];

  const recent = commitsFromLast24Hours(commits);
  
  assert.equal(recent.length, 1);
});

test("filterCommitsByAuthor filters by author name (case-insensitive)", () => {
  const commits: RepoCommit[] = [
    makeCommit({ sha: "1", author: "Alice Smith <alice@example.com>" }),
    makeCommit({ sha: "2", author: "Bob Jones <bob@example.com>" }),
    makeCommit({ sha: "3", author: "alice smith <alice@work.com>" }),
  ];

  const filtered = filterCommitsByAuthor(commits, "alice");
  
  assert.equal(filtered.length, 2);
  assert.ok(filtered.every((c) => c.author.toLowerCase().includes("alice")));
});

test("filterCommitsByAuthor filters by email", () => {
  const commits: RepoCommit[] = [
    makeCommit({ sha: "1", author: "Dev <dev@company.com>" }),
    makeCommit({ sha: "2", author: "Other <other@company.com>" }),
  ];

  const filtered = filterCommitsByAuthor(commits, "dev@company");
  
  assert.equal(filtered.length, 1);
  assert.equal(filtered[0].sha, "1");
});

test("detectAuthor returns most recent commit author", () => {
  const commits: RepoCommit[] = [
    makeCommit({ sha: "1", author: "Old Author", date: new Date(now - 48 * 60 * 60 * 1000).toISOString() }),
    makeCommit({ sha: "2", author: "Recent Author", date: new Date(now - 2 * 60 * 60 * 1000).toISOString() }),
    makeCommit({ sha: "3", author: "Middle Author", date: new Date(now - 24 * 60 * 60 * 1000).toISOString() }),
  ];

  const author = detectAuthor(commits);
  
  assert.equal(author, "Recent Author");
});

test("detectAuthor returns null for empty commits", () => {
  const author = detectAuthor([]);
  assert.equal(author, null);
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
  assert.equal(result.commits.length, 2); // Both commits from oneDayAgo
  assert.ok(result.commits.every((c) => c.sha === "2" || c.sha === "3"));
});

test("commitsFromMostRecentDay returns null for empty commits", () => {
  const result = commitsFromMostRecentDay([]);
  assert.equal(result, null);
});

test("author filter prevents writing teammates work as I", () => {
  const commits: RepoCommit[] = [
    makeCommit({ sha: "mine", author: "Me <me@example.com>", message: "My feature" }),
    makeCommit({ sha: "theirs", author: "Teammate <team@example.com>", message: "Their feature" }),
  ];

  const myCommits = filterCommitsByAuthor(commits, "me@example.com");
  
  assert.equal(myCommits.length, 1);
  assert.equal(myCommits[0].sha, "mine");
  assert.ok(!myCommits.some((c) => c.author.includes("Teammate")));
});
