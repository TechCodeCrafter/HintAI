import type { AnswerHistoryItem } from "./answer-history.ts";
import { OUTCOME_LABEL, outcomeOfAnswer, saidWithCitation, type AnswerOutcome } from "./answer-outcome.ts";
import { citationChipText } from "./cite.ts";

/** One question, and how it ended: `outcome` is what the receipt says about it. */
export type SessionReceiptEntry =
  | { kind: "answered"; outcome: "cited" | "explained"; item: AnswerHistoryItem }
  | { kind: "reasoned"; outcome: "reasoned"; item: AnswerHistoryItem }
  | { kind: "unsupported"; outcome: "silent"; item: AnswerHistoryItem };

export type SessionReceipt = {
  spaceName: string;
  generatedAt: string;
  entries: SessionReceiptEntry[];
  /** Questions that got something said: cited statements and explanations together. */
  answeredCount: number;
  unsupportedCount: number;
  /** How many questions ended each way. They add up to `entries.length`. */
  outcomes: Record<AnswerOutcome, number>;
};

/** A receipt line may only claim an answer when citations back it (cite-or-silence). */
export function isReceiptAnswer(item: AnswerHistoryItem): boolean {
  return saidWithCitation(item);
}

export function buildSessionReceipt(
  items: AnswerHistoryItem[],
  spaceName: string,
  at = new Date(),
): SessionReceipt {
  const chronological = [...items].sort((a, b) => a.timestamp - b.timestamp);
  const entries: SessionReceiptEntry[] = chronological.map((item) => {
    const outcome = outcomeOfAnswer(item);
    if (outcome === "silent") return { kind: "unsupported", outcome, item };
    if (outcome === "reasoned") return { kind: "reasoned", outcome, item };
    return { kind: "answered", outcome, item };
  });
  const outcomes: Record<AnswerOutcome, number> = { cited: 0, explained: 0, reasoned: 0, silent: 0 };
  for (const entry of entries) outcomes[entry.outcome] += 1;
  return {
    spaceName,
    generatedAt: at.toISOString(),
    entries,
    answeredCount: outcomes.cited + outcomes.explained,
    unsupportedCount: outcomes.silent,
    outcomes,
  };
}

/** "2 answered from a cited statement · 1 silent", and how many were explained/reasoned when any were. */
export function receiptTally(receipt: SessionReceipt, separator = " · "): string {
  const { cited, explained, reasoned, silent } = receipt.outcomes;
  return [
    `${cited} answered from a cited statement`,
    `${silent} silent`,
    ...(explained > 0 ? [`${explained} explained from cited material`] : []),
    ...(reasoned > 0 ? [`${reasoned} general reasoning`] : []),
  ].join(separator);
}

function formatTime(timestamp: number): string {
  return new Date(timestamp).toLocaleTimeString(undefined, {
    hour: "numeric",
    minute: "2-digit",
  });
}

function formatCitations(item: AnswerHistoryItem): string[] {
  return item.citations.map((cite) => citationChipText(cite));
}

/**
 * Plain-text session receipt — safe to paste into email or Slack.
 * Each question carries its outcome. A silent one is listed with its reason
 * and no answer.
 */
export function formatSessionReceiptText(receipt: SessionReceipt): string {
  const lines: string[] = [
    "MeetHint — Session receipt",
    `Knowledge Space: ${receipt.spaceName}`,
    `Generated: ${new Date(receipt.generatedAt).toLocaleString()}`,
    "",
    `Summary: ${receiptTally(receipt, ", ")}`,
    "",
  ];

  if (receipt.entries.length === 0) {
    lines.push("No questions were recorded in this session.");
    return lines.join("\n");
  }

  let index = 0;
  for (const entry of receipt.entries) {
    index += 1;
    const { item } = entry;
    lines.push(`--- ${index}. ${formatTime(item.timestamp)} ---`);
    lines.push(`Question: ${item.query}`);
    lines.push(`Outcome: ${OUTCOME_LABEL[entry.outcome]}`);
    if (entry.kind === "answered") {
      lines.push(`Answer: ${item.say}`);
      const cites = formatCitations(item);
      if (cites.length > 0) {
        lines.push("Evidence:");
        for (const cite of cites) lines.push(`  • ${cite}`);
      }
    } else if (item.reason?.trim()) {
      lines.push(`Reason: ${item.reason.trim()}`);
    }
    lines.push("");
  }

  lines.push(
    "—",
    `${OUTCOME_LABEL.cited}: the line was checked word by word against the cited source in your Knowledge Space.`,
    `${OUTCOME_LABEL.silent}: nothing loaded states the answer in words that can be cited, so nothing was said.`,
  );
  if (receipt.outcomes.explained > 0) {
    lines.push(
      `${OUTCOME_LABEL.explained}: the wording is the model's and was not checked. It is not a cited statement.`,
    );
  }
  if (receipt.outcomes.reasoned > 0) {
    lines.push(
      `${OUTCOME_LABEL.reasoned}: general reasoning without file evidence. Not from your files.`,
    );
  }
  return lines.join("\n");
}
