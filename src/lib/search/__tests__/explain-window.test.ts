import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { buildSpaceMaterialView } from "../../context/material-view.ts";
import type { Hit, RepoPack } from "../../repo/types.ts";
import type { CodeWindow } from "../code-window.ts";
import { classifyIntent } from "../explain-intent.ts";
import { EXPLAIN_MAX_WINDOWS, explainWindows, filesIn, type ExplainWindows } from "../explain-window.ts";
import { buildChunks, retrieve } from "../retrieve.ts";
import {
  buildSearchDebug,
  clearSearchDebugLog,
  explainOutcomeLine,
  explainWindowLine,
  explainWindowNotes,
  explainWindowsLine,
  reportSearchDebug,
} from "../search-debug.ts";
import { ZT_RIO } from "./fixtures/zt-rio.ts";

const CHUNKS = buildChunks(ZT_RIO);
const FILES = filesIn(ZT_RIO);

function contentOf(pack: RepoPack, path: string): string {
  const file = pack.files.find((candidate) => candidate.path === path);
  assert.ok(file, `no ${path} in the pack`);
  return file.content;
}

/** Search, classify and extract, the way the cockpit does for one question. */
async function ask(question: string, pack: RepoPack = ZT_RIO, chunks = CHUNKS): Promise<ExplainWindows & { hits: Hit[] }> {
  const hits = retrieve(question, chunks);
  const intent = classifyIntent(question, { chunks, appNames: [pack.name] });
  return { ...(await explainWindows(intent, hits, filesIn(pack))), hits };
}

/** One window, checked against the file it says it came from. */
function only(found: ExplainWindows, pack: RepoPack = ZT_RIO): CodeWindow {
  assert.equal(found.skipped, null);
  assert.equal(found.windows.length, 1);
  const window = found.windows[0]!;
  const lines = contentOf(pack, window.path).split("\n");
  assert.equal(window.text, lines.slice(window.startLine - 1, window.endLine).join("\n"));
  assert.equal(window.citation.path, window.path);
  assert.equal(window.citation.line, window.startLine);
  return window;
}

test("the names in the ticket each get their whole declaration, with path and lines", async () => {
  const cases: Array<[string, string, [number, number], string]> = [
    ["What does retryFailedEvent do?", "src/events/retryFailedEvent.ts", [4, 8], "retryFailedEvent"],
    // The comment above the function comes with it.
    ["How does retry work?", "src/lib/retry.ts", [1, 13], "retry"],
    ["Explain SidebarListItem", "src/components/SidebarListItem.tsx", [3, 9], "SidebarListItem"],
    ["Walk me through sidebar list item", "src/components/SidebarListItem.tsx", [3, 9], "SidebarListItem"],
    ["What is the purpose of the retry handler?", "src/events/handlers.ts", [3, 5], "retryHandler"],
    // A method, a handler declared inside a component, a default export.
    ["What does redeliver do?", "src/config/limits.ts", [12, 14], "EventQueue.redeliver"],
    ["What does handleRetryClick do?", "src/pages/EventsPage.tsx", [6, 10], "handleRetryClick"],
    ["Explain the Sidebar component", "src/components/Sidebar/index.tsx", [3, 11], "Sidebar"],
  ];
  for (const [question, path, lines, symbol] of cases) {
    const window = only(await ask(question));
    assert.equal(window.path, path, question);
    assert.deepEqual([window.startLine, window.endLine], lines, question);
    assert.equal(window.symbol, symbol, question);
    assert.equal(window.parser, "ast", question);
    assert.equal(window.complete, true, question);
    assert.deepEqual(window.citation, { kind: "file", path, line: lines[0], endLine: lines[1], label: "" }, question);
  }
});

/** A function too long for any one search chunk to hold. */
const LONG: RepoPack = {
  id: "long",
  name: "long",
  description: "",
  commits: [],
  files: [
    {
      path: "src/events/drainQueue.ts",
      language: "ts",
      content: [
        'import type { EventQueue } from "../config/limits";',
        "",
        "/** Sends everything waiting in the queue, oldest first. */",
        "export async function drainQueue(queue: EventQueue, limit: number): Promise<number> {",
        "  let sent = 0;",
        ...Array.from({ length: 70 }, (_, index) => `  sent += await deliverBatch${index}(queue, limit);`),
        "  return sent;",
        "}",
        "",
        "export function queueDepth(queue: EventQueue): number {",
        "  return queue.size;",
        "}",
        "",
      ].join("\n"),
    },
  ],
};

test("a function longer than a search chunk is returned whole, where no chunk holds it", async () => {
  const chunks = buildChunks(LONG);
  const found = await ask("What does drainQueue do?", LONG, chunks);
  const first = "export async function drainQueue";
  const last = "  return sent;\n}";

  assert.ok(found.hits.length > 0);
  for (const hit of found.hits) {
    assert.ok(hit.text.split("\n").length <= 28);
    assert.ok(!(hit.text.includes(first) && hit.text.includes(last)), "a chunk held the whole function");
  }

  const window = only(found, LONG);
  assert.deepEqual([window.path, window.startLine, window.endLine], ["src/events/drainQueue.ts", 3, 77]);
  assert.ok(window.text.includes(first) && window.text.endsWith(last));
  assert.equal(window.complete, true);

  // The same question with a smaller limit: the first 40 lines, and it says the function goes on.
  const hits = retrieve("What does drainQueue do?", chunks);
  const intent = classifyIntent("What does drainQueue do?", { chunks });
  const cut = only(await explainWindows(intent, hits, filesIn(LONG), { maxLines: 40 }), LONG);
  assert.deepEqual([cut.startLine, cut.endLine, cut.complete], [4, 43, false]);
  assert.deepEqual(cut.declared, { startLine: 4, endLine: 77 });
});

test("a question that asks for a line to cite gets no window", async () => {
  for (const question of [
    "Why does that retry three times?",
    "Where is MAX_RETRY_ATTEMPTS set?",
    "How many times are failed events retried?",
    "Explain the refund policy",
    "What does zt-rio do?",
  ]) {
    const found = await ask(question);
    assert.deepEqual([found.windows, found.skipped], [[], "not-explain-code"], question);
  }
});

test("no window unless the top hit is source code", async () => {
  const question = "What does retryFailedEvent do?";
  const intent = classifyIntent(question, { chunks: CHUNKS });
  const hits = retrieve(question, CHUNKS);
  const prose = { ...CHUNKS.find((chunk) => chunk.path === "docs/runbook.md")!, score: 9 } as Hit;
  const commit = { ...hits[0]!, kind: "why", path: "git", sha: "abc1234" } as Hit;

  assert.equal((await explainWindows(intent, [], FILES)).skipped, "no-hits");
  assert.deepEqual(await explainWindows(intent, [prose, ...hits], FILES), { windows: [], skipped: "top-hit-not-code" });
  assert.deepEqual(await explainWindows(intent, [commit, ...hits], FILES), { windows: [], skipped: "top-hit-not-code" });
  assert.equal((await explainWindows(intent, hits, FILES)).skipped, null);
});

test("the window comes from the file that declares the name, whichever code file ranks first", async () => {
  const question = "What does retryFailedEvent do?";
  const intent = classifyIntent(question, { chunks: CHUNKS });
  const hits = retrieve(question, CHUNKS);
  const caller = hits.find((hit) => hit.path === "src/events/handlers.ts");
  const mock = hits.find((hit) => hit.path === "src/events/__tests__/retryFailedEvent.test.ts");
  assert.ok(caller && mock);

  // A file that only calls it ranks first: the window is still the declaration.
  const behindCaller = only(await explainWindows(intent, [caller, ...hits.filter((hit) => hit !== caller)], FILES));
  assert.deepEqual([behindCaller.path, behindCaller.startLine, behindCaller.endLine], ["src/events/retryFailedEvent.ts", 4, 8]);

  // The test's stand-in of the same name ranks first: a file that is not a test still comes before it.
  const behindMock = only(await explainWindows(intent, [mock, ...hits.filter((hit) => hit !== mock)], FILES));
  assert.deepEqual([behindMock.path, behindMock.startLine, behindMock.endLine], ["src/events/retryFailedEvent.ts", 4, 8]);
});

test("between two files that declare the same name, the one search ranked higher is used", async () => {
  const body = (verb: string) => [`export function retry(job: Job) {`, `  return ${verb}(job);`, "}", ""].join("\n");
  const pack: RepoPack = {
    id: "two",
    name: "two",
    description: "",
    commits: [],
    files: [
      { path: "src/exporter/retry.ts", language: "ts", content: body("exportAgain") },
      { path: "src/importer/retry.ts", language: "ts", content: body("importAgain") },
    ],
  };
  const chunks = buildChunks(pack);
  const question = "What does retry do?";
  const intent = classifyIntent(question, { chunks });
  const hits = retrieve(question, chunks);
  assert.equal(hits.length, 2);
  for (const first of hits) {
    const window = only(await explainWindows(intent, [first, ...hits.filter((hit) => hit !== first)], filesIn(pack)), pack);
    assert.equal(window.path, first.path);
    assert.equal(window.symbol, "retry");
  }
});

test("a file asked for by name is the window when it fits", async () => {
  const window = only(await ask("Walk me through limits.ts"));
  assert.deepEqual([window.kind, window.path, window.startLine, window.endLine, window.complete], [
    "file",
    "src/config/limits.ts",
    1,
    15,
    true,
  ]);
});

test("a name the code uses but does not declare gives the function that uses it", async () => {
  const window = only(await ask("What does EventTable do?"));
  assert.deepEqual([window.path, window.symbol, window.found, window.startLine, window.endLine], [
    "src/pages/EventsPage.tsx",
    "EventsPage",
    "use",
    4,
    12,
  ]);
});

test("two things asked about get a window each, up to the limit", async () => {
  const question = "Explain retryFailedEvent and SidebarListItem";
  const found = await ask(question);
  assert.equal(EXPLAIN_MAX_WINDOWS, 2);
  assert.deepEqual(
    found.windows.map((window) => [window.symbol, window.path]),
    [
      ["retryFailedEvent", "src/events/retryFailedEvent.ts"],
      ["SidebarListItem", "src/components/SidebarListItem.tsx"],
    ],
  );

  const intent = classifyIntent(question, { chunks: CHUNKS });
  const one = await explainWindows(intent, found.hits, FILES, { maxWindows: 1 });
  assert.deepEqual(one.windows.map((window) => window.symbol), ["retryFailedEvent"]);

  // Two names for the same lines are one window.
  const same = await ask("Explain limits.ts and MAX_RETRY_ATTEMPTS");
  assert.equal(same.windows.length, 1);
});

test("when the file's text is not loaded there is no window, and it says so", async () => {
  const question = "What does retryFailedEvent do?";
  const intent = classifyIntent(question, { chunks: CHUNKS });
  const found = await explainWindows(intent, retrieve(question, CHUNKS), () => null);
  assert.deepEqual(found, { windows: [], skipped: "no-source" });
});

test("when the named file cannot be read, the function around the top hit is given", async () => {
  const question = "What does retryFailedEvent do?";
  const intent = classifyIntent(question, { chunks: CHUNKS });
  const hits = retrieve(question, CHUNKS).filter((hit) => hit.path === "src/events/handlers.ts");
  // Only the caller's file is loaded.
  const files = filesIn({ ...ZT_RIO, files: ZT_RIO.files.filter((file) => file.path === "src/events/handlers.ts") });
  const window = only(await explainWindows(intent, hits, files));
  assert.deepEqual([window.path, window.symbol, window.found, window.startLine, window.endLine], [
    "src/events/handlers.ts",
    "retryHandler",
    "use",
    3,
    5,
  ]);
});

test("files are found in the pack and in a space's material", () => {
  assert.equal(FILES("src/lib/retry.ts")?.content, contentOf(ZT_RIO, "src/lib/retry.ts"));
  assert.equal(FILES("src/missing.ts"), null);
  assert.equal(filesIn(undefined)("src/lib/retry.ts"), null);

  const material = buildSpaceMaterialView({
    workspaceId: "w",
    spaceId: "s",
    primaryContextId: "c",
    memberContextIds: ["c"],
    pack: ZT_RIO,
    sources: [],
  });
  const file = filesIn(ZT_RIO, material)("src/lib/retry.ts");
  assert.equal(file?.content, contentOf(ZT_RIO, "src/lib/retry.ts"));
  // A file with no source row has no source id to put on a citation.
  assert.equal(file?.sourceId, undefined);
});

test("search's hits and chunks are read and left exactly as they were", async () => {
  const question = "What does retryFailedEvent do?";
  const hits = retrieve(question, CHUNKS);
  const before = JSON.stringify(hits);
  const chunksBefore = JSON.stringify(CHUNKS);
  const frozen = Object.freeze(hits.map((hit) => Object.freeze({ ...hit }))) as readonly Hit[];

  const found = await explainWindows(classifyIntent(question, { chunks: CHUNKS }), frozen, FILES);
  assert.equal(found.windows.length, 1);
  assert.equal(JSON.stringify(hits), before);
  assert.equal(JSON.stringify(CHUNKS), chunksBefore);
  // The same search again gives the same hits: nothing about ranking moved.
  assert.equal(JSON.stringify(retrieve(question, CHUNKS)), before);
  assert.equal(JSON.stringify(buildChunks(ZT_RIO)), chunksBefore);
});

test("only the explanation stage and the two reports read the window", () => {
  const here = dirname(fileURLToPath(import.meta.url));
  // The extractor, its caller, the stage that explains the window, the router
  // that runs that stage, and the record that reports it.
  const allowed = new Set(["code-window.ts", "explain-window.ts", "explain-code.ts", "answer-route.ts", "search-debug.ts"]);
  const readers: string[] = [];
  for (const folder of ["..", "../../repo", "../../context"]) {
    for (const name of readdirSync(join(here, folder))) {
      if (!name.endsWith(".ts") || name.endsWith(".test.ts") || allowed.has(name)) continue;
      const source = readFileSync(join(here, folder, name), "utf8");
      if (/from\s+["'][^"']*(?:code-window|explain-window)(?:\.ts)?["']/.test(source)) readers.push(name);
    }
  }
  // Retrieval, the composer and the cited-line model stages are in these
  // folders. None of them is given a window: they read the chunks they always did.
  assert.deepEqual(readers, []);
});

test("a question in a live meeting is recorded as explain-code that was answered from cited lines only", () => {
  const question = "What does retryFailedEvent do?";
  const hits = retrieve(question, CHUNKS);
  // In a live meeting: routed without its intent, so the record works the intent out and says why nothing was explained.
  const live = buildSearchDebug({ query: question, chunks: CHUNKS, ranked: hits, sent: hits, stage: "silence", live: true });
  assert.equal(live.intent.kind, "explain-code");
  assert.deepEqual(live.explainWindows, { windows: [], skipped: null, outcome: "live" });
  assert.equal(explainWindowsLine(live.explainWindows!), "not read");
  assert.equal(explainOutcomeLine("live"), "asked in a live meeting, so it was answered from cited lines only");

  // A live question that asks for a line to cite has nothing to say about explaining.
  const cited = "Why does that retry three times?";
  const citedHits = retrieve(cited, CHUNKS);
  const plain = buildSearchDebug({ query: cited, chunks: CHUNKS, ranked: citedHits, sent: citedHits, stage: "localCard", live: true });
  assert.equal(plain.intent.kind, "cite-or-silence");
  assert.equal("explainWindows" in plain, false);

  assert.equal(explainOutcomeLine("unreachable"), "the model call did not complete");
});

test("the search record reports where each window is and what came of it, and never its text", async () => {
  const question = "What does retryFailedEvent do?";
  const hits = retrieve(question, CHUNKS);
  const plain = buildSearchDebug({ query: question, chunks: CHUNKS, ranked: hits, sent: hits, stage: "localCard" });
  // A caller that did not route on the intent has nothing to report.
  assert.equal("explainWindows" in plain, false);

  const found = await explainWindows(plain.intent, hits, FILES);
  const record = buildSearchDebug({
    query: question,
    chunks: CHUNKS,
    ranked: hits,
    sent: hits,
    stage: "explainCode",
    intent: plain.intent,
    explain: { found, outcome: "answered" },
  });
  assert.deepEqual(record.explainWindows, {
    outcome: "answered",
    skipped: null,
    windows: [
      {
        path: "src/events/retryFailedEvent.ts",
        startLine: 4,
        endLine: 8,
        symbol: "retryFailedEvent",
        kind: "function",
        parser: "ast",
        found: "declaration",
        complete: true,
        declared: { startLine: 4, endLine: 8 },
      },
    ],
  });
  assert.ok(!JSON.stringify(record).includes("EventQueue.load(eventId)"));

  const printed: string[] = [];
  const info = console.info;
  const flag = process.env.DEBUG_SEARCH;
  process.env.DEBUG_SEARCH = "true";
  console.info = (line: string) => void printed.push(line);
  try {
    reportSearchDebug({
      query: question,
      chunks: CHUNKS,
      ranked: hits,
      sent: hits,
      stage: "explainCode",
      intent: plain.intent,
      explain: { found, outcome: "answered" },
    });
    reportSearchDebug({
      query: question,
      chunks: CHUNKS,
      ranked: hits,
      sent: hits,
      stage: "localCard",
      intent: plain.intent,
      explain: { outcome: "model-skipped" },
    });
  } finally {
    console.info = info;
    if (flag === undefined) delete process.env.DEBUG_SEARCH;
    else process.env.DEBUG_SEARCH = flag;
    clearSearchDebugLog();
  }
  assert.deepEqual(
    printed.filter((line) => /^\[search\] (?:intent|explain window|answered by)/.test(line)),
    [
      "[search] answered by: explainCode",
      "[search] intent: explain-code (what-does): retryFailedEvent, function, declared in src/events/retryFailedEvent.ts",
      "[search] explain window: src/events/retryFailedEvent.ts:4-8, retryFailedEvent, whole function, 5 lines, from the syntax tree. explained by the model.",
      "[search] answered by: localCard",
      "[search] intent: explain-code (what-does): retryFailedEvent, function, declared in src/events/retryFailedEvent.ts",
      "[search] explain window: not read. no model was asked for this question.",
    ],
  );
});

test("one line says what a window is, or why there is none", async () => {
  const lineFor = async (question: string, pack = ZT_RIO, chunks = CHUNKS, options?: { maxLines?: number }) => {
    const hits = retrieve(question, chunks);
    const found = await explainWindows(classifyIntent(question, { chunks }), hits, filesIn(pack), options);
    return explainWindowsLine(explainWindowNotes(found));
  };
  assert.equal(await lineFor("Walk me through limits.ts"), "src/config/limits.ts:1-15, whole file, 15 lines");
  assert.equal(
    await lineFor("What does EventTable do?"),
    "src/pages/EventsPage.tsx:4-12, EventsPage, whole function, where the name is used, 9 lines, from the syntax tree",
  );
  assert.equal(
    await lineFor("What is the purpose of RetryPolicy?"),
    "src/config/limits.ts:3, RetryPolicy, whole type, 1 line, from the syntax tree",
  );
  assert.equal(
    await lineFor("Explain retryFailedEvent and SidebarListItem"),
    "src/events/retryFailedEvent.ts:4-8, retryFailedEvent, whole function, 5 lines, from the syntax tree; " +
      "src/components/SidebarListItem.tsx:3-9, SidebarListItem, whole function, 7 lines, from the syntax tree",
  );
  assert.equal(
    await lineFor("What does drainQueue do?", LONG, buildChunks(LONG), { maxLines: 40 }),
    "src/events/drainQueue.ts:4-43, drainQueue, part of function 4-77, 40 lines, from the syntax tree",
  );
  assert.equal(await lineFor("Why does that retry three times?"), "none: the question asks for a line to cite");
  assert.equal(
    explainWindowsLine({ windows: [], skipped: "top-hit-not-code" }),
    "none: the top hit is not code",
  );
  assert.equal(
    explainWindowLine({
      path: "db/report.sql",
      startLine: 180,
      endLine: 259,
      symbol: null,
      kind: "lines",
      parser: "none",
      found: "line",
      complete: false,
      declared: null,
    }),
    "db/report.sql:180-259, lines around it, no declaration found, 80 lines",
  );
});
