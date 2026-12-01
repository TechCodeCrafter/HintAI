import assert from "node:assert/strict";
import { test } from "node:test";

import { classifyIntent, explainRequest, type ExplainTarget, type QuestionIntent } from "../explain-intent.ts";
import { buildChunks } from "../retrieve.ts";
import { buildSearchDebug, intentLine } from "../search-debug.ts";
import { ZT_RIO } from "./fixtures/zt-rio.ts";

const CHUNKS = buildChunks(ZT_RIO);

function explained(intent: QuestionIntent, question: string): { pattern: string; targets: ExplainTarget[] } {
  assert.equal(intent.kind, "explain-code", `${question} → ${JSON.stringify(intent)}`);
  if (intent.kind !== "explain-code") throw new Error("unreachable");
  return intent;
}

function cited(intent: QuestionIntent, question: string) {
  assert.equal(intent.kind, "cite-or-silence", `${question} → ${JSON.stringify(intent)}`);
  if (intent.kind !== "cite-or-silence") throw new Error("unreachable");
  return intent;
}

const inRepo = (question: string) => classifyIntent(question, { chunks: CHUNKS, appNames: [ZT_RIO.name] });

test("every phrasing in the ticket, for each name in the screenshots, is explain-code", () => {
  const phrasings: Array<[string, (name: string) => string]> = [
    ["what-does", (name) => `What does ${name} do?`],
    ["how-does", (name) => `How does ${name} work?`],
    ["explain", (name) => `Explain ${name}`],
    ["walk-through", (name) => `Walk me through ${name}`],
    ["purpose", (name) => `What is the purpose of ${name}?`],
  ];
  const names: Array<[string, ExplainTarget["kind"], string]> = [
    ["retry", "function", "src/lib/retry.ts"],
    ["retryFailedEvent", "function", "src/events/retryFailedEvent.ts"],
    ["SidebarListItem", "component", "src/components/SidebarListItem.tsx"],
  ];
  for (const [pattern, ask] of phrasings) {
    for (const [name, kind, path] of names) {
      const question = ask(name);
      const intent = explained(inRepo(question), question);
      assert.equal(intent.pattern, pattern, question);
      assert.deepEqual(
        intent.targets,
        [{ name, asked: name, kind, grounding: "declared", paths: intent.targets[0]!.paths }],
        question,
      );
      assert.equal(intent.targets[0]!.paths[0], path, question);

      // The same question with nothing loaded to check it against.
      const unchecked = explained(classifyIntent(question), question);
      assert.equal(unchecked.pattern, pattern, question);
      assert.equal(unchecked.targets[0]!.name, name, question);
      assert.deepEqual(unchecked.targets[0]!.paths, [], question);
    }
  }
});

test("close variants of each phrasing are read the same way", () => {
  const variants: Array<[string, string]> = [
    ["what-does", "what is retryFailedEvent doing?"],
    ["what-does", "Can you tell me what retryFailedEvent does?"],
    ["what-does", "what does retryFailedEvent actually do under the hood?"],
    ["what-does", "What does retryFailedEvent do when the event already succeeded?"],
    ["how-does", "Do you know how retryFailedEvent works?"],
    ["how-does", "How is retryFailedEvent implemented?"],
    ["how-does", "Explain how retryFailedEvent works"],
    ["explain", "Could you explain retryFailedEvent to me?"],
    ["explain", "I'd like you to explain retryFailedEvent"],
    ["explain", "Can someone describe retryFailedEvent?"],
    ["explain", "Explain the code in retryFailedEvent"],
    ["walk-through", "Can you walk us through retryFailedEvent please?"],
    ["walk-through", "Let's go through retryFailedEvent step by step"],
    ["walk-through", "talk me through retryFailedEvent"],
    ["purpose", "What's the point of retryFailedEvent?"],
    ["purpose", "What is retryFailedEvent for?"],
    ["purpose", "what is retryFailedEvent used for"],
  ];
  for (const [pattern, question] of variants) {
    const intent = explained(inRepo(question), question);
    assert.equal(intent.pattern, pattern, question);
    assert.deepEqual(intent.targets.map((target) => target.name), ["retryFailedEvent"], question);
  }
});

test("a question as it is spoken: openers, hedges, and a name said as words", () => {
  for (const [question, name] of [
    ["So, um, what does retry failed event actually do?", "retryFailedEvent"],
    ["okay and how does the sidebar list item work", "SidebarListItem"],
    ["can you walk me through sidebar list item", "SidebarListItem"],
    ["what does the retry function do", "retry"],
    ["Explain the SidebarListItem component", "SidebarListItem"],
    ["What does retry() do?", "retry"],
    ["what does `retry` do", "retry"],
    ["how does the retry logic work?", "retry"],
    ["what does the retry handler do?", "retryHandler"],
  ] as const) {
    const intent = explained(inRepo(question), question);
    assert.deepEqual(intent.targets.map((target) => target.name), [name], question);
    assert.equal(intent.targets[0]!.grounding, "declared", question);
  }
  // What was said is kept beside what the code calls it.
  const spoken = explained(inRepo("what does sidebar list item do"), "spoken");
  assert.equal(spoken.targets[0]!.asked, "sidebar list item");
  assert.equal(spoken.targets[0]!.kind, "component");
});

test("function names, component names, file names, and other named code each get their kind", () => {
  const kinds: Array<[string, string, ExplainTarget["kind"], ExplainTarget["grounding"]]> = [
    ["What does retryFailedEvent do?", "retryFailedEvent", "function", "declared"],
    ["What does useEvents do?", "useEvents", "function", "declared"],
    ["Explain SidebarListItem", "SidebarListItem", "component", "declared"],
    ["How does EventsPage work?", "EventsPage", "component", "declared"],
    ["What does Sidebar do?", "Sidebar", "component", "declared"],
    ["What does retry.ts do?", "retry.ts", "file", "file"],
    ["Walk me through SidebarListItem.tsx", "SidebarListItem.tsx", "file", "file"],
    ["Explain src/events/retryFailedEvent.ts", "retryFailedEvent.ts", "file", "file"],
    ["Walk me through the handlers file", "handlers.ts", "file", "file"],
    ["What is the purpose of MAX_RETRY_ATTEMPTS?", "MAX_RETRY_ATTEMPTS", "symbol", "declared"],
    ["What is RetryPolicy for?", "RetryPolicy", "symbol", "declared"],
    ["Explain the EventQueue class", "EventQueue", "symbol", "declared"],
    // A variable that holds a value is not a function. A method inside a class is.
    ["What does eventStore do?", "eventStore", "symbol", "declared"],
    ["What does redeliver do?", "redeliver", "function", "declared"],
    ["What does the load method do?", "load", "function", "declared"],
  ];
  for (const [question, name, kind, grounding] of kinds) {
    const intent = explained(inRepo(question), question);
    assert.equal(intent.targets.length, 1, question);
    assert.equal(intent.targets[0]!.name, name, question);
    assert.equal(intent.targets[0]!.kind, kind, question);
    assert.equal(intent.targets[0]!.grounding, grounding, question);
  }
});

test("a file is found by its name, its path, its stem, and its folder when it is an index file", () => {
  assert.deepEqual(explained(inRepo("what does retry.ts do"), "name").targets[0]!.paths, ["src/lib/retry.ts"]);
  assert.deepEqual(explained(inRepo("explain events/handlers.ts"), "path").targets[0]!.paths, ["src/events/handlers.ts"]);
  // "The retry file" is the file, though a function has the same name.
  const said = explained(inRepo("walk me through the retry file"), "stem").targets[0]!;
  assert.equal(said.kind, "file");
  assert.deepEqual(said.paths, ["src/lib/retry.ts"]);
  // Without "file", the same word is the function.
  assert.equal(explained(inRepo("walk me through retry"), "function").targets[0]!.kind, "function");
  assert.deepEqual(explained(inRepo("walk me through the Sidebar file"), "index").targets[0]!.paths, [
    "src/components/Sidebar/index.tsx",
  ]);
  // A file that is not loaded is not a target.
  assert.equal(cited(inRepo("what does billing.ts do"), "missing").reason, "not-in-code");
});

test("a target points at source files before test files", () => {
  const target = explained(inRepo("What does retryFailedEvent do?"), "paths").targets[0]!;
  assert.deepEqual(target.paths, ["src/events/retryFailedEvent.ts", "src/events/__tests__/retryFailedEvent.test.ts"]);
});

test("code that is used but not declared at the top of any loaded file still counts", () => {
  // A handler defined inside a component.
  const nested = explained(inRepo("What does handleRetryClick do?"), "nested").targets[0]!;
  assert.deepEqual(
    { name: nested.name, kind: nested.kind, grounding: nested.grounding, paths: nested.paths },
    { name: "handleRetryClick", kind: "function", grounding: "used", paths: ["src/pages/EventsPage.tsx"] },
  );
  // A component imported from a package that is not loaded.
  const imported = explained(inRepo("How does EventTable work?"), "imported").targets[0]!;
  assert.equal(imported.grounding, "used");
  assert.equal(imported.kind, "component");
  // A plain word that code unpacks and calls.
  const unpacked = explained(inRepo("what does refresh do"), "unpacked").targets[0]!;
  assert.equal(unpacked.grounding, "used");
  assert.equal(unpacked.kind, "function");
});

test("two names in one question are two targets", () => {
  const intent = explained(inRepo("Explain retryFailedEvent and SidebarListItem"), "two");
  assert.deepEqual(
    intent.targets.map((target) => [target.name, target.kind]),
    [
      ["retryFailedEvent", "function"],
      ["SidebarListItem", "component"],
    ],
  );
  // One that is in the code and one that is not: the one that is.
  const mixed = explained(inRepo("what do retry and the refund policy do"), "mixed");
  assert.deepEqual(mixed.targets.map((target) => target.name), ["retry"]);
  // The same thing named twice is one target.
  assert.equal(explained(inRepo("explain retry and the retry function"), "twice").targets.length, 1);
});

test("the same phrasing about something the code does not hold stays with cite-or-silence", () => {
  for (const question of [
    // Written like an identifier, and only ever mentioned in a comment and a document.
    "What does GitHub do?",
    "How does TypeScript work?",
    // Ordinary words the source never calls or declares.
    "How does billing work?",
    "What does the on-call engineer do?",
    "Explain pricing",
    // Declared only inside a code fence in a document.
    "What does documentedOnly do?",
  ]) {
    const intent = cited(inRepo(question), question);
    assert.equal(intent.reason, "not-in-code", question);
    assert.ok(intent.pattern, question);
  }
});

test("a document named in the question stays with cite-or-silence", () => {
  for (const question of [
    "Explain the refund policy",
    "Walk me through the contract",
    "What is the purpose of the runbook.md?",
    "Can you walk me through deck.pptx?",
    "Explain the termination clause",
  ]) {
    assert.equal(cited(inRepo(question), question).reason, "document", question);
    assert.equal(cited(classifyIntent(question), question).reason, "document", question);
  }
});

test("a question about the app as a whole is left to the overview and architecture paths", () => {
  for (const question of [
    "How does this app work?",
    "What does this project do?",
    "Explain the architecture",
    "Walk me through the codebase",
    "Can you explain the system at a high level?",
    // The pack's own name means the app.
    "What does zt-rio do?",
  ]) {
    assert.equal(cited(inRepo(question), question).reason, "whole-app", question);
  }
});

test("a request to explain that names nothing is not a target", () => {
  for (const question of [
    "What does this do?",
    "How does it work?",
    "Explain that again",
    "Can you explain?",
    "Walk me through what happens when an event fails",
    "Explain why we retry three times",
    "What does that function do?",
    "How does this component work?",
    "What do we do about failed events?",
  ]) {
    const intent = cited(inRepo(question), question);
    assert.ok(["no-target", "not-an-explanation"].includes(intent.reason), `${question} → ${intent.reason}`);
  }
});

test("other kinds of question are not explanations, whatever they name", () => {
  for (const question of [
    "Where is retryFailedEvent called?",
    "Why does retryFailedEvent return early?",
    "Who wrote SidebarListItem?",
    "How many times does retry run?",
    "Is there a limit on retry?",
    "What happens if retryFailedEvent throws?",
    "What does the contract say about termination?",
    "When was SidebarListItem added?",
    "How does the app retry failed events?",
    "Which file has the retry limit?",
    // A statement with the verb in the middle of it.
    "The docs explain retry in detail",
    "",
  ]) {
    assert.deepEqual(inRepo(question), { kind: "cite-or-silence", reason: "not-an-explanation" }, question);
    assert.deepEqual(classifyIntent(question), { kind: "cite-or-silence", reason: "not-an-explanation" }, question);
  }
});

test("with nothing loaded, a name is taken at how it is written, and says so", () => {
  const written: Array<[string, ExplainTarget["kind"]]> = [
    ["What does retryFailedEvent do?", "function"],
    ["What does parse_invoice do?", "function"],
    ["What does retry() do?", "function"],
    ["Explain SidebarListItem", "component"],
    ["What is MAX_RETRY_ATTEMPTS for?", "symbol"],
    ["Walk me through retry.ts", "file"],
    ["What does the retry function do?", "function"],
    ["Explain the sidebar list item component", "component"],
  ];
  for (const [question, kind] of written) {
    const target = explained(classifyIntent(question), question).targets[0]!;
    assert.equal(target.grounding, "written", question);
    assert.equal(target.kind, kind, question);
  }
  // A bare name is taken at its word, and marked as not checked.
  const bare = explained(classifyIntent("What does retry do?"), "bare").targets[0]!;
  assert.deepEqual(bare, { name: "retry", asked: "retry", kind: "symbol", grounding: "unverified", paths: [] });
  // Ordinary words with "the" in front, or more than one of them, are not a name.
  for (const question of ["How does the billing flow work?", "What does the exporter do?", "Walk me through the budget file"]) {
    assert.equal(cited(classifyIntent(question), question).reason, "unverified", question);
  }
});

test("with an empty index nothing is code", () => {
  assert.equal(cited(classifyIntent("What does retryFailedEvent do?", { chunks: [] }), "empty").reason, "not-in-code");
});

test("explainRequest reads the wording only", () => {
  assert.deepEqual(explainRequest("So what does retryFailedEvent actually do?"), {
    pattern: "what-does",
    about: "retryFailedEvent",
  });
  assert.deepEqual(explainRequest("Explain the refund policy"), { pattern: "explain", about: "the refund policy" });
  assert.equal(explainRequest("Where is retry called?"), null);
});

test("the search debug record reports the intent, and one line says it", () => {
  const record = buildSearchDebug({
    query: "What does retryFailedEvent do?",
    chunks: CHUNKS,
    ranked: [],
    sent: [],
    stage: "silence",
  });
  assert.equal(record.intent.kind, "explain-code");
  assert.equal(
    intentLine(record.intent),
    "explain-code (what-does): retryFailedEvent, function, declared in src/events/retryFailedEvent.ts",
  );
  const other = buildSearchDebug({ query: "Where is retry called?", chunks: CHUNKS, ranked: [], sent: [], stage: "silence" });
  assert.equal(intentLine(other.intent), "cite-or-silence");
  assert.equal(
    intentLine(inRepo("Explain the refund policy")),
    "cite-or-silence (explain, document)",
  );
});

test("two names that differ only in case: the one spelled as asked is the target", () => {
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
  const asked = (question: string) => {
    const intent = classifyIntent(question, { chunks });
    assert.equal(intent.kind, "explain-code", question);
    return intent.kind === "explain-code" ? intent.targets[0] : undefined;
  };
  assert.equal(asked("What does explainWindows do?")?.name, "explainWindows");
  assert.equal(asked("What does explainWindows do?")?.kind, "function");
  assert.equal(asked("Explain ExplainWindows")?.name, "ExplainWindows");
  assert.equal(asked("Explain ExplainWindows")?.kind, "symbol");
});
