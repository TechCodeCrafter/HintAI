import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { e2eSignIn, USER_A } from "./fixtures/auth";
import {
  fillCreateContextIdentity,
  installE2eMocks,
  openCockpit,
  typeQuestion,
  waitForIndexing,
} from "./fixtures/helpers";
import {
  ASK_PAGE_LINE,
  CARD_EMPTY_LINE,
  LOOP_LINE,
  QUESTION_PLACEHOLDER,
  SECOND_SCREEN_LINE,
} from "../src/lib/product-loop";
import { OUTCOME_LABEL } from "../src/lib/search/answer-outcome";
import { CODE_ONLY } from "../src/lib/search/__tests__/fixtures/code-only";

/**
 * The loop is: a question is heard, and a second screen shows a cited line or
 * stays silent. The empty states say so before anything is asked, and the
 * session receipt and the search details say which of the two each question
 * came to.
 */
const CITED_QUESTION = "Why does that retry three times?";
const SILENT_QUESTION = "What is the weather in Paris today?";
const EXPLAIN_QUESTION = "What does withRetry do?";

/** What the test model says when it is shown code to explain. */
const EXPLANATION = "withRetry runs the task again when an attempt fails, and gives up after the last one [1].";

type Shown = { query: string; say: string | null; reason?: string; answerMode?: string } | null;

const shown = (page: Page) =>
  page.evaluate(() => (window.useMeetHint?.getState() as unknown as { card: Shown }).card);

/** Asks, and waits for the Card for that question. */
async function ask(page: Page, question: string) {
  await typeQuestion(page, question);
  await expect.poll(async () => (await shown(page))?.query, { timeout: 15000 }).toBe(question);
  await expect.poll(() => page.evaluate(() => window.useMeetHint?.getState().searching), { timeout: 15000 }).toBe(false);
  return (await shown(page))!;
}

test("before any question the screens say what the loop is, and after it the receipt says how each question ended", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await openCockpit(page);

  // Nothing heard and nothing asked: the Room and the Card each say their part of the loop.
  await expect(page.getByTestId("room-empty-loop")).toHaveText(LOOP_LINE);
  await expect(page.getByTestId("card").getByTestId("card-reason")).toHaveText(
    `${CARD_EMPTY_LINE} ${SECOND_SCREEN_LINE}`,
  );
  await page.getByTestId("session-settings").click();
  await expect(page.getByTestId("session-receipt-open")).toBeDisabled();
  await page.keyboard.press("Escape");

  await page.getByTestId("search-details-toggle").click();
  const outcome = page.getByTestId("search-details").getByTestId("search-details-outcome");

  // A question the files answer: a cited line.
  const cited = await ask(page, CITED_QUESTION);
  expect(cited.say).toBeTruthy();
  await expect(page.getByTestId("card-citation").first()).toBeVisible();
  await expect(outcome).toHaveAttribute("data-outcome", "cited");
  await expect(outcome).toHaveText("Answered from cited statement");

  // A question they do not: silence, and the reason.
  const silent = await ask(page, SILENT_QUESTION);
  expect(silent.say).toBeNull();
  expect(silent.reason).toBeTruthy();
  await expect(outcome).toHaveAttribute("data-outcome", "silent");
  await expect(outcome).toHaveText("Silent — no citable statement");

  // A typed question that names a function is explained by a model. That is neither of the two.
  await page.evaluate((reply) => {
    window.__mockCraftCard = async (payload) => ({
      say: (payload.instruction ?? "").startsWith("Explain what this code does") ? reply : "INSUFFICIENT",
    });
  }, EXPLANATION);
  const explained = await ask(page, EXPLAIN_QUESTION);
  expect(explained.answerMode).toBe("explained");
  await expect(outcome).toHaveAttribute("data-outcome", "explained");
  await expect(outcome).toHaveText(OUTCOME_LABEL.explained);
  await expect(outcome).not.toHaveText("Answered from cited statement");

  // The receipt lists all three, each with its outcome.
  await page.getByTestId("session-settings").click();
  await page.getByTestId("session-receipt-open").click();
  const receipt = page.getByTestId("session-receipt-panel");
  await expect(receipt.getByTestId("session-receipt-tally")).toContainText(
    "1 answered from a cited statement · 1 silent · 1 explained from cited material",
  );

  const answered = receipt.getByTestId("session-receipt-answered");
  await expect(answered).toHaveCount(2);
  const citedEntry = answered.filter({ hasText: CITED_QUESTION });
  await expect(citedEntry.getByTestId("session-receipt-outcome")).toHaveAttribute("data-outcome", "cited");
  await expect(citedEntry.getByTestId("session-receipt-outcome")).toHaveText("Answered from cited statement");
  await expect(citedEntry).toContainText(cited.say!);

  const explainedEntry = answered.filter({ hasText: EXPLAIN_QUESTION });
  await expect(explainedEntry.getByTestId("session-receipt-outcome")).toHaveAttribute("data-outcome", "explained");
  await expect(explainedEntry.getByTestId("session-receipt-outcome")).toHaveText(OUTCOME_LABEL.explained);

  const silentEntry = receipt.getByTestId("session-receipt-unsupported");
  await expect(silentEntry).toHaveCount(1);
  await expect(silentEntry).toContainText(SILENT_QUESTION);
  await expect(silentEntry.getByTestId("session-receipt-outcome")).toHaveAttribute("data-outcome", "silent");
  await expect(silentEntry.getByTestId("session-receipt-outcome")).toHaveText("Silent — no citable statement");
  // The reason recorded on the Card at the time, and nothing in place of an answer.
  await expect(silentEntry.getByTestId("session-receipt-reason")).toHaveText(silent.reason!);
});

test("a space a person loaded offers no canned questions, and its receipt shows a silent overview as silent", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await installE2eMocks(page);
  await e2eSignIn(page, USER_A);
  await page.goto("/create");
  await fillCreateContextIdentity(page, `loop-${Date.now()}`);
  const folder = join(mkdtempSync(join(tmpdir(), "hint-loop-")), CODE_ONLY.name);
  for (const file of CODE_ONLY.files) {
    mkdirSync(dirname(join(folder, file.path)), { recursive: true });
    writeFileSync(join(folder, file.path), file.content);
  }
  await page.getByTestId("folder-input").setInputFiles(folder);
  await expect(page.getByTestId("review-pack-dialog")).toBeVisible();
  await page.getByTestId("review-pack-index").click();
  await waitForIndexing(page);
  await page.getByTestId("indexing-done").click();
  await expect(page.getByTestId("cockpit")).toHaveAttribute("data-context-status", "ready", { timeout: 30000 });
  await expect(page.getByTestId("beta-search-scope")).toBeVisible();

  // No "What does this API do?" and no "What does <file> do?": nothing suggests asking for code to be explained.
  await expect(page.locator(".card-chips")).toHaveCount(0);
  await expect(page.getByText("Try another question")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^What does .+ do\?$/ })).toHaveCount(0);
  await expect(page.getByTestId("search-input")).toHaveAttribute("placeholder", QUESTION_PLACEHOLDER);
  await expect(page.getByTestId("room-empty-loop")).toHaveText(LOOP_LINE);

  const silent = await ask(page, "What is this project about?");
  expect(silent.say).toBeNull();

  await page.getByTestId("session-settings").click();
  await page.getByTestId("session-receipt-open").click();
  const receipt = page.getByTestId("session-receipt-panel");
  await expect(receipt.getByTestId("session-receipt-tally")).toContainText(
    "0 answered from a cited statement · 1 silent",
  );
  await expect(receipt.getByTestId("session-receipt-tally")).not.toContainText("explained");
  await expect(receipt.getByTestId("session-receipt-answered")).toHaveCount(0);
  const entry = receipt.getByTestId("session-receipt-unsupported");
  await expect(entry.getByTestId("session-receipt-outcome")).toHaveText("Silent — no citable statement");
  await expect(entry.getByTestId("session-receipt-reason")).toHaveText(silent.reason!);

  // The Ask page says it is for trying a question out, and what the loop is.
  const id = await page.evaluate(() => window.useMeetHint?.getState?.().activeSpaceId ?? "");
  await page.goto(`/context/${id}/ask`);
  await expect(page.getByTestId("ask-loop")).toHaveText(ASK_PAGE_LINE);
});
