import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

import {
  ASK_PAGE_LINE,
  CARD_EMPTY_LINE,
  LOOP_LINE,
  NO_SPACES_LINE,
  QUESTION_PLACEHOLDER,
  RECEIPT_EMPTY_LINE,
  SECOND_SCREEN_LINE,
} from "../product-loop.ts";
import { NORTHSTAR } from "../repo/northstar.ts";
import type { RepoPack } from "../repo/types.ts";
import { OUTCOME_LABEL } from "../search/answer-outcome.ts";
import { questionChips } from "../search/local-card.ts";

/**
 * The product is one loop: a question is heard, and a second screen shows a
 * cited line or stays silent. These tests hold the docs and the empty states
 * to saying that, and hold the copy to not promising a repo chat tool.
 */
const root = join(dirname(fileURLToPath(import.meta.url)), "../../..");
const read = (rel: string) => readFileSync(join(root, rel), "utf8");

/** Every line shown where a screen is empty and waiting. */
const EMPTY_STATE_LINES = {
  LOOP_LINE,
  CARD_EMPTY_LINE,
  SECOND_SCREEN_LINE,
  ASK_PAGE_LINE,
  NO_SPACES_LINE,
  RECEIPT_EMPTY_LINE,
  QUESTION_PLACEHOLDER,
};

test("README and PRODUCT.md restate the loop: hear, then cite or silence, on a second screen", () => {
  const readme = read("README.md");
  assert.match(readme, /Hear → cite or silence, on a second screen/);
  assert.match(readme, /\*\*Hear\*\* the other person ask a question on a live call/);
  assert.match(readme, /\*\*Cite or stay silent\*\* on a second screen/);
  assert.match(readme, /Not a repo chat tool/);
  // Both outcomes, in the words the receipt and the search details use.
  assert.ok(readme.includes(OUTCOME_LABEL.cited));
  assert.ok(readme.includes(OUTCOME_LABEL.silent));
  // Silence is said to be the loop working, and the code-only case is spelled out.
  assert.match(readme, /Silence is a designed output/);
  assert.match(readme, /it does not explain code and it does not summarize a repository/);

  const product = read("PRODUCT.md");
  assert.match(product, /Not a repo chat tool/);
  assert.match(product, /hear → cite or silence, on a second screen/);
  assert.match(product, /Never promise to explain code or to summarize a repo or project/);
  assert.ok(product.includes(OUTCOME_LABEL.cited));
  assert.ok(product.includes(OUTCOME_LABEL.silent));
});

test("the loop line says all of it: a question heard, a cited line, a second screen, or silence", () => {
  assert.match(LOOP_LINE, /hears a question/);
  assert.match(LOOP_LINE, /cited line from your files/);
  assert.match(LOOP_LINE, /second screen/);
  assert.match(LOOP_LINE, /stays silent/);

  // Each empty state says the part of the loop that belongs to it.
  assert.match(CARD_EMPTY_LINE, /the file and line it came from/);
  assert.match(CARD_EMPTY_LINE, /stays silent and says why/);
  assert.match(SECOND_SCREEN_LINE, /second screen/);
  for (const line of [ASK_PAGE_LINE, NO_SPACES_LINE]) {
    assert.match(line, /cited line/);
    assert.match(line, /second screen/);
    assert.match(line, /stays silent/);
  }
  assert.match(RECEIPT_EMPTY_LINE, /answered from a cited statement, or silent/);
});

test("each empty state is on the screen it was written for", () => {
  const uses: Array<[file: string, names: string[]]> = [
    ["src/components/cockpit.tsx", ["{LOOP_LINE}", "CARD_EMPTY_LINE", "SECOND_SCREEN_LINE", "QUESTION_PLACEHOLDER"]],
    ["src/components/ask-panel.tsx", ["{ASK_PAGE_LINE}"]],
    ["src/components/context-home.tsx", ["{NO_SPACES_LINE}"]],
    ["src/components/session-receipt-panel.tsx", ["{RECEIPT_EMPTY_LINE}"]],
  ];
  for (const [file, names] of uses) {
    const text = read(file);
    for (const name of names) assert.ok(text.includes(name), `${file} does not show ${name}`);
  }
});

test("no empty state and no outcome label promises to explain code or summarize a repo", () => {
  for (const [name, line] of Object.entries({ ...EMPTY_STATE_LINES, ...OUTCOME_LABEL })) {
    if (name === "explained") continue; // Says what an explanation was, on a Card that is one.
    assert.doesNotMatch(line, /explain|summar|chat\b|understand/i, name);
  }
});

test("no suggested question asks for code to be explained", () => {
  // Material a person loads gets no canned questions at all.
  const loaded: RepoPack = {
    id: "loaded",
    name: "event-console",
    description: "",
    commits: [],
    files: [
      { path: "src/api/routes.ts", language: "ts", content: "export const routes = [];\n" },
      { path: "src/lib/retry.ts", language: "ts", content: "export function retry() {}\n" },
      { path: "README.md", language: "markdown", content: "# Event console\n" },
    ],
  };
  assert.deepEqual(questionChips(loaded), []);
  assert.deepEqual(questionChips({ ...loaded, files: [] }), []);

  // The demo's are questions from a meeting, and each gets a cited line (see evidence.test.ts).
  const demo = questionChips(NORTHSTAR);
  assert.ok(demo.length > 0);
  for (const chip of demo) {
    assert.doesNotMatch(chip, /^what does .+ do\?$/i, chip);
    assert.doesNotMatch(chip, /explain|summar|overview|tell me about/i, chip);
  }
});

test("screens do not carry the phrases a repo chat tool would", () => {
  const phrases = [
    "understand your context",
    "What does this API do?",
    "Ask a question about this pack",
    "chat with your",
    "Chat with your",
    "Ask anything",
    "explain your code",
    "Explain your code",
    "summarize your",
    "Summarize your",
    "summarise your",
  ];
  const files = ["src/components", "src/routes"].flatMap((dir) =>
    readdirSync(join(root, dir))
      .filter((name) => name.endsWith(".tsx"))
      .map((name) => `${dir}/${name}`),
  );
  assert.ok(files.length > 20);
  for (const file of files) {
    const text = read(file);
    for (const phrase of phrases) assert.equal(text.includes(phrase), false, `${file} says "${phrase}"`);
  }
});
