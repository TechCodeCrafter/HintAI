import type { AnswerHistoryItem } from "./answer-history.ts";

/**
 * What became of a question, in the terms the product is judged by.
 *
 * The loop is: a question is heard, and the Card shows a line from the loaded
 * files with its citation, or stays silent. So every question ends one of two
 * ways, and the receipt and the search details say which.
 *
 * - `cited`: the Card said a line that was checked word by word against the
 *   statement it cites.
 * - `silent`: the Card said nothing, because nothing loaded states the answer
 *   in words that can be cited.
 *
 * `explained` is the one thing that is neither. A question typed outside a
 * meeting that asks what a named piece of code does can get a model's
 * explanation of that code. It is cited to the code and its wording is not
 * checked, so it is never counted as a cited statement.
 *
 * `reasoned` is Tier 2 general reasoning, which has no citations at all and
 * is never counted as a cited answer. It never feeds Claim Audit.
 */
export type AnswerOutcome = "cited" | "explained" | "reasoned" | "silent";

export const OUTCOME_LABEL: Record<AnswerOutcome, string> = {
  cited: "Answered from cited statement",
  silent: "Silent — no citable statement",
  explained: "Explained by the model from cited material",
  reasoned: "General reasoning (not from your files)",
};

/**
 * True when something was said and a citation backs it. An old answer from
 * before cite-or-silence, said with nothing cited, is not one. Reasoned
 * (Tier 2) answers are never cited, so they always return false here.
 */
export function saidWithCitation(item: Pick<AnswerHistoryItem, "say" | "badge" | "citations">): boolean {
  if (!item.say?.trim()) return false;
  if (item.badge === "generated") return false;
  if (item.badge === "reasoned") return false;
  return item.citations.length > 0;
}

/** The outcome of a question kept in the answer history. */
export function outcomeOfAnswer(item: Pick<AnswerHistoryItem, "say" | "badge" | "citations">): AnswerOutcome {
  if (item.badge === "reasoned") return "reasoned";
  if (!saidWithCitation(item)) return "silent";
  if (item.badge === "explained" || item.badge === "assisted") return "explained";
  return "cited";
}

/** The outcome for the stage that decided a Card, as the search details name stages. */
export function outcomeOfStage(stage: string): AnswerOutcome {
  if (stage === "silence") return "silent";
  if (stage === "reasoned" || stage === "tier2") return "reasoned";
  if (stage === "explain" || stage === "explainCode" || stage === "assist") return "explained";
  return "cited";
}
