import assert from "node:assert/strict";
import { test } from "node:test";
import { shouldTryTier2, TIER2_MIN_RETRIEVAL_SCORE, TIER2_MIN_OVERLAP_RATIO } from "../general-reasoning.ts";
import type { Hit } from "../../repo/types.ts";

function hit(text: string, score: number): Hit {
  return {
    path: "test.ts",
    text,
    score,
    id: "test",
    startLine: 1,
    endLine: 1,
    startOffset: 0,
    kind: "code",
  };
}

test("shouldTryTier2 returns false for explicit file questions", () => {
  const noHits: Hit[] = [];
  assert.equal(shouldTryTier2("What does the auth service do?", noHits), false);
  assert.equal(shouldTryTier2("Show me the retry logic", noHits), false);
  assert.equal(shouldTryTier2("How does payment work in the codebase?", noHits), false);
  assert.equal(shouldTryTier2("Search for database connection", noHits), false);
  assert.equal(shouldTryTier2("Find the validation code", noHits), false);
  assert.equal(shouldTryTier2("What's in the config file?", noHits), false);
  assert.equal(shouldTryTier2("Explain the main function", noHits), false);
});

test("shouldTryTier2 returns false when retrieval has strong matches", () => {
  const strongHits = [hit("The auth service handles authentication.", TIER2_MIN_RETRIEVAL_SCORE)];
  assert.equal(shouldTryTier2("What's the best authentication approach?", strongHits), false);
});

test("shouldTryTier2 returns false when query has good overlap with hits", () => {
  const overlappingHits = [hit("authentication best practices for secure login", 2)];
  assert.equal(shouldTryTier2("What are authentication best practices?", overlappingHits), false);
});

test("shouldTryTier2 returns true for general questions with weak retrieval", () => {
  const weakHits = [hit("unrelated content", 1)];
  assert.equal(shouldTryTier2("How should I think about system design?", weakHits), true);
  assert.equal(shouldTryTier2("What's the best way to handle errors?", weakHits), true);
});

test("shouldTryTier2 returns true with no hits", () => {
  assert.equal(shouldTryTier2("What's the best approach for scaling?", []), true);
});

test("cite-or-silence is preserved: file questions stay silent, never Tier 2", () => {
  const noEvidence: Hit[] = [];
  const weakEvidence = [hit("some unrelated text", 1)];

  for (const hits of [noEvidence, weakEvidence]) {
    assert.equal(
      shouldTryTier2("What does retry.ts do?", hits),
      false,
      "File question must not fall through to Tier 2",
    );
    assert.equal(
      shouldTryTier2("How does the auth module work?", hits),
      false,
      "Module question must not fall through to Tier 2",
    );
    assert.equal(
      shouldTryTier2("Show me the payment code", hits),
      false,
      "Code search must not fall through to Tier 2",
    );
    assert.equal(
      shouldTryTier2("Find the validation logic", hits),
      false,
      "Find request must not fall through to Tier 2",
    );
    assert.equal(
      shouldTryTier2("Explain what parseConfig does", hits),
      false,
      "Explanation request must not fall through to Tier 2",
    );
    assert.equal(
      shouldTryTier2("What is the purpose of the src/utils folder?", hits),
      false,
      "Repo path question must not fall through to Tier 2",
    );
  }
});

test("thresholds are documented and reasonable", () => {
  assert.ok(TIER2_MIN_RETRIEVAL_SCORE > 0, "Min retrieval score must be positive");
  assert.ok(TIER2_MIN_OVERLAP_RATIO > 0 && TIER2_MIN_OVERLAP_RATIO < 1, "Overlap ratio must be between 0 and 1");
});

test("allowReasoning opt-in is documented (live gate is caller's responsibility)", () => {
  // This test documents that shouldTryTier2 no longer checks `live`.
  // The caller (store.ts) computes allowReasoning based on:
  // - !live (typed questions outside meetings)
  // - OR state.allowLiveReasoning (user setting for live meetings)
  //
  // shouldTryTier2 only checks retrieval quality and query type.
  // A general question with weak retrieval should return true - the caller
  // decides whether to actually invoke Tier 2 based on allowReasoning.
  assert.equal(shouldTryTier2("What's the best approach?", []), true);
  assert.equal(shouldTryTier2("What's the best approach?", [hit("stuff", 1)]), true);
});
