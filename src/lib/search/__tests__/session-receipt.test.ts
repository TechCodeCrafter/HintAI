import assert from "node:assert/strict";
import test from "node:test";

import type { AnswerHistoryItem } from "../answer-history.ts";
import { OUTCOME_LABEL, outcomeOfAnswer, outcomeOfStage } from "../answer-outcome.ts";
import {
  buildSessionReceipt,
  formatSessionReceiptText,
  isReceiptAnswer,
  receiptTally,
} from "../session-receipt.ts";

function item(partial: Partial<AnswerHistoryItem> & Pick<AnswerHistoryItem, "query">): AnswerHistoryItem {
  return {
    id: "1",
    say: null,
    badge: null,
    citations: [],
    timestamp: Date.now(),
    ...partial,
  };
}

test("isReceiptAnswer requires say and citations", () => {
  assert.equal(
    isReceiptAnswer(
      item({
        query: "What is Pascal's law?",
        say: "Pressure is transmitted equally.",
        citations: [{ kind: "file", path: "fluids.pptx", line: 3, label: "" }],
      }),
    ),
    true,
  );
  // A model's explanation is on the receipt only with the code it is cited to.
  assert.equal(
    isReceiptAnswer(
      item({
        query: "What does retry do?",
        say: "It runs the callback again until it works.",
        badge: "explained",
        citations: [{ kind: "file", path: "src/lib/retry.ts", line: 1, endLine: 13, label: "retry" }],
      }),
    ),
    true,
  );
  assert.equal(
    isReceiptAnswer(item({ query: "What does retry do?", say: "It retries.", badge: "explained", citations: [] })),
    false,
  );
  assert.equal(isReceiptAnswer(item({ query: "Weather?", say: null })), false);
  assert.equal(
    isReceiptAnswer(item({ query: "Guess?", say: "Maybe.", badge: "generated", citations: [] })),
    false,
  );
});

test("formatSessionReceiptText separates cited answers from unsupported", () => {
  const receipt = buildSessionReceipt(
    [
      item({
        id: "a",
        query: "What owns auth?",
        say: "The auth service verifies the session cookie.",
        badge: "from-docs",
        citations: [{ kind: "file", path: "src/auth.ts", line: 47, label: "" }],
        timestamp: 1_700_000_000_000,
      }),
      item({
        id: "b",
        query: "What's the weather?",
        say: null,
        timestamp: 1_700_000_060_000,
      }),
    ],
    "Acme SE pack",
    new Date("2026-09-18T20:00:00.000Z"),
  );
  const text = formatSessionReceiptText(receipt);
  assert.match(text, /Summary: 1 answered from a cited statement, 1 silent\n/);
  assert.match(text, /Question: What owns auth\?\nOutcome: Answered from cited statement\n/);
  assert.match(text, /Answer: The auth service verifies the session cookie\./);
  assert.match(text, /src\/auth\.ts:47/);
  // A silent question has its outcome and nothing under "Answer".
  assert.match(text, /Question: What's the weather\?\nOutcome: Silent — no citable statement\n\n/);
  assert.equal(text.match(/^Answer:/gm)?.length, 1);
  assert.doesNotMatch(text, /Maybe\./);
  // Nothing was explained, so the receipt does not bring it up.
  assert.doesNotMatch(text, /[Ee]xplained/);
});

const CITED = item({
  id: "a",
  query: "What owns auth?",
  say: "The auth service verifies the session cookie.",
  badge: "from-docs",
  citations: [{ kind: "file", path: "src/auth.ts", line: 47, label: "" }],
  timestamp: 1_700_000_000_000,
});
const SILENT = item({
  id: "b",
  query: "What is this project about?",
  say: null,
  silence: "code-only",
  reason: "Every loaded file is code, and none of them states this in words I can cite.",
  timestamp: 1_700_000_060_000,
});
const EXPLAINED = item({
  id: "c",
  query: "What does retry do?",
  say: "It runs the callback again until it works.",
  badge: "explained",
  citations: [{ kind: "file", path: "src/lib/retry.ts", line: 1, endLine: 13, label: "retry" }],
  timestamp: 1_700_000_120_000,
});

test("the two outcomes are named in the words the product is judged by", () => {
  assert.equal(OUTCOME_LABEL.cited, "Answered from cited statement");
  assert.equal(OUTCOME_LABEL.silent, "Silent — no citable statement");
});

test("every question in the history ends as a cited statement or as silence", () => {
  assert.equal(outcomeOfAnswer(CITED), "cited");
  assert.equal(outcomeOfAnswer(SILENT), "silent");
  // A synthesized line that passed the word check is a cited statement too.
  assert.equal(outcomeOfAnswer({ ...CITED, badge: "synthesized" }), "cited");
  // Said with nothing cited, or kept from before cite-or-silence: not an answer.
  assert.equal(outcomeOfAnswer({ ...CITED, citations: [] }), "silent");
  assert.equal(outcomeOfAnswer({ ...CITED, badge: "generated" }), "silent");
  assert.equal(outcomeOfAnswer({ ...CITED, say: "  " }), "silent");
  // A model's explanation is cited to the code, and is never counted as a cited statement.
  assert.equal(outcomeOfAnswer(EXPLAINED), "explained");
  assert.notEqual(OUTCOME_LABEL.explained, OUTCOME_LABEL.cited);
  assert.equal(outcomeOfAnswer({ ...EXPLAINED, citations: [] }), "silent");
});

test("the stage that decided a Card maps to the same outcomes", () => {
  for (const stage of ["localCard", "generate", "synthesize", "generateAnswer", "synthesizeAnswer"]) {
    assert.equal(outcomeOfStage(stage), "cited", stage);
  }
  assert.equal(outcomeOfStage("silence"), "silent");
  assert.equal(outcomeOfStage("explain"), "explained");
  assert.equal(outcomeOfStage("explainCode"), "explained");
});

test("the receipt carries each question's outcome, counts them, and gives a silent question its reason", () => {
  const receipt = buildSessionReceipt([SILENT, CITED], "Acme SE pack", new Date("2026-09-18T20:00:00.000Z"));
  assert.deepEqual(
    receipt.entries.map((entry) => [entry.item.id, entry.kind, entry.outcome]),
    [
      ["a", "answered", "cited"],
      ["b", "unsupported", "silent"],
    ],
  );
  assert.deepEqual(receipt.outcomes, { cited: 1, explained: 0, reasoned: 0, silent: 1 });
  assert.equal(receipt.answeredCount, 1);
  assert.equal(receipt.unsupportedCount, 1);
  assert.equal(receiptTally(receipt), "1 answered from a cited statement · 1 silent");

  const text = formatSessionReceiptText(receipt);
  assert.match(
    text,
    /Question: What is this project about\?\nOutcome: Silent — no citable statement\nReason: Every loaded file is code, and none of them states this in words I can cite\.\n/,
  );
  // What each outcome means is at the foot, in the same words.
  assert.match(text, /\nAnswered from cited statement: the line was checked word by word/);
  assert.match(text, /\nSilent — no citable statement: nothing loaded states the answer/);
});

test("an explanation is listed apart from cited statements, and the receipt says its wording was not checked", () => {
  const receipt = buildSessionReceipt([CITED, SILENT, EXPLAINED], "Acme SE pack");
  assert.deepEqual(receipt.outcomes, { cited: 1, explained: 1, reasoned: 0, silent: 1 });
  assert.equal(receipt.outcomes.cited + receipt.outcomes.explained + receipt.outcomes.reasoned + receipt.outcomes.silent, receipt.entries.length);
  assert.equal(
    receiptTally(receipt),
    "1 answered from a cited statement · 1 silent · 1 explained from cited material",
  );
  const text = formatSessionReceiptText(receipt);
  assert.match(text, /Question: What does retry do\?\nOutcome: Explained by the model from cited material\n/);
  assert.match(text, /the wording is the model's and was not checked\. It is not a cited statement\./);
  // The cited statement is still the only one called that.
  assert.equal(text.match(/^Outcome: Answered from cited statement$/gm)?.length, 1);
});

test("an empty receipt says so", () => {
  const receipt = buildSessionReceipt([], "Acme SE pack");
  assert.deepEqual(receipt.outcomes, { cited: 0, explained: 0, reasoned: 0, silent: 0 });
  assert.match(formatSessionReceiptText(receipt), /No questions were recorded in this session\./);
});
