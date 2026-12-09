import assert from "node:assert/strict";
import { test } from "node:test";
import { CITE_SILENCE_CASES } from "../cite-silence-cases.ts";
import { formatCiteSilenceReport, runCiteSilenceEval } from "../cite-silence-runner.ts";

test("cite-or-silence eval covers a fixed question set", () => {
  assert.ok(CITE_SILENCE_CASES.length >= 20 && CITE_SILENCE_CASES.length <= 30);
  const ids = new Set(CITE_SILENCE_CASES.map((item) => item.id));
  assert.equal(ids.size, CITE_SILENCE_CASES.length);
});

test("cite-or-silence eval", async () => {
  const report = await runCiteSilenceEval();
  assert.equal(report.pass, true, `\n${formatCiteSilenceReport(report)}`);
});
