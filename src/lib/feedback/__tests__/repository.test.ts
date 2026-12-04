import assert from "node:assert/strict";
import { test } from "node:test";
import { createMemoryFeedbackRepository, setFeedbackRepository } from "../repository.ts";
import { newFeedbackRecord, answerKindFromCard } from "../types.ts";

test("FeedbackRepository stores and retrieves feedback by id", async () => {
  const repo = createMemoryFeedbackRepository();
  const record = newFeedbackRecord({
    spaceId: "space-1",
    answerId: "answer-1",
    answerKind: "cited",
    result: "helped",
  });

  await repo.put(record);
  const retrieved = await repo.get(record.id);

  assert.ok(retrieved);
  assert.equal(retrieved.id, record.id);
  assert.equal(retrieved.spaceId, "space-1");
  assert.equal(retrieved.answerId, "answer-1");
  assert.equal(retrieved.answerKind, "cited");
  assert.equal(retrieved.result, "helped");
});

test("FeedbackRepository retrieves feedback by answerId within space", async () => {
  const repo = createMemoryFeedbackRepository();
  const record = newFeedbackRecord({
    spaceId: "space-1",
    answerId: "answer-123",
    answerKind: "reasoned",
    result: "didnt-help",
    reason: "wrong-answer",
  });

  await repo.put(record);
  const retrieved = await repo.getByAnswerId("answer-123", "space-1");

  assert.ok(retrieved);
  assert.equal(retrieved.answerId, "answer-123");
  assert.equal(retrieved.answerKind, "reasoned");
  assert.equal(retrieved.result, "didnt-help");
  assert.equal(retrieved.reason, "wrong-answer");
});

test("FeedbackRepository lists feedback for space", async () => {
  const repo = createMemoryFeedbackRepository();
  
  await repo.put(newFeedbackRecord({
    spaceId: "space-1",
    answerId: "answer-1",
    answerKind: "cited",
    result: "helped",
  }));
  await repo.put(newFeedbackRecord({
    spaceId: "space-1",
    answerId: "answer-2",
    answerKind: "silent",
    result: "didnt-help",
    reason: "should-have-stayed-silent",
  }));
  await repo.put(newFeedbackRecord({
    spaceId: "space-2",
    answerId: "answer-3",
    answerKind: "cited",
    result: "helped",
  }));

  const space1 = await repo.listForSpace("space-1");
  const space2 = await repo.listForSpace("space-2");

  assert.equal(space1.length, 2);
  assert.equal(space2.length, 1);
});

test("FeedbackRepository deletes feedback", async () => {
  const repo = createMemoryFeedbackRepository();
  const record = newFeedbackRecord({
    spaceId: "space-1",
    answerId: "answer-1",
    answerKind: "cited",
    result: "helped",
  });

  await repo.put(record);
  assert.ok(await repo.get(record.id));

  await repo.delete(record.id);
  assert.equal(await repo.get(record.id), null);
});

test("FeedbackRecord includes answerKind for cited/reasoned/silent", async () => {
  const repo = createMemoryFeedbackRepository();

  const cited = newFeedbackRecord({
    spaceId: "space-1",
    answerId: "a1",
    answerKind: "cited",
    result: "helped",
  });
  const reasoned = newFeedbackRecord({
    spaceId: "space-1",
    answerId: "a2",
    answerKind: "reasoned",
    result: "helped",
  });
  const silent = newFeedbackRecord({
    spaceId: "space-1",
    answerId: "a3",
    answerKind: "silent",
    result: "didnt-help",
    reason: "wrong-answer",
  });

  await repo.put(cited);
  await repo.put(reasoned);
  await repo.put(silent);

  const list = await repo.listForSpace("space-1");
  const kinds = list.map((r) => r.answerKind).sort();
  
  assert.deepEqual(kinds, ["cited", "reasoned", "silent"]);
});

test("FeedbackRecord stores reason when didnt-help", async () => {
  const repo = createMemoryFeedbackRepository();
  
  const withReason = newFeedbackRecord({
    spaceId: "space-1",
    answerId: "a1",
    answerKind: "cited",
    result: "didnt-help",
    reason: "citation-incorrect",
  });
  const withoutReason = newFeedbackRecord({
    spaceId: "space-1",
    answerId: "a2",
    answerKind: "cited",
    result: "helped",
  });

  await repo.put(withReason);
  await repo.put(withoutReason);

  const r1 = await repo.getByAnswerId("a1", "space-1");
  const r2 = await repo.getByAnswerId("a2", "space-1");

  assert.equal(r1?.reason, "citation-incorrect");
  assert.equal(r2?.reason, undefined);
});

test("FeedbackRepository upserts by answerId - re-rate replaces old record", async () => {
  const repo = createMemoryFeedbackRepository();
  
  // First rating
  await repo.put(newFeedbackRecord({
    spaceId: "space-1",
    answerId: "answer-123",
    answerKind: "cited",
    result: "helped",
  }));
  
  let list = await repo.listForSpace("space-1");
  assert.equal(list.length, 1);
  assert.equal(list[0].result, "helped");

  // Re-rate the same answer - should replace, not duplicate
  await repo.put(newFeedbackRecord({
    spaceId: "space-1",
    answerId: "answer-123",
    answerKind: "cited",
    result: "didnt-help",
    reason: "wrong-answer",
  }));

  list = await repo.listForSpace("space-1");
  assert.equal(list.length, 1, "should have only one record after re-rate");
  assert.equal(list[0].result, "didnt-help");
  assert.equal(list[0].reason, "wrong-answer");
});

test("FeedbackRepository upsert is scoped to space", async () => {
  const repo = createMemoryFeedbackRepository();
  
  // Same answerId in different spaces - both should exist
  await repo.put(newFeedbackRecord({
    spaceId: "space-1",
    answerId: "answer-123",
    answerKind: "cited",
    result: "helped",
  }));
  await repo.put(newFeedbackRecord({
    spaceId: "space-2",
    answerId: "answer-123",
    answerKind: "cited",
    result: "didnt-help",
    reason: "wrong-answer",
  }));

  const space1 = await repo.listForSpace("space-1");
  const space2 = await repo.listForSpace("space-2");

  assert.equal(space1.length, 1);
  assert.equal(space2.length, 1);
  assert.equal(space1[0].result, "helped");
  assert.equal(space2[0].result, "didnt-help");
});

test("getByAnswerId returns null for wrong space", async () => {
  const repo = createMemoryFeedbackRepository();
  
  await repo.put(newFeedbackRecord({
    spaceId: "space-1",
    answerId: "answer-123",
    answerKind: "cited",
    result: "helped",
  }));

  const found = await repo.getByAnswerId("answer-123", "space-1");
  const notFound = await repo.getByAnswerId("answer-123", "space-2");

  assert.ok(found);
  assert.equal(notFound, null);
});

// answerKindFromCard tests

test("answerKindFromCard returns 'silent' when card has silence", () => {
  assert.equal(
    answerKindFromCard({ say: "text", silence: "no-match", answerMode: "docs" }),
    "silent"
  );
});

test("answerKindFromCard returns 'silent' when card.say is null", () => {
  assert.equal(
    answerKindFromCard({ say: null, answerMode: "docs" }),
    "silent"
  );
});

test("answerKindFromCard returns 'cited' for docs mode (exact citations)", () => {
  assert.equal(
    answerKindFromCard({ say: "answer text", answerMode: "docs" }),
    "cited"
  );
});

test("answerKindFromCard returns 'reasoned' for explained mode", () => {
  assert.equal(
    answerKindFromCard({ say: "answer text", answerMode: "explained" }),
    "reasoned"
  );
});

test("answerKindFromCard returns 'reasoned' for synthesized mode", () => {
  assert.equal(
    answerKindFromCard({ say: "answer text", answerMode: "synthesized" }),
    "reasoned"
  );
});

test("answerKindFromCard returns 'reasoned' for generated mode", () => {
  assert.equal(
    answerKindFromCard({ say: "answer text", answerMode: "generated" }),
    "reasoned"
  );
});

test("answerKindFromCard returns 'reasoned' when answerMode is undefined (uncited)", () => {
  assert.equal(
    answerKindFromCard({ say: "answer text" }),
    "reasoned"
  );
});
