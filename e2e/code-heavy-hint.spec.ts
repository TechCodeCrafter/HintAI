import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { e2eSignIn, USER_A } from "./fixtures/auth";
import { fillCreateContextIdentity, installE2eMocks, typeQuestion, waitForIndexing } from "./fixtures/helpers";
import type { RepoPack } from "../src/lib/repo/types";
import { CODE_ONLY } from "../src/lib/search/__tests__/fixtures/code-only";
import { README_SAYS_NOTHING, WITH_README } from "../src/lib/search/__tests__/fixtures/project-overview";

/**
 * A space that is mostly code says so beside the answer: answers are made of
 * statements in the files, so a README or a document is what to add. It is a
 * note. Search works with it on screen, the answers are the same with it and
 * without it, and Dismiss puts it away for that space.
 */
const HINT = "Answers come from statements in your files. Add a README or docs that explain the project.";

/** What the test model answers to every prompt: a summary of the code that no file states. */
const INVENTED = "This project is an event console that retries failed webhook events for the support team [1].";

const OVERVIEW = "what is this project about?";
const SPECIFIC = "how do events get retried?";

type ShownCard = {
  query: string;
  say: string | null;
  reason?: string;
  silence?: string;
  badge?: string;
  citations: unknown[];
  considered?: unknown[];
};

/** The Card on screen, without what differs from one run of a question to the next. */
function shown(page: Page): Promise<ShownCard | null> {
  return page.evaluate(() => {
    const card = (window.useMeetHint?.getState() as unknown as { card: ShownCard | null }).card;
    if (!card) return null;
    const { query, say, reason, silence, badge, citations, considered } = card;
    return { query, say, reason, silence, badge, citations, considered };
  });
}

const spaceId = (page: Page) => page.evaluate(() => window.useMeetHint?.getState?.().activeSpaceId ?? "");

/** Writes a fixture repo to a folder on disk, the way a person's checkout is. */
function writeRepo(pack: RepoPack, name: string): string {
  const folder = join(mkdtempSync(join(tmpdir(), "hint-code-heavy-")), name);
  for (const file of pack.files) {
    mkdirSync(dirname(join(folder, file.path)), { recursive: true });
    writeFileSync(join(folder, file.path), file.content);
  }
  return folder;
}

async function signIn(page: Page) {
  await installE2eMocks(page);
  await page.addInitScript((reply) => {
    window.__mockCraftCard = async () => ({ say: reply });
  }, INVENTED);
  await e2eSignIn(page, USER_A);
}

/** Loads a fixture repo as a new space and opens its cockpit. */
async function loadRepo(page: Page, pack: RepoPack, name: string) {
  await page.goto("/create");
  await fillCreateContextIdentity(page, `${name}-${Date.now()}`);
  await page.getByTestId("folder-input").setInputFiles(writeRepo(pack, name));
  await expect(page.getByTestId("review-pack-dialog")).toBeVisible();
  await page.getByTestId("review-pack-index").click();
  await waitForIndexing(page);
  await page.getByTestId("indexing-done").click();
  await cockpitReady(page);
}

/** The cockpit is ready, and what sits under the Card has been drawn. */
async function cockpitReady(page: Page) {
  await expect(page.getByTestId("cockpit")).toHaveAttribute("data-context-status", "ready", { timeout: 30000 });
  await expect(page.getByTestId("beta-search-scope")).toBeVisible();
}

/** Asks, and waits for the Card for that question. */
async function ask(page: Page, question: string): Promise<ShownCard> {
  await typeQuestion(page, question);
  await expect.poll(async () => (await shown(page))?.query, { timeout: 15000 }).toBe(question);
  // The Card for a question is replaced once, when it is routed. Wait for that to have settled.
  await expect.poll(() => page.evaluate(() => window.useMeetHint?.getState().searching), { timeout: 15000 }).toBe(false);
  return (await shown(page))!;
}

/** Nothing is hidden behind the hint: there is none on the page, now or a moment from now. */
async function expectNoHint(page: Page) {
  await expect(page.getByTestId("code-heavy-hint")).toHaveCount(0);
  await page.waitForTimeout(400);
  await expect(page.getByTestId("code-heavy-hint")).toHaveCount(0);
}

test("a code-only space shows the hint, search works beside it, and Dismiss puts it away for that space", async ({
  page,
}) => {
  test.setTimeout(240_000);
  await signIn(page);
  await loadRepo(page, CODE_ONLY, "code-only");
  const id = await spaceId(page);

  // Shown before anything is asked, with the ticket's sentence and a way to put it away.
  const hint = page.getByTestId("code-heavy-hint");
  await expect(hint).toBeVisible();
  await expect(hint).toHaveAttribute("data-why", "mostly-code");
  await expect(hint.locator("p")).toHaveText(HINT);
  await expect(hint.getByRole("button", { name: "Dismiss" })).toBeVisible();

  // It is a note, not a dialog: nothing took focus, and the search box is there to type in.
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByTestId("search-input")).toBeEnabled();

  // Search works with it on screen. Each question is asked after the same one both times.
  await ask(page, SPECIFIC);
  const overviewWith = await ask(page, OVERVIEW);
  const specificWith = await ask(page, SPECIFIC);
  expect(overviewWith).toMatchObject({ say: null, silence: "code-only", citations: [] });
  // The hint and the Card's own reason are both there: neither replaces the other.
  await expect(hint).toBeVisible();
  await expect(page.getByTestId("card")).toBeVisible();

  // The Ask page shows it too, above a question box that works.
  await page.goto(`/context/${id}/ask`);
  await expect(page.getByTestId("code-heavy-hint")).toBeVisible({ timeout: 30000 });
  await expect(page.getByTestId("code-heavy-hint").locator("p")).toHaveText(HINT);
  await page.getByTestId("ask-query").fill(OVERVIEW);
  await expect(page.getByTestId("ask-submit")).toBeEnabled();
  await page.getByTestId("ask-submit").click();
  await expect(page.getByTestId("ask-card")).toBeVisible({ timeout: 30000 });
  await expect(page.getByTestId("ask-card").getByTestId("silence-reason")).toHaveAttribute("data-kind", "code-only");

  // Dismissed in the cockpit.
  await page.goto(`/context/${id}/live`);
  await cockpitReady(page);
  await expect(hint).toBeVisible();
  await ask(page, SPECIFIC);
  await hint.getByRole("button", { name: "Dismiss" }).click();
  await expect(hint).toHaveCount(0);

  // The same questions get the same Cards without it.
  const overviewWithout = await ask(page, OVERVIEW);
  const specificWithout = await ask(page, SPECIFIC);
  expect(overviewWithout).toEqual(overviewWith);
  expect(specificWithout).toEqual(specificWith);
  // A silent overview question does not bring it back.
  await expectNoHint(page);

  // It stays away: after a reload, and on the Ask page.
  await page.reload();
  await cockpitReady(page);
  await expectNoHint(page);
  await page.goto(`/context/${id}/ask`);
  await expect(page.getByTestId("ask-submit")).toBeVisible({ timeout: 30000 });
  await page.getByTestId("ask-query").fill(SPECIFIC);
  await expect(page.getByTestId("ask-submit")).toBeEnabled({ timeout: 30000 });
  await expectNoHint(page);

  // It was put away for that space. Another code-only space says it once of its own.
  await loadRepo(page, CODE_ONLY, "second-code-only");
  expect(await spaceId(page)).not.toBe(id);
  await expect(page.getByTestId("code-heavy-hint")).toBeVisible();
  await expect(page.getByTestId("code-heavy-hint")).toHaveAttribute("data-why", "mostly-code");
});

test("no hint when the README already says what the project is", async ({ page }) => {
  test.setTimeout(120_000);
  await signIn(page);
  await loadRepo(page, WITH_README, "event-console");
  await expectNoHint(page);

  const card = await ask(page, OVERVIEW);
  expect(card.say).not.toBeNull();
  await expectNoHint(page);
});

test("a space that is not mostly code shows the hint after the first silent question about the project", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await signIn(page);
  // Nine source files and five documents, none of which says what the project is.
  await loadRepo(page, README_SAYS_NOTHING, "event-console");
  await expectNoHint(page);

  // A question about one part of the code does not bring it up, answered or not.
  await ask(page, SPECIFIC);
  await expectNoHint(page);

  const silent = await ask(page, OVERVIEW);
  expect(silent).toMatchObject({ say: null, silence: "not-stated", citations: [] });
  const hint = page.getByTestId("code-heavy-hint");
  await expect(hint).toBeVisible();
  await expect(hint).toHaveAttribute("data-why", "overview-silence");
  await expect(hint.locator("p")).toHaveText(HINT);
  // The Card still gives its own reason, and the search box is still there.
  await expect(page.getByTestId("silence-reason")).toBeVisible();
  await expect(page.getByTestId("search-input")).toBeEnabled();

  // It stays while other questions are asked, until it is dismissed.
  await ask(page, SPECIFIC);
  await expect(hint).toBeVisible();
  await hint.getByRole("button", { name: "Dismiss" }).click();
  await expect(hint).toHaveCount(0);

  // The same question again gets the same Card, and the hint does not come back.
  const again = await ask(page, OVERVIEW);
  expect(again).toMatchObject({ say: null, silence: "not-stated", reason: silent.reason });
  await expectNoHint(page);
});
