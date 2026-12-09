import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { SYNTHESIS_LIMITS, validateSynthesisPayload } from "../../ai/synthesis-guard.server.ts";
import type { Hit, RepoPack } from "../../repo/types.ts";
import { routeSearchAnswer, type RoutedSearchAnswer } from "../answer-route.ts";
import type { CodeWindow } from "../code-window.ts";
import { verifyClaim } from "../evidence.ts";
import {
  EXPLAIN_CODE_CHARS,
  EXPLAIN_INSTRUCTION,
  EXPLAIN_MAX_SENTENCES,
  buildExplainPrompt,
  citedBlocks,
  explainCode,
  explainIntentOf,
  explainable,
  explanationFrom,
  firstSentences,
  windowsForPrompt,
} from "../explain-code.ts";
import { explainWindows, filesIn } from "../explain-window.ts";
import { generateAnswer, type SynthesisAsk } from "../generate-answer.ts";
import { buildChunks, retrieve } from "../retrieve.ts";
import { ZT_RIO } from "./fixtures/zt-rio.ts";

const CHUNKS = buildChunks(ZT_RIO);

/** The lines of a fixture file, 1-based and inclusive, as the file has them. */
function linesOf(path: string, from: number, to: number, pack: RepoPack = ZT_RIO): string {
  const file = pack.files.find((candidate) => candidate.path === path);
  assert.ok(file, `no ${path} in the pack`);
  return file.content
    .split("\n")
    .slice(from - 1, to)
    .join("\n");
}

/** Search, classify and extract for one question, the way the route does. */
async function read(question: string, pack: RepoPack = ZT_RIO, chunks = CHUNKS) {
  const hits = retrieve(question, chunks);
  const intent = explainIntentOf(question, chunks);
  const found = await explainWindows(intent, hits, filesIn(pack), { maxChars: EXPLAIN_CODE_CHARS });
  return { hits, intent, windows: found.windows };
}

type Call = Parameters<SynthesisAsk>[0];
type Reply = string | null | { text: string | null; reason?: string };

/** A model that answers from `reply` and keeps every request it was sent. */
function model(reply: (call: Call) => Reply) {
  const calls: Call[] = [];
  const ask: SynthesisAsk = async (payload) => {
    calls.push(payload);
    const said = reply(payload);
    return typeof said === "object" && said !== null ? said : { text: said };
  };
  return { ask, calls };
}

/** A routed answer without the fields that hold a clock reading. */
function stable(routed: RoutedSearchAnswer) {
  const { latency: _latency, progressive: _progressive, explain: _explain, ...rest } = routed;
  const { latencyMs: _latencyMs, ...card } = rest.card;
  return { ...rest, card };
}

/**
 * `stable`, without why a silent card is silent. A question about code that
 * was not explained says so in its own words; everything else about the card
 * and the route is what the cited-line stages made of it.
 */
function apartFromReason(routed: RoutedSearchAnswer) {
  const { card, ...rest } = stable(routed);
  const { reason: _reason, silence: _silence, ...said } = card;
  return { ...rest, card: said };
}

const RETRY_FAILED_EVENT = "What does retryFailedEvent do?";

/** Three sentences that describe the function and share almost no words with it. */
const EXPLANATION =
  "retryFailedEvent looks the event up by its id [1]. When that event is not marked as failed it stops and does nothing [1]. " +
  "Otherwise it hands the redelivery to retry, which keeps trying until it works or gives up [1].";

const EXPLANATION_SAID =
  "retryFailedEvent looks the event up by its id. When that event is not marked as failed it stops and does nothing. " +
  "Otherwise it hands the redelivery to retry, which keeps trying until it works or gives up.";

test("the prompt opens with the ticket's sentence and shows the whole function under its file and lines", async () => {
  assert.equal(
    EXPLAIN_INSTRUCTION,
    "Explain what this code does based only on the implementation. Cite the file and lines. Do not invent behavior that is not in the code.",
  );
  const { windows } = await read(RETRY_FAILED_EVENT);
  const prompt = buildExplainPrompt(RETRY_FAILED_EVENT, windows);
  assert.ok(prompt.startsWith(`${EXPLAIN_INSTRUCTION}\n`));
  // The heading is what the citation will say: the file and the lines.
  assert.ok(prompt.includes("[1] src/events/retryFailedEvent.ts lines 4-8 (function retryFailedEvent)\n"));
  // Every line of the function, first to last, exactly as the file has it.
  assert.ok(prompt.includes(linesOf("src/events/retryFailedEvent.ts", 4, 8)));
  assert.ok(prompt.includes("2 to 5 short, plain sentences"));
  assert.ok(prompt.endsWith(`QUESTION: "${RETRY_FAILED_EVENT}"`));
  // Nothing from outside the window: not the imports above it, not another file.
  assert.ok(!prompt.includes("import { retry }"));
  assert.ok(!prompt.includes("MAX_RETRY_ATTEMPTS"));
});

test("a window that is part of a longer declaration, or only uses the name, says so in its heading", async () => {
  const used = await read("What does EventTable do?");
  assert.equal(used.windows[0]?.found, "use");
  assert.ok(
    buildExplainPrompt("What does EventTable do?", used.windows).includes(
      "[1] src/pages/EventsPage.tsx lines 4-12 (function EventsPage. The name asked about is used here. Its own declaration is not in the loaded files)\n",
    ),
  );

  const file = await read("Walk me through limits.ts");
  assert.ok(
    buildExplainPrompt("Walk me through limits.ts", file.windows).includes(
      "[1] src/config/limits.ts lines 1-15 (the whole file)\n",
    ),
  );

  const whole = (await read(RETRY_FAILED_EVENT)).windows[0]!;
  const part: CodeWindow = { ...whole, complete: false, declared: { startLine: 4, endLine: 90 } };
  assert.ok(
    buildExplainPrompt(RETRY_FAILED_EVENT, [part]).includes(
      "(part of function retryFailedEvent, which spans lines 4 to 90. The rest is not shown)\n",
    ),
  );
});

test("an explanation comes back as two to five sentences with the function's file and line range", async () => {
  const { windows } = await read(RETRY_FAILED_EVENT);
  const { ask, calls } = model(() => EXPLANATION);
  const result = await explainCode(RETRY_FAILED_EVENT, windows, performance.now(), { pack: ZT_RIO, ask });

  assert.equal(calls.length, 1);
  assert.equal(calls[0]!.policy, "explain");
  assert.equal(calls[0]!.query, RETRY_FAILED_EVENT);
  assert.ok(result.ok);
  const { answer } = result;
  assert.equal(answer.say, EXPLANATION_SAID);
  assert.equal(answer.say.split(/(?<=\.)\s/).length, 3);
  assert.equal(answer.answerMode, "explained");
  assert.equal(answer.usedEvidence, true);

  // The citation is the extracted function: its file and its first and last line.
  assert.equal(answer.citations.length, 1);
  const citation = answer.citations[0]!;
  assert.equal(citation.kind, "file");
  assert.ok(citation.kind === "file");
  assert.equal(citation.path, "src/events/retryFailedEvent.ts");
  assert.equal(citation.line, 4);
  assert.equal(citation.endLine, 8);
  assert.equal(citation.label, "retryFailedEvent");

  // And it points at evidence that is those lines of the loaded file, character for character.
  assert.equal(answer.evidence?.length, 1);
  const evidence = answer.evidence![0]!;
  assert.ok(evidence.kind === "text");
  assert.equal(citation.evidenceId, evidence.id);
  assert.equal(evidence.startLine, 4);
  assert.equal(evidence.endLine, 8);
  assert.equal(evidence.text.replace(/\n$/, ""), linesOf("src/events/retryFailedEvent.ts", 4, 8));
  assert.equal(evidence.symbol, "retryFailedEvent");
  // No verification ran, and none is reported.
  assert.equal(result.timing.verifyMs, 0);
});

test("the explanation's words do not have to be in the file: the cited-line check would refuse the same reply", async () => {
  const { windows, hits } = await read(RETRY_FAILED_EVENT);
  const { ask } = model(() => EXPLANATION);
  const explained = await explainCode(RETRY_FAILED_EVENT, windows, performance.now(), { pack: ZT_RIO, ask });
  assert.ok(explained.ok);

  // "looks", "hands", "keeps", "gives" are nowhere in the function.
  const check = verifyClaim(explained.answer.say, explained.answer.evidence!);
  assert.equal(check.ok, false);

  // The grounded stage, given the very same reply about the very same code, stays silent. It is unchanged.
  const grounded = await generateAnswer(RETRY_FAILED_EVENT, hits, performance.now(), { pack: ZT_RIO, ask });
  assert.equal(grounded.ok, false);
  assert.ok(!grounded.ok && grounded.reason === "insufficient");

  // The explanation stage has no way to run that check.
  const source = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "explain-code.ts"), "utf8");
  assert.ok(!/import[^;]*\bverifyClaim\b/.test(source));
  assert.ok(!/\bverifyClaim\(/.test(source));
});

test("a long reply is cut to five sentences, and its markers, backticks and label are removed", () => {
  const seven = "One [1]. Two [1]. Three [1]. Four [1]. Five [1]. Six [1]. Seven [1].";
  assert.equal(explanationFrom(seven), "One. Two. Three. Four. Five.");
  assert.equal(EXPLAIN_MAX_SENTENCES, 5);

  assert.equal(
    explanationFrom("Explanation: `retry` runs the callback, e.g. a redelivery, up to `attempts` times.[1] It sleeps 2 ** attempt * 250 ms between tries [1][2]."),
    "retry runs the callback, e.g. a redelivery, up to attempts times. It sleeps 2 ** attempt * 250 ms between tries.",
  );
  // An index into an array is code, not a citation.
  assert.equal(explanationFrom("It returns items[0] when the list has one entry [1]."), "It returns items[0] when the list has one entry.");
  assert.deepEqual(citedBlocks("It returns items[0] when the list has one entry [1]."), [1]);
  assert.deepEqual(citedBlocks("First [2]. Then [1, 2]. Last [1][3]."), [2, 1, 3]);
  assert.deepEqual(citedBlocks("No markers here."), []);

  // File names, decimals and member access do not end a sentence. "etc." does only before a capital.
  assert.equal(firstSentences("It reads retry.ts and options.retries. Then waits 1.5 s. Done.", 2), "It reads retry.ts and options.retries. Then waits 1.5 s.");
  assert.equal(firstSentences("It logs, sleeps, etc. and returns. Then exits.", 1), "It logs, sleeps, etc. and returns.");
  assert.equal(firstSentences("It logs, sleeps, etc. Then it exits. Done.", 1), "It logs, sleeps, etc.");
  assert.equal(firstSentences("Only one sentence", 5), "Only one sentence");
});

test("two things asked about are shown as two blocks, and the reply's markers decide which are cited", async () => {
  const question = "Explain retryFailedEvent and SidebarListItem";
  const { windows } = await read(question);
  assert.deepEqual(
    windows.map((window) => window.symbol),
    ["retryFailedEvent", "SidebarListItem"],
  );
  const prompt = buildExplainPrompt(question, windows);
  assert.ok(prompt.includes("[1] src/events/retryFailedEvent.ts lines 4-8 (function retryFailedEvent)\n"));
  assert.ok(prompt.includes("[2] src/components/SidebarListItem.tsx lines 3-9 (function SidebarListItem)\n"));
  assert.ok(prompt.includes("Cite by ending each sentence with [1] or [2]."));

  const where = (result: Awaited<ReturnType<typeof explainCode>>) => {
    assert.ok(result.ok);
    return result.answer.citations.map((cite) => (cite.kind === "file" ? `${cite.path}:${cite.line}-${cite.endLine}` : ""));
  };
  const both = model(() => "The first sends a failed event again [1]. The second draws one row of the sidebar [2].");
  assert.deepEqual(where(await explainCode(question, windows, 0, { pack: ZT_RIO, ask: both.ask })), [
    "src/events/retryFailedEvent.ts:4-8",
    "src/components/SidebarListItem.tsx:3-9",
  ]);
  const second = model(() => "It draws one row of the sidebar and calls onSelect when clicked [2].");
  assert.deepEqual(where(await explainCode(question, windows, 0, { pack: ZT_RIO, ask: second.ask })), [
    "src/components/SidebarListItem.tsx:3-9",
  ]);
  // A reply with no marker, or one that names a block that was never shown, is cited to everything shown.
  for (const reply of ["The first resends an event. The second draws a row.", "Both are small helpers [7]."]) {
    const unmarked = model(() => reply);
    assert.deepEqual(where(await explainCode(question, windows, 0, { pack: ZT_RIO, ask: unmarked.ask })), [
      "src/events/retryFailedEvent.ts:4-8",
      "src/components/SidebarListItem.tsx:3-9",
    ]);
  }
});

test("with nothing to show, or nothing that can be cited, the model is not asked", async () => {
  const { ask, calls } = model(() => EXPLANATION);
  assert.deepEqual(await explainCode(RETRY_FAILED_EVENT, [], 0, { pack: ZT_RIO, ask }), { ok: false, reason: "insufficient" });

  const { windows } = await read(RETRY_FAILED_EVENT);
  const whole = windows[0]!;
  // Lines found only by position: the name asked about is not in them.
  const byPosition: CodeWindow = { ...whole, found: "line", kind: "lines", symbol: null };
  assert.equal(explainable(whole), true);
  assert.equal(explainable(byPosition), false);
  assert.deepEqual(await explainCode(RETRY_FAILED_EVENT, [byPosition], 0, { pack: ZT_RIO, ask }), {
    ok: false,
    reason: "insufficient",
  });
  // The file changed, or was removed, after the window was read: there are no lines to cite.
  const edited: RepoPack = {
    ...ZT_RIO,
    files: ZT_RIO.files.map((file) =>
      file.path === whole.path ? { ...file, content: `// edited\n${file.content}` } : file,
    ),
  };
  assert.deepEqual(await explainCode(RETRY_FAILED_EVENT, windows, 0, { pack: edited, ask }), {
    ok: false,
    reason: "insufficient",
  });
  assert.deepEqual(await explainCode(RETRY_FAILED_EVENT, windows, 0, { pack: { ...ZT_RIO, files: [] }, ask }), {
    ok: false,
    reason: "insufficient",
  });
  assert.equal(calls.length, 0);
});

test("a model that fails or returns nothing sayable is reported, never turned into an explanation", async () => {
  const { windows } = await read(RETRY_FAILED_EVENT);
  const run = (reply: Reply) => explainCode(RETRY_FAILED_EVENT, windows, 0, { pack: ZT_RIO, ask: model(() => reply).ask });

  const timeout = await run({ text: null, reason: "timeout" });
  assert.ok(!timeout.ok && timeout.reason === "error");
  assert.equal(timeout.message, "timeout");

  const empty = await run("   ");
  assert.ok(!empty.ok && empty.reason === "error");

  for (const reply of ["INSUFFICIENT", "Insufficient.", "[1]", "``` ```"]) {
    const declined = await run(reply);
    assert.ok(!declined.ok, reply);
    assert.equal(declined.reason, "insufficient", reply);
  }
});

test("the prompt stays inside what the server accepts, however long the functions are", async () => {
  const body = Array.from({ length: 118 }, (_, i) => `  total += weigh(input[${i}], ${"x".repeat(96)});`);
  const long = (name: string) => [`export function ${name}(input: number[]) {`, "  let total = 0;", ...body, "  return total;", "}", ""].join("\n");
  const pack: RepoPack = {
    id: "long",
    name: "long",
    description: "two long functions",
    commits: [],
    files: [
      { path: "src/first.ts", language: "ts", content: long("scoreFirst") },
      { path: "src/second.ts", language: "ts", content: long("scoreSecond") },
    ],
  };
  const question = "Explain scoreFirst and scoreSecond";
  const { windows } = await read(question, pack, buildChunks(pack));
  assert.equal(windows.length, 2);
  for (const window of windows) assert.ok(window.text.length <= EXPLAIN_CODE_CHARS);
  assert.ok(windows[0]!.text.length + windows[1]!.text.length > EXPLAIN_CODE_CHARS);

  // Both do not fit, so only the first is shown, whole. A window is never cut here.
  const shown = windowsForPrompt(windows);
  assert.deepEqual(shown, [windows[0]]);
  const { ask, calls } = model(() => "It adds up a weight for each input and returns the total [1].");
  const result = await explainCode(question, windows, 0, { pack, ask });
  assert.ok(result.ok);
  assert.deepEqual(
    result.answer.citations.map((cite) => (cite.kind === "file" ? cite.path : "")),
    ["src/first.ts"],
  );
  const prompt = calls[0]!.prompt;
  assert.ok(prompt.includes(windows[0]!.text));
  assert.ok(!prompt.includes("scoreSecond("));
  assert.ok(prompt.length < SYNTHESIS_LIMITS.maxPromptChars);
  assert.doesNotThrow(() => validateSynthesisPayload({ prompt, query: question, policy: "explain" }));
});

test("the intent is read from the chunks search may use, and only for a question that asks to explain", () => {
  assert.equal(explainIntentOf(RETRY_FAILED_EVENT, CHUNKS).kind, "explain-code");
  assert.equal(explainIntentOf("Why does that retry three times?", CHUNKS).kind, "cite-or-silence");
  assert.equal(explainIntentOf("Explain the refund policy", CHUNKS).kind, "cite-or-silence");
  // A function in an excluded file is not in the material the question is checked against.
  assert.deepEqual(explainIntentOf(RETRY_FAILED_EVENT, CHUNKS, ["src/events/**"]), {
    kind: "cite-or-silence",
    reason: "not-in-code",
    pattern: "what-does",
  });
  // Not phrased as a request to explain: settled from the wording, without reading a chunk.
  const untouchable = new Proxy([] as typeof CHUNKS, {
    get(target, key) {
      if (key === "length") return 0;
      throw new Error(`the chunks were read (${String(key)})`);
    },
  });
  assert.equal(explainIntentOf("How many times is a failed event retried?", untouchable).kind, "cite-or-silence");
});

// ---------------------------------------------------------------------------
// The route

/** Routes one question the way the cockpit does: search, classify, then answer. */
async function route(
  question: string,
  reply: (call: Call) => Reply,
  extra: Partial<Parameters<typeof routeSearchAnswer>[3]> & { hits?: Hit[]; noIntent?: boolean } = {},
) {
  const { hits: given, noIntent, ...opts } = extra;
  const hits = given ?? retrieve(question, CHUNKS);
  const { ask, calls } = model(reply);
  const routed = await routeSearchAnswer(question, hits, performance.now(), {
    pack: ZT_RIO,
    ask,
    ...(noIntent ? {} : { intent: explainIntentOf(question, CHUNKS) }),
    ...opts,
  });
  return { routed, calls, hits };
}

test("a question that asks what a function does is answered by the explanation stage, cited to the function", async () => {
  const { routed, calls } = await route(RETRY_FAILED_EVENT, () => EXPLANATION);

  // One model call, the explanation prompt, and nothing after it.
  assert.deepEqual(
    calls.map((call) => call.policy),
    ["explain"],
  );
  assert.equal(routed.tier, "explain");
  assert.equal(routed.card.say, EXPLANATION_SAID);
  assert.equal(routed.card.answerMode, "explained");
  assert.equal(routed.card.usedEvidence, true);
  assert.equal(routed.card.silence, undefined);
  assert.deepEqual(
    routed.card.citations.map((cite) => (cite.kind === "file" ? `${cite.path}:${cite.line}-${cite.endLine}` : cite.kind)),
    ["src/events/retryFailedEvent.ts:4-8"],
  );
  assert.equal(routed.card.evidence?.length, 1);
  assert.equal(routed.explain?.outcome, "answered");
  assert.equal(routed.explain?.found?.windows[0]?.symbol, "retryFailedEvent");
  // A model answer like any other: it counts against the daily limit, and it is timed.
  assert.equal(routed.consumeQuota, true);
  assert.equal(routed.llmBypassed, undefined);
  assert.ok(routed.latency.explainMs != null && routed.latency.explainMs >= 0);
  assert.equal(routed.latency.verifyMs, 0);
});

test("each of the ticket's names is explained from its own declaration", async () => {
  const expected: Array<[string, string]> = [
    ["What does retry do?", "src/lib/retry.ts:1-13"],
    ["What does retryFailedEvent do?", "src/events/retryFailedEvent.ts:4-8"],
    ["How does SidebarListItem work?", "src/components/SidebarListItem.tsx:3-9"],
    ["Explain the retry function", "src/lib/retry.ts:1-13"],
    ["Walk me through limits.ts", "src/config/limits.ts:1-15"],
  ];
  for (const [question, where] of expected) {
    const { routed, calls } = await route(question, () => "It does what its lines say [1]. Nothing else is shown here [1].");
    assert.equal(routed.tier, "explain", question);
    assert.equal(calls.length, 1, question);
    assert.deepEqual(
      routed.card.citations.map((cite) => (cite.kind === "file" ? `${cite.path}:${cite.line}-${cite.endLine}` : cite.kind)),
      [where],
      question,
    );
    // What the model was shown is what is cited: the cited lines are in the prompt, whole.
    const [path, range] = where.split(":") as [string, string];
    const [from, to] = range.split("-").map(Number) as [number, number];
    assert.ok(calls[0]!.prompt.includes(linesOf(path, from, to)), question);
  }
});

test("every other question takes the route it always took: the stage is never reached", async () => {
  const questions = [
    "Why does that retry three times?",
    "How many times are failed events retried?",
    "Explain the refund policy",
    "What does GitHub do?",
    "What is the weather in Tokyo today?",
  ];
  for (const question of questions) {
    assert.equal(explainIntentOf(question, CHUNKS).kind, "cite-or-silence", question);
    const reply = () => "INSUFFICIENT";
    const withIntent = await route(question, reply);
    const without = await route(question, reply, { noIntent: true });
    assert.equal(withIntent.routed.explain, undefined, question);
    assert.ok(!withIntent.calls.some((call) => call.policy === "explain"), question);
    assert.deepEqual(
      withIntent.calls.map((call) => [call.policy, call.prompt]),
      without.calls.map((call) => [call.policy, call.prompt]),
      question,
    );
    assert.deepEqual(stable(withIntent.routed), stable(without.routed), question);
  }
});

test("with no code window the stage is skipped and the cited-line stages answer exactly as they did", async () => {
  // The best hit is the runbook, which is prose: there is no function to show.
  const runbook = retrieve("Failed events are retried three times before the on-call engineer is paged", CHUNKS).find(
    (hit) => hit.path === "docs/runbook.md",
  );
  assert.ok(runbook);
  const proseFirst = (question: string) => [runbook, ...retrieve(question, CHUNKS)];
  // The function's file is not loaded: nothing can be read for it.
  const unloaded: RepoPack = { ...ZT_RIO, files: ZT_RIO.files.filter((file) => !file.path.startsWith("src/")) };

  const cases: Array<{ name: string; extra: Parameters<typeof route>[2]; skipped: string; reason: string }> = [
    {
      name: "top hit is prose",
      extra: { hits: proseFirst(RETRY_FAILED_EVENT) },
      skipped: "top-hit-not-code",
      reason: 'The closest match is not code, so "retryFailedEvent" was not explained. Nothing found states what it does.',
    },
    {
      name: "file not loaded",
      extra: { pack: unloaded },
      skipped: "no-source",
      reason:
        'The code for "retryFailedEvent" could not be read from the loaded files, so it was not explained. Nothing found states what it does.',
    },
  ];
  for (const { name, extra, skipped, reason } of cases) {
    // A model that would explain anything it is shown. It is never shown the function.
    const reply = (call: Call) => (call.policy === "explain" ? EXPLANATION : "INSUFFICIENT");
    const withIntent = await route(RETRY_FAILED_EVENT, reply, extra);
    const without = await route(RETRY_FAILED_EVENT, reply, { ...extra, noIntent: true });
    assert.equal(withIntent.routed.explain?.outcome, "no-window", name);
    assert.equal(withIntent.routed.explain?.found?.skipped, skipped, name);
    assert.ok(!withIntent.calls.some((call) => call.policy === "explain"), name);
    assert.deepEqual(
      withIntent.calls.map((call) => [call.policy, call.prompt]),
      without.calls.map((call) => [call.policy, call.prompt]),
      name,
    );
    assert.deepEqual(apartFromReason(withIntent.routed), apartFromReason(without.routed), name);
    // A document-led question stays with the cited-line silence. A missing
    // source file is the failed explanation, and that reason names the code.
    if (skipped === "top-hit-not-code") {
      assert.equal(withIntent.routed.tier, "silent", name);
      assert.equal(withIntent.routed.card.silence, without.routed.card.silence, name);
      assert.equal(withIntent.routed.card.reason, without.routed.card.reason, name);
    } else {
      assert.equal(withIntent.routed.tier, "silent", name);
      assert.equal(withIntent.routed.card.silence, "not-explained", name);
      assert.equal(withIntent.routed.card.reason, reason, name);
      assert.equal(without.routed.card.silence, "not-stated", name);
    }
  }

  // Where the cited-line stages have an answer, it is the card, word for word, and nothing is said about explaining.
  const reply = (call: Call) => (call.policy === "explain" ? EXPLANATION : "INSUFFICIENT");
  const cited = await route("What does retry do?", reply, { hits: proseFirst("What does retry do?") });
  const before = await route("What does retry do?", reply, { hits: proseFirst("What does retry do?"), noIntent: true });
  assert.equal(cited.routed.explain?.outcome, "no-window");
  assert.ok(cited.routed.card.say);
  assert.notEqual(cited.routed.card.answerMode, "explained");
  assert.equal(cited.routed.card.reason, undefined);
  assert.deepEqual(stable(cited.routed), stable(before.routed));

  // No hits at all is silence before any stage, as it always was.
  const none = await route(RETRY_FAILED_EVENT, () => EXPLANATION, { hits: [] });
  assert.equal(none.calls.length, 0);
  assert.equal(none.routed.card.say, null);
  assert.equal(none.routed.card.silence, "no-match");
  assert.equal(none.routed.explain, undefined);
});

test("with the daily limit spent no model is asked: the composer answers or the card is silent, as before", async () => {
  const spent = await route(RETRY_FAILED_EVENT, () => EXPLANATION, { localOnly: "quota" });
  const before = await route(RETRY_FAILED_EVENT, () => EXPLANATION, { localOnly: "quota", noIntent: true });
  assert.equal(spent.calls.length, 0);
  assert.equal(spent.routed.consumeQuota, false);
  assert.equal(spent.routed.modelSkipped, "quota");
  assert.notEqual(spent.routed.tier, "explain");
  assert.deepEqual(spent.routed.explain, { outcome: "model-skipped" });
  assert.deepEqual(stable(spent.routed), stable(before.routed));

  const thread = await route(RETRY_FAILED_EVENT, () => EXPLANATION, { localOnly: "thread" });
  assert.equal(thread.calls.length, 0);
  assert.equal(thread.routed.modelSkipped, "thread");
});

test("when the model cannot be reached it is asked once: the composer stands in, or the card says why it is silent", async () => {
  const down = () => ({ text: null, reason: "timeout" });
  const NO_REPLY = "The model did not respond in time. Check your connection and ask again.";

  // The files state nothing citable about this function, so the card is silent and says the model is why.
  const silent = await route(RETRY_FAILED_EVENT, down);
  // Asked once. Not a second and third twelve-second wait on the cited-line stages.
  assert.deepEqual(
    silent.calls.map((call) => call.policy),
    ["explain"],
  );
  assert.equal(silent.routed.explain?.outcome, "unreachable");
  assert.equal(silent.routed.tier, "silent");
  assert.equal(silent.routed.consumeQuota, false);
  assert.equal(silent.routed.card.say, null);
  assert.equal(silent.routed.card.silence, "transport");
  assert.equal(silent.routed.card.reason, NO_REPLY);

  // Here the offline composer has a cited line. It answers, and the card says it stood in for the model.
  const stoodIn = await route("What does retry do?", down);
  const offline = await route("What does retry do?", down, { noIntent: true });
  assert.deepEqual(
    stoodIn.calls.map((call) => call.policy),
    ["explain"],
  );
  assert.equal(stoodIn.routed.explain?.outcome, "unreachable");
  assert.equal(stoodIn.routed.tier, "localCard");
  assert.equal(stoodIn.routed.consumeQuota, false);
  assert.equal(stoodIn.routed.card.answerMode, "docs");
  assert.equal(stoodIn.routed.card.say, offline.routed.card.say);
  assert.deepEqual(stoodIn.routed.card.citations, offline.routed.card.citations);
  assert.equal(stoodIn.routed.card.modelFallback, NO_REPLY);
});

test("when the model returns nothing sayable the cited-line stages run next, unchanged", async () => {
  const reply = () => "INSUFFICIENT";
  for (const question of [RETRY_FAILED_EVENT, "What does retry do?"]) {
    const declined = await route(question, reply);
    const before = await route(question, reply, { noIntent: true });

    assert.equal(declined.calls[0]!.policy, "explain", question);
    assert.equal(declined.routed.explain?.outcome, "declined", question);
    // After the explanation stage, exactly the calls the old route makes, with the same prompts.
    assert.deepEqual(
      declined.calls.slice(1).map((call) => [call.policy, call.prompt]),
      before.calls.map((call) => [call.policy, call.prompt]),
      question,
    );
    // And the same card, tier and quota. Only "no model was needed" differs, because one was asked,
    // and why a silent card is silent.
    const { llmBypassed: asked, ...after } = apartFromReason(declined.routed);
    const { llmBypassed: _unasked, ...old } = apartFromReason(before.routed);
    assert.deepEqual(after, old, question);
    assert.notEqual(asked, true, question);
  }
  // The two questions leave by different doors. Silence, which says the model read the function and where it is:
  const silent = (await route(RETRY_FAILED_EVENT, reply)).routed;
  assert.equal(silent.tier, "silent");
  assert.equal(silent.card.silence, "not-explained");
  assert.equal(
    silent.card.reason,
    'The model read src/events/retryFailedEvent.ts:4-8 and gave no explanation of "retryFailedEvent". Nothing else found states what it does.',
  );
  assert.equal(silent.consumeQuota, false);
  // And the composer's line, which is an ordinary cited answer with nothing about explaining on it.
  const spoken = (await route("What does retry do?", reply)).routed;
  assert.equal(spoken.tier, "localCard");
  assert.equal(spoken.card.reason, undefined);
  assert.equal(spoken.card.answerMode, "docs");
});

test("a failed model call is not reported as the model declining", async () => {
  // The explanation call fails in a way the next stages may not (a 500), so they are tried.
  const flaky = (call: Call) => (call.policy === "explain" ? { text: null, reason: "OpenAI 500" } : "INSUFFICIENT");
  const recovered = await route(RETRY_FAILED_EVENT, flaky);
  assert.deepEqual(
    recovered.calls.map((call) => call.policy),
    ["explain", "extract", "synthesize"],
  );
  assert.equal(recovered.routed.explain?.outcome, "unreachable");
  assert.equal(recovered.routed.card.silence, "not-explained");
  assert.equal(
    recovered.routed.card.reason,
    'The model call that would have explained "retryFailedEvent" did not complete. Nothing found states what it does.',
  );

  // Every call fails: the model is why nothing is said, and the reason is how to fix that.
  const down = await route(RETRY_FAILED_EVENT, () => ({ text: null, reason: "OpenAI 500" }));
  assert.equal(down.routed.explain?.outcome, "unreachable");
  assert.equal(down.routed.card.silence, "transport");
  assert.equal(down.routed.card.reason, "OpenAI returned an error (500). Ask again in a moment.");
});

test("left without an intent, the route is pure cite-or-silence: this is what a live meeting gets", async () => {
  // A model that would explain anything, and answers every other prompt with the same unverifiable prose.
  const eager = () => EXPLANATION;
  // What the cited-line stages make of each: nothing citable, except for the one the composer has a line for.
  const questions: Array<[string, "silent" | "localCard"]> = [
    [RETRY_FAILED_EVENT, "silent"],
    ["How does SidebarListItem work?", "silent"],
    ["Walk me through limits.ts", "silent"],
    ["What does retry do?", "localCard"],
  ];
  for (const [question, tier] of questions) {
    assert.equal(explainIntentOf(question, CHUNKS).kind, "explain-code", question);
    const live = await route(question, eager, { noIntent: true });
    assert.equal(live.routed.tier, tier, question);
    assert.ok(!live.calls.some((call) => call.policy === "explain"), question);
    assert.equal(live.routed.explain, undefined, question);
    assert.notEqual(live.routed.card.answerMode, "explained", question);
    assert.notEqual(live.routed.card.silence, "not-explained", question);
    // The model's explanation never reaches the room: what is said was checked against a cited line, or nothing is.
    assert.notEqual(live.routed.card.say, EXPLANATION_SAID, question);
    assert.equal(Boolean(live.routed.card.say), tier === "localCard", question);
    assert.equal(live.routed.card.citations.length > 0, tier === "localCard", question);

    // The same question, asked on purpose, is explained.
    const asked = await route(question, eager);
    assert.equal(asked.routed.tier, "explain", question);
    assert.equal(asked.routed.card.answerMode, "explained", question);
  }
});

test("route: a function and a type that differ only in case, the function asked about is the one explained", async () => {
  const pack = {
    id: "case",
    name: "case",
    description: "",
    commits: [],
    files: [
      {
        path: "src/windows.ts",
        language: "ts",
        content: [
          "export type ExplainWindows = {",
          "  windows: string[];",
          "};",
          "",
          "export async function explainWindows(names: string[]): Promise<ExplainWindows> {",
          "  return { windows: names.filter((name) => name.length > 0) };",
          "}",
          "",
        ].join("\n"),
      },
    ],
  };
  const chunks = buildChunks(pack as never);
  const question = "What does explainWindows do?";
  const { ask, calls } = model(() => "It keeps the names that are not empty and returns them as windows. [1]");
  const routed = await routeSearchAnswer(question, retrieve(question, chunks), performance.now(), {
    pack: pack as unknown as RepoPack,
    ask,
    intent: explainIntentOf(question, chunks),
  });
  assert.equal(routed.tier, "explain");
  assert.deepEqual(
    routed.card.citations.map((cite) => (cite.kind === "file" ? `${cite.path}:${cite.line}-${cite.endLine}` : cite.kind)),
    ["src/windows.ts:5-7"],
  );
  assert.equal(calls.length, 1);
  assert.match(calls[0]!.prompt, /function explainWindows/);
});
