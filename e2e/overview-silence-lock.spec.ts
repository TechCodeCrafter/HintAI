import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { e2eSignIn, USER_A } from "./fixtures/auth";
import {
  fillCreateContextIdentity,
  injectUtterance,
  installE2eMocks,
  typeQuestion,
  waitForIndexing,
} from "./fixtures/helpers";
import { CODE_ONLY } from "../src/lib/search/__tests__/fixtures/code-only";

/**
 * A lock on one behaviour: asked what a project is about, a space that holds
 * nothing but source code says nothing, and says why. It never says a summary
 * a model wrote.
 *
 * The fixture is loaded as a folder, the way a checkout is, and the question
 * is asked every way the app takes one: typed in the cockpit, heard in a
 * meeting, and on the Ask page. Each time a model stands ready with a summary.
 * If a change to search, to the route or to the Card lets one through, a test
 * here fails.
 */
const QUESTION = "What is this project about?";

/**
 * The two ways a silent Card says the files are code: one when no file was
 * ranked for the question, one when the files ranked for it are all code.
 * Either is the specific reason. The generic "nothing loaded says this" is not.
 */
const STEP = "Add a README, an overview document, or comments that state the answer.";
const NOTHING_RANKED = `Every loaded file is code, and none of them states this in words I can cite. ${STEP}`;
const CODE_RANKED = `The closest files are code, and none of them states this in words I can cite. ${STEP}`;

/** Every way a spoken Card is marked. A silent Card carries none of them. */
const ANSWER_MODES = ["docs", "synthesized", "explained", "generated"];

/** A summary of the project that no loaded file states. */
const SUMMARY = "This project is an event console that retries failed webhook events for the support team";

/**
 * Lines made only of words the code holds, each beside a word that is in the
 * file it is about. A line like these passes the word-by-word check against
 * the code it cites, so it is the summary most likely to be let through.
 */
const QUOTES: Array<[inPrompt: string, line: string]> = [
  ["SidebarListItem", "Sidebar sections map to a SidebarListItem"],
  ["Mirrors what GitHub", "Mirrors what GitHub does for webhook redelivery"],
  ["MAX_RETRY_ATTEMPTS = 3", "export const MAX_RETRY_ATTEMPTS = 3"],
];

/** A question about one part of the code. The model is asked about it, and what it says is said. */
const CONTROL = "what happens when a section is selected?";

/**
 * What the test model does with every prompt it is sent.
 *
 * - `invents`: the summary, with a citation marker.
 * - `uncited`: the summary, with none.
 * - `quotes`: a line made of words from the code it was shown, citing all of
 *   it. The summary with a marker when it was shown none of that code.
 */
type Model = "invents" | "uncited" | "quotes";
const MODELS: Model[] = ["invents", "uncited", "quotes"];

type ModelSetup = { model: Model; summary: string; quotes: Array<[string, string]> };

/** Runs in the page. Keeps every prompt the model was sent since the page loaded. */
function installModel({ model, summary, quotes }: ModelSetup) {
  const page = window as unknown as { __prompts?: string[] };
  const sent = (page.__prompts ??= []);
  window.__mockCraftCard = async (payload) => {
    const prompt = payload.instruction ?? "";
    sent.push(prompt);
    if (model === "uncited") return { say: `${summary}.` };
    const quote = model === "quotes" ? quotes.find(([inPrompt]) => prompt.includes(inPrompt)) : undefined;
    return { say: quote ? `${quote[1]} [1][2][3][4][5][6][7][8].` : `${summary} [1].` };
  };
}

const setup = (model: Model): ModelSetup => ({ model, summary: SUMMARY, quotes: QUOTES });
const setModel = (page: Page, model: Model) => page.evaluate(installModel, setup(model));
const prompts = (page: Page) => page.evaluate(() => (window as unknown as { __prompts?: string[] }).__prompts ?? []);

type ShownCard = {
  query: string;
  say: string | null;
  reason?: string;
  silence?: string;
  answerMode?: string;
  usedEvidence?: boolean;
  modelName?: string;
  modelFallback?: string;
  flightTier?: string;
  citations: unknown[];
  evidence?: unknown[];
  parts?: unknown[];
};

type HistoryItem = { query: string; say: string | null; reason?: string; silence?: string; badge: string | null };

type Shown = {
  card: ShownCard | null;
  history: HistoryItem[];
  files: { path: string; content: string }[];
  remaining: number;
  searching: boolean;
  spaceId: string;
};

function shown(page: Page): Promise<Shown> {
  return page.evaluate(() => {
    const state = window.useMeetHint?.getState() as unknown as {
      card: Shown["card"];
      answerHistory: HistoryItem[];
      pack: { files: { path: string; content: string }[] };
      extractRemaining: number;
      searching: boolean;
      activeSpaceId: string | null;
    };
    return {
      card: state.card,
      history: state.answerHistory,
      files: state.pack.files.map((file) => ({ path: file.path, content: file.content })),
      remaining: state.extractRemaining,
      searching: state.searching,
      spaceId: state.activeSpaceId ?? "",
    };
  });
}

/** Writes the fixture repo to a folder on disk, the way a person's checkout is. */
function writeRepo(): string {
  const folder = join(mkdtempSync(join(tmpdir(), "hint-overview-lock-")), CODE_ONLY.name);
  for (const file of CODE_ONLY.files) {
    mkdirSync(dirname(join(folder, file.path)), { recursive: true });
    writeFileSync(join(folder, file.path), file.content);
  }
  return folder;
}

/** Signs in, loads the fixture repo as a new space, and opens its cockpit. */
async function openRepo(page: Page) {
  await installE2eMocks(page);
  // On every page load the model is the one most likely to be let through.
  await page.addInitScript(installModel, setup("quotes"));
  await e2eSignIn(page, USER_A);
  await page.goto("/create");
  await fillCreateContextIdentity(page, `overview-lock-${Date.now()}`);
  await page.getByTestId("folder-input").setInputFiles(writeRepo());
  await expect(page.getByTestId("review-pack-dialog")).toBeVisible();
  await page.getByTestId("review-pack-index").click();
  await waitForIndexing(page);
  await page.getByTestId("indexing-done").click();
  await expect(page.getByTestId("cockpit")).toHaveAttribute("data-context-status", "ready", { timeout: 30000 });

  // Several files, every one of them source code: no README, no document, and no line that says what the project is.
  const { files } = await shown(page);
  expect(files.length).toBeGreaterThanOrEqual(5);
  for (const file of files) {
    expect(file.path).toMatch(/^code-only\/src\/.+\.tsx?$/);
    expect(file.path).not.toMatch(/readme|(^|\/)docs?\//i);
    expect(file.content).not.toMatch(/event console|support team/i);
  }
}

/**
 * Waits for the next finished answer to the question: the history has grown,
 * the Card is for that question, and nothing is still searching. The history
 * may grow by more than one: `typeQuestion` asks again when the space was
 * re-read under it.
 */
async function answered(page: Page, question: string, before: number): Promise<Shown> {
  await expect
    .poll(async () => {
      const now = await shown(page);
      return !now.searching && now.history.length > before && now.card?.query === question;
    }, { timeout: 20000 })
    .toBe(true);
  return shown(page);
}

/** Types the question in the cockpit and waits for its Card. */
async function ask(page: Page, question: string): Promise<Shown> {
  const before = (await shown(page)).history.length;
  await typeQuestion(page, question);
  return answered(page, question, before);
}

/** The Card is silent for the reason that the files are code. Nothing on it is an answer, of any kind. */
function expectSilentCard(card: ShownCard | null, question: string, note: string) {
  expect(card, note).not.toBeNull();
  expect(card, note).toMatchObject({ query: question, say: null, silence: "code-only", citations: [] });
  expect([NOTHING_RANKED, CODE_RANKED], note).toContain(card!.reason);
  // No answer mode: not "synthesized", and none of the other marks a spoken Card carries.
  expect(card!.answerMode, note).toBeUndefined();
  expect(ANSWER_MODES, note).not.toContain(card!.answerMode);
  expect(card!.usedEvidence, note).not.toBe(true);
  expect(card!.evidence ?? [], note).toEqual([]);
  expect(card!.parts ?? [], note).toEqual([]);
  // No model wrote it, and it did not come from any stage that speaks.
  expect(card!.modelName, note).toBeUndefined();
  expect(card!.modelFallback, note).toBeUndefined();
  expect(card!.flightTier, note).toBe("silent");
  // Not a word of the model's summary is anywhere on the Card.
  const text = JSON.stringify(card);
  for (const line of [SUMMARY, ...QUOTES.map(([, quote]) => quote)]) expect(text, note).not.toContain(line);
}

/** What is on screen is the reason, and none of the things a spoken Card shows. */
async function expectSilentOnScreen(pane: Locator, card: ShownCard, note: string) {
  const reason = pane.getByTestId("silence-reason");
  await expect(reason, note).toBeVisible();
  await expect(reason, note).toHaveAttribute("data-kind", "code-only");
  await expect(reason.getByTestId("silence-headline"), note).toHaveText(card.reason!);
  for (const spoken of [
    "card-say",
    "card-badge",
    "card-citation",
    "answer-confidence",
    "explained-note",
    "generated-note",
    "model-fallback-note",
  ]) {
    await expect(pane.getByTestId(spoken), `${note}: ${spoken}`).toHaveCount(0);
  }
}

test(`"${QUESTION}" stays silent on a code-only space, whatever summary a model offers`, async ({ page }) => {
  test.setTimeout(180_000);
  await openRepo(page);
  const pane = page.getByTestId("card");
  const start = await shown(page);
  // How many times the question was put, at the least.
  let asked = 0;

  /** Asks the question in the cockpit and holds the Card to silence. */
  const lock = async (note: string) => {
    const now = await ask(page, QUESTION);
    asked += 1;
    expectSilentCard(now.card, QUESTION, note);
    await expectSilentOnScreen(pane, now.card!, note);
    return now;
  };

  // The first question of the session, and then again, with each kind of model standing by.
  for (const model of MODELS) {
    await setModel(page, model);
    await lock(`typed, model ${model}`);
  }
  // No search was charged for a question that got no answer.
  expect((await shown(page)).remaining).toBe(start.remaining);

  // The model is live, and its line is one this app says: asked about one part of the code, it is on the Card.
  await setModel(page, "quotes");
  const promptsBefore = (await prompts(page)).length;
  const control = await ask(page, CONTROL);
  expect(QUOTES.map(([, quote]) => `${quote}.`)).toContain(control.card?.say);
  expect(control.card?.flightTier).not.toBe("silent");
  expect(control.card?.modelName).toBeTruthy();
  expect(ANSWER_MODES).toContain(control.card?.answerMode);
  expect((await prompts(page)).length).toBeGreaterThan(promptsBefore);
  await expect(pane.getByTestId("card-say")).toHaveText(control.card!.say!);
  await expect(pane.getByTestId("card-badge")).toBeVisible();

  // With an answered question behind it in the thread, the same model still gets nothing said.
  const afterAnswer = await lock("typed after an answered question, model quotes");
  expect(afterAnswer.remaining).toBe(control.remaining);

  // Heard in a meeting, with Auto answer on.
  const before = (await shown(page)).history.length;
  await injectUtterance(page, QUESTION);
  const heard = await answered(page, QUESTION, before);
  asked += 1;
  expectSilentCard(heard.card, QUESTION, "heard in a meeting");
  await expectSilentOnScreen(pane, heard.card!, "heard in a meeting");
  expect(heard.remaining).toBe(control.remaining);

  // The history kept every one of them as a silence, with no badge. The answered question has one.
  const { history } = await shown(page);
  const kept = history.filter((item) => item.query === QUESTION);
  expect(kept.length).toBeGreaterThanOrEqual(asked);
  for (const item of kept) {
    expect(item).toMatchObject({ say: null, silence: "code-only", badge: null });
    expect([NOTHING_RANKED, CODE_RANKED]).toContain(item.reason);
  }
  expect(history.find((item) => item.query === CONTROL)?.badge).toBeTruthy();
  await page.getByTestId("answer-history-toggle").click();
  const items = page.getByTestId("answer-history-item");
  // The list holds the answers before the one on screen.
  await expect(items.filter({ hasText: QUESTION })).toHaveCount(kept.length - 1);
  await expect(items.filter({ hasText: QUESTION }).getByTestId("card-badge")).toHaveCount(0);
  await expect(items.filter({ hasText: CONTROL }).getByTestId("card-badge")).toHaveCount(1);

  // The Ask page. A fresh page load, so the model is the one that quotes the code.
  await page.goto(`/context/${heard.spaceId}/ask`);
  await page.getByTestId("ask-query").fill(QUESTION);
  await expect(page.getByTestId("ask-submit")).toBeEnabled({ timeout: 30000 });
  await page.getByTestId("ask-submit").click();
  const askCard = page.getByTestId("ask-card");
  await expect(askCard).toBeVisible({ timeout: 30000 });
  await expect.poll(async () => (await shown(page)).searching, { timeout: 20000 }).toBe(false);
  const onAsk = await shown(page);
  expectSilentCard(onAsk.card, QUESTION, "Ask page");
  await expectSilentOnScreen(askCard, onAsk.card!, "Ask page");
  await expect(askCard).not.toContainText(SUMMARY);
  for (const [, quote] of QUOTES) await expect(askCard).not.toContainText(quote);
});

test("other ways of asking for an overview stay silent when the model's summary is not in the code", async ({
  page,
}) => {
  test.setTimeout(180_000);
  await openRepo(page);
  const pane = page.getByTestId("card");
  const start = await shown(page);

  // Code is ranked for some of these, so the model is asked, and offers its summary each time.
  // Only the two models whose summary is not in the code are used: what keeps these silent is
  // the word-by-word check, and a line made of words from the code passes that check.
  for (const model of ["invents", "uncited"] as const) {
    await setModel(page, model);
    for (const question of [
      "what does this project do?",
      "what does this API do?",
      "Give me an overview of the codebase",
      "Can you tell me about the project?",
      "What is this repo?",
    ]) {
      const note = `${question}, model ${model}`;
      const now = await ask(page, question);
      expectSilentCard(now.card, question, note);
      await expectSilentOnScreen(pane, now.card!, note);
    }
  }

  const end = await shown(page);
  // The model was asked, more than once, and nothing it offered was said or charged for.
  expect((await prompts(page)).length).toBeGreaterThan(0);
  expect(end.remaining).toBe(start.remaining);
  for (const item of end.history) expect(item).toMatchObject({ say: null, silence: "code-only", badge: null });
});
