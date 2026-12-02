import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { e2eSignIn, USER_A } from "./fixtures/auth";
import { fillCreateContextIdentity, installE2eMocks, typeQuestion, waitForIndexing } from "./fixtures/helpers";
import { CODE_ONLY } from "../src/lib/search/__tests__/fixtures/code-only";

/**
 * A repo that is nothing but source code, asked what it is. No file says, so
 * the Card is silent. The reason used to be the generic one; it now says the
 * files are code and what to add.
 */
const STEP = "Add a README, an overview document, or comments that state the answer.";
const CLOSEST = `The closest files are code, and none of them states this in words I can cite. ${STEP}`;
const LOADED = `Every loaded file is code, and none of them states this in words I can cite. ${STEP}`;

/** What the test model answers to every prompt: a summary of the code that no file states. */
const INVENTED = "This project is an event console that retries failed webhook events for the support team [1].";

type Shown = {
  card: {
    say: string | null;
    reason?: string;
    silence?: string;
    citations: unknown[];
    evidence?: unknown[];
    considered?: { kind: string; path: string }[];
  } | null;
  paths: string[];
};

function shown(page: Page): Promise<Shown> {
  return page.evaluate(() => {
    const state = window.useMeetHint?.getState() as unknown as { card: Shown["card"]; pack: { files: { path: string }[] } };
    return { card: state.card, paths: state.pack.files.map((file) => file.path) };
  });
}

const prompts = (page: Page) => page.evaluate(() => (window as unknown as { __prompts: string[] }).__prompts);

/** Writes the fixture repo to a folder on disk, the way a person's checkout is. */
function writeRepo(): string {
  const folder = join(mkdtempSync(join(tmpdir(), "hint-code-only-")), CODE_ONLY.name);
  for (const file of CODE_ONLY.files) {
    mkdirSync(dirname(join(folder, file.path)), { recursive: true });
    writeFileSync(join(folder, file.path), file.content);
  }
  return folder;
}

/** Signs in, loads the fixture repo as a new space, and opens its cockpit. */
async function openRepo(page: Page) {
  await installE2eMocks(page);
  // A model that is happy to summarise the code. Keeps every prompt it was sent.
  await page.addInitScript((reply) => {
    const sent: string[] = [];
    (window as unknown as { __prompts: string[] }).__prompts = sent;
    window.__mockCraftCard = async (payload) => {
      sent.push(payload.instruction ?? "");
      return { say: reply };
    };
  }, INVENTED);
  await e2eSignIn(page, USER_A);
  await page.goto("/create");
  await fillCreateContextIdentity(page, `code-only-${Date.now()}`);
  await page.getByTestId("folder-input").setInputFiles(writeRepo());
  await expect(page.getByTestId("review-pack-dialog")).toBeVisible();
  await page.getByTestId("review-pack-index").click();
  await waitForIndexing(page);
  await page.getByTestId("indexing-done").click();
  await expect(page.getByTestId("cockpit")).toHaveAttribute("data-context-status", "ready", { timeout: 30000 });
}

/** Asks, and waits for the silent Card for that question. */
async function askSilent(page: Page, question: string) {
  await typeQuestion(page, question);
  const reason = page.getByTestId("silence-reason");
  await expect(reason).toBeVisible({ timeout: 15000 });
  await expect
    .poll(async () => (await shown(page)).card, { timeout: 15000 })
    .toMatchObject({ query: question, say: null });
  return reason;
}

test("a project overview asked of a code-only repo is silent, says the files are code, and says what to add", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await openRepo(page);

  // Every loaded file is source code. There is no README and no document.
  const loaded = await shown(page);
  expect(loaded.paths.length).toBeGreaterThanOrEqual(8);
  for (const path of loaded.paths) expect(path).toMatch(/^code-only\/src\/.+\.tsx?$/);

  // The ticket's first example. Nothing in the code shares a word with it, so no file is ranked.
  const overview = await askSilent(page, "what is this project about?");
  await expect(overview).toHaveAttribute("data-kind", "code-only");
  await expect(overview.getByTestId("silence-headline")).toHaveText(LOADED);
  await expect(overview.getByTestId("silence-detail")).toHaveCount(0);
  // Nothing is said, and nothing is cited: no summary of the code stands in for an answer.
  await expect(page.getByTestId("card-say")).toHaveCount(0);
  await expect(page.getByTestId("card-citation")).toHaveCount(0);
  await expect(page.getByTestId("card-badge")).toHaveCount(0);
  const first = await shown(page);
  expect(first.card).toMatchObject({ say: null, silence: "code-only", reason: LOADED, citations: [] });
  expect(first.card?.evidence ?? []).toEqual([]);
  // The reason is the one thing said: no banner repeats it.
  await expect(page.locator('[data-testid^="product-state-"]')).toHaveCount(0);

  // The ticket's second example. Code is ranked for it, and the reason is about those files.
  const api = await askSilent(page, "what does this API do?");
  await expect(api).toHaveAttribute("data-kind", "code-only");
  await expect(api.getByTestId("silence-headline")).toHaveText(CLOSEST);
  await expect(api.getByTestId("silence-detail")).toHaveCount(0);
  await expect(page.getByTestId("card-say")).toHaveCount(0);
  await expect(page.getByTestId("card-citation")).toHaveCount(0);
  const second = await shown(page);
  expect(second.card).toMatchObject({ say: null, silence: "code-only", reason: CLOSEST, citations: [] });

  // "The closest files" are the ones listed under the reason, and each one is a code file.
  const considered = second.card?.considered ?? [];
  expect(considered.length).toBeGreaterThan(0);
  for (const source of considered) {
    expect(source.kind).toBe("file");
    expect(source.path).toMatch(/\.tsx?$/);
  }
  await api.getByTestId("card-reason").click();
  const hits = api.getByTestId("silence-hits").getByTestId("card-considered-item");
  await expect(hits).toHaveCount(considered.length);
  for (const [index, source] of considered.entries()) {
    await expect(hits.nth(index)).toHaveAttribute("data-path", source.path);
  }

  // The model was asked about the ranked code, offered a summary each time, and none of it was said.
  const sent = await prompts(page);
  expect(sent.length).toBeGreaterThan(0);
  for (const word of ["event console", "webhook", "support team"]) {
    await expect(page.getByTestId("card")).not.toContainText(word);
  }
});
