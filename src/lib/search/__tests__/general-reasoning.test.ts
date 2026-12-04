import assert from "node:assert/strict";
import { test } from "node:test";
import { shouldTryTier2, TIER2_RETRIEVAL_FLOOR } from "../general-reasoning.ts";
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

// INVERTED LOGIC: Tier 2 only fires for clearly general reasoning questions.
// Fact-seeking questions MUST stay silent to preserve cite-or-silence.

test("fact-seeking questions about numbers stay silent even with weak retrieval", () => {
  const noHits: Hit[] = [];
  const weakHits = [hit("unrelated content", 1)];

  for (const hits of [noHits, weakHits]) {
    assert.equal(shouldTryTier2("How many retries do we do?", hits), false, "numeric question must stay silent");
    assert.equal(shouldTryTier2("How much does the enterprise plan cost?", hits), false, "cost question must stay silent");
    assert.equal(shouldTryTier2("What's the number of allowed connections?", hits), false, "count question must stay silent");
    assert.equal(shouldTryTier2("How long is the timeout?", hits), false, "duration question must stay silent");
    assert.equal(shouldTryTier2("How often does the job run?", hits), false, "frequency question must stay silent");
  }
});

test("fact-seeking questions about dates/times stay silent even with weak retrieval", () => {
  const noHits: Hit[] = [];
  const weakHits = [hit("unrelated content", 1)];

  for (const hits of [noHits, weakHits]) {
    assert.equal(shouldTryTier2("When does the contract renew?", hits), false, "date question must stay silent");
    assert.equal(shouldTryTier2("What date was the last deploy?", hits), false, "date question must stay silent");
    assert.equal(shouldTryTier2("When is the deadline?", hits), false, "deadline question must stay silent");
  }
});

test("fact-seeking questions about SLAs/contracts/pricing stay silent even with weak retrieval", () => {
  const noHits: Hit[] = [];
  const weakHits = [hit("unrelated content", 1)];

  for (const hits of [noHits, weakHits]) {
    assert.equal(shouldTryTier2("What's our enterprise SLA?", hits), false, "SLA question must stay silent");
    assert.equal(shouldTryTier2("What does the contract say about refunds?", hits), false, "contract question must stay silent");
    assert.equal(shouldTryTier2("Our pricing for the premium tier", hits), false, "pricing question must stay silent");
    assert.equal(shouldTryTier2("What are our terms of service?", hits), false, "terms question must stay silent");
    assert.equal(shouldTryTier2("The enterprise plan includes what?", hits), false, "plan question must stay silent");
  }
});

test("fact-seeking questions with 'our'/'we' possessives stay silent even with weak retrieval", () => {
  const noHits: Hit[] = [];
  const weakHits = [hit("unrelated content", 1)];

  for (const hits of [noHits, weakHits]) {
    assert.equal(shouldTryTier2("What do we charge for overage?", hits), false, "'we charge' must stay silent");
    assert.equal(shouldTryTier2("Do we support SSO?", hits), false, "'do we' must stay silent");
    assert.equal(shouldTryTier2("Our API rate limits", hits), false, "'our' must stay silent");
    assert.equal(shouldTryTier2("We offer custom domains?", hits), false, "'we offer' must stay silent");
  }
});

test("fact-seeking questions about who/which stay silent even with weak retrieval", () => {
  const noHits: Hit[] = [];
  const weakHits = [hit("unrelated content", 1)];

  for (const hits of [noHits, weakHits]) {
    assert.equal(shouldTryTier2("Who owns the billing service?", hits), false, "'who owns' must stay silent");
    assert.equal(shouldTryTier2("Which team maintains the API?", hits), false, "'which team' must stay silent");
  }
});

test("clearly general reasoning questions get Tier 2 with weak retrieval", () => {
  const noHits: Hit[] = [];
  const weakHits = [hit("unrelated content", 0.5)];

  for (const hits of [noHits, weakHits]) {
    assert.equal(shouldTryTier2("Should we use microservices?", hits), true, "'should we' is general reasoning");
    assert.equal(shouldTryTier2("What's the best way to handle errors?", hits), true, "'best way' is general reasoning");
    assert.equal(shouldTryTier2("What are the tradeoffs of event sourcing?", hits), true, "'tradeoffs of' is general reasoning");
    assert.equal(shouldTryTier2("How would you approach caching?", hits), true, "'how would you' is general reasoning");
    assert.equal(shouldTryTier2("What do you think about GraphQL?", hits), true, "'what do you think' is general reasoning");
    assert.equal(shouldTryTier2("Should I use a monorepo?", hits), true, "'should I' is general reasoning");
    assert.equal(shouldTryTier2("What's the best practice for logging?", hits), true, "'best practice' is general reasoning");
  }
});

test("any retrieval above the low floor blocks Tier 2", () => {
  const relatedHits = [hit("Some related content about retries", TIER2_RETRIEVAL_FLOOR)];
  assert.equal(shouldTryTier2("Should we retry on failure?", relatedHits), false, "related hit blocks Tier 2");

  const slightlyBelowFloor = [hit("Some content", TIER2_RETRIEVAL_FLOOR - 0.1)];
  assert.equal(shouldTryTier2("Should we retry on failure?", slightlyBelowFloor), true, "below floor allows Tier 2");
});

test("ambiguous questions default to silence (cite-or-silence wins)", () => {
  const noHits: Hit[] = [];
  const weakHits = [hit("unrelated content", 0.5)];

  for (const hits of [noHits, weakHits]) {
    // These don't match either general reasoning patterns or fact-seeking patterns
    // Default is silence to preserve cite-or-silence
    assert.equal(shouldTryTier2("Tell me about the payment system", hits), false, "ambiguous must stay silent");
    assert.equal(shouldTryTier2("Authentication flow", hits), false, "ambiguous must stay silent");
    assert.equal(shouldTryTier2("Database schema", hits), false, "ambiguous must stay silent");
  }
});

test("threshold is documented and reasonable", () => {
  assert.ok(TIER2_RETRIEVAL_FLOOR > 0 && TIER2_RETRIEVAL_FLOOR < 5, "Floor must be a low bar");
});

test("design decision questions get Tier 2", () => {
  const noHits: Hit[] = [];
  assert.equal(shouldTryTier2("How should we design the notification system?", noHits), true);
  assert.equal(shouldTryTier2("What architecture considerations for scaling?", noHits), true);
});

test("comparison questions get Tier 2", () => {
  const noHits: Hit[] = [];
  assert.equal(shouldTryTier2("Compare REST to GraphQL", noHits), true);
  assert.equal(shouldTryTier2("Which is better, SQL or NoSQL?", noHits), true);
  assert.equal(shouldTryTier2("Pros and cons of serverless", noHits), true);
});

test("opinion requests get Tier 2", () => {
  const noHits: Hit[] = [];
  assert.equal(shouldTryTier2("What's your opinion on TypeScript?", noHits), true);
  assert.equal(shouldTryTier2("What do you suggest for state management?", noHits), true);
});

test("specific value lookups stay silent", () => {
  const noHits: Hit[] = [];
  assert.equal(shouldTryTier2("What's the API endpoint URL?", noHits), false);
  assert.equal(shouldTryTier2("What's the max retry count setting?", noHits), false);
  assert.equal(shouldTryTier2("Default timeout value", noHits), false);
});

// Critical regression tests: general patterns containing fact content must stay silent

test("general patterns with percentages must stay silent", () => {
  const noHits: Hit[] = [];
  // "Should we" is a general pattern, but the question contains a percentage
  assert.equal(
    shouldTryTier2("Should we tell Acme our uptime was 99.9%?", noHits),
    false,
    "general pattern with percentage must stay silent",
  );
  assert.equal(
    shouldTryTier2("What's the best way to explain our 15% growth?", noHits),
    false,
    "general pattern with percentage must stay silent",
  );
  assert.equal(
    shouldTryTier2("How would you present a 50% increase in latency?", noHits),
    false,
    "general pattern with percentage must stay silent",
  );
});

test("general patterns with business metrics/data must stay silent", () => {
  const noHits: Hit[] = [];
  // "How would you" is a general pattern, but the question references business data
  assert.equal(
    shouldTryTier2("How would you explain our churn last quarter?", noHits),
    false,
    "general pattern with business metric + quarter must stay silent",
  );
  assert.equal(
    shouldTryTier2("Should we report our revenue figures in the meeting?", noHits),
    false,
    "general pattern with business data must stay silent",
  );
  assert.equal(
    shouldTryTier2("What's the best way to present our conversion numbers?", noHits),
    false,
    "general pattern with business metrics must stay silent",
  );
});

test("general patterns with named entities (company names) must stay silent", () => {
  const noHits: Hit[] = [];
  // General patterns with capitalized company/product names
  assert.equal(
    shouldTryTier2("Should we tell Acme about the delay?", noHits),
    false,
    "general pattern with company name must stay silent",
  );
  assert.equal(
    shouldTryTier2("How would you approach the Microsoft integration?", noHits),
    false,
    "general pattern with company name must stay silent",
  );
});

test("general patterns with currency must stay silent", () => {
  const noHits: Hit[] = [];
  assert.equal(
    shouldTryTier2("Should we charge $50 for the feature?", noHits),
    false,
    "general pattern with currency must stay silent",
  );
  assert.equal(
    shouldTryTier2("What's the best price point, 100 dollars or 150?", noHits),
    false,
    "general pattern with currency must stay silent",
  );
});

test("general patterns with specific numbers and units must stay silent", () => {
  const noHits: Hit[] = [];
  assert.equal(
    shouldTryTier2("Should we set the limit to 1000 requests?", noHits),
    false,
    "general pattern with specific limit must stay silent",
  );
  assert.equal(
    shouldTryTier2("What's the best timeout, 30 seconds or 60?", noHits),
    false,
    "general pattern with specific numbers must stay silent",
  );
});

test("general patterns with quarters/fiscal periods must stay silent", () => {
  const noHits: Hit[] = [];
  assert.equal(
    shouldTryTier2("How should we present Q2 results?", noHits),
    false,
    "general pattern with quarter must stay silent",
  );
  assert.equal(
    shouldTryTier2("What's the best approach for next quarter planning?", noHits),
    false,
    "general pattern with quarter must stay silent",
  );
  assert.equal(
    shouldTryTier2("Should we delay until last quarter of the year?", noHits),
    false,
    "general pattern with quarter reference must stay silent",
  );
});

test("general patterns with dates/years must stay silent", () => {
  const noHits: Hit[] = [];
  assert.equal(
    shouldTryTier2("Should we target January 2025 for launch?", noHits),
    false,
    "general pattern with date must stay silent",
  );
  assert.equal(
    shouldTryTier2("What's the best approach for the 2024 roadmap?", noHits),
    false,
    "general pattern with year must stay silent",
  );
});

test("pure general reasoning without fact content gets Tier 2", () => {
  const noHits: Hit[] = [];
  // These are truly general questions without embedded facts
  assert.equal(
    shouldTryTier2("Should we use microservices or a monolith?", noHits),
    true,
    "pure general question gets Tier 2",
  );
  assert.equal(
    shouldTryTier2("What's the best way to handle rate limiting?", noHits),
    true,
    "pure general question gets Tier 2",
  );
  assert.equal(
    shouldTryTier2("How would you approach database migrations?", noHits),
    true,
    "pure general question gets Tier 2",
  );
  assert.equal(
    shouldTryTier2("What do you think about event-driven architecture?", noHits),
    true,
    "pure general question gets Tier 2",
  );
});

// Possessive + business-relevant noun tests
test("our + business-relevant noun blocks Tier 2", () => {
  const noHits: Hit[] = [];
  // "our X" for business/technical nouns should block
  assert.equal(
    shouldTryTier2("Should we change our API?", noHits),
    false,
    "'our API' blocks Tier 2",
  );
  assert.equal(
    shouldTryTier2("How would you improve our deployment?", noHits),
    false,
    "'our deployment' blocks Tier 2",
  );
  assert.equal(
    shouldTryTier2("What's the best way to refactor our codebase?", noHits),
    false,
    "'our codebase' blocks Tier 2",
  );
  assert.equal(
    shouldTryTier2("Should we scale our infrastructure?", noHits),
    false,
    "'our infrastructure' blocks Tier 2",
  );
  assert.equal(
    shouldTryTier2("What's the best way to handle our users?", noHits),
    false,
    "'our users' blocks Tier 2",
  );
  assert.equal(
    shouldTryTier2("How should we present our metrics?", noHits),
    false,
    "'our metrics' blocks Tier 2",
  );
});

test("we have built/deployed patterns block Tier 2", () => {
  const noHits: Hit[] = [];
  assert.equal(
    shouldTryTier2("Should we tell them what we have built?", noHits),
    false,
    "'we have built' implies facts",
  );
  assert.equal(
    shouldTryTier2("What we have deployed is working well?", noHits),
    false,
    "'we have deployed' implies facts",
  );
});

// Case-insensitive vocab matching tests
test("vocab matching catches case-insensitive project terms", () => {
  const noHits: Hit[] = [];
  // Create a vocab that contains "acme" (lowercase)
  const vocab = new Set(["acme", "widget", "foobar"]);
  
  // "acme" in lowercase should be caught when in vocab
  assert.equal(
    shouldTryTier2("Should we tell acme about the delay?", noHits, vocab),
    false,
    "lowercase vocab term 'acme' blocks Tier 2",
  );
  
  // "Acme" capitalized should also be caught
  assert.equal(
    shouldTryTier2("Should we tell Acme about the delay?", noHits, vocab),
    false,
    "capitalized vocab term 'Acme' blocks Tier 2",
  );
  
  // Without vocab, capitalized is caught as named entity
  assert.equal(
    shouldTryTier2("Should we tell Acme about the delay?", noHits),
    false,
    "capitalized 'Acme' (no vocab) is caught as named entity",
  );
});

test("generic general reasoning questions pass", () => {
  const noHits: Hit[] = [];
  // Generic general reasoning without possessives or named entities
  assert.equal(
    shouldTryTier2("Should we use a monolith?", noHits),
    true,
    "generic approach question passes",
  );
  assert.equal(
    shouldTryTier2("What's the best way to design an api?", noHits),
    true,
    "generic design question passes",
  );
});

test("vocab matching still allows common programming terms", () => {
  const noHits: Hit[] = [];
  // Even if "api" is in vocab, it's a common term that shouldn't block
  const vocab = new Set(["api", "database", "cache"]);
  
  assert.equal(
    shouldTryTier2("What's the best way to design an api?", noHits, vocab),
    true,
    "common term 'api' doesn't block even when in vocab",
  );
});

test("simple comparison questions get Tier 2", () => {
  const noHits: Hit[] = [];
  
  // "X or Y for this?" pattern
  assert.equal(
    shouldTryTier2("Postgres or Mongo for this?", noHits),
    true,
    "database comparison question should get Tier 2",
  );
  
  // "X vs Y?" pattern
  assert.equal(
    shouldTryTier2("Redis vs Memcached?", noHits),
    true,
    "cache comparison question should get Tier 2",
  );
  
  // Simple "X or Y?" at start
  assert.equal(
    shouldTryTier2("React or Vue?", noHits),
    true,
    "framework comparison question should get Tier 2",
  );
  
  // Named entities (non-tech) should still block
  assert.equal(
    shouldTryTier2("Acme or Globex for this?", noHits),
    false,
    "company name comparison should stay silent (named entity)",
  );
});

test("vocab guard distinguishes distinctive terms from common words", () => {
  const noHits: Hit[] = [];
  
  // Simulate a realistic pack vocabulary that includes both:
  // - Common words that appear in any codebase: "use", "handle", "data", "config"
  // - Distinctive project terms: "acme", "retry_cap", "buildMerchantExport"
  const realisticVocab = new Set([
    // Common words that should NOT block Tier 2
    "use", "using", "handle", "data", "config", "value", "result", "error",
    "file", "path", "name", "type", "code", "test", "build", "run", "get", "set",
    "should", "would", "could", "make", "find", "check", "create", "update",
    // Distinctive project terms that SHOULD block Tier 2
    "acme",              // company name (lowercase in code/comments)
    "retry_cap",         // snake_case identifier
    "buildmerchantexport", // camelCase identifier (lowercased in vocab)
    "northstar",         // project name
    "settlement_guard",  // snake_case identifier
  ]);
  
  // General questions with common vocab words should still get Tier 2
  assert.equal(
    shouldTryTier2("Should we use Postgres or Mongo?", noHits, realisticVocab),
    true,
    "general question should get Tier 2 even when 'use' is in pack vocab",
  );
  
  assert.equal(
    shouldTryTier2("How should we handle errors?", noHits, realisticVocab),
    true,
    "general question should get Tier 2 even when 'handle' and 'errors' are in vocab",
  );
  
  // Questions mentioning distinctive pack terms should stay silent
  assert.equal(
    shouldTryTier2("Should we tell acme about the outage?", noHits, realisticVocab),
    false,
    "question mentioning 'acme' (distinctive term in pack) should stay silent",
  );
  
  assert.equal(
    shouldTryTier2("What's the retry_cap set to?", noHits, realisticVocab),
    false,
    "question mentioning 'retry_cap' (snake_case identifier) should stay silent",
  );
  
  assert.equal(
    shouldTryTier2("How does buildMerchantExport work?", noHits, realisticVocab),
    false,
    "question mentioning camelCase identifier should stay silent",
  );
});

test("vocab guard with real packVocabulary from NORTHSTAR pack", async () => {
  const noHits: Hit[] = [];
  
  // Import the real packVocabulary function and NORTHSTAR pack
  const { packVocabulary, buildChunks } = await import("../retrieve.ts");
  const { NORTHSTAR } = await import("../../repo/northstar.ts");
  
  const chunks = buildChunks(NORTHSTAR);
  const realVocab = packVocabulary(chunks);
  
  // General engineering questions should get Tier 2 with real pack vocab
  assert.equal(
    shouldTryTier2("Should we use Postgres or Mongo?", noHits, realVocab),
    true,
    "general database question should get Tier 2 with real pack vocab",
  );
  
  assert.equal(
    shouldTryTier2("What's the best way to handle retries?", noHits, realVocab),
    true,
    "general retry question should get Tier 2 with real pack vocab",
  );
  
  // But questions about specific pack content should stay silent
  // "northstar" is the project name and should be in vocab
  assert.ok(realVocab.has("northstar"), "northstar should be in NORTHSTAR pack vocab");
  assert.equal(
    shouldTryTier2("What does the Northstar project do?", noHits, realVocab),
    false,
    "question about 'Northstar' (project name in pack) should stay silent",
  );
});

test("output guard rejects responses with numbers", async () => {
  const { isReasoningOutputSafe } = await import("../general-reasoning.ts");
  
  // Safe outputs (no specific numbers/facts)
  assert.ok(isReasoningOutputSafe("Consider caching at the edge and invalidating on write."));
  assert.ok(isReasoningOutputSafe("You could use a monolith first and split later."));
  assert.ok(isReasoningOutputSafe("That depends on your team size and deployment complexity."));
  
  // Unsafe: specific numbers
  assert.equal(isReasoningOutputSafe("Your API should return in under 200ms."), false, "200ms should be blocked");
  assert.equal(isReasoningOutputSafe("Typically you want 99.9% uptime."), false, "99.9% should be blocked");
  assert.equal(isReasoningOutputSafe("The cache TTL should be 3600 seconds."), false, "3600 should be blocked");
  assert.equal(isReasoningOutputSafe("That will cost around $500 per month."), false, "$500 should be blocked");
  
  // Unsafe: dates
  assert.equal(isReasoningOutputSafe("This was introduced in January 2024."), false, "date should be blocked");
  assert.equal(isReasoningOutputSafe("The deadline is 12/31/2025."), false, "date format should be blocked");
  
  // Unsafe: quarters
  assert.equal(isReasoningOutputSafe("Plan for Q2 delivery."), false, "quarter should be blocked");
  
  // Unsafe: specific counts
  assert.equal(isReasoningOutputSafe("You'll need about 50 servers."), false, "server count should be blocked");
  assert.equal(isReasoningOutputSafe("Expect 10000 users initially."), false, "user count should be blocked");
});

test("output guard rejects responses with distinctive pack terms", async () => {
  const { isReasoningOutputSafe } = await import("../general-reasoning.ts");
  
  const vocab = new Set(["acme", "retry_cap", "buildmerchantexport", "northstar"]);
  
  // Safe without vocab
  assert.ok(isReasoningOutputSafe("Consider using a retry mechanism with exponential backoff."));
  
  // Unsafe: distinctive pack terms in output
  assert.equal(
    isReasoningOutputSafe("The acme service handles this automatically.", vocab),
    false,
    "distinctive term 'acme' should be blocked",
  );
  assert.equal(
    isReasoningOutputSafe("Check the retry_cap configuration.", vocab),
    false,
    "snake_case identifier should be blocked",
  );
  
  // Safe: common words even if in vocab
  const vocabWithCommon = new Set(["acme", "use", "handle", "data"]);
  assert.ok(
    isReasoningOutputSafe("Consider how you handle data flow.", vocabWithCommon),
    "common words should not be blocked even if in vocab",
  );
});

test("generateReasonedAnswer silences output with fact content", async () => {
  const { generateReasonedAnswer } = await import("../general-reasoning.ts");
  
  // Response with numbers should be silenced
  const withNumbers = await generateReasonedAnswer("Should we use caching?", 0, {
    ask: async () => ({ text: "Yes, with a 3600 second TTL and 99.9% hit rate target." }),
  });
  assert.equal(withNumbers.ok, false, "response with specific numbers should be silenced");
  
  // Response with dates should be silenced
  const withDates = await generateReasonedAnswer("Should we migrate?", 0, {
    ask: async () => ({ text: "Plan the migration for Q2 2025 with a January kickoff." }),
  });
  assert.equal(withDates.ok, false, "response with dates should be silenced");
  
  // Response with distinctive pack terms should be silenced
  const vocab = new Set(["acme", "retry_cap"]);
  const withPackTerms = await generateReasonedAnswer("Should we retry?", 0, {
    vocab,
    ask: async () => ({ text: "The acme service already handles retries via retry_cap." }),
  });
  assert.equal(withPackTerms.ok, false, "response mentioning distinctive pack terms should be silenced");
  
  // Clean response should pass
  const clean = await generateReasonedAnswer("Should we use microservices?", 0, {
    ask: async () => ({ text: "Consider starting with a monolith and extracting services as boundaries become clear. This reduces initial complexity while keeping options open." }),
  });
  assert.equal(clean.ok, true, "clean response without facts should pass");
  assert.ok(clean.ok && clean.answer.say.includes("monolith"), "clean response should contain the advice");
});

test("output guard rejects spelled-out numbers and percentages", async () => {
  const { isReasoningOutputSafe } = await import("../general-reasoning.ts");
  
  // Safe outputs
  assert.ok(isReasoningOutputSafe("Consider a few different approaches here."));
  assert.ok(isReasoningOutputSafe("There are several options to explore."));
  
  // Spelled-out percentages
  assert.equal(
    isReasoningOutputSafe("You should aim for ninety-nine percent uptime."),
    false,
    "spelled-out 'ninety-nine percent' should be blocked",
  );
  assert.equal(
    isReasoningOutputSafe("That gives you about fifty percent coverage."),
    false,
    "spelled-out 'fifty percent' should be blocked",
  );
  assert.equal(
    isReasoningOutputSafe("Expect ten percent of requests to fail."),
    false,
    "spelled-out 'ten percent' should be blocked",
  );
  assert.equal(
    isReasoningOutputSafe("Go for hundred percent test coverage."),
    false,
    "'hundred percent' should be blocked",
  );
  
  // Multipliers (twice as, double the, etc.)
  assert.equal(
    isReasoningOutputSafe("This approach is twice as fast."),
    false,
    "'twice as' should be blocked",
  );
  assert.equal(
    isReasoningOutputSafe("That will double the throughput."),
    false,
    "'double the' should be blocked",
  );
  assert.equal(
    isReasoningOutputSafe("It's half the cost of the alternative."),
    false,
    "'half the' should be blocked",
  );
  assert.equal(
    isReasoningOutputSafe("Expect triple the latency."),
    false,
    "'triple the' should be blocked",
  );
  
  // "a dozen" / "dozens of"
  assert.equal(
    isReasoningOutputSafe("You'll need a dozen microservices."),
    false,
    "'a dozen' should be blocked",
  );
  assert.equal(
    isReasoningOutputSafe("There are dozens of edge cases to handle."),
    false,
    "'dozens of' should be blocked",
  );
  
  // "X times as/more"
  assert.equal(
    isReasoningOutputSafe("This is three times faster than the old approach."),
    false,
    "'three times faster' should be blocked",
  );
  assert.equal(
    isReasoningOutputSafe("Caching makes it five times more efficient."),
    false,
    "'five times more' should be blocked",
  );
});

test("output guard rejects distinctive pack bigrams", async () => {
  const { isReasoningOutputSafe } = await import("../general-reasoning.ts");
  
  // Vocab with multi-word phrases and individual terms
  const vocab = new Set([
    "retry", "cap", "retry cap",        // bigram: "retry cap"
    "settlement", "guard",               // could form bigram
    "build", "merchant", "export",       // common words, shouldn't block alone
    "acme",                              // distinctive single term
  ]);
  
  // Safe: common programming bigrams
  assert.ok(
    isReasoningOutputSafe("Consider error handling and state management.", vocab),
    "common bigrams should not be blocked",
  );
  assert.ok(
    isReasoningOutputSafe("Use rate limiting at the API layer.", vocab),
    "'rate limiting' is a common programming bigram",
  );
  
  // Unsafe: exact bigram match in vocab
  assert.equal(
    isReasoningOutputSafe("Check the retry cap configuration.", vocab),
    false,
    "exact bigram 'retry cap' in vocab should be blocked",
  );
  
  // Unsafe: both words from vocab form distinctive pair
  assert.equal(
    isReasoningOutputSafe("The settlement guard handles this case.", vocab),
    false,
    "distinctive bigram 'settlement guard' (both in vocab) should be blocked",
  );
  
  // Safe: one word from vocab, one common word
  const vocabWithCommon = new Set(["acme", "service"]);
  assert.ok(
    isReasoningOutputSafe("Consider a service mesh for this.", vocabWithCommon),
    "'service' alone shouldn't block when paired with common word",
  );
});

test("generateReasonedAnswer silences spelled-out numbers", async () => {
  const { generateReasonedAnswer } = await import("../general-reasoning.ts");
  
  const withSpelledPercent = await generateReasonedAnswer("Should we aim for high availability?", 0, {
    ask: async () => ({ text: "Yes, target ninety-nine percent uptime with redundancy at every layer." }),
  });
  assert.equal(withSpelledPercent.ok, false, "spelled-out percentage should be silenced");
  
  const withDozen = await generateReasonedAnswer("How many services?", 0, {
    ask: async () => ({ text: "Start small. A dozen microservices is probably too many at first." }),
  });
  assert.equal(withDozen.ok, false, "'a dozen' should be silenced");
  
  const withTwice = await generateReasonedAnswer("Is caching worth it?", 0, {
    ask: async () => ({ text: "Definitely. It's twice as fast with a simple Redis layer." }),
  });
  assert.equal(withTwice.ok, false, "'twice as' should be silenced");
});

test("generateReasonedAnswer silences distinctive bigrams", async () => {
  const { generateReasonedAnswer } = await import("../general-reasoning.ts");
  
  const vocab = new Set(["retry", "cap", "retry cap"]);
  
  const withBigram = await generateReasonedAnswer("How should we handle failures?", 0, {
    vocab,
    ask: async () => ({ text: "The retry cap is the key parameter to tune for resilience." }),
  });
  assert.equal(withBigram.ok, false, "distinctive bigram should be silenced");
});
