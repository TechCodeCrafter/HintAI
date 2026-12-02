import assert from "node:assert/strict";
import { test } from "node:test";

import type { SpaceMaterialView } from "../../context/material-view.ts";
import type { FileHit, Hit, RepoPack } from "../../repo/types.ts";
import { routeSearchAnswer } from "../answer-route.ts";
import { asksAboutWholeProject, codeOnlyOf } from "../code-only.ts";
import { explainIntentOf } from "../explain-code.ts";
import type { SynthesisAsk } from "../generate-answer.ts";
import { buildChunks, retrieve } from "../retrieve.ts";
import { CODE_ONLY_STEP, SILENCE, codeOnly, explainSilence, silenceGuidance } from "../silence.ts";
import { CODE_ONLY, CODE_WITH_README, README_SENTENCE } from "./fixtures/code-only.ts";
import { ZT_RIO } from "./fixtures/zt-rio.ts";

const CLOSEST =
  "The closest files are code, and none of them states this in words I can cite. Add a README, an overview document, or comments that state the answer.";
const LOADED =
  "Every loaded file is code, and none of them states this in words I can cite. Add a README, an overview document, or comments that state the answer.";

/** Asks for an overview of the project. The first is the ticket's own example. */
const OVERVIEW_QUESTIONS = [
  "what is this project about?",
  "Can you tell me about the project?",
  "What is this repo?",
  "How does this application work?",
  "what does this API do?",
  "what does this service do?",
  "Give me an overview of the codebase",
  "what is the purpose of this code?",
  "who is this for?",
];

/** A model that never answers, and one that makes up a summary of the code and cites it. */
const DECLINES = "INSUFFICIENT";
const INVENTS = "This project is an event console that retries failed webhook events for the support team [1].";

function model(reply: string) {
  let asked = 0;
  const ask: SynthesisAsk = async () => {
    asked += 1;
    return { text: reply };
  };
  return { ask, asked: () => asked };
}

/** One question against one pack, searched and routed the way the app does it. */
async function ask(question: string, pack: RepoPack, reply = DECLINES, typed = false) {
  const chunks = buildChunks(pack);
  const hits = retrieve(question, chunks);
  const { ask: send, asked } = model(reply);
  const routed = await routeSearchAnswer(question, hits, performance.now(), {
    pack,
    indexedChunks: chunks.length,
    ask: send,
    // A typed question is classified; a question heard in a meeting is not.
    intent: typed ? explainIntentOf(question, chunks) : undefined,
  });
  return { card: routed.card, routed, hits, asked: asked() };
}

test("the fixture is code and nothing else", () => {
  assert.ok(CODE_ONLY.files.length >= 8);
  for (const file of CODE_ONLY.files) assert.match(file.path, /\.tsx?$/, file.path);
  // The pack it was cut from has one document, which is what was left out.
  assert.deepEqual(
    ZT_RIO.files.map((file) => file.path).filter((path) => !CODE_ONLY.files.some((file) => file.path === path)),
    ["docs/runbook.md"],
  );
});

test("a project overview asked of a code-only repo is silent, and the reason says the files are code", async () => {
  for (const question of OVERVIEW_QUESTIONS) {
    const { card, routed, hits } = await ask(question, CODE_ONLY);
    assert.equal(card.say, null, question);
    assert.equal(card.silence, "code-only", question);
    // Files were ranked for some of these and not for others. The reason says which it is about.
    assert.equal(card.reason, hits.length > 0 ? CLOSEST : LOADED, question);
    assert.deepEqual(card.citations, [], question);
    assert.equal(card.evidence, undefined, question);
    assert.equal(routed.tier, "silent", question);
    assert.equal(routed.consumeQuota, false, question);
  }
  // Both wordings are exercised: the ticket's first example ranks nothing, its second ranks code.
  assert.equal((await ask("what is this project about?", CODE_ONLY)).card.reason, LOADED);
  assert.equal((await ask("what does this API do?", CODE_ONLY)).card.reason, CLOSEST);
});

test("the reason names the next step: a README, an overview document, or comments that state the answer", () => {
  assert.equal(CODE_ONLY_STEP, "Add a README, an overview document, or comments that state the answer.");
  for (const reason of [CLOSEST, LOADED]) {
    assert.ok(reason.endsWith(CODE_ONLY_STEP));
    assert.match(reason, /\bcode\b/);
    assert.match(reason, /in words I can cite/);
  }
  assert.equal(codeOnly({ scope: "closest", files: 3 }).reason, CLOSEST);
  assert.equal(codeOnly({ scope: "loaded", files: 9 }).reason, LOADED);
  // One file is not "files".
  assert.equal(
    codeOnly({ scope: "closest", files: 1 }).reason,
    `The closest file is code, and it does not state this in words I can cite. ${CODE_ONLY_STEP}`,
  );
  assert.equal(
    codeOnly({ scope: "loaded", files: 1 }).reason,
    `The only loaded file is code, and it does not state this in words I can cite. ${CODE_ONLY_STEP}`,
  );
});

test("nothing is made up or summarised from the code, even when the model offers a summary", async () => {
  let modelAsked = 0;
  for (const question of OVERVIEW_QUESTIONS) {
    for (const typed of [false, true]) {
      const declined = await ask(question, CODE_ONLY, DECLINES, typed);
      const invented = await ask(question, CODE_ONLY, INVENTS, typed);
      modelAsked += invented.asked;
      const label = `${question} (${typed ? "typed" : "heard"})`;
      // The summary is not said, not in part, and it changes nothing about the Card.
      assert.equal(invented.card.say, null, label);
      assert.deepEqual(invented.card.citations, [], label);
      assert.equal(invented.card.silence, "code-only", label);
      assert.equal(invented.card.reason, declined.card.reason, label);
      // The reason is one of two fixed sentences, whatever the code and the model hold.
      assert.ok(invented.card.reason === CLOSEST || invented.card.reason === LOADED, label);
    }
  }
  // The model really was offered the chance, on the questions that ranked files.
  assert.ok(modelAsked > 0);
  // Neither sentence describes this repo: no name from its code, no word of the made-up summary.
  for (const word of ["event", "retry", "sidebar", "webhook", "console", "support", "limit"]) {
    assert.ok(CODE_ONLY.files.some((file) => file.content.toLowerCase().includes(word)) || INVENTS.includes(word), word);
    assert.doesNotMatch(`${CLOSEST} ${LOADED}`, new RegExp(word, "i"), word);
  }
});

test("the card's line is the reason itself, with the top hits under it when there are any", async () => {
  const ranked = await ask("what does this API do?", CODE_ONLY);
  assert.ok((ranked.card.considered ?? []).length > 0);
  for (const source of ranked.card.considered ?? []) assert.match(source.path, /\.tsx?$/);
  assert.deepEqual(silenceGuidance(ranked.card, { hits: ranked.card.considered!.length, skipped: 0 }), {
    headline: CLOSEST,
    detail: null,
    shows: { hits: true, skipped: false },
  });

  const unranked = await ask("what is this project about?", CODE_ONLY);
  assert.equal(unranked.card.considered, undefined);
  assert.deepEqual(silenceGuidance(unranked.card, { hits: 0, skipped: 0 }), {
    headline: LOADED,
    detail: null,
    shows: { hits: false, skipped: false },
  });

  // A Card of this kind with some other reason still ends in the step, and keeps its reason.
  assert.deepEqual(silenceGuidance({ silence: "code-only", reason: "Only stubs were loaded." }, { hits: 2, skipped: 0 }), {
    headline: `The files read for this are code, and none of them states it. ${CODE_ONLY_STEP}`,
    detail: "Only stubs were loaded.",
    shows: { hits: true, skipped: false },
  });
});

test("the step works: with a README that states it, the same question is answered from the README", async () => {
  for (const question of ["what is this project about?", "Can you tell me about the project?", "What is this repo?"]) {
    const { card } = await ask(question, CODE_WITH_README);
    assert.equal(card.say, README_SENTENCE, question);
    assert.equal(card.silence, undefined, question);
    assert.equal(card.citations.length, 1, question);
    assert.deepEqual(
      card.citations.map((cite) => (cite.kind === "file" ? [cite.path, cite.line] : null)),
      [["README.md", 3]],
      question,
    );
  }
});

test("a README that states the answer is never contradicted, even when only code was ranked", async () => {
  // Only a weakly matching code file was ranked, so the route stops early. The README is loaded and does say.
  const chunks = buildChunks(CODE_WITH_README);
  const weak = chunks
    .filter((chunk) => chunk.path === "src/lib/retry.ts")
    .slice(0, 1)
    .map((chunk) => ({ ...chunk, score: 1 }) as Hit);
  assert.equal(weak.length, 1);
  assert.deepEqual(codeOnlyOf(weak, { pack: CODE_WITH_README }), { scope: "closest", files: 1 });
  const routed = await routeSearchAnswer("what is this project about?", weak, performance.now(), {
    pack: CODE_WITH_README,
    indexedChunks: chunks.length,
    ask: model(DECLINES).ask,
  });
  assert.equal(routed.card.say, null);
  assert.equal(routed.card.reason, SILENCE.weakMatch.reason);
  assert.doesNotMatch(routed.card.reason ?? "", /README/);
});

test("a document among the closest files keeps the reason it had", async () => {
  // The same questions against the pack that has a runbook. The runbook is read, so "it is all code" is not true.
  const cases: Array<[string, string]> = [
    ["what is this project about?", SILENCE.notDescribed.reason],
    // Asks what the project is, in a wording with no README to answer it. The runbook is a top-level
    // document, so it is ranked and read for the question, and it does not say.
    ["what does this API do?", SILENCE.noSentence.reason],
    ["what does this service do?", SILENCE.notDescribed.reason],
  ];
  for (const [question, reason] of cases) {
    const { card, hits } = await ask(question, ZT_RIO);
    assert.ok(hits.slice(0, 3).some((hit) => hit.path === "docs/runbook.md"), question);
    assert.equal(card.say, null, question);
    assert.equal(card.reason, reason, question);
    assert.notEqual(card.silence, "code-only", question);
  }
});

test("a question with a subject of its own keeps no match and weak match, and a finer reason is never replaced", async () => {
  // Weak: the code mentions events and retries, and nothing matches closely. Not a question about the project.
  const weak = await ask("how do events get retried?", CODE_ONLY);
  assert.ok(weak.hits.length > 0);
  assert.equal(weak.card.reason, SILENCE.weakMatch.reason);
  assert.equal(weak.card.silence, "weak-match");

  // No match: nothing in the code is about the weather, and that is the reason. The files being code is not.
  const none = await ask("What is the weather in Boston?", CODE_ONLY);
  assert.equal(none.card.reason, SILENCE.noMatch.reason);
  assert.equal(none.card.silence, "no-match");

  // The composer knows more than "it is code" here: what is there says what, not who.
  const who = await ask("who owns the sidebar?", CODE_ONLY);
  assert.equal(who.card.reason, "The material says what this does, not who owns it.");
  assert.equal(who.card.silence, "not-stated");

  // Related code was read and nothing in it states the answer: that is said as code, for any question.
  const why = await ask("why do we retry three times?", CODE_ONLY);
  assert.equal(why.card.reason, CLOSEST);
  assert.equal(why.card.silence, "code-only");

  // A question that is answered is still answered.
  const answered = await ask("what is the retry limit?", CODE_ONLY);
  assert.equal(answered.card.say, "The current value is `MAX_RETRY_ATTEMPTS = 3`.");
});

test("a typed question about one function keeps the reason that names the function", async () => {
  const typed = await ask("what does retryFailedEvent do?", CODE_ONLY, DECLINES, true);
  assert.equal(typed.card.silence, "not-explained");
  assert.match(typed.card.reason ?? "", /gave no explanation of "retryFailedEvent"/);
  // Heard in a meeting it is not explained by a model, and the reason is that the closest files are code.
  const heard = await ask("what does retryFailedEvent do?", CODE_ONLY);
  assert.equal(heard.card.reason, CLOSEST);
});

test("explainSilence: which reasons become the code reason, and for which questions", () => {
  const closest = { scope: "closest", files: 3 } as const;
  const loaded = { scope: "loaded", files: 9 } as const;
  const said = (input: Parameters<typeof explainSilence>[0]) => explainSilence(input).reason;

  // Related files read, none states it: any question.
  for (const generic of [SILENCE.noSentence, SILENCE.notStated, SILENCE.notDescribed]) {
    assert.equal(said({ hitCount: 3, code: closest, local: { reason: generic.reason, silence: "not-stated" } }), CLOSEST);
    assert.equal(said({ hitCount: 3, code: null, local: { reason: generic.reason, silence: "not-stated" } }), generic.reason);
  }
  assert.equal(said({ hitCount: 3, code: closest, local: { reason: SILENCE.notDescribed.reason } }), CLOSEST);
  assert.equal(said({ hitCount: 3, code: closest, modelDeclined: true }), CLOSEST);

  // No match and weak match: only for a question about the project as a whole.
  assert.equal(said({ hitCount: 0, indexedChunks: 40, failFast: "no-hits", code: loaded }), SILENCE.noMatch.reason);
  assert.equal(said({ hitCount: 0, indexedChunks: 40, failFast: "no-hits", code: loaded, wholeProject: true }), LOADED);
  assert.equal(said({ hitCount: 3, failFast: "weak", code: closest }), SILENCE.weakMatch.reason);
  assert.equal(said({ hitCount: 3, failFast: "weak", code: closest, wholeProject: true }), CLOSEST);
  const weak = { reason: SILENCE.weakMatch.reason, silence: "weak-match" } as const;
  assert.equal(said({ hitCount: 3, code: closest, local: weak }), SILENCE.weakMatch.reason);
  assert.equal(said({ hitCount: 3, code: closest, wholeProject: true, local: weak }), CLOSEST);
  // A whole-project question with no code fact is unchanged.
  assert.equal(said({ hitCount: 0, failFast: "no-hits", wholeProject: true }), SILENCE.noMatch.reason);

  // Causes that say more than "it is code" win, in the order they always had.
  assert.equal(said({ hitCount: 0, indexedChunks: 0, code: loaded, wholeProject: true }), SILENCE.nothingIndexed.reason);
  assert.equal(said({ hitCount: 3, failFast: "off-topic", code: closest, wholeProject: true }), SILENCE.offTopic.reason);
  assert.equal(explainSilence({ hitCount: 3, modelError: "timeout", code: closest, wholeProject: true }).kind, "transport");
  assert.equal(
    explainSilence({ hitCount: 3, code: closest, explain: { cause: "no-code", name: "withRetry" }, modelDeclined: true }).kind,
    "not-explained",
  );
  for (const finer of [
    SILENCE.testsOnly,
    SILENCE.offSubject,
    SILENCE.noSpan,
    SILENCE.unsupported,
    SILENCE.stale,
    { kind: "not-stated", reason: "The material says what this does, not why it was chosen." } as const,
    { kind: "no-match", reason: 'Nothing in your files covers this. I could not find "kafka" in the files I searched.' } as const,
  ]) {
    assert.deepEqual(
      explainSilence({ hitCount: 3, code: closest, wholeProject: true, local: { reason: finer.reason, silence: finer.kind } }),
      { kind: finer.kind, reason: finer.reason },
    );
  }
});

function codeHit(path: string, extra: Partial<FileHit> = {}): FileHit {
  const file = CODE_ONLY.files.find((item) => item.path === path)!;
  const text = file.content.slice(0, 80);
  return { id: path, kind: "code", path, startLine: 1, endLine: 3, startOffset: 0, text, score: 5, ...extra };
}

test("codeOnlyOf: only what is ranked, and what is loaded, decides", () => {
  const sidebar = codeHit("src/components/Sidebar/index.tsx");
  const page = codeHit("src/pages/EventsPage.tsx");
  const retry = codeHit("src/lib/retry.ts");
  const hook = codeHit("src/hooks/useEvents.ts");
  const loaded = { pack: CODE_ONLY };

  // The closest files are the ones a silent Card lists: one entry per file, three at most.
  assert.deepEqual(codeOnlyOf([sidebar], loaded), { scope: "closest", files: 1 });
  assert.deepEqual(codeOnlyOf([sidebar, sidebar, page], loaded), { scope: "closest", files: 2 });
  assert.deepEqual(codeOnlyOf([sidebar, page, retry, hook], loaded), { scope: "closest", files: 3 });

  // A document among them, or a commit message ranked among them, is not code.
  const runbookFile = ZT_RIO.files.find((file) => file.path === "docs/runbook.md")!;
  const runbook: FileHit = { ...sidebar, id: "runbook", path: runbookFile.path, text: runbookFile.content.slice(0, 80) };
  assert.equal(codeOnlyOf([sidebar, runbook, page], { pack: ZT_RIO }), null);
  assert.equal(codeOnlyOf([runbook, sidebar], { pack: ZT_RIO }), null);
  const commit: FileHit = { ...sidebar, id: "commit", kind: "why", text: "Retry three times because the gateway drops one in ten." };
  assert.equal(codeOnlyOf([commit, sidebar, page], loaded), null);
  assert.equal(codeOnlyOf([sidebar, commit, page], loaded), null);
  // Past the files that are listed, what ranks lower does not matter.
  assert.deepEqual(codeOnlyOf([sidebar, page, retry, runbook], { pack: ZT_RIO }), { scope: "closest", files: 3 });
  // A document chunk (a PDF page) is never code.
  const pdf = { kind: "document", path: "handbook.pdf", sourceId: "pdf-1", text: "Handbook", score: 9 } as unknown as Hit;
  assert.equal(codeOnlyOf([pdf, sidebar], loaded), null);

  // Hits that cannot be shown against loaded files claim nothing.
  assert.equal(codeOnlyOf([sidebar, page], {}), null);
  assert.equal(codeOnlyOf([codeHit("src/lib/retry.ts", { path: "src/gone.ts" })], loaded), null);

  // No hits: every loaded file has to be code, and no document may be loaded beside them.
  assert.deepEqual(codeOnlyOf([], loaded), { scope: "loaded", files: CODE_ONLY.files.length });
  assert.equal(codeOnlyOf([], { pack: ZT_RIO }), null);
  assert.equal(codeOnlyOf([], { pack: CODE_WITH_README }), null);
  assert.equal(codeOnlyOf([], { pack: { ...CODE_ONLY, files: [] } }), null);
  assert.equal(codeOnlyOf([], {}), null);
  assert.deepEqual(codeOnlyOf([], { pack: { ...CODE_ONLY, files: CODE_ONLY.files.slice(0, 1) } }), {
    scope: "loaded",
    files: 1,
  });
  const view = (sourceType: "repo" | "pdf") =>
    ({ pack: CODE_ONLY, sources: [{ sourceId: "s1", sourceType }], filesByPath: new Map(), filesBySourceId: new Map() }) as unknown as SpaceMaterialView;
  assert.deepEqual(codeOnlyOf([], { material: view("repo") }), { scope: "loaded", files: CODE_ONLY.files.length });
  assert.equal(codeOnlyOf([], { material: view("pdf") }), null);
});

test("asksAboutWholeProject: the project as a whole, not something in it", () => {
  for (const question of OVERVIEW_QUESTIONS) assert.ok(asksAboutWholeProject(question), question);
  assert.ok(asksAboutWholeProject("what is code-only?", ["code-only"]));
  for (const question of [
    "how do events get retried?",
    "what does retryFailedEvent do?",
    "What is the weather in Boston?",
    "what is this project's retry limit?",
    "who owns the sidebar?",
    "",
  ]) {
    assert.ok(!asksAboutWholeProject(question), question);
  }
});
