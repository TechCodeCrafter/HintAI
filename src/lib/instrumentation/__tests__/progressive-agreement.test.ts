import assert from "node:assert/strict";
import { test } from "node:test";

import { classifyProgressiveAgreement, summarizeProgressiveAgreement } from "../progressive-agreement.ts";

test("classifyProgressiveAgreement marks identical answers consistent", () => {
  const say = "Attempts are capped at three because a fourth attempt duplicates the settlement file.";
  assert.equal(classifyProgressiveAgreement(say, say, "grounded"), "consistent");
});

test("an explanation of code is not compared with the composer's line: they are different answers by design", () => {
  assert.equal(
    classifyProgressiveAgreement(
      "The retry button: sends the failed event again, then reloads.",
      "retry runs the callback until it succeeds or the attempts run out.",
      "explain",
    ),
    "n/a",
  );
});

test("classifyProgressiveAgreement marks unrelated answers conflicting", () => {
  assert.equal(
    classifyProgressiveAgreement("Retries stop at three attempts.", "The weather in Tokyo is rainy.", "synthesis"),
    "conflicting",
  );
});

test("classifyProgressiveAgreement marks overlapping answers partial", () => {
  assert.equal(
    classifyProgressiveAgreement(
      "Checkout requires COMBO_TOKEN_A for every request.",
      "Every checkout request requires COMBO_TOKEN_A and expires after idle time.",
      "grounded",
    ),
    "partial",
  );
});

test("summarizeProgressiveAgreement computes safe threshold", () => {
  const summary = summarizeProgressiveAgreement([
    { tier: "grounded", progressive: { shadowLocalCardSupported: true, progressiveAgreement: "consistent" } },
    { tier: "grounded", progressive: { shadowLocalCardSupported: true, progressiveAgreement: "consistent" } },
    { tier: "grounded", progressive: { shadowLocalCardSupported: true, progressiveAgreement: "partial" } },
    { tier: "synthesis", progressive: { shadowLocalCardSupported: true, progressiveAgreement: "consistent" } },
  ]);
  assert.equal(summary.comparable, 4);
  assert.equal(summary.conflicting, 0);
  assert.equal(summary.agreementRate, 0.875);
  assert.equal(summary.safeForProgressive, true);
});
