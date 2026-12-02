import assert from "node:assert/strict";
import { test } from "node:test";

import type { StoredSource } from "../../context/types.ts";
import type { Card, RepoFile, RepoPack } from "../../repo/types.ts";
import { routeSearchAnswer } from "../answer-route.ts";
import { readmeOverviewCard } from "../architecture.ts";
import {
  type Asked,
  CODE_HEAVY_HINT,
  CODE_HEAVY_SHARE,
  DISMISSED_HINTS_KEPT,
  codeHeavyHint,
  isMostlyCode,
  materialMix,
  overviewWentUnanswered,
  parseDismissedHints,
  projectIsStated,
  withDismissedHint,
} from "../code-heavy.ts";
import type { SynthesisAsk } from "../generate-answer.ts";
import { rootsOfPack } from "../project-docs.ts";
import { buildChunks, retrieve } from "../retrieve.ts";
import type { SilenceKind } from "../silence.ts";
import { CODE_ONLY, CODE_WITH_README } from "./fixtures/code-only.ts";
import {
  NO_README,
  OVERVIEW_DOC_SAYS,
  README_SAYS_NOTHING,
  README_STATES,
  WITH_README,
  underFolder,
} from "./fixtures/project-overview.ts";
import { ZT_RIO } from "./fixtures/zt-rio.ts";

const FOLDER = "event-console";
const OVERVIEW = "what is this project?";

/** A pack of `code` source files and `docs` documents that say nothing about what the project is. */
function mixed(code: number, docs: number, extra: RepoFile[] = []): RepoPack {
  const files: RepoFile[] = [];
  for (let i = 0; i < code; i += 1) {
    files.push({
      path: `src/step${i}.ts`,
      language: "typescript",
      content: `export function step${i}(input: number) {\n  return input + ${i};\n}\n`,
    });
  }
  for (let i = 0; i < docs; i += 1) {
    files.push({
      path: `docs/howto-${i}.md`,
      language: "markdown",
      content: `# Step ${i}\n\nRun the command for step ${i} and wait until it prints done.\n`,
    });
  }
  return { ...CODE_ONLY, id: `mixed-${code}-${docs}`, name: "mixed", files: [...files, ...extra] };
}

/** The pack's files as the app stores a loaded folder: one source id, one display name. */
function stored(pack: RepoPack, sourceId: string, displayName = FOLDER): StoredSource[] {
  return pack.files.map((file) => ({
    id: `${sourceId}:${file.path}`,
    contextId: pack.id,
    sourceId,
    sourceType: "folder" as StoredSource["sourceType"],
    displayName,
    pathPrefix: "",
    path: file.path,
    language: file.language,
    kind: "file" as const,
    byteLength: file.content.length,
    contentHash: `${sourceId}:${file.path}`,
    content: file.content,
    createdAt: 0,
    updatedAt: 0,
  }));
}

/** A loaded PDF. Only its path matters here: nothing in it is read. */
function pdf(path: string): StoredSource {
  return {
    id: path,
    contextId: "pdf",
    sourceId: path,
    sourceType: "pdf",
    displayName: path,
    pathPrefix: "",
    path,
    kind: "pdf",
    mimeType: "application/pdf",
    byteLength: 1,
    contentHash: path,
    readiness: "ready",
    createdAt: 0,
    updatedAt: 0,
  } as StoredSource;
}

function silent(query: string, silence: SilenceKind, spaceId?: string): Asked {
  return { query, say: null, silence, spaceId };
}

/** One question against one pack, searched and routed the way the app does it, with a model that declines. */
async function ask(question: string, pack: RepoPack): Promise<Card> {
  const chunks = buildChunks(pack);
  const send: SynthesisAsk = async () => ({ text: "INSUFFICIENT" });
  const routed = await routeSearchAnswer(question, retrieve(question, chunks), performance.now(), {
    pack,
    indexedChunks: chunks.length,
    ask: send,
  });
  return routed.card;
}

test("the hint is the ticket's sentence, word for word", () => {
  assert.equal(
    CODE_HEAVY_HINT,
    "Answers come from statements in your files. Add a README or docs that explain the project.",
  );
});

test("a space with nothing but code gets the hint before anything is asked", () => {
  for (const pack of [CODE_ONLY, underFolder(CODE_ONLY, FOLDER)]) {
    assert.deepEqual(codeHeavyHint({ pack }), { why: "mostly-code", mix: { files: 9, code: 9 } });
    assert.deepEqual(codeHeavyHint({ pack, sources: stored(pack, "a"), asked: [], spaceId: "space" }), {
      why: "mostly-code",
      mix: { files: 9, code: 9 },
    });
  }
});

test("mostly code with a document that does not say what the project is still gets the hint", () => {
  // Nine source files and a runbook.
  assert.deepEqual(materialMix(ZT_RIO), { files: 10, code: 9 });
  assert.equal(projectIsStated(ZT_RIO), false);
  assert.equal(codeHeavyHint({ pack: ZT_RIO })?.why, "mostly-code");
});

test("no hint when a README or an overview document already says what the project is", () => {
  // Nine of ten files are code, and the tenth is a README that states the project.
  assert.ok(isMostlyCode(materialMix(CODE_WITH_README)));
  for (const pack of [CODE_WITH_README, WITH_README, OVERVIEW_DOC_SAYS]) {
    for (const loaded of [pack, underFolder(pack, FOLDER)]) {
      assert.equal(projectIsStated(loaded), true, pack.id);
      assert.equal(codeHeavyHint({ pack: loaded }), null, pack.id);
      assert.equal(codeHeavyHint({ pack: loaded, sources: stored(loaded, "a") }), null, pack.id);
      // Not even after a question about it went unanswered: adding a README is not what is missing.
      assert.equal(codeHeavyHint({ pack: loaded, asked: [silent(OVERVIEW, "not-stated")] }), null, pack.id);
    }
  }
});

test("the hint and the answer agree: it shows exactly when the overview question has nothing to cite", async () => {
  for (const pack of [CODE_ONLY, ZT_RIO, CODE_WITH_README, mixed(8, 1), underFolder(CODE_ONLY, FOLDER)]) {
    assert.ok(isMostlyCode(materialMix(pack)), pack.id);
    const card = await ask(OVERVIEW, pack);
    assert.equal(codeHeavyHint({ pack }) !== null, card.say === null, pack.id);
  }
});

test("mostly code starts at four files in five", () => {
  assert.equal(CODE_HEAVY_SHARE, 0.8);
  assert.equal(codeHeavyHint({ pack: mixed(4, 1) })?.why, "mostly-code");
  assert.equal(codeHeavyHint({ pack: mixed(8, 2) })?.why, "mostly-code");
  assert.equal(codeHeavyHint({ pack: mixed(3, 1) }), null);
  assert.equal(codeHeavyHint({ pack: mixed(7, 2) }), null);
  assert.equal(codeHeavyHint({ pack: mixed(0, 3) }), null);
  assert.equal(isMostlyCode({ files: 0, code: 0 }), false);
});

test("an empty space gets no hint", () => {
  const empty = { ...CODE_ONLY, files: [] };
  assert.equal(codeHeavyHint({ pack: empty }), null);
  assert.equal(codeHeavyHint({ pack: empty, asked: [silent(OVERVIEW, "no-match")] }), null);
  assert.equal(projectIsStated(empty), false);
});

test("a PDF counts as a document, and a file is counted once whether it comes from the pack or the sources", () => {
  const pack = mixed(4, 0);
  const files = stored(pack, "a");
  assert.deepEqual(materialMix(pack, files), { files: 4, code: 4 });
  assert.deepEqual(materialMix(pack, [...files, pdf("handbook.pdf")]), { files: 5, code: 4 });
  assert.equal(codeHeavyHint({ pack, sources: [...files, pdf("handbook.pdf")] })?.why, "mostly-code");
  assert.equal(codeHeavyHint({ pack, sources: [...files, pdf("handbook.pdf"), pdf("pricing.pdf")] }), null);
});

test("files excluded from search are not counted", () => {
  const pack = mixed(4, 2);
  assert.equal(codeHeavyHint({ pack }), null);
  const docsOut = { ...pack, excludePatterns: ["docs/**"] };
  assert.deepEqual(materialMix(docsOut), { files: 4, code: 4 });
  assert.equal(codeHeavyHint({ pack: docsOut })?.why, "mostly-code");

  const heavy = mixed(8, 2);
  assert.equal(codeHeavyHint({ pack: heavy })?.why, "mostly-code");
  const codeOut = { ...heavy, excludePatterns: ["src/step0.ts", "src/step1.ts", "src/step2.ts", "src/step3.ts"] };
  assert.deepEqual(materialMix(codeOut), { files: 6, code: 4 });
  assert.equal(codeHeavyHint({ pack: codeOut }), null);
});

test("a space that is not mostly code gets the hint after a question about the project goes unanswered", async () => {
  for (const pack of [README_SAYS_NOTHING, NO_README, underFolder(README_SAYS_NOTHING, FOLDER)]) {
    assert.equal(isMostlyCode(materialMix(pack)), false, pack.id);
    assert.equal(codeHeavyHint({ pack }), null, pack.id);
    assert.equal(codeHeavyHint({ pack, asked: [null, undefined] }), null, pack.id);

    // The Card the app would show for that question, routed the way the app routes it.
    const card = await ask(OVERVIEW, pack);
    assert.equal(card.say, null, pack.id);
    assert.deepEqual(codeHeavyHint({ pack, asked: [card] }), {
      why: "overview-silence",
      mix: materialMix(pack),
    });
    // The Card has since been replaced and the question is in the history.
    const answered: Asked = { query: "how many times is an event retried?", say: "Three times.", spaceId: "space" };
    const history: Asked = { query: card.query, say: null, silence: card.silence, spaceId: "space" };
    assert.equal(codeHeavyHint({ pack, asked: [answered, history], spaceId: "space" })?.why, "overview-silence");
  }
});

test("only a silence that means the files do not say counts, and only on a question about the whole project", () => {
  const pack = README_SAYS_NOTHING;
  const shows = (asked: Asked, spaceId?: string) => codeHeavyHint({ pack, asked: [asked], spaceId }) !== null;

  for (const kind of ["code-only", "not-stated", "no-match", "weak-match"] as const) {
    assert.equal(shows(silent(OVERVIEW, kind)), true, kind);
  }
  // Nothing was learned about the files when the model or the index was the problem.
  for (const kind of ["transport", "index", "unverified", "ambiguous", "not-explained"] as const) {
    assert.equal(shows(silent(OVERVIEW, kind)), false, kind);
  }
  // A silent Card with no kind recorded is not guessed at.
  assert.equal(shows({ query: OVERVIEW, say: null }), false);
  // An answered overview question, and a silent question about one thing in the code.
  assert.equal(shows({ query: OVERVIEW, say: README_STATES }), false);
  // A Card that says something is an answer, whatever else is recorded on it.
  assert.equal(shows({ query: OVERVIEW, say: README_STATES, silence: "not-stated" }), false);
  assert.equal(shows(silent("how does retryFailedEvent back off?", "not-stated")), false);
  assert.equal(shows(silent("where is the retry limit set?", "no-match")), false);

  for (const question of ["what is this project about?", "Give me an overview of the codebase", "what does this service do?"]) {
    assert.equal(shows(silent(question, "not-stated")), true, question);
  }
});

test("a silence in another space does not bring the hint into this one", () => {
  const pack = README_SAYS_NOTHING;
  const asked = [silent(OVERVIEW, "not-stated", "other")];
  assert.equal(codeHeavyHint({ pack, asked, spaceId: "here" }), null);
  assert.equal(codeHeavyHint({ pack, asked: [silent(OVERVIEW, "not-stated", "here")], spaceId: "here" })?.why, "overview-silence");
  // Recorded before answers carried a space, or asked with no space open: counted.
  assert.equal(codeHeavyHint({ pack, asked: [silent(OVERVIEW, "not-stated")], spaceId: "here" })?.why, "overview-silence");
  assert.equal(codeHeavyHint({ pack, asked, spaceId: null })?.why, "overview-silence");
  assert.equal(overviewWentUnanswered(asked, [pack.name], "here"), false);
  assert.equal(overviewWentUnanswered(asked, [pack.name], "other"), true);
});

test("a question that names the loaded folder is a question about the whole project", () => {
  // The space and the upload are called something else. Only the folder the files sit under has the name.
  const pack = { ...underFolder(README_SAYS_NOTHING, FOLDER), name: "Support tools" };
  const sources = stored(pack, "a", "Monday upload");
  const asked = [silent("what is event-console?", "not-stated")];
  assert.equal(codeHeavyHint({ pack, sources, asked })?.why, "overview-silence");
  assert.equal(codeHeavyHint({ pack, asked })?.why, "overview-silence");
  // So do the names of the space and of the upload.
  assert.equal(codeHeavyHint({ pack, sources, asked: [silent("what is support tools?", "not-stated")] })?.why, "overview-silence");
  assert.equal(codeHeavyHint({ pack, sources, asked: [silent("what is Monday upload?", "not-stated")] })?.why, "overview-silence");
  // The name of some other thing is not.
  assert.equal(codeHeavyHint({ pack, sources, asked: [silent("what is kafka?", "no-match")] }), null);
});

test("two loaded folders: the hint goes by the whole space", () => {
  const code = underFolder(CODE_ONLY, "worker");
  const silentDocs = underFolder(mixed(0, 1), "notes");
  const withReadme = underFolder(CODE_WITH_README, FOLDER);

  // Code in one folder, a how-to in the other, and no README at the top of either.
  const neither: RepoPack = { ...CODE_ONLY, id: "two", name: "two", files: [...code.files, ...silentDocs.files] };
  const neitherSources = [...stored(code, "a", "worker"), ...stored(silentDocs, "b", "notes")];
  assert.deepEqual(codeHeavyHint({ pack: neither, sources: neitherSources }), {
    why: "mostly-code",
    mix: { files: 10, code: 9 },
  });

  // The same code beside a folder whose README says what it is: that question has an answer.
  const one: RepoPack = { ...CODE_ONLY, id: "two", name: "two", files: [...code.files, ...withReadme.files] };
  const oneSources = [...stored(code, "a", "worker"), ...stored(withReadme, "b", FOLDER)];
  assert.ok(isMostlyCode(materialMix(one, oneSources)));
  assert.equal(projectIsStated(one, oneSources), true);
  assert.equal(codeHeavyHint({ pack: one, sources: oneSources }), null);
});

test("working out the hint changes nothing an answer is made from", async () => {
  for (const pack of [CODE_ONLY, README_SAYS_NOTHING, WITH_README, underFolder(WITH_README, FOLDER)]) {
    const before = structuredClone(pack);
    const first = await ask(OVERVIEW, pack);
    codeHeavyHint({ pack, sources: stored(pack, "a"), asked: [first], spaceId: "space" });
    const second = await ask(OVERVIEW, pack);
    assert.deepEqual(pack, before, pack.id);
    assert.deepEqual({ ...second, latencyMs: 0 }, { ...first, latencyMs: 0 }, pack.id);

    // The overview reader given the folder tops reads what it reads when it works them out itself.
    assert.deepEqual(
      readmeOverviewCard(pack, OVERVIEW, 0, { roots: rootsOfPack(pack) }),
      readmeOverviewCard(pack, OVERVIEW, 0),
      pack.id,
    );
  }
});

test("dismissals are kept as a list of space ids", () => {
  assert.deepEqual(parseDismissedHints(null), []);
  assert.deepEqual(parseDismissedHints(""), []);
  assert.deepEqual(parseDismissedHints("not json"), []);
  assert.deepEqual(parseDismissedHints('{"a":true}'), []);
  assert.deepEqual(parseDismissedHints('["a", 3, "", null, "b"]'), ["a", "b"]);

  assert.deepEqual(withDismissedHint([], "a"), ["a"]);
  assert.deepEqual(withDismissedHint(["a", "b"], "a"), ["b", "a"]);
  assert.deepEqual(withDismissedHint(["a"], ""), ["a"]);
  // Round trip through storage.
  assert.deepEqual(parseDismissedHints(JSON.stringify(withDismissedHint(["a"], "b"))), ["a", "b"]);

  const many = Array.from({ length: DISMISSED_HINTS_KEPT }, (_, i) => `space-${i}`);
  const next = withDismissedHint(many, "newest");
  assert.equal(next.length, DISMISSED_HINTS_KEPT);
  assert.equal(next.at(-1), "newest");
  assert.equal(next.includes("space-0"), false);
  assert.equal(next.includes("space-1"), true);
});
