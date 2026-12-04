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
import { buildChunks, retrieve } from "../retrieve.ts";

const fixtureRoot = join(dirname(fileURLToPath(import.meta.url)), "fixtures");

const chunks = buildChunks(NORTHSTAR);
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

// Tier 2 general reasoning tests

test("Tier 2 reasoning triggers for general questions with weak retrieval when allowReasoning is true", async () => {
  const weakHits = retrieve("What is the best approach?", chunks).slice(0, 1).map((hit) => ({
    ...hit,
    score: 1,
  }));
  let reasoningCalled = false;
  const routed = await routeSearchAnswer("What is the best approach for system design?", weakHits, 0, {
    pack: NORTHSTAR,
    allowReasoning: true,
    ask: async (payload) => {
      if (payload.policy === "reasoning") {
        reasoningCalled = true;
        return { text: "That depends on your constraints. Consider starting with a monolith, then extract services as you identify boundaries. The key tradeoff is between initial simplicity and future flexibility." };
      }
      return { text: "INSUFFICIENT" };
    },
  });
  assert.ok(reasoningCalled, "reasoning policy should be called");
  assert.equal(routed.tier, "reasoned");
  assert.equal(routed.consumeQuota, true);
  assert.equal(routed.card.answerMode, "reasoned");
  assert.ok(routed.card.say);
  assert.deepEqual(routed.card.citations, []);
  assert.equal(routed.card.usedEvidence, false);
});

test("Tier 2 reasoning does NOT trigger when allowReasoning is false", async () => {
  let reasoningCalled = false;
  const routed = await routeSearchAnswer("What is the best approach for system design?", [], 0, {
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
  assert.equal(reasoningCalled, false, "reasoning policy should NOT be called when allowReasoning is false");
  assert.equal(routed.tier, "silent");
  assert.equal(routed.consumeQuota, false);
});

test("Tier 2 reasoning does NOT trigger when allowReasoning is omitted (default cite-or-silence)", async () => {
  let reasoningCalled = false;
  const routed = await routeSearchAnswer("What is the best approach for system design?", [], 0, {
    pack: NORTHSTAR,
    ask: async (payload) => {
      if (payload.policy === "reasoning") {
        reasoningCalled = true;
        return { text: "Some advice here." };
      }
      return { text: "INSUFFICIENT" };
    },
  });
  assert.equal(reasoningCalled, false, "reasoning policy should NOT be called when allowReasoning is omitted");
  assert.equal(routed.tier, "silent");
});

test("Tier 2 reasoning does NOT trigger for file questions even with allowReasoning", async () => {
  let reasoningCalled = false;
  const routed = await routeSearchAnswer("What does the retry function do?", [], 0, {
    pack: NORTHSTAR,
    allowReasoning: true,
    ask: async (payload) => {
      if (payload.policy === "reasoning") {
        reasoningCalled = true;
        return { text: "It retries things." };
      }
      return { text: "INSUFFICIENT" };
    },
  });
  assert.equal(reasoningCalled, false, "reasoning should NOT be called for file-specific questions");
  assert.equal(routed.tier, "silent");
});

test("Tier 2 reasoning does NOT trigger when retrieval is strong even with allowReasoning", async () => {
  let reasoningCalled = false;
  const routed = await routeSearchAnswer("What is the best approach?", retryHits, 0, {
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
  assert.equal(reasoningCalled, false, "reasoning should NOT be called when retrieval is strong");
  // Should fall back to localCard since we have strong hits
  assert.ok(routed.tier === "localCard" || routed.tier === "silent");
});

test("Tier 2 uses reasoning policy with dedicated system prompt (not grounded prompt)", async () => {
  let policyUsed: string | undefined;
  const routed = await routeSearchAnswer("How should I think about caching?", [], 0, {
    pack: NORTHSTAR,
    allowReasoning: true,
    ask: async (payload) => {
      policyUsed = payload.policy;
      if (payload.policy === "reasoning") {
        return { text: "Caching is a tradeoff between memory and latency. Start by measuring what's slow." };
      }
      return { text: "INSUFFICIENT" };
    },
  });
  assert.equal(policyUsed, "reasoning", "should use reasoning policy");
  assert.equal(routed.tier, "reasoned");
  assert.ok(routed.card.say);
});

test("Tier 2 consumes quota (documents that reasoned answers cost model calls)", async () => {
  const routed = await routeSearchAnswer("What patterns work best for distributed systems?", [], 0, {
    pack: NORTHSTAR,
    allowReasoning: true,
    ask: async (payload) => {
      if (payload.policy === "reasoning") {
        return { text: "Event sourcing and CQRS are popular, but start simple with a message queue." };
      }
      return { text: "INSUFFICIENT" };
    },
  });
  assert.equal(routed.tier, "reasoned");
  assert.equal(routed.consumeQuota, true, "reasoned answers consume quota because they make an LLM call");
});

test("Tier 1 (local card) wins over Tier 2 when files have the answer", async () => {
  // The retry question has strong hits that localCard can answer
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
