import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import "fake-indexeddb/auto";

import { bindAccountId, wipeBrowserAccountData } from "../../auth/account-boundary.ts";
import { defaultWorkspaceId } from "../../auth/workspace.ts";
import { buildSpaceMaterialView } from "../../context/material-view.ts";
import { createMemoryRepository } from "../../context/memory.ts";
import { persistPackAsContext, setContextRepository } from "../../context/service.ts";
import { indexSpace } from "../../context/space-index.ts";
import type { Card, Hit, RepoFile, RepoPack } from "../../repo/types.ts";
import { readmeOverviewCard } from "../architecture.ts";
import { routeSearchAnswer } from "../answer-route.ts";
import { bagEmbedding384, setEmbedderForTests } from "../embedding.ts";
import type { SynthesisAsk } from "../generate-answer.ts";
import { localCard } from "../local-card.ts";
import {
  commonDir,
  overviewTier,
  projectTops,
  rootNames,
  rootsOfChunks,
  rootsOfPack,
} from "../project-docs.ts";
import { projectStatements } from "../prose.ts";
import { isProjectOverviewQuery, overviewSubject, projectOverviewAsk } from "../question.ts";
import { isSourcePath } from "../query-symbols.ts";
import { buildChunks, hybridRetrieve, overviewTiers, retrieve } from "../retrieve.ts";
import { spaceRetrievalQuery } from "../search-scope.ts";
import { SILENCE, overviewGap, silenceGuidance } from "../silence.ts";
import { expandRetrievalQuery } from "../spoken.ts";
import { createMemoryVectorStore } from "../vector-store.ts";
import { CODE_ONLY } from "./fixtures/code-only.ts";
import {
  NO_README,
  OVERVIEW_DOC_SAYS,
  OVERVIEW_DOC_STATES,
  README_ADDS,
  README_INSTALL,
  README_SAYS_NOTHING,
  README_STATES,
  WITH_README,
  underFolder,
} from "./fixtures/project-overview.ts";

afterEach(async () => {
  setEmbedderForTests(null);
  setContextRepository(null);
  bindAccountId(null);
  await wipeBrowserAccountData();
});

/** The folder name a loaded folder is stored under, as the app makes it. */
const FOLDER = "event-console";
/** The same repo twice: as a bare pack, and as the app stores a loaded folder. */
const AS_LOADED = (pack: RepoPack): Array<[string, RepoPack, string]> => [
  ["bare", pack, ""],
  ["under its folder", underFolder(pack, FOLDER), `${FOLDER}/`],
];

/** Ways a room asks what the project is. The first is the ticket's own wording. */
const OVERVIEW_QUESTIONS = [
  "what is this project?",
  "what is this project about?",
  "Can you tell me about the project?",
  "What is this repo?",
  "How does this application work?",
  "what does this project do?",
  "Give me an overview of the codebase",
  "what does this service do?",
  // Wordings that used to go to ordinary retrieval.
  "what does this API do?",
  "what is the purpose of this project?",
  "summarize this project",
  "what's this repo for?",
  "Okay, can you tell me what this project is about?",
  "give me a quick summary of the repo",
  "what is this repo used for?",
  "what problem does this project solve?",
  "So, what does this app actually do?",
  "describe the project for me",
];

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
async function ask(question: string, pack: RepoPack, reply = DECLINES) {
  const chunks = buildChunks(pack);
  const hits = retrieve(question, chunks);
  const { ask: send, asked } = model(reply);
  const routed = await routeSearchAnswer(question, hits, performance.now(), {
    pack,
    indexedChunks: chunks.length,
    ask: send,
  });
  return { card: routed.card, routed, hits, asked: asked() };
}

function fileCites(card: Card): Array<[string, number, number | undefined]> {
  return card.citations.flatMap((cite) => (cite.kind === "file" ? [[cite.path, cite.line, cite.endLine]] : []));
}

/** The lines a citation points at, read back from the pack. */
function citedText(card: Card, pack: RepoPack): string {
  return card.citations
    .flatMap((cite) => {
      if (cite.kind !== "file") return [];
      const file = pack.files.find((item) => item.path === cite.path);
      assert.ok(file, cite.path);
      return file.content.split("\n").slice(cite.line - 1, cite.endLine ?? cite.line);
    })
    .join("\n");
}

/**
 * The kind of file each hit is in, in rank order: the README at the top, a
 * document at the top, code, or prose somewhere else (a changelog, a README
 * further down), which is ranked on its text like any other file.
 */
function kinds(hits: Hit[], root: string): string[] {
  return hits.map((hit) => {
    if (hit.kind !== "code") return hit.kind;
    const tier = overviewTier(hit.path, [root]);
    if (tier === 3) return "readme";
    if (tier > 0) return "doc";
    return isSourcePath(hit.path) ? "code" : "other";
  });
}

/** True when no code hit is ranked above a README or document hit. */
function docsBeforeCode(order: string[]): boolean {
  const firstCode = order.indexOf("code");
  if (firstCode < 0) return true;
  return !order.slice(firstCode).some((kind) => kind === "readme" || kind === "doc");
}

test("the fixture has a README that says what the project is, beside code files", () => {
  const paths = WITH_README.files.map((file) => file.path);
  assert.ok(paths.includes("README.md"));
  assert.ok(paths.includes("docs/runbook.md"));
  assert.ok(paths.includes("CHANGELOG.md"));
  assert.ok(paths.includes("src/components/README.md"));
  assert.ok(paths.filter(isSourcePath).length >= 8);
  const readme = WITH_README.files.find((file) => file.path === "README.md")!;
  assert.ok(readme.content.includes(README_STATES));
  assert.ok(readme.content.includes(README_INSTALL));
  // The same repo without that file is the code-only repo plus its documents.
  assert.deepEqual(
    NO_README.files.map((file) => file.path).filter(isSourcePath),
    CODE_ONLY.files.map((file) => file.path),
  );
});

test("an overview question ranks the README first, and documents above code", () => {
  let sawCode = 0;
  for (const [label, pack, root] of AS_LOADED(WITH_README)) {
    const chunks = buildChunks(pack);
    for (const question of OVERVIEW_QUESTIONS) {
      const hits = retrieve(question, chunks);
      const order = kinds(hits, root);
      const at = `${question} (${label}): ${hits.map((hit) => `${hit.path}:${hit.score.toFixed(1)}`).join(" ")}`;
      assert.equal(hits[0]?.path, `${root}README.md`, at);
      assert.ok(docsBeforeCode(order), at);
      // The runbook is a top-level document, and is ranked for every wording.
      assert.ok(hits.some((hit) => hit.path === `${root}docs/runbook.md`), at);
      // The changelog and a README further down are not where a project says what it is.
      const tiers = overviewTiers(question, chunks);
      assert.ok(tiers, at);
      assert.equal(tiers({ path: `${root}README.md`, kind: "code" }), 3, at);
      assert.equal(tiers({ path: `${root}docs/runbook.md`, kind: "code" }), 1, at);
      assert.equal(tiers({ path: `${root}CHANGELOG.md`, kind: "code" }), 0, at);
      assert.equal(tiers({ path: `${root}src/components/README.md`, kind: "code" }), 0, at);
      if (order.includes("code")) sawCode += 1;
    }
  }
  // "Above code" is only shown where code was ranked too, and it was.
  assert.ok(sawCode >= 4, `code ranked for ${sawCode} questions`);
});

test("a document at the top ranks above code that scored higher on the words", () => {
  // A code file named for the very word the question uses.
  const service: RepoFile = {
    path: "src/service/service.ts",
    language: "ts",
    content: "/** Starts the service. */\nexport function service() {\n  return startService();\n}\n",
  };
  for (const [label, pack, root] of AS_LOADED({ ...WITH_README, files: [...WITH_README.files, service] })) {
    const question = "what does this service do?";
    const hits = retrieve(question, buildChunks(pack), 12);
    const at = `${label}: ${hits.map((hit) => `${hit.path}:${hit.score.toFixed(1)}`).join(" ")}`;
    const notes = hits.find((hit) => hit.path === `${root}NOTES.md`);
    const named = hits.find((hit) => hit.path === `${root}src/service/service.ts`);
    assert.ok(notes && named, at);
    // The note shares no word with the question. It is ranked for being a document at the top.
    assert.equal(notes.boosts?.topLevelDoc, 4, at);
    assert.equal(notes.boosts?.body, undefined, at);
    assert.ok(named.score > notes.score, at);
    for (const hit of hits.filter((item) => isSourcePath(item.path))) {
      assert.ok(hits.indexOf(notes) < hits.indexOf(hit), at);
    }
    assert.equal(hits[0]?.path, `${root}README.md`, at);
  }
});

test("code that matches the question better than the README does still ranks below it", () => {
  // "service" is in a code path and in code, and in no sentence of the README.
  for (const [label, pack, root] of AS_LOADED(WITH_README)) {
    const question = "what does this service do?";
    const hits = retrieve(question, buildChunks(pack));
    const readme = hits.find((hit) => hit.path === `${root}README.md`)!;
    const code = hits.filter((hit) => isSourcePath(hit.path));
    assert.ok(code.length > 0, label);
    assert.equal(hits[0], readme, label);
    // What put it first is that it is the README, not a word it shares with the question.
    assert.equal(readme.boosts?.readmeOverview, 12, label);
    assert.ok(hits.indexOf(readme) < Math.min(...code.map((hit) => hits.indexOf(hit))), label);
  }
});

test("the other ranking channels cannot put code above the README or the documents", async () => {
  setEmbedderForTests(async (text) => bagEmbedding384(text));
  for (const [label, pack, root] of AS_LOADED(WITH_README)) {
    const question = "what is this project about?";
    const chunks = buildChunks(pack);
    // The vector channel thinks one code chunk is the question itself, and the README is unrelated.
    const favoured = chunks.find((chunk) => chunk.path === `${root}src/lib/retry.ts`)!;
    assert.ok(favoured, label);
    const store = createMemoryVectorStore();
    await store.set(
      chunks.map((chunk) => ({
        chunkId: chunk.id,
        embedding: bagEmbedding384(chunk === favoured ? question : `zzz ${chunk.id}`),
        contentHash: chunk.id,
      })),
    );
    const hits = await hybridRetrieve(question, chunks, store);
    const at = `${label}: ${hits.map((hit) => `${hit.path}:${hit.score.toFixed(1)}`).join(" ")}`;
    const code = hits.find((hit) => hit.id === favoured.id);
    assert.ok(code, at);
    assert.ok((code.semanticScore ?? 0) > 0, at);
    assert.equal(hits[0]?.path, `${root}README.md`, at);
    assert.ok(docsBeforeCode(kinds(hits, root)), at);
    // The code chunk outscored the runbook, and is still below it.
    const runbook = hits.find((hit) => hit.path === `${root}docs/runbook.md`);
    assert.ok(runbook, at);
    assert.ok(code.score > runbook.score, at);
    assert.ok(hits.indexOf(runbook) < hits.indexOf(code), at);
  }
});

test("a question that is not about the whole project is ranked as it always was", () => {
  const chunks = buildChunks(underFolder(WITH_README, FOLDER));
  for (const question of [
    "what does retryFailedEvent do?",
    "how do events get retried?",
    "What is this project's terraform",
    "what does the retry service do?",
    "how does the api work?",
    "what is this?",
    "what does this do?",
    "who owns the sidebar?",
  ]) {
    assert.equal(overviewTiers(question, chunks), null, question);
    for (const hit of retrieve(question, chunks)) {
      for (const boost of ["readmeOverview", "overviewDoc", "topLevelDoc"]) {
        assert.equal(hit.boosts?.[boost], undefined, `${question}: ${hit.path} ${boost}`);
      }
    }
  }
  // The function is still what a question about the function finds.
  const named = retrieve("what does retryFailedEvent do?", chunks);
  assert.equal(named[0]?.path, `${FOLDER}/src/events/retryFailedEvent.ts`);
});

test("when the README states what the project is, that passage is said and cited", async () => {
  for (const [label, pack, root] of AS_LOADED(WITH_README)) {
    for (const question of OVERVIEW_QUESTIONS) {
      const { card, routed } = await ask(question, pack);
      const at = `${question} (${label})`;
      assert.equal(card.say, `${README_STATES} ${README_ADDS}`, at);
      assert.equal(card.silence, undefined, at);
      assert.equal(routed.tier, "localCard", at);
      // One citation: the README, at the lines that hold those two sentences.
      assert.deepEqual(fileCites(card), [[`${root}README.md`, 5, 6]], at);
      assert.equal(citedText(card, pack), `${README_STATES}\n${README_ADDS}`, at);
      assert.equal(card.evidence?.length, 1, at);
      const evidence = card.evidence?.[0];
      assert.equal(evidence && "path" in evidence ? evidence.path : null, `${root}README.md`, at);
      // Not the install instruction, not the changelog, not the README further down.
      assert.doesNotMatch(card.say ?? "", /npm install|MIT license|retries a failed event|project folder/, at);
    }
  }
});

test("the README is cited whatever the model offers, and without asking it", async () => {
  for (const [label, pack, root] of AS_LOADED(WITH_README)) {
    const { card, asked } = await ask("what is this project about?", pack, INVENTS);
    assert.equal(card.say, `${README_STATES} ${README_ADDS}`, label);
    assert.deepEqual(fileCites(card), [[`${root}README.md`, 5, 6]], label);
    assert.equal(asked, 0, label);
  }
});

test("a README that does not say what the project is gives silence, and the reason names the README", async () => {
  for (const [label, pack, root] of AS_LOADED(README_SAYS_NOTHING)) {
    const reason = `${root}README.md is loaded, but it does not say what this project is in words I can cite. Add a sentence to it that says what the project is.`;
    for (const question of OVERVIEW_QUESTIONS) {
      for (const reply of [DECLINES, INVENTS]) {
        const { card, routed, hits } = await ask(question, pack, reply);
        const at = `${question} (${label}, model ${reply === DECLINES ? "declines" : "invents"})`;
        assert.equal(card.say, null, at);
        assert.equal(routed.tier, "silent", at);
        assert.equal(routed.consumeQuota, false, at);
        assert.equal(card.silence, "not-stated", at);
        assert.equal(card.reason, reason, at);
        assert.deepEqual(card.citations, [], at);
        assert.equal(card.evidence, undefined, at);
        // The README was found and ranked first. It is the first file listed under the reason.
        assert.equal(hits[0]?.path, `${root}README.md`, at);
        assert.equal(card.considered?.[0]?.path, `${root}README.md`, at);
        // The card's line is the reason itself, with no second line under it.
        assert.deepEqual(silenceGuidance(card, { hits: card.considered?.length ?? 0, skipped: 0 }), {
          headline: reason,
          detail: null,
          shows: { hits: true, skipped: false },
        });
      }
    }
  }
  // The README's install line is a full sentence. It is an instruction, and is never the answer.
  const readme = README_SAYS_NOTHING.files.find((file) => file.path === "README.md")!;
  assert.ok(readme.content.includes(README_INSTALL));
  assert.deepEqual(projectStatements(readme, ["event-console"]), []);
});

test("the reason says which files were read, and is never the code-only reason", () => {
  assert.equal(
    overviewGap(["README.md"]).reason,
    "README.md is loaded, but it does not say what this project is in words I can cite. Add a sentence to it that says what the project is.",
  );
  assert.equal(
    overviewGap(["README.md", "docs/overview.md"]).reason,
    "README.md and docs/overview.md are loaded, but neither says what this project is in words I can cite. Add a sentence to one of them that says what the project is.",
  );
  assert.equal(
    overviewGap(["README.md", "docs/overview.md", "ABOUT.md"]).reason,
    "README.md, docs/overview.md and 1 more overview document are loaded, but none of them says what this project is in words I can cite. Add a sentence to one of them that says what the project is.",
  );
  assert.equal(overviewGap(["a/README.md", "b/README.md", "c.md", "d.md"]).reason.includes("2 more overview documents"), true);
  for (const paths of [["README.md"], ["README.md", "docs/overview.md"]]) {
    assert.equal(overviewGap(paths).kind, "not-stated");
  }
  // With nothing read there is nothing to name.
  assert.deepEqual(overviewGap([]), SILENCE.notDescribed);
  // Any other reason of this kind keeps the general line and its own detail.
  assert.deepEqual(silenceGuidance({ silence: "not-stated", reason: SILENCE.notDescribed.reason }, { hits: 2, skipped: 0 }), {
    headline: "Read the closest files and none states this. Check top hits, or add the document that does.",
    detail: SILENCE.notDescribed.reason,
    shows: { hits: true, skipped: false },
  });
});

test("an overview document beside a silent README is read, and its statement is cited", async () => {
  for (const [label, pack, root] of AS_LOADED(OVERVIEW_DOC_SAYS)) {
    for (const question of ["what is this project about?", "What is this repo?", "summarize this project"]) {
      const { card, hits } = await ask(question, pack);
      const at = `${question} (${label})`;
      assert.equal(card.say, OVERVIEW_DOC_STATES, at);
      assert.deepEqual(fileCites(card), [[`${root}docs/overview.md`, 3, 3]], at);
      assert.equal(citedText(card, pack), OVERVIEW_DOC_STATES, at);
      // README first, then the overview document, then the rest.
      assert.equal(hits[0]?.path, `${root}README.md`, at);
      assert.equal(hits.find((hit) => hit.path !== `${root}README.md`)?.path, `${root}docs/overview.md`, at);
    }
  }
});

test("with no README at the top, the wording this always recognized stays silent and a wider one is left as it was", async () => {
  for (const [label, pack] of AS_LOADED(NO_README)) {
    // A changelog and a nested README both say "this project". Neither is the project's README.
    for (const question of ["what is this project about?", "What is this repo?", "what does this service do?"]) {
      const { card } = await ask(question, pack);
      assert.equal(card.say, null, `${question} (${label})`);
      assert.equal(card.reason, SILENCE.notDescribed.reason, `${question} (${label})`);
    }
    // No README to read, so these go to the stages that handled them before, and are not answered from a README further down.
    for (const question of ["what does this API do?", "summarize this project"]) {
      const direct = readmeOverviewCard(pack, question, 0);
      assert.equal(direct.say, null, `${question} (${label})`);
      assert.equal(direct.reason, SILENCE.notDescribed.reason, `${question} (${label})`);
      const { card } = await ask(question, pack);
      assert.doesNotMatch(card.say ?? "", /project folder holds/, `${question} (${label})`);
      assert.doesNotMatch(card.reason ?? "", /README/, `${question} (${label})`);
    }
  }
});

test("which questions ask what the project is", () => {
  for (const question of OVERVIEW_QUESTIONS) assert.equal(isProjectOverviewQuery(question), true, question);
  // The wording recognized before this change is still recognized, and still told apart.
  for (const question of [
    "Can you tell me about the project?",
    "What is this project?",
    "What is this repo?",
    "Walk me through the project",
    "what does this service do?",
    "How does this application work?",
    "please describe our system",
  ]) {
    assert.equal(projectOverviewAsk(question), "classic", question);
  }
  for (const question of ["what does this API do?", "summarize this project", "what's this repo for?"]) {
    assert.equal(projectOverviewAsk(question), "wider", question);
  }
  // A subject of its own, or no subject at all, is a different question.
  for (const question of [
    "What is this project's terraform",
    "what does the retry service do?",
    "how does the app retry failed exports?",
    "what is the purpose of this code?",
    "who is this for?",
    "what is this?",
    "what does this do?",
    "what is the api?",
    "how does the api work?",
    "what is that service?",
    "what is the project structure?",
    "tell me about the project's dependencies",
    "what does retryFailedEvent do?",
    "summarize the runbook",
    "what is src?",
  ]) {
    assert.equal(isProjectOverviewQuery(question, ["event-console", "src"]), false, question);
  }
  assert.equal(overviewSubject("what does the retry service do?"), "the retry service");
  assert.equal(overviewSubject("who owns the sidebar?"), null);
});

test("the project can be asked about by the name of its folder", async () => {
  const names = ["event-console"];
  for (const question of [
    "what is event-console?",
    "What is Event Console?",
    "tell me about event-console",
    "what does event console do?",
    "what is the event-console repo?",
    "summarize the event-console project",
  ]) {
    assert.equal(projectOverviewAsk(question, names), "wider", question);
    assert.equal(projectOverviewAsk(question), null, question);
  }
  // Part of the name, or the name and something else, is not the project.
  for (const question of ["what is console?", "what is event?", "what is event-console retry?"]) {
    assert.equal(projectOverviewAsk(question, names), null, question);
  }
  // Product nickname covering enough folder tokens ("Windchill MCP Server" ↔ rdb-windchill-mcp).
  assert.equal(projectOverviewAsk("What is the Windchill MCP Server?", ["rdb-windchill-mcp"]), "wider");
  assert.equal(projectOverviewAsk("what is the mcp tools spec?", ["rdb-windchill-mcp"]), null);

  // Stored under its folder, the name is known from the paths alone.
  const pack = underFolder(WITH_README, FOLDER);
  const { card, hits } = await ask("what is event-console?", pack);
  assert.equal(hits[0]?.path, `${FOLDER}/README.md`);
  assert.equal(card.say, `${README_STATES} ${README_ADDS}`);
  assert.deepEqual(fileCites(card), [[`${FOLDER}/README.md`, 5, 6]]);
});

test("an overview question asked after another question is searched as asked", () => {
  const pack = underFolder(README_SAYS_NOTHING, FOLDER);
  const chunks = buildChunks(pack);
  const earlier = "how do events get retried?";
  for (const question of ["what is this project about?", "What is this repo?", "what does this API do?", "what is event-console?"]) {
    // Short enough to be taken for a follow-up, which is searched together with the question before it.
    const joined = expandRetrievalQuery(question, earlier);
    assert.equal(joined, `${earlier} ${question}`, question);
    // Joined, it is not recognized as the README's question, and the README is not what is ranked first.
    assert.equal(overviewTiers(joined, chunks), null, question);
    assert.notEqual(retrieve(joined, chunks)[0]?.path, `${FOLDER}/README.md`, question);
    // It names its own subject, so it is searched on its own, and the README is first.
    assert.equal(spaceRetrievalQuery(question, earlier, chunks), question, question);
    assert.equal(retrieve(spaceRetrievalQuery(question, earlier, chunks), chunks)[0]?.path, `${FOLDER}/README.md`, question);
  }
  // A real follow-up is still searched with the question it follows.
  for (const question of ["why three?", "how does that work?", "what about the limit?"]) {
    assert.equal(spaceRetrievalQuery(question, earlier, chunks), `${earlier} ${question}`, question);
  }
  // With nothing before it, any question is searched as asked.
  assert.equal(spaceRetrievalQuery("why three?", null, chunks), "why three?");
});

test("the top of a loaded folder is found from its paths", () => {
  assert.equal(commonDir(["README.md", "src/a.ts"]), "");
  assert.equal(commonDir(["x/README.md", "x/src/a.ts", "x/src/b/c.ts"]), "x/");
  assert.equal(commonDir(["x/src/a.ts", "x/src/b/c.ts"]), "x/src/");
  assert.equal(commonDir(["x/src/a.ts", "xy/src/b.ts"]), "");
  assert.equal(commonDir([]), "");
  assert.deepEqual(rootNames(["rdb-windchill-mcp/", "", "a/b/"]), ["rdb-windchill-mcp", "b"]);

  // One folder attach is one sourceId. Two folders are two tops.
  const chunk = (path: string, sourceId?: string) => ({ path, sourceId });
  assert.deepEqual(rootsOfChunks([chunk("a/README.md", "s1"), chunk("a/src/x.ts", "s1"), chunk("b/lib/y.ts", "s2")]), [
    "a/",
    "b/lib/",
  ]);
  assert.deepEqual(rootsOfChunks([chunk("README.md"), chunk("src/x.ts")]), [""]);
  assert.deepEqual(rootsOfPack(underFolder(WITH_README, FOLDER)), [`${FOLDER}/`]);
  assert.deepEqual(rootsOfPack(WITH_README), [""]);

  const roots = ["x/"];
  assert.equal(overviewTier("x/README.md", roots), 3);
  assert.equal(overviewTier("x/readme.rst", roots), 3);
  assert.equal(overviewTier("x/docs/overview.md", roots), 2);
  assert.equal(overviewTier("x/ABOUT.md", roots), 2);
  assert.equal(overviewTier("x/docs/architecture.md", roots), 2);
  assert.equal(overviewTier("x/docs/runbook.md", roots), 1);
  assert.equal(overviewTier("x/NOTES.md", roots), 1);
  assert.equal(overviewTier("x/CHANGELOG.md", roots), 0);
  assert.equal(overviewTier("x/LICENSE.txt", roots), 0);
  assert.equal(overviewTier("x/CONTRIBUTING.md", roots), 0);
  assert.equal(overviewTier("x/docs/adr/0007.md", roots), 0);
  assert.equal(overviewTier("x/packages/api/README.md", roots), 0);
  assert.equal(overviewTier("x/src/index.ts", roots), 0);
  assert.equal(overviewTier("README.md", roots), 0);

  const tops = projectTops(underFolder(OVERVIEW_DOC_SAYS, FOLDER), [`${FOLDER}/`]);
  assert.equal(tops.length, 1);
  assert.equal(tops[0].readme?.path, `${FOLDER}/README.md`);
  assert.deepEqual(tops[0].docs.map((file) => file.path), [`${FOLDER}/docs/overview.md`]);
});

/** A README with this body, alone in a pack. */
function readme(lines: string[]): RepoFile {
  return { path: "README.md", language: "markdown", content: lines.join("\n") };
}

test("a README is read as a README: the statement is found however it is written", () => {
  const states = (lines: string[], names: string[] = []) =>
    projectStatements(readme(lines), names).map((span) => span.text);
  const said = "Event console replays failed webhook events for the support team.";

  // Badges, an HTML banner and front matter come before it.
  assert.deepEqual(states(["# Event console", "", "[![CI](https://ci/b.svg)](https://ci) ![npm](https://n/v.svg)", "", said]), [said]);
  assert.deepEqual(states(['<p align="center"><img src="logo.png" width="120"></p>', "", said]), [said]);
  assert.deepEqual(states(["---", "title: Event console", "---", "", "# Event console", "", said]), [said]);
  // The name is in bold or in code, or is written in lower case.
  assert.deepEqual(states(["# Event console", "", "**Event console** is a tool that replays failed webhook events."]), [
    "Event console is a tool that replays failed webhook events.",
  ]);
  assert.deepEqual(states(["# zt-rio", "", "`zt-rio` is a console for replaying failed webhook events."]), [
    "zt-rio is a console for replaying failed webhook events.",
  ]);
  assert.deepEqual(states(["zt-rio replays failed webhook events for the support team."], ["zt-rio"]), [
    "zt-rio replays failed webhook events for the support team.",
  ]);
  // A lower-case opening that is not the project's name is a fragment, as before.
  assert.deepEqual(states(["# Event console", "", "replays failed webhook events for the support team."]), []);
  // A tagline under the title, quoted or not, with or without a full stop.
  assert.deepEqual(states(["# Event console", "", "> A console for replaying failed webhook events"]), [
    "A console for replaying failed webhook events",
  ]);
  assert.deepEqual(states(["Event console", "=============", "", "Replay failed webhook events."]), [
    "Replay failed webhook events.",
  ]);
  // The same short line further down is a heading or a label, not a statement.
  assert.deepEqual(states(["# Event console", "", "## Notes", "", "Replay failed webhook events."]), []);
  // A paragraph wrapped over lines is one paragraph.
  assert.deepEqual(
    states(["# Event console", "", "Event console replays failed webhook events for the", "Support team, who used to do it by hand."]),
    ["Event console replays failed webhook events for the Support team, who used to do it by hand."],
  );
  // A section about installing, running or licensing is skipped, sub-headings included.
  assert.deepEqual(
    states([
      "# Event console",
      "",
      "## Installation",
      "",
      README_INSTALL,
      "",
      "### macOS",
      "",
      "This service needs Homebrew to be installed before anything else works.",
      "",
      "## About",
      "",
      said,
    ]),
    [said],
  );
  // Code, lists, tables and instructions are not statements.
  assert.deepEqual(
    states([
      "# Event console",
      "",
      "```sh",
      "This service is started by running the command on this line.",
      "```",
      "",
      "- This service replays failed webhook events for the support team.",
      "",
      "| Tool | This service replays failed webhook events for the team. |",
      "",
      "See the wiki, which provides everything there is to know about this service.",
    ]),
    [],
  );
  // Nothing but a title, or nothing at all.
  assert.deepEqual(states(["# Event console"]), []);
  assert.deepEqual(states([""]), []);
});

test("every statement carries the range it was read from", () => {
  for (const pack of [WITH_README, OVERVIEW_DOC_SAYS]) {
    for (const file of pack.files.filter((item) => /\.md$/.test(item.path))) {
      for (const span of projectStatements(file, ["event-console"])) {
        assert.ok(span.start >= 0 && span.end <= file.content.length && span.start < span.end, file.path);
        // The words that are said are the words at that range, apart from Markdown marks and line breaks.
        const source = file.content.slice(span.start, span.end).replace(/\s+/g, " ");
        assert.equal(source, span.raw.replace(/\s+/g, " "), file.path);
      }
    }
  }
  const stated = projectStatements(WITH_README.files.find((file) => file.path === "README.md")!);
  assert.deepEqual(
    stated.map((span) => span.text),
    [README_STATES, README_ADDS],
  );
});

test("a lower-case project name is said the way the README writes it", () => {
  const pack: RepoPack = {
    ...CODE_ONLY,
    id: "lower",
    name: "zt-rio",
    files: [...CODE_ONLY.files, readme(["# zt-rio", "", "zt-rio replays failed webhook events for the support team."])],
  };
  const card = localCard("what is this project?", retrieve("what is this project?", buildChunks(pack)), pack, 0, null);
  assert.equal(card.say, "zt-rio replays failed webhook events for the support team.");
  assert.deepEqual(fileCites(card), [["README.md", 3, 3]]);
});

test("a folder loaded through the app is stored under its name, and its README still answers", async () => {
  bindAccountId("user-a");
  const repo = createMemoryRepository();
  setContextRepository(repo);
  const { context } = await persistPackAsContext({ ...WITH_README, name: "rdb-windchill-mcp" }, repo);
  // A second folder in the same space, with a README of its own.
  await repo.upsertRepoBundle(context.id, {
    displayName: "billing-service",
    files: [
      { path: "README.md", language: "markdown", content: "# Billing\n\nBilling service issues invoices for every settled order.\n" },
      { path: "src/main.ts", language: "ts", content: "export const invoice = (order: string) => `inv-${order}`;\n" },
    ],
  });
  const space = await repo.getSpace(context.id);
  assert.ok(space);
  const runtime = await indexSpace(repo, space.id, { embed: false });
  const material = buildSpaceMaterialView({
    workspaceId: defaultWorkspaceId(),
    spaceId: space.id,
    primaryContextId: space.primaryContextId,
    memberContextIds: runtime.memberContextIds,
    pack: runtime.pack,
    sources: runtime.allSources,
  });

  // No path starts with README: every file is under the name of the folder it came from.
  const paths = runtime.pack.files.map((file) => file.path);
  assert.ok(paths.includes("rdb-windchill-mcp/README.md"), paths.join(" "));
  assert.ok(paths.includes("billing-service/README.md"), paths.join(" "));
  assert.ok(!paths.some((path) => /^readme\./i.test(path)));
  assert.deepEqual(rootsOfPack(runtime.pack, material).sort(), ["billing-service/", "rdb-windchill-mcp/"]);
  assert.deepEqual(rootsOfChunks(runtime.chunks).sort(), ["billing-service/", "rdb-windchill-mcp/"]);

  const route = async (question: string) => {
    const hits = retrieve(question, runtime.chunks);
    const routed = await routeSearchAnswer(question, hits, performance.now(), {
      pack: runtime.pack,
      material,
      indexedChunks: runtime.chunks.length,
      ask: model(DECLINES).ask,
    });
    return { card: routed.card, hits };
  };

  // Asked by name, each folder answers from its own README.
  const first = await route("what is rdb-windchill-mcp?");
  assert.equal(first.card.say, `${README_STATES} ${README_ADDS}`, first.card.reason);
  assert.deepEqual(fileCites(first.card), [["rdb-windchill-mcp/README.md", 5, 6]]);
  const second = await route("tell me about billing-service");
  assert.equal(second.card.say, "Billing service issues invoices for every settled order.", second.card.reason);
  assert.equal(fileCites(second.card)[0]?.[0], "billing-service/README.md");

  // Asked without a name, both READMEs are ranked above all code.
  const plain = await route("Can you tell me about the project?");
  const top = plain.hits.slice(0, 2).map((hit) => hit.path).sort();
  assert.deepEqual(top, ["billing-service/README.md", "rdb-windchill-mcp/README.md"]);
  assert.ok(plain.card.say, plain.card.reason);
  assert.match(fileCites(plain.card)[0]?.[0] ?? "", /\/README\.md$/);
});
