import assert from "node:assert/strict";
import { test } from "node:test";
import { createMemoryFeedbackRepository, setFeedbackRepository, getFeedbackRepository } from "../../lib/feedback/repository.ts";
import { newFeedbackRecord } from "../../lib/feedback/types.ts";

// Set up memory repository for tests
const repo = createMemoryFeedbackRepository();
setFeedbackRepository(repo);

test("clicking Helped saves feedback record with spaceId, answerId, answerKind", async () => {
  // Simulate what HelpedFeedback.submitHelped does
  const spaceId = "test-space-1";
  const answerId = "test-answer-1";
  const answerKind = "cited" as const;
  
  await repo.put(newFeedbackRecord({
    spaceId,
    answerId,
    answerKind,
    result: "helped",
  }));

  const saved = await repo.getByAnswerId(answerId, spaceId);
  
  assert.ok(saved, "feedback should be saved");
  assert.equal(saved.spaceId, spaceId);
  assert.equal(saved.answerId, answerId);
  assert.equal(saved.answerKind, answerKind);
  assert.equal(saved.result, "helped");
  assert.equal(saved.reason, undefined, "helped should have no reason");
});

test("clicking Didn't help then picking a reason saves with reason", async () => {
  const spaceId = "test-space-2";
  const answerId = "test-answer-2";
  const answerKind = "reasoned" as const;
  const reason = "wrong-answer" as const;
  
  // Simulate: click "Didn't help" -> reason picker opens -> click "Wrong answer"
  await repo.put(newFeedbackRecord({
    spaceId,
    answerId,
    answerKind,
    result: "didnt-help",
    reason,
  }));

  const saved = await repo.getByAnswerId(answerId, spaceId);
  
  assert.ok(saved, "feedback should be saved");
  assert.equal(saved.spaceId, spaceId);
  assert.equal(saved.answerId, answerId);
  assert.equal(saved.answerKind, answerKind);
  assert.equal(saved.result, "didnt-help");
  assert.equal(saved.reason, "wrong-answer");
});

test("re-rating replaces old record - only one record per answerId", async () => {
  const spaceId = "test-space-3";
  const answerId = "test-answer-3";
  
  // First rating: helped
  await repo.put(newFeedbackRecord({
    spaceId,
    answerId,
    answerKind: "cited",
    result: "helped",
  }));
  
  let list = await repo.listForSpace(spaceId);
  assert.equal(list.length, 1);
  assert.equal(list[0].result, "helped");

  // Re-rate: didn't help with reason
  await repo.put(newFeedbackRecord({
    spaceId,
    answerId,
    answerKind: "cited",
    result: "didnt-help",
    reason: "citation-incorrect",
  }));

  list = await repo.listForSpace(spaceId);
  assert.equal(list.length, 1, "should have exactly one record after re-rate");
  assert.equal(list[0].result, "didnt-help");
  assert.equal(list[0].reason, "citation-incorrect");
});

test("silent answers can be rated", async () => {
  const spaceId = "test-space-4";
  const answerId = "test-answer-4";
  
  await repo.put(newFeedbackRecord({
    spaceId,
    answerId,
    answerKind: "silent",
    result: "didnt-help",
    reason: "should-have-stayed-silent",
  }));

  const saved = await repo.getByAnswerId(answerId, spaceId);
  
  assert.ok(saved);
  assert.equal(saved.answerKind, "silent");
  assert.equal(saved.reason, "should-have-stayed-silent");
});

test("all 7 reason categories are valid", async () => {
  const spaceId = "test-space-5";
  const reasons = [
    "should-have-stayed-silent",
    "citation-incorrect",
    "wrong-source",
    "wrong-answer",
    "missing-context",
    "too-vague",
    "other",
  ] as const;

  for (let i = 0; i < reasons.length; i++) {
    const reason = reasons[i];
    await repo.put(newFeedbackRecord({
      spaceId,
      answerId: `answer-${i}`,
      answerKind: "cited",
      result: "didnt-help",
      reason,
    }));

    const saved = await repo.getByAnswerId(`answer-${i}`, spaceId);
    assert.equal(saved?.reason, reason, `reason ${reason} should be stored`);
  }
});

test("feedback is stored per space - different spaces don't interfere", async () => {
  const answerId = "shared-answer-id";
  
  await repo.put(newFeedbackRecord({
    spaceId: "space-A",
    answerId,
    answerKind: "cited",
    result: "helped",
  }));
  await repo.put(newFeedbackRecord({
    spaceId: "space-B",
    answerId,
    answerKind: "cited",
    result: "didnt-help",
    reason: "wrong-answer",
  }));

  const inA = await repo.getByAnswerId(answerId, "space-A");
  const inB = await repo.getByAnswerId(answerId, "space-B");

  assert.ok(inA);
  assert.ok(inB);
  assert.equal(inA.result, "helped");
  assert.equal(inB.result, "didnt-help");
});
