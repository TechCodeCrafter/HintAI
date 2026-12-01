import { expect, test, type Page } from "@playwright/test";
import { openCockpit, typeQuestion, waitForCard } from "./fixtures/helpers";

const QUESTION = "What does withRetry do?";
/** Leans on the thread ("What about ..."), which is what sends a follow-up to the thread's files first. */
const FOLLOW_UP = "What about how withRetry works?";
/** Long enough, and enough about the loaded code, for the question gate to answer it on its own. */
const HEARD = "So what does the withRetry function actually do when an attempt fails?";

/** What the test model says when it is shown code to explain. Words like "gives up" are not in the function. */
const REPLY =
  "withRetry runs the task it is given and hands back the result as soon as one attempt works [1]. " +
  "When an attempt fails it waits a little longer each time before trying again [1]. " +
  "Once the attempts are used up it gives up and throws the last error [1].";

const SAID = REPLY.replaceAll(" [1]", "");

type Shown = {
  card: {
    say: string | null;
    answerMode?: string;
    flightTier?: string;
    citations: { kind: string; path?: string; line?: number; endLine?: number; label?: string }[];
    evidence?: { text: string; startLine: number; endLine: number }[];
  } | null;
  remaining: number;
  subscription: string;
  source: string;
};

function shown(page: Page): Promise<Shown> {
  return page.evaluate(() => {
    const state = window.useMeetHint?.getState() as unknown as {
      card: Shown["card"];
      extractRemaining: number;
      subscription: string;
      pack: { files: { path: string; content: string }[] };
    };
    return {
      card: state.card,
      remaining: state.extractRemaining,
      subscription: state.subscription,
      source: state.pack.files.find((file) => file.path === "src/exporter/retry.ts")?.content ?? "",
    };
  });
}

/** A model that explains when it is shown code, and declines every other prompt. Keeps what it was sent. */
async function explainingModel(page: Page) {
  await page.evaluate((reply) => {
    const prompts: string[] = [];
    (window as unknown as { __prompts: string[] }).__prompts = prompts;
    window.__mockCraftCard = async (payload) => {
      prompts.push(payload.instruction ?? "");
      return { say: (payload.instruction ?? "").startsWith("Explain what this code does") ? reply : "INSUFFICIENT" };
    };
  }, REPLY);
}

const prompts = (page: Page) => page.evaluate(() => (window as unknown as { __prompts: string[] }).__prompts);

test("a question asking what a function does is explained by the model and cited to the whole function", async ({ page }) => {
  await openCockpit(page);
  await explainingModel(page);
  await page.getByTestId("search-details-toggle").click();
  const before = await shown(page);

  await typeQuestion(page, QUESTION);
  const card = await waitForCard(page, { badge: "Explained from your code" });

  // The model's sentences, without its markers.
  await expect(card.getByTestId("card-say")).toHaveText(SAID);
  await expect(card.getByTestId("card-badge")).toHaveAttribute("data-kind", "explained");
  // Said plainly on the card: this is the model's wording, not a line checked against the file.
  await expect(card.getByTestId("explained-note")).toHaveText(
    "Written by the model from the cited code. Not checked word for word.",
  );
  await expect(card.getByTestId("answer-confidence")).toHaveText("Model explanation · 1 source");

  const after = await shown(page);
  expect(after.card?.say).toBe(SAID);
  expect(after.card?.answerMode).toBe("explained");
  expect(after.card?.flightTier).toBe("explain");

  // One citation: the file and the line range of the whole function.
  expect(after.card?.citations).toHaveLength(1);
  const cite = after.card!.citations[0]!;
  expect(cite.kind).toBe("file");
  expect(cite.path).toBe("src/exporter/retry.ts");
  expect(cite.label).toBe("withRetry");
  const lines = after.source.split("\n").slice(cite.line! - 1, cite.endLine!);
  expect(lines.some((line) => line.startsWith("export async function withRetry"))).toBe(true);
  expect(lines.at(-1)).toBe("}");
  expect(lines.join("\n")).toContain("throw lastError");
  // The evidence on the card is those lines, as the file has them.
  expect(after.card?.evidence).toHaveLength(1);
  expect(after.card!.evidence![0]!.text.replace(/\n$/, "")).toBe(lines.join("\n"));

  const chip = card.getByTestId("card-citation");
  await expect(chip).toHaveCount(1);
  await expect(chip).toContainText(`src/exporter/retry.ts:${cite.line}-${cite.endLine}`);
  // Not "Verified": the lines are what the model was shown, its wording was not checked.
  await expect(chip.getByTestId("cite-status")).toHaveText("Explained");

  // The citation opens the function it names. Another file is put in the viewer first, so the click is what brings it back.
  await page.evaluate(() =>
    (window.useMeetHint as unknown as { setState: (state: object) => void }).setState({ openFile: "README.md" }),
  );
  const viewer = page.getByTestId("file-viewer");
  await expect(viewer).not.toContainText("export async function withRetry");
  await expect(chip.getByRole("button")).toBeEnabled();
  await chip.getByRole("button").click();
  await expect(viewer).toContainText("export async function withRetry");
  for (const n of [cite.line!, cite.endLine!]) {
    await expect(page.locator(`[data-line="${n}"]`)).toHaveAttribute("data-cited", "true");
  }
  await expect(page.locator(`[data-line="${cite.line! - 1}"]`)).not.toHaveAttribute("data-cited", "true");

  // The model was asked once, with the ticket's sentence and the same lines that are cited.
  const sent = await prompts(page);
  expect(sent).toHaveLength(1);
  expect(sent[0]).toContain(
    "Explain what this code does based only on the implementation. Cite the file and lines. Do not invent behavior that is not in the code.",
  );
  expect(sent[0]).toContain(`[1] src/exporter/retry.ts lines ${cite.line}-${cite.endLine} (function withRetry)`);
  expect(sent[0]).toContain(lines.join("\n"));
  expect(sent[0]).toContain(`QUESTION: "${QUESTION}"`);

  // It is a model answer like any other: on the free plan it uses one of the day's answers.
  expect(before.subscription).toBe("free");
  expect(after.remaining).toBe(before.remaining - 1);

  const panel = page.getByTestId("search-details");
  await expect(panel.getByTestId("search-details-stage")).toHaveAttribute("data-stage", "explain");
  const row = panel.getByTestId("search-details-explain-window");
  await expect(row).toHaveAttribute("data-outcome", "answered");
  await expect(row.getByTestId("search-details-explain-outcome")).toHaveText("explained by the model");

  // "Why this answer?" shows the function, and says the wording is the model's.
  await card.getByTestId("card-why-toggle").click();
  await expect(card.getByTestId("card-why-note")).toContainText(
    "The model was shown this code and wrote the explanation from it.",
  );
  await expect(card.getByTestId("card-why-note")).toContainText("was not checked word for word");
  await expect(card.getByTestId("card-why-text")).toContainText("export async function withRetry");
  await expect(card.getByTestId("card-why-where")).toHaveText(`src/exporter/retry.ts:${cite.line}-${cite.endLine}`);
});

test("a question that asks for a line to cite never reaches the explanation model", async ({ page }) => {
  await openCockpit(page);
  await explainingModel(page);
  await page.getByTestId("search-details-toggle").click();

  await typeQuestion(page, "Why does that retry three times?");
  const card = await waitForCard(page, { badge: "From your files" });
  await expect(card.getByTestId("explained-note")).toHaveCount(0);
  await expect(card.getByTestId("card-citation").first().getByTestId("cite-status")).toHaveText("Verified");

  const panel = page.getByTestId("search-details");
  await expect(panel.getByTestId("search-details-intent")).toHaveAttribute("data-intent", "cite-or-silence");
  await expect(panel.getByTestId("search-details-explain-window")).toHaveCount(0);
  expect((await prompts(page)).filter((prompt) => prompt.startsWith("Explain what this code does"))).toEqual([]);
});

test("typed as a follow-up, it is still explained from the function and not looked up in the thread's files", async ({ page }) => {
  await openCockpit(page);
  await explainingModel(page);

  // An answered question first, so there is a thread to follow up on.
  await typeQuestion(page, "Why does that retry three times?");
  await waitForCard(page, { badge: "From your files" });

  await typeQuestion(page, FOLLOW_UP);
  const card = await waitForCard(page, { badge: "Explained from your code" });
  await expect(card.getByTestId("card-say")).toHaveText(SAID);
  const route = await page.evaluate(
    () => (window.useMeetHint?.getState() as unknown as { lastSearchRoute?: string }).lastSearchRoute,
  );
  expect(route).toBe("full");
  expect((await shown(page)).card?.citations[0]?.path).toBe("src/exporter/retry.ts");
});

/** A line as the listening path hands it to the store, through the question gate. */
function hear(page: Page, id: string, text: string) {
  return page.evaluate(
    (event) => {
      const store = window.useMeetHint?.getState() as unknown as {
        heard: (event: { id: string; role: "them"; text: string; speechMs: number }) => void;
      };
      store.heard({ ...event, role: "them", speechMs: 3000 });
    },
    { id, text },
  );
}

test("heard in a live meeting, the same question stays pure cite-or-silence: no model explains it", async ({ page }) => {
  await openCockpit(page);
  await explainingModel(page);
  await page.getByTestId("search-details-toggle").click();

  await hear(page, "live-1", HEARD);
  const card = page.getByTestId("card");
  await expect(card).toBeVisible({ timeout: 15000 });
  await expect.poll(async () => (await shown(page)).card?.query).toBe(HEARD);

  // Nothing in the files states this in words that can be cited, so the room is told nothing.
  const live = await shown(page);
  expect(live.card?.say).toBeNull();
  expect(live.card?.answerMode).not.toBe("explained");
  expect(live.card?.flightTier).toBe("silent");
  expect(live.card?.citations).toEqual([]);
  await expect(card.getByTestId("explained-note")).toHaveCount(0);
  await expect(page.getByTestId("silence-reason")).toHaveAttribute("data-kind", "not-stated");
  // The model that would have explained it was never shown the function.
  expect((await prompts(page)).filter((prompt) => prompt.startsWith("Explain what this code does"))).toEqual([]);

  // The panel says what the question was and why it was not explained.
  const panel = page.getByTestId("search-details");
  await expect(panel.getByTestId("search-details-intent")).toHaveAttribute("data-intent", "explain-code");
  const row = panel.getByTestId("search-details-explain-window");
  await expect(row).toHaveAttribute("data-outcome", "live");
  await expect(row).toContainText("not read");
  await expect(row.getByTestId("search-details-explain-outcome")).toHaveText(
    "asked in a live meeting, so it was answered from cited lines only",
  );

  // Taken from the transcript with nothing typed, it is still the room's question.
  await page.evaluate(() => {
    const hint = window.useMeetHint as unknown as { setState: (state: object) => void; getState: () => { search: () => Promise<void> } };
    hint.setState({ typedQuery: "", card: null });
    return hint.getState().search();
  });
  await expect.poll(async () => (await shown(page)).card?.query ?? null).not.toBeNull();
  expect((await shown(page)).card?.answerMode).not.toBe("explained");
  expect((await prompts(page)).filter((prompt) => prompt.startsWith("Explain what this code does"))).toEqual([]);

  // Asked on purpose, word for word the same question is explained, and the card is badged as that.
  await typeQuestion(page, HEARD);
  const asked = await waitForCard(page, { badge: "Explained from your code" });
  await expect(asked.getByTestId("card-say")).toHaveText(SAID);
  expect((await prompts(page)).filter((prompt) => prompt.startsWith("Explain what this code does"))).toHaveLength(1);
});

test("when the model has nothing to say about the function, the card is silent and says which function and why", async ({ page }) => {
  // The test model answers INSUFFICIENT to every prompt.
  await openCockpit(page);
  await page.getByTestId("search-details-toggle").click();
  const before = await shown(page);

  await typeQuestion(page, "What does mapSettlementRow do?");
  const reason = page.getByTestId("silence-reason");
  await expect(reason).toHaveAttribute("data-kind", "not-explained", { timeout: 15000 });
  await expect(reason.getByTestId("silence-headline")).toHaveText(
    "No explanation of this code could be given. Check top hits.",
  );
  await expect(reason.getByTestId("silence-detail")).toHaveText(
    /^The model read src\/exporter\/format\.ts:\d+-\d+ and gave no explanation of "mapSettlementRow"\. Nothing else found states what it does\.$/,
  );

  const after = await shown(page);
  expect(after.card?.say).toBeNull();
  expect(after.card?.citations).toEqual([]);
  // Nothing was said, so nothing was spent.
  expect(after.remaining).toBe(before.remaining);
  await expect(page.getByTestId("card").getByTestId("card-badge")).toHaveCount(0);

  const panel = page.getByTestId("search-details");
  await expect(panel.getByTestId("search-details-stage")).toHaveAttribute("data-stage", "silence");
  await expect(panel.getByTestId("search-details-silence")).toHaveText("not-explained");
  await expect(panel.getByTestId("search-details-explain-window")).toHaveAttribute("data-outcome", "declined");

  // The reason opens to the files that were read, and the function's file opens from there.
  await reason.getByTestId("card-reason").click();
  const hit = reason.getByTestId("card-considered-item").filter({ hasText: "src/exporter/format.ts" });
  await expect(hit).toBeVisible();
  await expect(page.getByTestId("file-viewer")).not.toContainText("export function mapSettlementRow");
  await hit.click();
  await expect(page.getByTestId("file-viewer")).toContainText("export function mapSettlementRow");
});

test("typed while Listen is on, the question is answered from cited lines only, and explained once the meeting is over", async ({ page }) => {
  await openCockpit(page);
  await explainingModel(page);
  await page.getByTestId("search-details-toggle").click();
  // What the Listen button does once the microphone is allowed, which this browser has no way to do.
  const listen = (on: boolean) =>
    page.evaluate((start) => {
      const store = window.useMeetHint?.getState() as unknown as { arm: () => void; disarm: () => void };
      if (start) store.arm();
      else store.disarm();
    }, on);
  const armed = () => page.evaluate(() => (window.useMeetHint?.getState() as unknown as { armed: boolean }).armed);

  await listen(true);
  expect(await armed()).toBe(true);

  await typeQuestion(page, QUESTION);
  // What the cited-line route has for this: the line that declares the function, checked against the file.
  const live = await waitForCard(page, { badge: "From your files" });
  await expect(live.getByTestId("explained-note")).toHaveCount(0);
  await expect(live.getByTestId("card-citation").first().getByTestId("cite-status")).toHaveText("Verified");
  expect((await shown(page)).card?.answerMode).toBe("docs");
  expect((await prompts(page)).filter((prompt) => prompt.startsWith("Explain what this code does"))).toEqual([]);
  await expect(page.getByTestId("search-details").getByTestId("search-details-explain-window")).toHaveAttribute(
    "data-outcome",
    "live",
  );

  await listen(false);
  expect(await armed()).toBe(false);

  await typeQuestion(page, QUESTION);
  const after = await waitForCard(page, { badge: "Explained from your code" });
  await expect(after.getByTestId("card-say")).toHaveText(SAID);
});
