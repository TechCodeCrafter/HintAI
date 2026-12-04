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
