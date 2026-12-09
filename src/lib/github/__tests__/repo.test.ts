import assert from "node:assert/strict";
import { test } from "node:test";
import { parseGithubRepo } from "../repo.ts";

test("parseGithubRepo accepts owner/repo and github.com URLs", () => {
  assert.deepEqual(parseGithubRepo("octocat/Hello-World"), { owner: "octocat", repo: "Hello-World" });
  assert.deepEqual(parseGithubRepo("https://github.com/octocat/Hello-World.git"), { owner: "octocat", repo: "Hello-World" });
  assert.deepEqual(parseGithubRepo("git@github.com:octocat/Hello-World.git"), { owner: "octocat", repo: "Hello-World" });
  assert.equal(parseGithubRepo("ghp_not_a_repo"), null);
  assert.equal(parseGithubRepo(""), null);
});
