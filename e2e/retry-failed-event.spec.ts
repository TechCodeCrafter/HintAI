import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { e2eSignIn, USER_A } from "./fixtures/auth";
import { fillCreateContextIdentity, installE2eMocks, typeQuestion, waitForCard, waitForIndexing } from "./fixtures/helpers";
import { ZT_RIO } from "../src/lib/search/__tests__/fixtures/zt-rio";

/**
 * The question that used to get silence: the repo has a function named
 * `retryFailedEvent`, no comment or document says what it does, and a cited
 * line has to be made of words the files hold.
 */
const QUESTION = "what does the retryFailedEvent function do?";

/** Where the fixture declares the function. Everything below is read from the fixture, not typed in twice. */
const FILE = "src/events/retryFailedEvent.ts";
const SOURCE = ZT_RIO.files.find((file) => file.path === FILE)!.content.split("\n");
const FIRST_LINE = SOURCE.findIndex((line) => line.startsWith("export async function retryFailedEvent")) + 1;
const LAST_LINE = SOURCE.findIndex((line, index) => index >= FIRST_LINE && line === "}") + 1;
const FUNCTION = SOURCE.slice(FIRST_LINE - 1, LAST_LINE).join("\n");

/**
 * What the test model says when it is shown code to explain. It describes the
 * function in words the function does not contain ("looks the event up",
 * "gives up"), which is exactly what a cited line may not do.
 */
const REPLY =
  "retryFailedEvent looks the event up by its id [1]. " +
  "When that event is not marked as failed it stops and does nothing [1]. " +
  "Otherwise it hands the redelivery to retry, which keeps trying until it works or gives up [1].";
const SAID = REPLY.replaceAll(" [1]", "");

type Shown = {
  card: {
    say: string | null;
    reason?: string;
    silence?: string;
    answerMode?: string;
    flightTier?: string;
    citations: { kind: string; path?: string; line?: number; endLine?: number; label?: string }[];
    evidence?: { path: string; text: string; startLine: number; endLine: number }[];
  } | null;
  paths: string[];
  /** Model answers left in the allowance. */
  remaining: number;
};

function shown(page: Page): Promise<Shown> {
  return page.evaluate(() => {
    const state = window.useMeetHint?.getState() as unknown as {
      card: Shown["card"];
      pack: { files: { path: string }[] };
      extractRemaining: number;
    };
    return {
      card: state.card,
      paths: state.pack.files.map((file) => file.path),
      remaining: state.extractRemaining,
    };
  });
}

const prompts = (page: Page) => page.evaluate(() => (window as unknown as { __prompts: string[] }).__prompts);

/** Writes the fixture repo to a folder on disk, the way a person's checkout is. */
function writeRepo(): string {
  const folder = join(mkdtempSync(join(tmpdir(), "hint-retry-")), ZT_RIO.name);
  for (const file of ZT_RIO.files) {
    mkdirSync(dirname(join(folder, file.path)), { recursive: true });
    writeFileSync(join(folder, file.path), file.content);
  }
  return folder;
}

/** Signs in, loads the fixture repo as a new space, and opens its cockpit. */
async function openRepo(page: Page) {
  await installE2eMocks(page);
  // A model that explains when it is shown code, and declines every other prompt. Keeps what it was sent.
  await page.addInitScript((reply) => {
    const sent: string[] = [];
    (window as unknown as { __prompts: string[] }).__prompts = sent;
    window.__mockCraftCard = async (payload) => {
      sent.push(payload.instruction ?? "");
      return { say: (payload.instruction ?? "").startsWith("Explain what this code does") ? reply : "INSUFFICIENT" };
    };
  }, REPLY);
  await e2eSignIn(page, USER_A);
  await page.goto("/create");
  await fillCreateContextIdentity(page, `retry-${Date.now()}`);
  await page.getByTestId("folder-input").setInputFiles(writeRepo());
  await expect(page.getByTestId("review-pack-dialog")).toBeVisible();
  await page.getByTestId("review-pack-index").click();
  await waitForIndexing(page);
  await page.getByTestId("indexing-done").click();
  await expect(page.getByTestId("cockpit")).toHaveAttribute("data-context-status", "ready", { timeout: 30000 });
}

test('"what does the retryFailedEvent function do?" gets an explanation of the function, cited to its file and lines', async ({ page }) => {
  test.setTimeout(120_000);
  // The fixture has the function where this test says it is.
  expect([FIRST_LINE, LAST_LINE]).toEqual([4, 8]);
  expect(FUNCTION).toContain("await retry(() => EventQueue.redeliver(event));");

  await openRepo(page);
  const loaded = await shown(page);
  const path = loaded.paths.find((candidate) => candidate.endsWith(FILE));
  expect(path, `the repo's ${FILE} is loaded`).toBe(`${ZT_RIO.name}/${FILE}`);
  // A file that only calls the function is loaded too. It is not where the citation may point.
  // (The fixture's test file, which fakes the function, is left out when a folder is loaded.)
  expect(loaded.paths).toContain(`${ZT_RIO.name}/src/events/handlers.ts`);

  await typeQuestion(page, QUESTION);
  const card = await waitForCard(page, { badge: "Explained from your code" });

  // An explanation, not silence.
  await expect(card.getByTestId("card-say")).toHaveText(SAID);
  await expect(page.getByTestId("silence-reason")).toHaveCount(0);
  const after = await shown(page);
  expect(after.card?.say).toBe(SAID);
  expect(after.card?.silence).toBeUndefined();
  expect(after.card?.reason).toBeUndefined();

  // The badge says it is a model's explanation of the code, not a line from the files.
  const badge = card.getByTestId("card-badge");
  await expect(badge).toHaveText("Explained from your code");
  await expect(badge).toHaveAttribute("data-kind", "explained");
  await expect(card.getByTestId("explained-note")).toHaveText(
    "Written by the model from the cited code. Not checked word for word.",
  );
  expect(after.card?.answerMode).toBe("explained");
  expect(after.card?.flightTier).toBe("explain");

  // One citation: the file that declares the function, from its first line to its closing brace.
  expect(after.card?.citations).toEqual([
    expect.objectContaining({ kind: "file", path, line: FIRST_LINE, endLine: LAST_LINE, label: "retryFailedEvent" }),
  ]);
  const chip = card.getByTestId("card-citation");
  await expect(chip).toHaveCount(1);
  await expect(chip).toContainText(`${path}:${FIRST_LINE}-${LAST_LINE}`);
  await expect(chip.getByTestId("cite-status")).toHaveText("Explained");
  // The evidence behind it is those lines, as the file has them.
  expect(after.card?.evidence).toHaveLength(1);
  expect(after.card!.evidence![0]).toMatchObject({ path, startLine: FIRST_LINE, endLine: LAST_LINE });
  expect(after.card!.evidence![0]!.text.replace(/\n$/, "")).toBe(FUNCTION);

  // What the model was shown is the function that is cited, and nothing else was ever sent to it.
  // One prompt per answer taken from the allowance: `typeQuestion` asks again when the space
  // reloads under it, so a busy machine can see the same question, and the same prompt, twice.
  const sent = await prompts(page);
  const asked = loaded.remaining - after.remaining;
  expect(asked).toBeGreaterThanOrEqual(1);
  expect(sent).toHaveLength(asked);
  expect(new Set(sent).size).toBe(1);
  expect(sent[0]).toContain(`${path} lines ${FIRST_LINE}-${LAST_LINE} (function retryFailedEvent)`);
  expect(sent[0]).toContain(FUNCTION);
  expect(sent[0]).toContain(`QUESTION: "${QUESTION}"`);

  // The citation opens that file with exactly those lines marked.
  await page.evaluate(
    (other) => (window.useMeetHint as unknown as { setState: (state: object) => void }).setState({ openFile: other }),
    `${ZT_RIO.name}/src/lib/retry.ts`,
  );
  const viewer = page.getByTestId("file-viewer");
  await expect(viewer).not.toContainText("export async function retryFailedEvent");
  await chip.getByRole("button").click();
  await expect(viewer).toContainText("export async function retryFailedEvent");
  for (let line = FIRST_LINE; line <= LAST_LINE; line += 1) {
    await expect(page.locator(`[data-line="${line}"]`)).toHaveAttribute("data-cited", "true");
  }
  // And no others: the imports above the function are not part of it, and the function ends the file.
  await expect(page.locator(`[data-line="${FIRST_LINE - 1}"]`)).not.toHaveAttribute("data-cited", "true");
  await expect(viewer.locator('[data-line][data-cited="true"]')).toHaveCount(LAST_LINE - FIRST_LINE + 1);
});
