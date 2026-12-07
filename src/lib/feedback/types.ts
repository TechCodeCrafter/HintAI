import type { NegativeFeedbackCategory } from "../instrumentation/beta-telemetry.ts";

/** The kind of answer that received feedback */
export type AnswerKind = "cited" | "reasoned" | "silent";

/** The 8 reason categories for "Didn't help" feedback. */
export const NEGATIVE_REASONS: { id: NegativeFeedbackCategory; label: string }[] = [
  { id: "should-have-stayed-silent", label: "Should have stayed silent" },
  { id: "citation-incorrect", label: "Citation incorrect" },
  { id: "wrong-source", label: "Wrong source" },
  { id: "wrong-answer", label: "Wrong answer" },
  { id: "missing-context", label: "Missing context" },
  { id: "too-vague", label: "Too vague" },
  { id: "too-slow", label: "Too slow" },
  { id: "other", label: "Other" },
];

/** Map NegativeFeedbackCategory to legacy flight-recorder reason. */
export function legacyReason(category: NegativeFeedbackCategory): "wrong-answer" | "too-slow" | "wrong-source" | "missed-context" | "other" {
  if (category === "missing-context") return "missed-context";
  if (category === "wrong-answer" || category === "too-slow" || category === "wrong-source") return category;
  return "other";
}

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

/**
 * Derive AnswerKind from card properties.
 * - "silent": card didn't answer (silence is set or say is null)
 * - "cited": answer backed by exact citations (docs mode only)
 * - "reasoned": model explanation or synthesis (explained/synthesized/reasoned/generated)
 */
export function answerKindFromCard(card: {
  say: string | null;
  silence?: unknown;
  answerMode?: "docs" | "synthesized" | "explained" | "assisted" | "reasoned" | "generated";
}): AnswerKind {
  if (card.silence || card.say === null) {
    return "silent";
  }
  if (card.answerMode === "docs") {
    return "cited";
  }
  return "reasoned";
}
