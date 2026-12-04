import type { NegativeFeedbackCategory } from "../instrumentation/beta-telemetry.ts";

/** The kind of answer that received feedback */
export type AnswerKind = "cited" | "reasoned" | "silent";

/** A local feedback record stored per space */
export type FeedbackRecord = {
  id: string;
  spaceId: string;
  answerId: string;
  answerKind: AnswerKind;
  result: "helped" | "didnt-help";
  /** Only present when result is "didnt-help" */
  reason?: NegativeFeedbackCategory;
  timestamp: number;
};

export function newFeedbackRecord(input: {
  spaceId: string;
  answerId: string;
  answerKind: AnswerKind;
  result: "helped" | "didnt-help";
  reason?: NegativeFeedbackCategory;
}): FeedbackRecord {
  return {
    id: crypto.randomUUID(),
    spaceId: input.spaceId,
    answerId: input.answerId,
    answerKind: input.answerKind,
    result: input.result,
    reason: input.reason,
    timestamp: Date.now(),
  };
}
