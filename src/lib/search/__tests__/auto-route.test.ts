import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

import { NORTHSTAR } from "../../repo/northstar.ts";
import type { RepoPack } from "../../repo/types.ts";
import { isFileHit } from "../../repo/types.ts";
import { FAST_PATH_MIN_SCORE } from "../answer-fast-path.ts";
import { routeSearchAnswer } from "../answer-route.ts";
import { SILENCE } from "../silence.ts";
import { buildChunks, packVocabulary, retrieve } from "../retrieve.ts";

const fixtureRoot = join(dirname(fileURLToPath(import.meta.url)), "fixtures");

const chunks = buildChunks(NORTHSTAR);
const vocab = packVocabulary(chunks);
const retryHits = retrieve("Why does that retry three times?", chunks).filter(isFileHit);
const cardHits = retrieve("Do we store card numbers in the export?", chunks);

const uploadPack: RepoPack = {
  id: "upload-test",
  name: "upload-test",
  description: "upload routing fixture",
  files: [
    {
      path: "api/routers/uploads.py",
      language: "py",
      content: readFileSync(join(fixtureRoot, "uploads-router.py"), "utf8"),
    },
  ],
  commits: [],
};

/** Q14-style uncited synthesis from the upload-cluster demo battery. */
const UNCITED_UPLOAD_SYNTHESIS =
  "The upload is handled through the API endpoint where the frontend client interacts with the API Gateway. Specifically, the API checks the shared file registry by hash to determine if the content is a duplicate before processing the upload.";

function ask(text: string | null) {
  return async () => ({ text });
}

function uncitedSynthesisAsk(text: string = UNCITED_UPLOAD_SYNTHESIS) {
  return async (payload: { policy?: string }) => {
    if (payload.policy === "extract") return { text: "INSUFFICIENT" };
    if (payload.policy === "synthesize") return { text };
    return { text: "INSUFFICIENT" };
  };
}

test("verified localCard fast path returns cited docs without LLM", async () => {
  let llmCalls = 0;
  const routed = await routeSearchAnswer("Why does that retry three times?", retryHits, 0, {
    pack: NORTHSTAR,
    ask: async () => {
      llmCalls += 1;
      return { text: "INSUFFICIENT" };
    },
  });
  assert.equal(llmCalls, 0);
  assert.equal(routed.tier, "localCard");
  assert.equal(routed.llmBypassed, true);
  assert.equal(routed.consumeQuota, false);
  assert.equal(routed.card.answerMode, "docs");
  assert.ok(routed.card.say);
  assert.ok(routed.card.citations.length >= 1);
});

test("hits plus grounded success become a cited docs card when fast path is ineligible", async () => {
  const body = retryHits.findIndex((hit) => /Attempts are capped at three/.test(hit.text));
  assert.ok(body >= 0);
  const borderHits = retryHits.map((hit, index) =>
    index === 0 ? { ...hit, score: FAST_PATH_MIN_SCORE - 1 } : hit,
  );
  const routed = await routeSearchAnswer("Why does that retry three times?", borderHits, 0, {
    pack: NORTHSTAR,
    ask: ask(
      `Attempts are capped at three because a fourth attempt duplicates the settlement file. [${body + 1}]`,
    ),
  });
  assert.equal(routed.consumeQuota, true);
  assert.equal(routed.tier, "grounded");
  assert.equal(routed.card.answerMode, "docs");
  assert.ok(routed.card.say);
  assert.ok(routed.card.citations.length >= 1);
});

test("uncited synthesis ok is never spoken — localCard or silence only", async () => {
  const uploadChunks = buildChunks(uploadPack);
  const uploadHits = retrieve("Where are we actually doing the upload?", uploadChunks, 6);
  assert.ok(uploadHits.length > 0);

  const uploadRouted = await routeSearchAnswer(
    "Where are we actually doing the upload?",
    uploadHits,
    0,
    { pack: uploadPack, ask: uncitedSynthesisAsk() },
  );
  assert.notEqual(uploadRouted.card.say, UNCITED_UPLOAD_SYNTHESIS);
  assert.equal(uploadRouted.consumeQuota, false);
  if (uploadRouted.card.say) {
    assert.equal(uploadRouted.card.answerMode, "docs");
    assert.ok(uploadRouted.card.citations.some((c) => c.kind === "file" && c.path.includes("uploads.py")));
  }

  const devHits = retrieve("Who is a full stack developer?", chunks);
  const silentRouted = await routeSearchAnswer("Who is a full stack developer?", devHits, 0, {
    pack: NORTHSTAR,
    ask: uncitedSynthesisAsk(),
  });
  assert.notEqual(silentRouted.card.say, UNCITED_UPLOAD_SYNTHESIS);
  assert.equal(silentRouted.card.say, null);
  assert.equal(silentRouted.card.silence, devHits.length === 0 ? "no-match" : "weak-match");
  assert.equal(
    silentRouted.card.reason,
    devHits.length === 0 ? SILENCE.noMatch.reason : SILENCE.weakMatch.reason,
  );
});

test("uncited synthesis falls through to localCard when the pack can cite", async () => {
  const uploadChunks = buildChunks(uploadPack);
  const uploadHits = retrieve("How does document upload work?", uploadChunks, 6);
  assert.ok(uploadHits.length > 0);
  const routed = await routeSearchAnswer("How does document upload work?", uploadHits, 0, {
    pack: uploadPack,
    ask: uncitedSynthesisAsk("Document upload typically involves presigned URLs for S3."),
  });
  assert.equal(routed.consumeQuota, false);
  assert.equal(routed.card.answerMode, "docs");
  assert.ok(routed.card.say);
  assert.ok(routed.card.citations.some((c) => c.kind === "file" && c.path.includes("uploads.py")));
});

test("off-topic questions with irrelevant hits stay silent instead of speaking general knowledge", async () => {
  const devHits = retrieve("Who is a full stack developer?", chunks);
  const routed = await routeSearchAnswer("Who is a full stack developer?", devHits, 0, {
    pack: NORTHSTAR,
    ask: uncitedSynthesisAsk("A full-stack developer works across the client and the server."),
  });
  assert.equal(routed.consumeQuota, false);
  assert.equal(routed.card.say, null);
  assert.equal(
    routed.card.reason,
    devHits.length === 0 ? SILENCE.noMatch.reason : SILENCE.weakMatch.reason,
  );
});

test("off-topic questions with no hits stay silent", async () => {
  const routed = await routeSearchAnswer("What is the weather in Tokyo?", [], 0, {
    pack: NORTHSTAR,
    ask: ask("INSUFFICIENT"),
  });
  assert.equal(routed.consumeQuota, false);
  assert.equal(routed.card.say, null);
  assert.equal(routed.card.reason, "Nothing in your files covers this.");
  assert.equal(routed.card.silence, "no-match");
});

test("INSUFFICIENT across tiers stays silent with the hit-aware reason", async () => {
  const none = await routeSearchAnswer("What is the weather in Tokyo?", [], 0, {
    pack: NORTHSTAR,
    ask: ask("INSUFFICIENT"),
  });
  assert.equal(none.consumeQuota, false);
  assert.equal(none.card.say, null);
  assert.equal(none.card.reason, SILENCE.noMatch.reason);

  const uncovered = await routeSearchAnswer("Do we store card numbers in the export?", cardHits, 0, {
    pack: NORTHSTAR,
    ask: ask("INSUFFICIENT"),
  });
  assert.equal(uncovered.consumeQuota, false);
  if (uncovered.card.say) {
    assert.equal(uncovered.card.answerMode, "docs");
  } else {
    // The model read the hits and declined, so the composer's verdict on those
    // same hits is the reason: related file found, answer not stated in it.
    assert.equal(uncovered.card.silence, "not-stated");
    assert.equal(uncovered.card.reason, SILENCE.noSentence.reason);
  }
});

const llmOnlyHits = () =>
  retryHits.map((hit, index) => (index === 0 ? { ...hit, score: FAST_PATH_MIN_SCORE - 1 } : hit));

test("an API error is not disguised as missing material", async () => {
  const broken = await routeSearchAnswer("Why does that retry three times?", llmOnlyHits(), 0, {
    pack: NORTHSTAR,
    ask: async () => ({ text: null, reason: "Add API key" }),
  });
  assert.equal(broken.consumeQuota, false);
  assert.equal(broken.card.say, null);
  assert.equal(broken.card.silence, "transport");
  assert.equal(
    broken.card.reason,
    "No API key is set, so the model could not read your files. Add an API key and ask again.",
  );
  // The answer pane offers the key dialog on this phrase.
  assert.match(broken.card.reason ?? "", /api key/i);
});

test("a timeout does not spend two more model calls", async () => {
  let asks = 0;
  const routed = await routeSearchAnswer("Why does that retry three times?", llmOnlyHits(), 0, {
    pack: NORTHSTAR,
    ask: async () => {
      asks += 1;
      return { text: null, reason: "timeout" };
    },
  });
  assert.equal(asks, 1);
  assert.equal(routed.consumeQuota, false);
  assert.equal(routed.card.say, null);
  assert.equal(routed.card.silence, "transport");
  assert.equal(routed.card.reason, "The model did not respond in time. Check your connection and ask again.");
});

test("the first error across tiers is the one the silent card shows", async () => {
  assert.ok(cardHits.length > 0);
  const routed = await routeSearchAnswer("Do we store card numbers in the export?", cardHits, 0, {
    pack: NORTHSTAR,
    ask: async (payload) => {
      if (payload.policy === "extract") return { text: null, reason: "timeout" };
      return { text: "INSUFFICIENT" };
    },
  });
  assert.equal(routed.consumeQuota, false);
  assert.equal(routed.card.say, null);
  assert.equal(routed.card.silence, "transport");
  assert.equal(routed.card.reason, "The model did not respond in time. Check your connection and ask again.");
});

test("failed LLM answers do not consume quota", async () => {
  const failed = await routeSearchAnswer("What is the weather in Tokyo?", [], 0, {
    pack: NORTHSTAR,
    ask: ask(null),
  });
  assert.equal(failed.consumeQuota, false);
  assert.equal(failed.card.reason, SILENCE.noMatch.reason);

  const silent = await routeSearchAnswer("What is the weather in Tokyo?", [], 0, {
    pack: NORTHSTAR,
    ask: ask(null),
  });
  assert.equal(silent.consumeQuota, false);
  assert.equal(silent.card.say, null);
});

// Tier 2 general reasoning tests - INVERTED LOGIC
// Tier 2 only fires for clearly general reasoning questions.
// Fact-seeking questions MUST stay silent to preserve cite-or-silence.

test("Tier 2 reasoning triggers for 'should we' questions with weak retrieval", async () => {
  let reasoningCalled = false;
  const routed = await routeSearchAnswer("Should we use microservices?", [], 0, {
    pack: NORTHSTAR,
    allowReasoning: true,
    ask: async (payload) => {
      if (payload.policy === "reasoning") {
        reasoningCalled = true;
        return { text: "That depends on your team size and deployment complexity. Consider starting with a monolith." };
      }
      return { text: "INSUFFICIENT" };
    },
  });
  assert.ok(reasoningCalled, "reasoning policy should be called for 'should we' questions");
  assert.equal(routed.tier, "reasoned");
  assert.equal(routed.consumeQuota, true);
  assert.equal(routed.card.answerMode, "reasoned");
  assert.ok(routed.card.say);
  assert.deepEqual(routed.card.citations, []);
  assert.equal(routed.card.usedEvidence, false);
});

test("Tier 2 reasoning triggers for 'best way/practice' questions", async () => {
  let reasoningCalled = false;
  const routed = await routeSearchAnswer("What's the best way to handle errors?", [], 0, {
    pack: NORTHSTAR,
    allowReasoning: true,
    ask: async (payload) => {
      if (payload.policy === "reasoning") {
        reasoningCalled = true;
        return { text: "Fail fast at the boundary, use typed errors internally, and log context for debugging." };
      }
      return { text: "INSUFFICIENT" };
    },
  });
  assert.ok(reasoningCalled, "reasoning policy should be called for 'best way' questions");
  assert.equal(routed.tier, "reasoned");
});

test("fact-seeking questions about numbers stay silent even with allowReasoning", async () => {
  let reasoningCalled = false;
  const routed = await routeSearchAnswer("How many retries do we do?", [], 0, {
    pack: NORTHSTAR,
    allowReasoning: true,
    ask: async (payload) => {
      if (payload.policy === "reasoning") {
        reasoningCalled = true;
        return { text: "Typically 3 retries is common." };
      }
      return { text: "INSUFFICIENT" };
    },
  });
  assert.equal(reasoningCalled, false, "reasoning should NOT be called for numeric fact questions");
  assert.equal(routed.tier, "silent");
});

test("fact-seeking questions about dates stay silent even with allowReasoning", async () => {
  let reasoningCalled = false;
  const routed = await routeSearchAnswer("When does the contract renew?", [], 0, {
    pack: NORTHSTAR,
    allowReasoning: true,
    ask: async (payload) => {
      if (payload.policy === "reasoning") {
        reasoningCalled = true;
        return { text: "Contracts typically renew annually." };
      }
      return { text: "INSUFFICIENT" };
    },
  });
  assert.equal(reasoningCalled, false, "reasoning should NOT be called for date fact questions");
  assert.equal(routed.tier, "silent");
});

test("fact-seeking questions about SLAs/contracts stay silent even with allowReasoning", async () => {
  let reasoningCalled = false;
  const routed = await routeSearchAnswer("What's our enterprise SLA?", [], 0, {
    pack: NORTHSTAR,
    allowReasoning: true,
    ask: async (payload) => {
      if (payload.policy === "reasoning") {
        reasoningCalled = true;
        return { text: "Enterprise SLAs typically guarantee 99.9% uptime." };
      }
      return { text: "INSUFFICIENT" };
    },
  });
  assert.equal(reasoningCalled, false, "reasoning should NOT be called for SLA fact questions");
  assert.equal(routed.tier, "silent");
});

test("fact-seeking questions with 'our'/'we' stay silent even with allowReasoning", async () => {
  let reasoningCalled = false;
  const routed = await routeSearchAnswer("Do we support SSO?", [], 0, {
    pack: NORTHSTAR,
    allowReasoning: true,
    ask: async (payload) => {
      if (payload.policy === "reasoning") {
        reasoningCalled = true;
        return { text: "SSO support is common in enterprise products." };
      }
      return { text: "INSUFFICIENT" };
    },
  });
  assert.equal(reasoningCalled, false, "reasoning should NOT be called for 'do we' fact questions");
  assert.equal(routed.tier, "silent");
});

test("Tier 2 reasoning does NOT trigger when allowReasoning is false", async () => {
  let reasoningCalled = false;
  const routed = await routeSearchAnswer("Should we use GraphQL?", [], 0, {
    pack: NORTHSTAR,
    allowReasoning: false,
    ask: async (payload) => {
      if (payload.policy === "reasoning") {
        reasoningCalled = true;
        return { text: "Some advice here." };
      }
      return { text: "INSUFFICIENT" };
    },
  });
  assert.equal(reasoningCalled, false, "reasoning should NOT be called when allowReasoning is false");
  assert.equal(routed.tier, "silent");
});

test("Tier 2 reasoning does NOT trigger when allowReasoning is omitted", async () => {
  let reasoningCalled = false;
  const routed = await routeSearchAnswer("What's the best approach?", [], 0, {
    pack: NORTHSTAR,
    ask: async (payload) => {
      if (payload.policy === "reasoning") {
        reasoningCalled = true;
        return { text: "Some advice here." };
      }
      return { text: "INSUFFICIENT" };
    },
  });
  assert.equal(reasoningCalled, false, "reasoning should NOT be called when allowReasoning is omitted");
  assert.equal(routed.tier, "silent");
});

test("Tier 2 blocked when retrieval found related hits", async () => {
  let reasoningCalled = false;
  // Use retryHits which have good retrieval scores
  const routed = await routeSearchAnswer("Should we increase the retry count?", retryHits, 0, {
    pack: NORTHSTAR,
    allowReasoning: true,
    ask: async (payload) => {
      if (payload.policy === "reasoning") {
        reasoningCalled = true;
        return { text: "Some advice here." };
      }
      return { text: "INSUFFICIENT" };
    },
  });
  assert.equal(reasoningCalled, false, "reasoning should NOT be called when retrieval found related hits");
  // Should use Tier 1 since we have related hits
  assert.ok(routed.tier === "localCard" || routed.tier === "silent");
});

test("Tier 2 uses reasoning policy with dedicated system prompt", async () => {
  let policyUsed: string | undefined;
  const routed = await routeSearchAnswer("How should we approach testing?", [], 0, {
    pack: NORTHSTAR,
    allowReasoning: true,
    ask: async (payload) => {
      policyUsed = payload.policy;
      if (payload.policy === "reasoning") {
        return { text: "Start with unit tests for critical paths, then add integration tests at boundaries." };
      }
      return { text: "INSUFFICIENT" };
    },
  });
  assert.equal(policyUsed, "reasoning", "should use reasoning policy");
  assert.equal(routed.tier, "reasoned");
  assert.ok(routed.card.say);
});

test("Tier 2 consumes quota (makes an LLM call)", async () => {
  const routed = await routeSearchAnswer("What are the tradeoffs of event sourcing?", [], 0, {
    pack: NORTHSTAR,
    allowReasoning: true,
    ask: async (payload) => {
      if (payload.policy === "reasoning") {
        return { text: "Event sourcing gives you an audit trail and temporal queries, but adds complexity and storage costs." };
      }
      return { text: "INSUFFICIENT" };
    },
  });
  assert.equal(routed.tier, "reasoned");
  assert.equal(routed.consumeQuota, true, "reasoned answers consume quota because they make an LLM call");
});

test("Tier 1 (local card) wins over Tier 2 when files have the answer", async () => {
  let reasoningCalled = false;
  const routed = await routeSearchAnswer("Why does that retry three times?", retryHits, 0, {
    pack: NORTHSTAR,
    allowReasoning: true,
    ask: async (payload) => {
      if (payload.policy === "reasoning") {
        reasoningCalled = true;
        return { text: "Retrying is common for reliability." };
      }
      return { text: "INSUFFICIENT" };
    },
  });
  assert.equal(reasoningCalled, false, "Tier 1 should handle this, not Tier 2");
  assert.equal(routed.tier, "localCard");
  assert.ok(routed.card.say);
  assert.ok(routed.card.citations.length > 0, "Tier 1 provides citations");
});

test("ambiguous questions stay silent (cite-or-silence wins)", async () => {
  let reasoningCalled = false;
  const routed = await routeSearchAnswer("Tell me about the payment system", [], 0, {
    pack: NORTHSTAR,
    allowReasoning: true,
    ask: async (payload) => {
      if (payload.policy === "reasoning") {
        reasoningCalled = true;
        return { text: "Payment systems typically handle..." };
      }
      return { text: "INSUFFICIENT" };
    },
  });
  assert.equal(reasoningCalled, false, "ambiguous questions should stay silent");
  assert.equal(routed.tier, "silent");
});

test("off-topic questions never get Tier 2 even with allowReasoning", async () => {
  // This tests the fail-fast 'off-topic' guard - 'should we bake sourdough?' is
  // general reasoning pattern but off-topic for any codebase
  let reasoningCalled = false;
  // Create proper Hit objects with all required fields
  const weakHits = [{
    path: "a.ts",
    text: "unrelated content",
    score: 1,
    id: "test-1",
    startLine: 1,
    endLine: 1,
    startOffset: 0,
    kind: "code" as const,
  }];
  const routed = await routeSearchAnswer("Should we bake sourdough?", weakHits, 0, {
    pack: NORTHSTAR,
    allowReasoning: true,
    ask: async (payload) => {
      if (payload.policy === "reasoning") {
        reasoningCalled = true;
        return { text: "Sourdough requires a starter and patience." };
      }
      return { text: "INSUFFICIENT" };
    },
  });
  assert.equal(reasoningCalled, false, "off-topic questions should never get Tier 2");
  assert.equal(routed.tier, "silent");
  // Off-topic returns SILENCE.offTopic which has kind "no-match" (see silence.ts)
  // The key assertion is that Tier 2 didn't fire for an off-topic question
  assert.equal(routed.card.silence, "no-match");
  assert.match(routed.card.reason ?? "", /unrelated/i, "should mention question is unrelated");
});

test("general patterns with fact content stay silent even with allowReasoning", async () => {
  let reasoningCalled = false;
  const routed = await routeSearchAnswer("Should we tell Acme our uptime was 99.9%?", [], 0, {
    pack: NORTHSTAR,
    allowReasoning: true,
    ask: async (payload) => {
      if (payload.policy === "reasoning") {
        reasoningCalled = true;
        return { text: "It depends on your relationship with Acme." };
      }
      return { text: "INSUFFICIENT" };
    },
  });
  assert.equal(reasoningCalled, false, "fact-laden general questions should stay silent");
  assert.equal(routed.tier, "silent");
});

test("Tier 2 is NOT attempted after grounded synthesis declines over real hits", async () => {
  // This tests that model decline over real hits stays silent, never tries Tier 2
  let reasoningCalled = false;
  const routed = await routeSearchAnswer("Do we store card numbers in the export?", cardHits, 0, {
    pack: NORTHSTAR,
    allowReasoning: true,
    ask: async (payload) => {
      if (payload.policy === "reasoning") {
        reasoningCalled = true;
        return { text: "Card numbers should not be stored." };
      }
      return { text: "INSUFFICIENT" };
    },
  });
  assert.equal(reasoningCalled, false, "Tier 2 should NOT run after model declines over real hits");
  // Should be silent or localCard, never reasoned
  assert.notEqual(routed.tier, "reasoned");
});

test("reasoned answers are excluded from saidWithCitation (Claim Audit input)", async () => {
  // Import the saidWithCitation function
  const { saidWithCitation } = await import("../answer-outcome.ts");
  
  // Get a reasoned answer
  const routed = await routeSearchAnswer("What's the best approach to caching?", [], 0, {
    pack: NORTHSTAR,
    allowReasoning: true,
    ask: async (payload) => {
      if (payload.policy === "reasoning") {
        return { text: "Cache close to the user, invalidate on write, and monitor hit rates." };
      }
      return { text: "INSUFFICIENT" };
    },
  });
  
  assert.equal(routed.tier, "reasoned", "should be a reasoned answer");
  assert.ok(routed.card.say, "should have a say");
  assert.deepEqual(routed.card.citations, [], "should have no citations");
  
  // Convert to history item format for saidWithCitation check
  const historyItem = {
    say: routed.card.say,
    badge: routed.card.answerMode === "reasoned" ? "reasoned" as const : null,
    citations: routed.card.citations,
  };
  
  // Reasoned answers must NOT be counted as saidWithCitation
  assert.equal(
    saidWithCitation(historyItem),
    false,
    "reasoned answers must be excluded from saidWithCitation (Claim Audit never sees them as cited)",
  );
});

test("vocab guard blocks Tier 2 for questions mentioning pack entities", async () => {
  // "northstar" is in the NORTHSTAR pack vocabulary
  assert.ok(vocab.has("northstar"), "northstar should be in vocab for this test");
  
  let reasoningCalled = false;
  const routed = await routeSearchAnswer("Should we tell Northstar about the outage?", [], 0, {
    pack: NORTHSTAR,
    allowReasoning: true,
    vocab,
    ask: async (payload) => {
      if (payload.policy === "reasoning") {
        reasoningCalled = true;
        return { text: "You should definitely communicate proactively with stakeholders." };
      }
      return { text: "INSUFFICIENT" };
    },
  });
  
  assert.equal(reasoningCalled, false, "reasoning should NOT be called when query mentions pack vocab entity");
  assert.equal(routed.tier, "silent", "should stay silent to preserve cite-or-silence");
  assert.equal(routed.card.say, null, "should not speak");
});

test("vocab guard allows Tier 2 for general questions without pack entities", async () => {
  // "microservices" is NOT in the NORTHSTAR pack vocabulary
  assert.equal(vocab.has("microservices"), false, "microservices should not be in vocab for this test");
  
  let reasoningCalled = false;
  const routed = await routeSearchAnswer("Should we use microservices?", [], 0, {
    pack: NORTHSTAR,
    allowReasoning: true,
    vocab,
    ask: async (payload) => {
      if (payload.policy === "reasoning") {
        reasoningCalled = true;
        return { text: "It depends on your team size and deployment complexity." };
      }
      return { text: "INSUFFICIENT" };
    },
  });
  
  assert.ok(reasoningCalled, "reasoning should be called for general questions");
  assert.equal(routed.tier, "reasoned", "should be a reasoned answer");
  assert.ok(routed.card.say, "should speak");
});

test("reasoned answers never count as cited in Claim Audit scoring", async () => {
  // Import the functions used for Claim Audit scoring
  const { saidWithCitation, outcomeOfAnswer } = await import("../answer-outcome.ts");
  const { isReceiptAnswer, buildSessionReceipt } = await import("../session-receipt.ts");
  const { historyItemFromCard } = await import("../answer-history.ts");
  
  // Get a reasoned answer
  const routed = await routeSearchAnswer("What's the best way to handle errors?", [], 0, {
    pack: NORTHSTAR,
    allowReasoning: true,
    ask: async (payload) => {
      if (payload.policy === "reasoning") {
        return { text: "Fail fast at boundaries, use typed errors internally, log context for debugging." };
      }
      return { text: "INSUFFICIENT" };
    },
  });
  
  assert.equal(routed.tier, "reasoned", "should be a reasoned answer");
  assert.ok(routed.card.say, "should have something to say");
  assert.deepEqual(routed.card.citations, [], "reasoned answers have no citations");
  
  // Convert to history item (what gets stored and scored)
  const historyItem = historyItemFromCard(routed.card);
  
  // Core Claim Audit checks:
  // 1. saidWithCitation must be false (not counted as a cited answer)
  assert.equal(
    saidWithCitation(historyItem),
    false,
    "CRITICAL: saidWithCitation must be false for reasoned answers",
  );
  
  // 2. outcomeOfAnswer must be "reasoned" (not "cited")
  assert.equal(
    outcomeOfAnswer(historyItem),
    "reasoned",
    "CRITICAL: outcomeOfAnswer must be 'reasoned', not 'cited'",
  );
  
  // 3. isReceiptAnswer must be false (not shown as answered in receipt)
  assert.equal(
    isReceiptAnswer(historyItem),
    false,
    "CRITICAL: isReceiptAnswer must be false for reasoned answers",
  );
  
  // 4. buildSessionReceipt must count it as "reasoned", not "cited"
  const receipt = buildSessionReceipt([historyItem], "test-space");
  assert.equal(receipt.outcomes.reasoned, 1, "receipt should count 1 reasoned");
  assert.equal(receipt.outcomes.cited, 0, "receipt should count 0 cited");
  
  // 5. The entry kind must be "reasoned", not "answered"
  assert.equal(receipt.entries.length, 1);
  assert.equal(receipt.entries[0].kind, "reasoned", "entry kind must be 'reasoned'");
  assert.notEqual(receipt.entries[0].kind, "answered", "entry kind must NOT be 'answered'");
});
