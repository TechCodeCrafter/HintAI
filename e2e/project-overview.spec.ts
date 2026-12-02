import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { e2eSignIn, USER_A } from "./fixtures/auth";
import { fillCreateContextIdentity, installE2eMocks, typeQuestion, waitForIndexing } from "./fixtures/helpers";
import type { RepoPack } from "../src/lib/repo/types";
import {
  README_ADDS,
  README_SAYS_NOTHING,
  README_STATES,
  WITH_README,
} from "../src/lib/search/__tests__/fixtures/project-overview";

/**
 * A repo with a README beside its code, loaded as a folder the way a person
 * loads a checkout, and asked what it is.
 *
 * The app stores a loaded folder under a prefix made from the folder's name,
 * so the README is `event-console/README.md`. It is still the README at the
 * top of the project: it is ranked first, and when it says what the project
 * is, that passage is what the Card says and cites.
 */
const FOLDER = "event-console";
const README = `${FOLDER}/README.md`;

/** What the test model answers to every prompt: a summary of the code that no file states. */
const INVENTED = "This project is an event console that retries failed webhook events for the support team [1].";

type Shown = {
  card: {
    query: string;
    say: string | null;
    reason?: string;
    silence?: string;
    citations: { kind: string; path?: string; line?: number; endLine?: number }[];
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
function writeRepo(pack: RepoPack): string {
  const folder = join(mkdtempSync(join(tmpdir(), "hint-overview-")), FOLDER);
  for (const file of pack.files) {
    mkdirSync(dirname(join(folder, file.path)), { recursive: true });
    writeFileSync(join(folder, file.path), file.content);
  }
  return folder;
}

/** Signs in, loads the fixture repo as a new space, and opens its cockpit. */
async function openRepo(page: Page, pack: RepoPack) {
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
  await fillCreateContextIdentity(page, `overview-${Date.now()}`);
  await page.getByTestId("folder-input").setInputFiles(writeRepo(pack));
  await expect(page.getByTestId("review-pack-dialog")).toBeVisible();
  await page.getByTestId("review-pack-index").click();
  await waitForIndexing(page);
  await page.getByTestId("indexing-done").click();
  await expect(page.getByTestId("cockpit")).toHaveAttribute("data-context-status", "ready", { timeout: 30000 });

  // Both are loaded: the README, and the code beside it. Nothing is at the start of a path.
  const loaded = await shown(page);
  expect(loaded.paths).toContain(README);
  expect(loaded.paths.filter((path) => /\.tsx?$/.test(path)).length).toBeGreaterThanOrEqual(8);
  for (const path of loaded.paths) expect(path.startsWith(`${FOLDER}/`)).toBe(true);
}

/** Asks, and waits for the Card for that question. */
async function ask(page: Page, question: string) {
  await typeQuestion(page, question);
  await expect.poll(async () => (await shown(page)).card?.query, { timeout: 15000 }).toBe(question);
  return (await shown(page)).card!;
}

test("a project overview is answered from the README of the loaded folder, and cites it", async ({ page }) => {
  test.setTimeout(120_000);
  await openRepo(page, WITH_README);

  // A question about one part of the code comes first, so none of the overview questions is the first
  // one of the session: a short question after another used to be searched together with the one before.
  const earlier = await ask(page, "how do events get retried?");
  expect(earlier.query).toBe("how do events get retried?");

  const before = await prompts(page);

  const said = `${README_STATES} ${README_ADDS}`;
  for (const question of [
    // The ticket's wording, a wording that used to go to ordinary retrieval, and the folder's own name.
    "what is this project about?",
    "what does this API do?",
    `what is ${FOLDER}?`,
  ]) {
    const card = await ask(page, question);
    expect(card.say, question).toBe(said);
    expect(card.silence, question).toBeUndefined();
    // One citation: the README under the folder's name, at the two lines that hold those sentences.
    expect(card.citations, question).toHaveLength(1);
    expect(card.citations[0], question).toMatchObject({ kind: "file", path: README, line: 5, endLine: 6 });
    // The files ranked beside it do not include it twice, and no code file comes before a document.
    const beside = (card.considered ?? []).map((source) => source.path);
    expect(beside, question).not.toContain(README);
    const firstCode = beside.findIndex((path) => /\.tsx?$/.test(path));
    if (firstCode >= 0) {
      expect(beside.slice(firstCode).filter((path) => path === `${FOLDER}/docs/runbook.md`), question).toEqual([]);
    }

    await expect(page.getByTestId("card-say")).toHaveText(said);
    await expect(page.getByTestId("card-citation")).toHaveCount(1);
    await expect(page.getByTestId("card-citation")).toContainText("README.md");
    await expect(page.getByTestId("silence-reason")).toHaveCount(0);
  }

  // The README answered each of them. No model was asked about them, and none of its summary is on the Card.
  expect(await prompts(page)).toEqual(before);
  await expect(page.getByTestId("card")).not.toContainText("support team [1]");

  // The cited passage opens in the evidence view at the README's own lines.
  await page.getByTestId("card-citation").locator("button").click();
  const viewer = page.locator('[data-line][data-cited="true"]');
  await expect(viewer).toHaveCount(2);
  await expect(viewer.first()).toContainText(README_STATES);
  await expect(viewer.last()).toContainText(README_ADDS);
});

test("a README that does not say what the project is gives silence, and the Card says the README was read", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await openRepo(page, README_SAYS_NOTHING);

  const reason = `${README} is loaded, but it does not say what this project is in words I can cite. Add a sentence to it that says what the project is.`;
  for (const question of ["what is this project about?", "what does this API do?", "What is this repo?"]) {
    const card = await ask(page, question);
    expect(card, question).toMatchObject({ say: null, silence: "not-stated", reason, citations: [] });
    // The README was found: it is the first file listed under the reason.
    expect(card.considered?.[0], question).toMatchObject({ kind: "file", path: README });

    const silence = page.getByTestId("silence-reason");
    await expect(silence).toBeVisible();
    await expect(silence).toHaveAttribute("data-kind", "not-stated");
    await expect(silence.getByTestId("silence-headline")).toHaveText(reason);
    await expect(silence.getByTestId("silence-detail")).toHaveCount(0);
    await expect(page.getByTestId("card-say")).toHaveCount(0);
    await expect(page.getByTestId("card-citation")).toHaveCount(0);
  }

  const silence = page.getByTestId("silence-reason");
  await silence.getByTestId("card-reason").click();
  await expect(silence.getByTestId("silence-hits").getByTestId("card-considered-item").first()).toHaveAttribute(
    "data-path",
    README,
  );

  // The model was offered the chance to summarise, and its summary was not said.
  expect((await prompts(page)).length).toBeGreaterThan(0);
  for (const word of ["webhook", "support team"]) {
    await expect(page.getByTestId("card")).not.toContainText(word);
  }
});
