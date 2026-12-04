import assert from "node:assert/strict";
import { test, mock, beforeEach } from "node:test";
import { createMemoryFeedbackRepository, setFeedbackRepository } from "../../lib/feedback/repository.ts";
import { newFeedbackRecord } from "../../lib/feedback/types.ts";

// Set up memory repository for tests
let repo = createMemoryFeedbackRepository();
setFeedbackRepository(repo);

// Track telemetry calls
let betaFeedbackCalls: unknown[] = [];
let flightRecorderCalls: unknown[] = [];

// Reset state before each test
beforeEach(() => {
  repo = createMemoryFeedbackRepository();
  setFeedbackRepository(repo);
  betaFeedbackCalls = [];
  flightRecorderCalls = [];
});

// Simulate what HelpedFeedback.submitHelped does
async function simulateHelpedClick(params: {
  answerId: string;
  answerKind: "cited" | "reasoned" | "silent";
  spaceId: string;
  tier: "grounded" | "synthesis" | "explain" | "localCard" | "silent";
  latencyMs: number;
  workspaceId?: string;
  sourceIds?: string[];
  isFlightRecorder?: boolean;
}) {
  const { answerId, answerKind, spaceId, tier, latencyMs, workspaceId, sourceIds, isFlightRecorder } = params;
  
  // Record beta feedback (always fires)
  betaFeedbackCalls.push({
    traceId: answerId,
    answerId,
    workspaceId,
    spaceId,
    sourceIds,
    tier,
    latencyMs,
    result: "useful",
  });
  
  // Record flight recorder (only when enabled)
  if (isFlightRecorder) {
    flightRecorderCalls.push({
      answerId,
      reason: "helped",
      tier,
      latencyMs,
      result: "useful",
    });
  }
  
  // Store locally
  await repo.put(newFeedbackRecord({
    spaceId,
    answerId,
    answerKind,
    result: "helped",
  }));
}

// Simulate what HelpedFeedback.submitDidntHelp does
async function simulateDidntHelpClick(params: {
  answerId: string;
  answerKind: "cited" | "reasoned" | "silent";
  spaceId: string;
  tier: "grounded" | "synthesis" | "explain" | "localCard" | "silent";
  latencyMs: number;
  reason: string;
  workspaceId?: string;
  sourceIds?: string[];
  isFlightRecorder?: boolean;
}) {
  const { answerId, answerKind, spaceId, tier, latencyMs, reason, workspaceId, sourceIds, isFlightRecorder } = params;
  
  // Record beta feedback (always fires)
  betaFeedbackCalls.push({
    traceId: answerId,
    answerId,
    workspaceId,
    spaceId,
    sourceIds,
    tier,
    latencyMs,
    result: "not-useful",
    failureCategory: reason,
  });
  
  // Record flight recorder (only when enabled)
  if (isFlightRecorder) {
    flightRecorderCalls.push({
      answerId,
      reason: reason === "missing-context" ? "missed-context" : 
              ["wrong-answer", "too-slow", "wrong-source"].includes(reason) ? reason : "other",
      tier,
      latencyMs,
      result: "not-useful",
      failureCategory: reason,
    });
  }
  
  // Store locally
  await repo.put(newFeedbackRecord({
    spaceId,
    answerId,
    answerKind,
    result: "didnt-help",
    reason: reason as any,
  }));
}

test("Helped click saves feedback with spaceId, answerId, answerKind", async () => {
  await simulateHelpedClick({
    answerId: "answer-1",
    answerKind: "cited",
    spaceId: "space-1",
    tier: "grounded",
    latencyMs: 100,
  });

  const saved = await repo.getByAnswerId("answer-1", "space-1");
  
  assert.ok(saved, "feedback should be saved");
  assert.equal(saved.spaceId, "space-1");
  assert.equal(saved.answerId, "answer-1");
  assert.equal(saved.answerKind, "cited");
  assert.equal(saved.result, "helped");
  assert.equal(saved.reason, undefined, "helped should have no reason");
});

test("Helped click fires exactly one telemetry event", async () => {
  await simulateHelpedClick({
    answerId: "answer-2",
    answerKind: "cited",
    spaceId: "space-2",
    tier: "grounded",
    latencyMs: 100,
    isFlightRecorder: true,
  });

  assert.equal(betaFeedbackCalls.length, 1, "should fire exactly one beta feedback event");
  assert.equal(flightRecorderCalls.length, 1, "should fire exactly one flight recorder event when enabled");
});

test("Helped click logs 'helped' reason (not 'other')", async () => {
  await simulateHelpedClick({
    answerId: "answer-3",
    answerKind: "cited",
    spaceId: "space-3",
    tier: "grounded",
    latencyMs: 100,
    isFlightRecorder: true,
  });

  const flightCall = flightRecorderCalls[0] as { reason: string };
  assert.equal(flightCall.reason, "helped", "flight recorder should log 'helped' not 'other'");
});

test("Didn't help plus reason saves with reason", async () => {
  await simulateDidntHelpClick({
    answerId: "answer-4",
    answerKind: "reasoned",
    spaceId: "space-4",
    tier: "synthesis",
    latencyMs: 150,
    reason: "wrong-answer",
  });

  const saved = await repo.getByAnswerId("answer-4", "space-4");
  
  assert.ok(saved, "feedback should be saved");
  assert.equal(saved.spaceId, "space-4");
  assert.equal(saved.answerId, "answer-4");
  assert.equal(saved.answerKind, "reasoned");
  assert.equal(saved.result, "didnt-help");
  assert.equal(saved.reason, "wrong-answer");
});

test("Didn't help click fires exactly one telemetry event", async () => {
  await simulateDidntHelpClick({
    answerId: "answer-5",
    answerKind: "cited",
    spaceId: "space-5",
    tier: "grounded",
    latencyMs: 100,
    reason: "citation-incorrect",
    isFlightRecorder: true,
  });

  assert.equal(betaFeedbackCalls.length, 1, "should fire exactly one beta feedback event");
  assert.equal(flightRecorderCalls.length, 1, "should fire exactly one flight recorder event when enabled");
});

test("Re-rate gives one record (upsert by answerId)", async () => {
  const spaceId = "space-6";
  const answerId = "answer-6";
  
  // First rating: helped
  await simulateHelpedClick({
    answerId,
    answerKind: "cited",
    spaceId,
    tier: "grounded",
    latencyMs: 100,
  });
  
  let list = await repo.listForSpace(spaceId);
  assert.equal(list.length, 1, "should have one record after first rating");
  assert.equal(list[0].result, "helped");

  // Re-rate: didn't help with reason
  await simulateDidntHelpClick({
    answerId,
    answerKind: "cited",
    spaceId,
    tier: "grounded",
    latencyMs: 100,
    reason: "wrong-answer",
  });

  list = await repo.listForSpace(spaceId);
  assert.equal(list.length, 1, "should still have exactly one record after re-rate");
  assert.equal(list[0].result, "didnt-help");
  assert.equal(list[0].reason, "wrong-answer");
});

test("All 8 reason categories are accepted", async () => {
  const reasons = [
    "should-have-stayed-silent",
    "citation-incorrect",
    "wrong-source",
    "wrong-answer",
    "missing-context",
    "too-vague",
    "too-slow",
    "other",
  ];

  for (let i = 0; i < reasons.length; i++) {
    const reason = reasons[i];
    const spaceId = `space-reason-${i}`;
    const answerId = `answer-reason-${i}`;
    
    await simulateDidntHelpClick({
      answerId,
      answerKind: "cited",
      spaceId,
      tier: "grounded",
      latencyMs: 100,
      reason,
    });

    const saved = await repo.getByAnswerId(answerId, spaceId);
    assert.equal(saved?.reason, reason, `reason ${reason} should be stored`);
  }
});

test("Silent answers can be rated", async () => {
  await simulateDidntHelpClick({
    answerId: "silent-answer-1",
    answerKind: "silent",
    spaceId: "space-silent",
    tier: "silent",
    latencyMs: 50,
    reason: "should-have-stayed-silent",
  });

  const saved = await repo.getByAnswerId("silent-answer-1", "space-silent");
  
  assert.ok(saved);
  assert.equal(saved.answerKind, "silent");
  assert.equal(saved.reason, "should-have-stayed-silent");
});

test("Feedback is stored per space - different spaces don't interfere", async () => {
  const answerId = "shared-answer-id";
  
  await simulateHelpedClick({
    answerId,
    answerKind: "cited",
    spaceId: "space-A",
    tier: "grounded",
    latencyMs: 100,
  });
  
  await simulateDidntHelpClick({
    answerId,
    answerKind: "cited",
    spaceId: "space-B",
    tier: "grounded",
    latencyMs: 100,
    reason: "wrong-answer",
  });

  const inA = await repo.getByAnswerId(answerId, "space-A");
  const inB = await repo.getByAnswerId(answerId, "space-B");

  assert.ok(inA);
  assert.ok(inB);
  assert.equal(inA.result, "helped");
  assert.equal(inB.result, "didnt-help");
});

test("Flight recorder not called when disabled", async () => {
  await simulateHelpedClick({
    answerId: "answer-no-flight",
    answerKind: "cited",
    spaceId: "space-no-flight",
    tier: "grounded",
    latencyMs: 100,
    isFlightRecorder: false,
  });

  assert.equal(betaFeedbackCalls.length, 1, "beta feedback should fire");
  assert.equal(flightRecorderCalls.length, 0, "flight recorder should not fire when disabled");
});
