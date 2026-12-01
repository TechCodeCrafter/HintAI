import assert from "node:assert/strict";
import { test } from "node:test";
import {
  CODE_WINDOW_FALLBACK_LINES,
  CODE_WINDOW_MAX_LINES,
  clearCodeWindowCache,
  extractCodeWindow,
  extractFileWindow,
  type CodeWindow,
} from "../code-window.ts";

const RETRY_PATH = "src/events/retryFailedEvent.ts";
const RETRY = [
  'import { retry } from "../lib/retry";',
  'import type { FailedEvent } from "./types";',
  "",
  "const MAX_ATTEMPTS = 3;",
  "",
  "/**",
  " * Sends a failed event again, up to three times.",
  " */",
  "export async function retryFailedEvent(event: FailedEvent): Promise<boolean> {",
  '  const note = "a } in a string, and a { too";',
  "  const pattern = /[{}]+/;",
  "  const label = `event ${event.id} { not a block`;",
  "  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {",
  "    const sent = await retry(() => send(event, { note, pattern, label }));",
  "    if (sent) return true;",
  "  }",
  "  return false;",
  "}",
  "",
  "// Unrelated note.",
  "",
  "export const send = async (event: FailedEvent, options: object): Promise<boolean> => {",
  '  const response = await post("/events", { event, options });',
  "  return response.ok;",
  "};",
  "",
  "export function backoff(attempt: number): number;",
  "export function backoff(attempt: number, base: number): number;",
  "export function backoff(attempt: number, base = 400): number {",
  "  return base * 2 ** attempt;",
  "}",
  "",
  "export default function main() {",
  "  return retryFailedEvent;",
  "}",
  "",
].join("\n");

const QUEUE_PATH = "src/events/EventQueue.ts";
const QUEUE = [
  "export class EventQueue {",
  "  private items: FailedEvent[] = [];",
  "",
  "  /** Loads one event. */",
  "  static async load(id: string): Promise<FailedEvent | null> {",
  "    return db.events.find(id);",
  "  }",
  "",
  "  redeliver = async (event: FailedEvent) => {",
  "    await post(event);",
  "  };",
  "",
  "  get size(): number {",
  "    return this.items.length;",
  "  }",
  "",
  "  #drain(): void {",
  "    this.items = [];",
  "  }",
  "",
  "  @logged()",
  "  flush(): void {",
  "    this.#drain();",
  "  }",
  "}",
  "",
  "export class DeadLetters {",
  "  load(id: string) {",
  "    return this.store.get(id);",
  "  }",
  "}",
  "",
].join("\n");

const SIDEBAR_PATH = "src/components/SidebarListItem.tsx";
const SIDEBAR = [
  'import { memo, useCallback } from "react";',
  "",
  "type Props = { label: string; onRetry: (id: string) => void };",
  "",
  "export function SidebarListItem({ label, onRetry }: Props) {",
  "  const handleRetryClick = useCallback(async () => {",
  "    await onRetry(label);",
  "  }, [label, onRetry]);",
  "",
  "  return (",
  '    <li className="item">',
  "      <span>Don't retry {label} yet {\"}\"}</span>",
  "      <button onClick={handleRetryClick}>Retry</button>",
  "    </li>",
  "  );",
  "}",
  "",
  "export const SidebarList = memo(function SidebarList({ items }: { items: string[] }) {",
  "  return <ul>{items.map((item) => <li key={item}>{item}</li>)}</ul>;",
  "});",
  "",
  "export const handlers = {",
  "  onOpen() {",
  '    return "open";',
  "  },",
  "  onClose: () => {",
  '    return "closed";',
  "  },",
  "};",
  "",
  "module.exports.legacy = function () {",
  "  return handlers;",
  "};",
  "",
].join("\n");

/** The window's text and offset are exactly the file's lines `startLine..endLine`. */
function assertIsLinesOf(window: CodeWindow, content: string): void {
  const lines = content.split("\n");
  assert.equal(window.text, lines.slice(window.startLine - 1, window.endLine).join("\n"));
  assert.equal(content.slice(window.startOffset, window.startOffset + window.text.length), window.text);
  assert.equal(window.citation.kind, "file");
  assert.equal(window.citation.path, window.path);
  assert.equal(window.citation.line, window.startLine);
  assert.equal(window.citation.endLine, window.endLine > window.startLine ? window.endLine : undefined);
}

async function windowOf(
  path: string,
  content: string,
  ask: { symbol?: string; line?: number },
  options?: Parameters<typeof extractCodeWindow>[1],
): Promise<CodeWindow> {
  const window = await extractCodeWindow({ path, content, ...ask }, options);
  assert.ok(window, `no window for ${JSON.stringify(ask)} in ${path}`);
  assertIsLinesOf(window, content);
  return window;
}

function range(window: CodeWindow): [number, number] {
  return [window.startLine, window.endLine];
}

test("a name gives the whole function, with its doc comment, path and line range", async () => {
  const window = await windowOf(RETRY_PATH, RETRY, { symbol: "retryFailedEvent" });

  assert.deepEqual(range(window), [6, 18]);
  assert.ok(window.text.startsWith("/**\n * Sends a failed event again"));
  assert.ok(window.text.endsWith("  return false;\n}"));
  assert.equal(window.symbol, "retryFailedEvent");
  assert.equal(window.kind, "function");
  assert.equal(window.parser, "ast");
  assert.equal(window.found, "declaration");
  assert.equal(window.complete, true);
  assert.deepEqual(window.declared, { startLine: 9, endLine: 18 });
  assert.equal(window.language, "ts");
  assert.deepEqual(window.citation, { kind: "file", path: RETRY_PATH, line: 6, endLine: 18, label: "" });
});

test("a line inside a function gives the same whole function", async () => {
  // Braces in a string, a regular expression and a template do not end it early.
  for (const line of [9, 10, 11, 12, 14, 17, 18]) {
    const window = await windowOf(RETRY_PATH, RETRY, { line });
    assert.deepEqual(range(window), [6, 18], `line ${line}`);
    assert.equal(window.symbol, "retryFailedEvent");
    assert.equal(window.found, "line");
    assert.equal(window.complete, true);
  }
});

test("the source id is carried onto the window and its citation", async () => {
  const window = await extractCodeWindow({ path: RETRY_PATH, content: RETRY, symbol: "send", sourceId: "repo-a" });
  assert.equal(window?.sourceId, "repo-a");
  assert.equal(window?.citation.sourceId, "repo-a");
});

test("common JavaScript and TypeScript ways to declare a function", async () => {
  const cases: Array<[string, string, string, [number, number], string, CodeWindow["kind"]]> = [
    // An arrow function in an exported const. The note two lines above it is not its comment.
    [RETRY_PATH, RETRY, "send", [22, 25], "send", "function"],
    // Overload signatures come with the body they belong to.
    [RETRY_PATH, RETRY, "backoff", [27, 31], "backoff", "function"],
    [RETRY_PATH, RETRY, "main", [33, 35], "main", "function"],
    // A function passed through a wrapper.
    [SIDEBAR_PATH, SIDEBAR, "SidebarList", [18, 20], "SidebarList", "function"],
    [SIDEBAR_PATH, SIDEBAR, "handleRetryClick", [6, 8], "handleRetryClick", "function"],
    // Functions in an object.
    [SIDEBAR_PATH, SIDEBAR, "onOpen", [23, 25], "handlers.onOpen", "method"],
    [SIDEBAR_PATH, SIDEBAR, "handlers.onClose", [26, 28], "handlers.onClose", "function"],
    // CommonJS.
    [SIDEBAR_PATH, SIDEBAR, "legacy", [31, 33], "legacy", "function"],
    // A component.
    [SIDEBAR_PATH, SIDEBAR, "SidebarListItem", [5, 16], "SidebarListItem", "function"],
  ];
  for (const [path, content, symbol, lines, named, kind] of cases) {
    const window = await windowOf(path, content, { symbol });
    assert.deepEqual(range(window), lines, symbol);
    assert.equal(window.symbol, named, symbol);
    assert.equal(window.kind, kind, symbol);
    assert.equal(window.parser, "ast", symbol);
    assert.equal(window.complete, true, symbol);
  }
});

test("export default, with a name and without one", async () => {
  const named = await windowOf("src/a.ts", "const a = 1;\n\nexport default async function run() {\n  return a;\n}\n", {
    line: 4,
  });
  assert.deepEqual([named.symbol, ...range(named)], ["run", 3, 5]);

  const arrow = await windowOf("src/b.ts", "export default async () => {\n  return 1;\n};\n", { line: 2 });
  assert.deepEqual([arrow.symbol, arrow.kind, ...range(arrow)], ["default", "function", 1, 3]);

  const anonymous = await windowOf("src/c.js", "export default function () {\n  return 1;\n}\n", { symbol: "default" });
  assert.deepEqual([anonymous.symbol, ...range(anonymous)], ["default", 1, 3]);
});

test("class methods: by name, by Class.method, static, arrow property, getter, private, decorated", async () => {
  const cases: Array<[{ symbol?: string; line?: number }, [number, number], string]> = [
    [{ symbol: "EventQueue.load" }, [4, 7], "EventQueue.load"],
    // Two classes have a `load`. The first is taken, unless a line says which.
    [{ symbol: "load" }, [4, 7], "EventQueue.load"],
    [{ symbol: "load", line: 29 }, [28, 30], "DeadLetters.load"],
    [{ symbol: "DeadLetters.load" }, [28, 30], "DeadLetters.load"],
    [{ symbol: "redeliver" }, [9, 11], "EventQueue.redeliver"],
    [{ symbol: "size" }, [13, 15], "EventQueue.size"],
    [{ symbol: "#drain" }, [17, 19], "EventQueue.#drain"],
    // The decorator is part of the method.
    [{ symbol: "flush" }, [21, 24], "EventQueue.flush"],
    // A line in a method gives the method, not the class around it.
    [{ line: 6 }, [4, 7], "EventQueue.load"],
    [{ line: 23 }, [21, 24], "EventQueue.flush"],
    [{ line: 10 }, [9, 11], "EventQueue.redeliver"],
  ];
  for (const [ask, lines, named] of cases) {
    const window = await windowOf(QUEUE_PATH, QUEUE, ask);
    assert.deepEqual(range(window), lines, JSON.stringify(ask));
    assert.equal(window.symbol, named, JSON.stringify(ask));
    assert.equal(window.kind, "method", JSON.stringify(ask));
    assert.equal(window.complete, true);
  }

  const whole = await windowOf(QUEUE_PATH, QUEUE, { symbol: "EventQueue" });
  assert.deepEqual([whole.kind, ...range(whole)], ["class", 1, 25]);
  // A line of the class that is in no method gives the class.
  const field = await windowOf(QUEUE_PATH, QUEUE, { line: 2 });
  assert.deepEqual([field.kind, field.symbol, ...range(field)], ["class", "EventQueue", 1, 25]);
});

test("JSX text with an apostrophe and a brace does not move the end of a component", async () => {
  for (const line of [10, 12, 13, 15]) {
    const window = await windowOf(SIDEBAR_PATH, SIDEBAR, { line });
    assert.deepEqual([window.symbol, ...range(window)], ["SidebarListItem", 5, 16], `line ${line}`);
  }
  // A line in the handler declared inside the component gives the handler.
  const handler = await windowOf(SIDEBAR_PATH, SIDEBAR, { line: 7 });
  assert.deepEqual([handler.symbol, ...range(handler)], ["handleRetryClick", 6, 8]);
});

test("types, enums, top-level values and functions in a store", async () => {
  const content = [
    "/** How often to try. */",
    "export interface RetryPolicy {",
    "  attempts: number;",
    "}",
    "",
    "export enum Outcome {",
    "  Sent,",
    "  Dropped,",
    "}",
    "",
    "export const LIMITS = {",
    "  attempts: 3,",
    "  delayMs: 400,",
    "};",
    "",
    "export const useEvents = create<State>((set, get) => ({",
    "  events: [],",
    "  retryAll: async () => {",
    "    for (const event of get().events) await retryFailedEvent(event);",
    "    set({ events: [] });",
    "  },",
    "}));",
    "",
    "app.post(\"/retry\", async (req, res) => {",
    "  const done = await retryFailedEvent(req.body);",
    "  res.json({ done });",
    "});",
    "",
  ].join("\n");
  const path = "src/config/limits.ts";

  const policy = await windowOf(path, content, { symbol: "RetryPolicy" });
  assert.deepEqual([policy.kind, ...range(policy)], ["type", 1, 4]);
  const outcome = await windowOf(path, content, { symbol: "Outcome" });
  assert.deepEqual([outcome.kind, ...range(outcome)], ["type", 6, 9]);
  const limits = await windowOf(path, content, { symbol: "LIMITS" });
  assert.deepEqual([limits.kind, ...range(limits)], ["variable", 11, 14]);

  // A function that is a property of an object returned from a call.
  const retryAll = await windowOf(path, content, { symbol: "retryAll" });
  assert.deepEqual([retryAll.kind, ...range(retryAll)], ["function", 18, 21]);
  assert.deepEqual(range(await windowOf(path, content, { line: 19 })), [18, 21]);
  const store = await windowOf(path, content, { symbol: "useEvents" });
  assert.deepEqual([store.kind, ...range(store)], ["function", 16, 22]);

  // A route handler has no name. The statement that registers it is the window.
  const route = await windowOf(path, content, { line: 25 });
  assert.deepEqual([route.kind, route.symbol, ...range(route)], ["statement", null, 24, 27]);
});

test("a name the file uses but does not declare gives the function that uses it", async () => {
  // `retry` is imported. The import is not a use; the call inside the function is.
  const retry = await windowOf(RETRY_PATH, RETRY, { symbol: "retry" });
  assert.deepEqual([retry.symbol, retry.found, ...range(retry)], ["retryFailedEvent", "use", 6, 18]);

  const post = await windowOf(RETRY_PATH, RETRY, { symbol: "post" });
  assert.deepEqual([post.symbol, post.found, ...range(post)], ["send", "use", 22, 25]);

  // A value declared inside a function is one of that function's lines.
  const sent = await windowOf(RETRY_PATH, RETRY, { symbol: "sent" });
  assert.deepEqual([sent.symbol, sent.found, ...range(sent)], ["retryFailedEvent", "use", 6, 18]);
});

test("a value that a callback helped compute is one of the function's lines, not a function", async () => {
  const content = [
    "export function EventList({ events }: Props) {",
    "  const rows = events.map((event) => {",
    "    const label = event.id.slice(0, 8);",
    "    return <Row key={event.id} label={label} />;",
    "  });",
    "  const total = useMemo(() => {",
    "    return events.length;",
    "  }, [events]);",
    "  const onRetry = useCallback(() => {",
    "    retryAll(events);",
    "  }, [events]);",
    "  return <ul onClick={onRetry}>{rows}{total}</ul>;",
    "}",
    "",
  ].join("\n");
  const path = "src/components/EventList.tsx";
  // Lines inside `.map(...)` and `useMemo(...)` belong to the component.
  for (const line of [3, 4, 7]) {
    const window = await windowOf(path, content, { line });
    assert.deepEqual([window.symbol, ...range(window)], ["EventList", 1, 13], `line ${line}`);
  }
  for (const symbol of ["rows", "total"]) {
    const window = await windowOf(path, content, { symbol });
    assert.deepEqual([window.symbol, window.found, ...range(window)], ["EventList", "use", 1, 13], symbol);
  }
  // `useCallback` hands back the function it is given, so `onRetry` is one.
  const handler = await windowOf(path, content, { line: 10 });
  assert.deepEqual([handler.symbol, ...range(handler)], ["onRetry", 9, 11]);
});

test("a one-line constant is returned by name, and is not what a line is said to be inside", async () => {
  const byName = await windowOf(RETRY_PATH, RETRY, { symbol: "MAX_ATTEMPTS" });
  assert.deepEqual([byName.kind, byName.text], ["variable", "const MAX_ATTEMPTS = 3;"]);
  assert.equal(byName.citation.endLine, undefined);

  const byLine = await windowOf(RETRY_PATH, RETRY, { line: 4 });
  assert.equal(byLine.kind, "lines");
  assert.equal(byLine.parser, "ast");
  assert.equal(byLine.symbol, null);
  assert.equal(byLine.complete, false);
  // The file is shorter than a fallback window, so all of it is given.
  assert.deepEqual(range(byLine), [1, 35]);
});

function longFunction(bodyLines: number): string {
  const body = Array.from({ length: bodyLines }, (_, index) => `  total += step${index}(input);`);
  return [
    "// Totals every step.",
    "export function sumSteps(input: number): number {",
    "  let total = 0;",
    ...body,
    "  return total;",
    "}",
    "",
    "export function after() {",
    "  return 1;",
    "}",
    "",
  ].join("\n");
}

test("a function longer than the limit is cut to the limit and says so", async () => {
  const content = longFunction(300);
  const path = "src/long.ts";
  // Lines 2..305 are the function; line 1 is its comment.
  const declared = { startLine: 2, endLine: 305 };

  const byName = await windowOf(path, content, { symbol: "sumSteps" });
  assert.equal(CODE_WINDOW_MAX_LINES, 120);
  assert.deepEqual(range(byName), [2, 121]);
  assert.equal(byName.complete, false);
  assert.deepEqual(byName.declared, declared);
  assert.deepEqual(byName.citation, { kind: "file", path, line: 2, endLine: 121, label: "" });

  // A line near the top is reached from the first line.
  assert.deepEqual(range(await windowOf(path, content, { line: 60 })), [2, 121]);
  // A line further down gets the lines around it.
  const middle = await windowOf(path, content, { line: 180 });
  assert.deepEqual(range(middle), [120, 239]);
  assert.equal(middle.symbol, "sumSteps");
  assert.equal(middle.found, "line");
  assert.equal(middle.complete, false);
  assert.deepEqual(middle.declared, declared);
  // Near the end the window stops at the function's last line and is still full size.
  assert.deepEqual(range(await windowOf(path, content, { line: 250 })), [186, 305]);
  assert.deepEqual(range(await windowOf(path, content, { line: 305 })), [186, 305]);
});

test("the limit is configurable", async () => {
  const content = longFunction(300);
  const path = "src/long.ts";

  const eighty = await windowOf(path, content, { symbol: "sumSteps" }, { maxLines: 80 });
  assert.deepEqual([...range(eighty), eighty.complete], [2, 81, false]);

  const whole = await windowOf(path, content, { symbol: "sumSteps" }, { maxLines: 400 });
  assert.deepEqual([...range(whole), whole.complete], [1, 305, true]);

  // With room for the code but not its comment, the comment is left out.
  const exact = await windowOf(path, content, { symbol: "sumSteps" }, { maxLines: 304 });
  assert.deepEqual([...range(exact), exact.complete], [2, 305, true]);

  // A character limit drops lines from the end.
  const short = await windowOf(path, content, { symbol: "sumSteps" }, { maxLines: 400, maxChars: 500 });
  assert.equal(short.startLine, 2);
  assert.ok(short.text.length <= 500);
  assert.ok(short.endLine < 305);
  assert.equal(short.complete, false);
});

test("a file the parser refuses is read by pattern instead", async () => {
  // `const broken = ;` is a syntax error: there is no syntax tree for this file.
  const content = [
    "const broken = ;",
    "",
    "/** Sends it again. */",
    "export function retryFailedEvent(event) {",
    "  if (!event) {",
    "    return false;",
    "  }",
    "  return send(event);",
    "}",
    "",
    "export const send = (event) => {",
    "  return post(event);",
    "};",
    "",
  ].join("\n");

  const byName = await windowOf("src/broken.ts", content, { symbol: "retryFailedEvent" });
  assert.equal(byName.parser, "scan");
  assert.deepEqual([byName.kind, byName.symbol, byName.complete, ...range(byName)], ["function", "retryFailedEvent", true, 3, 9]);

  const byLine = await windowOf("src/broken.ts", content, { line: 12 });
  assert.equal(byLine.parser, "scan");
  assert.deepEqual([byLine.symbol, ...range(byLine)], ["send", 11, 13]);
});

test("read by pattern, a function runs to the end of its indented body", async () => {
  // Matching brackets alone would end each of these at the `)` of its parameters.
  const content = [
    "const broken = ;",
    "",
    "export function Row({ label, onRetry }) {",
    "  const title = label.trim();",
    "  return title;",
    "}",
    "",
    "export async function send(",
    "  event,",
    "  options = {},",
    ") {",
    "  try {",
    "    return await post(event, options);",
    "  } catch (error) {",
    "    return false;",
    "  }",
    "}",
    "",
    "export const LIMIT = 3;",
    "",
  ].join("\n");
  const row = await windowOf("src/broken.jsx", content, { symbol: "Row" });
  assert.deepEqual([row.parser, ...range(row)], ["scan", 3, 6]);
  const send = await windowOf("src/broken.jsx", content, { line: 13 });
  assert.deepEqual([send.symbol, ...range(send)], ["send", 8, 17]);
  const limit = await windowOf("src/broken.jsx", content, { symbol: "LIMIT" });
  assert.deepEqual(range(limit), [19, 19]);
});

test("languages the parser does not read are read by pattern", async () => {
  const python = [
    "import time",
    "",
    "MAX_ATTEMPTS = 3",
    "",
    "class EventQueue:",
    "    def retry_failed_event(self, event):",
    '        """Send it again."""',
    "        for attempt in range(MAX_ATTEMPTS):",
    "            if self.send(event):",
    "                return True",
    "        return False",
    "",
    "    def send(self, event):",
    "        return post(event)",
    "",
  ].join("\n");

  const method = await windowOf("events/queue.py", python, { symbol: "retry_failed_event" });
  assert.equal(method.parser, "scan");
  assert.deepEqual([method.kind, method.symbol, ...range(method)], ["method", "EventQueue.retry_failed_event", 6, 11]);
  assert.deepEqual(range(await windowOf("events/queue.py", python, { line: 14 })), [13, 14]);
  assert.equal(method.language, "py");
});

test("with no declaration to find, the window is a longer run of lines around the line", async () => {
  const content = Array.from({ length: 400 }, (_, index) => `select ${index + 1} from events;`).join("\n");
  const path = "db/report.sql";

  const window = await windowOf(path, content, { line: 200 });
  assert.equal(CODE_WINDOW_FALLBACK_LINES, 80);
  assert.equal(window.kind, "lines");
  assert.equal(window.parser, "none");
  assert.equal(window.symbol, null);
  assert.equal(window.complete, false);
  assert.equal(window.declared, null);
  // A quarter of the lines above, the rest below. A search chunk is 28 lines.
  assert.deepEqual(range(window), [180, 259]);
  assert.deepEqual(window.citation, { kind: "file", path, line: 180, endLine: 259, label: "" });

  assert.deepEqual(range(await windowOf(path, content, { line: 200 }, { fallbackLines: 20 })), [195, 214]);
  // At either end of the file the window is still the full size.
  assert.deepEqual(range(await windowOf(path, content, { line: 3 })), [1, 80]);
  assert.deepEqual(range(await windowOf(path, content, { line: 399 })), [321, 400]);

  // A name is found by where it is written.
  const named = await windowOf(path, "-- header\n\nselect retry_count\nfrom events;\n", { symbol: "retry_count" });
  assert.deepEqual([named.kind, named.found, ...range(named)], ["lines", "use", 1, 4]);
});

test("a JavaScript file that neither reader can make sense of still gives lines", async () => {
  const content = ["<<<<<<< HEAD", "retry(", "=======", "retry(((", ">>>>>>> main", ""].join("\n");
  const window = await windowOf("src/conflict.js", content, { line: 2 });
  assert.equal(window.kind, "lines");
  assert.equal(window.parser, "none");
  assert.deepEqual(range(window), [1, 5]);
});

test("nothing to give", async () => {
  assert.equal(await extractCodeWindow({ path: RETRY_PATH, content: "", line: 1 }), null);
  assert.equal(await extractCodeWindow({ path: RETRY_PATH, content: "  \n\n", line: 1 }), null);
  // Neither a line nor a name.
  assert.equal(await extractCodeWindow({ path: RETRY_PATH, content: RETRY }), null);
  // A line past the end of the file.
  assert.equal(await extractCodeWindow({ path: RETRY_PATH, content: RETRY, line: 500 }), null);
  assert.equal(await extractCodeWindow({ path: RETRY_PATH, content: RETRY, line: 0 }), null);
  // A name the file does not have.
  assert.equal(await extractCodeWindow({ path: RETRY_PATH, content: RETRY, symbol: "SidebarListItem" }), null);
  // One line longer than the character limit is minified code.
  const minified = `function a(){${"b();".repeat(10_000)}}`;
  assert.equal(await extractCodeWindow({ path: "dist/app.min.js", content: minified, line: 1 }), null);
});

test("a name not in the file falls back to the line given with it", async () => {
  const window = await windowOf(RETRY_PATH, RETRY, { symbol: "SidebarListItem", line: 23 });
  assert.deepEqual([window.symbol, window.found, ...range(window)], ["send", "line", 22, 25]);
});

test("names match whatever the case, exact spelling first", async () => {
  const content = ["export class Retry {}", "", "export function retry() {", "  return 1;", "}", ""].join("\n");
  assert.deepEqual(range(await windowOf("src/r.ts", content, { symbol: "retry" })), [3, 5]);
  assert.deepEqual(range(await windowOf("src/r.ts", content, { symbol: "Retry" })), [1, 1]);
  assert.deepEqual(range(await windowOf("src/r.ts", content, { symbol: "RETRY" })), [3, 5]);
});

test("Windows line endings and a missing final newline do not shift the lines", async () => {
  const crlf = RETRY.replace(/\n/g, "\r\n").replace(/\r\n$/, "");
  const window = await extractCodeWindow({ path: RETRY_PATH, content: crlf, symbol: "send" });
  assert.ok(window);
  assert.deepEqual(range(window), [22, 25]);
  assert.equal(window.text.split("\r\n").length, 4);
  assert.ok(window.text.endsWith("};"));
  assert.equal(crlf.slice(window.startOffset, window.startOffset + window.text.length), window.text);

  const last = await extractCodeWindow({ path: RETRY_PATH, content: crlf, symbol: "main" });
  assert.deepEqual(last && range(last), [33, 35]);
});

test("a whole file is the window when it fits, and its first lines when it does not", async () => {
  const small = await extractFileWindow({ path: RETRY_PATH, content: RETRY });
  assert.ok(small);
  assertIsLinesOf(small, RETRY);
  assert.deepEqual([small.kind, small.found, small.symbol, small.complete, ...range(small)], [
    "file",
    "file",
    "retryFailedEvent.ts",
    true,
    1,
    35,
  ]);

  const content = longFunction(300);
  const head = await extractFileWindow({ path: "src/long.ts", content });
  assert.deepEqual(head && [head.kind, head.complete, ...range(head)], ["file", false, 1, 120]);

  // With a line, a long file gives the function around that line.
  const inside = await extractFileWindow({ path: "src/long.ts", content, line: 308 });
  assert.deepEqual(inside && [inside.kind, inside.symbol, ...range(inside)], ["function", "after", 307, 309]);
});

test("the same file is parsed once and a changed file is parsed again", async () => {
  clearCodeWindowCache();
  const first = await windowOf(RETRY_PATH, RETRY, { symbol: "send" });
  const again = await windowOf(RETRY_PATH, RETRY, { symbol: "send" });
  assert.deepEqual(again, first);

  const edited = RETRY.replace("  return response.ok;", "  log(response);\n  return response.ok;");
  const changed = await windowOf(RETRY_PATH, edited, { symbol: "send" });
  assert.deepEqual(range(changed), [22, 26]);
});
