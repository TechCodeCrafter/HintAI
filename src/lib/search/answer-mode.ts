/**
 * How a spoken Card came to say what it says.
 *
 * - `docs`, `synthesized`: a line from the loaded files, checked word by word
 *   against the lines it cites.
 * - `explained`: a model's explanation of a function read from the loaded
 *   files, cited to that function. Its wording is the model's and is not
 *   checked word by word. Only the explanation path produces it.
 * - `assisted`: Cursor-style explanation grounded in cited passages from the
 *   loaded files. Wording is the model's; not checked word for word. Live's
 *   default when a model can answer.
 * - `reasoned`: Tier 2 general reasoning for questions where retrieval found
 *   no strong evidence. No citation required. Never counted as a cited answer,
 *   never feeds Claim Audit. Only for typed questions outside live meetings.
 * - `generated`: legacy history only.
 */
export type AnswerMode = "docs" | "synthesized" | "explained" | "assisted" | "reasoned" | "generated";

/** Shown wherever an explained answer is, so nobody reads it as a quoted line. */
export const EXPLAINED_NOTE = "Written by the model from the cited code. Not checked word for word.";

/** Shown wherever an assisted (Cursor-style) answer is. */
export const ASSISTED_NOTE =
  "Written by the model from the cited passages. Not a verbatim quote from one line.";

/** Shown wherever a reasoned (Tier 2) answer is. */
export const REASONED_NOTE = "General reasoning — not from your files. No citation provided.";

/** True for a model's explanation of cited code, as opposed to a line checked against it. */
export function isExplainedAnswer(mode?: AnswerMode): boolean {
  return mode === "explained";
}

/** True for Cursor-style grounded explanations from documents. */
export function isAssistedAnswer(mode?: AnswerMode): boolean {
  return mode === "assisted";
}

/** True for Tier 2 general reasoning, which is never cited and never feeds Claim Audit. */
export function isReasonedAnswer(mode?: AnswerMode): boolean {
  return mode === "reasoned";
}

/** Legacy history only — live Search never produces generated or uncited cards. */
export function isGeneratedAnswer(mode?: AnswerMode, usedEvidence?: boolean): boolean {
  return mode === "generated" || (mode === "synthesized" && usedEvidence === false);
}

export function modeLabel(mode?: AnswerMode, usedEvidence?: boolean): string {
  if (isGeneratedAnswer(mode, usedEvidence)) return "Not from your files";
  if (isExplainedAnswer(mode)) return "Explained from your code";
  if (isAssistedAnswer(mode)) return "Answered from your files";
  if (isReasonedAnswer(mode)) return "General reasoning";
  return "From your files";
}

export function receiptKicker(mode?: AnswerMode, usedEvidence?: boolean): string {
  return modeLabel(mode, usedEvidence);
}

/** Resolve the evidence flag the badge and footer both use. */
export function cardUsedEvidence(card: { usedEvidence?: boolean; citations: { length: number } }): boolean {
  if (card.usedEvidence === true) return true;
  if (card.usedEvidence === false) return false;
  return card.citations.length > 0;
}
