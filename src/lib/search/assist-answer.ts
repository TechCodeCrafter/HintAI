/**
 * Grounded explanations from the loaded files.
 *
 * Unlike extract/synthesize, the wording is not checked word for word against
 * the source. The model may explain and combine what the cited passages say.
 * Unlike Tier 2 reasoning, every answer must cite numbered chunks from the
 * prompt, and nothing is said with zero citations.
 *
 * Soft anchor: enough content words from the answer must appear in the cited
 * passages that a random [1] with a free-form invention is refused. This is
 * deliberately weaker than verifyClaim (which requires every content word).
 *
 * Overview questions prefer the README / top overview docs over deep
 * architecture and pipeline specs, so "what is this product?" is not answered
 * as an ingestion diagram.
 */
import type { SpaceMaterialView } from "../context/material-view.ts";
import type { Hit, RepoFile, RepoPack } from "../repo/types.ts";
import type { Evidence } from "./evidence.ts";
import {
  type AnswerResult,
  type GenerateOpts,
  type PromptTurn,
  completePrompt,
  evidenceForMarkers,
  formatChunksForAssist,
  historyBlock,
  isInsufficient,
  stripCitationMarkers,
} from "./generate-answer.ts";
import { asksAboutWholeProject } from "./code-only.ts";
import { overviewTier, projectTops, rootNames, rootsOfPack } from "./project-docs.ts";

function evidenceText(item: Evidence): string {
  if (item.kind === "document") return item.supportText;
  if (item.kind === "commit") {
    return [item.message, item.author ?? "", item.pr ?? "", item.sha].join("\n");
  }
  return item.text;
}

/** Opening line of every assist prompt. */
export const ASSIST_INSTRUCTION = `Answer the question using ONLY the documents below.
Write a clear, helpful explanation like a colleague who just read these files — not a single quoted line.
Use 2 to 5 short sentences. Cite supporting passages with [1] or [2] after the claims they support.
If the documents do not contain enough to answer, respond exactly: INSUFFICIENT
Never use general knowledge. Never invent APIs, files, tools, or behavior that is not in the documents.
Do not answer from the question's wording alone.`;

/**
 * Extra rules when the room asked what the project / product is. The model
 * otherwise latches onto the densest architecture or tools-spec chunk.
 */
export const ASSIST_OVERVIEW_INSTRUCTION = `This question asks what the project or product is.
Lead with the product definition from the README or top-level overview documents (usually the first documents below).
Architecture, ingestion, pipeline, and tools-spec documents are supporting detail — do not define the product as its ingestion or Q/A pipeline unless that is all the documents say.`;

/** Soft cap so a Live card stays speakable. */
export const ASSIST_MAX_SENTENCES = 5;

/** Fewer, shorter passages than extract — Live TTFT matters more than breadth. */
export const ASSIST_CHUNK_CAP = 5;
export const ASSIST_CHUNK_CHARS = 800;
/** Spoken card budget; store may still pass SYNTHESIZE_MAX_TOKENS. */
export const ASSIST_MAX_TOKENS = 280;

/**
 * Minimum share of content words in the answer that must appear in the cited
 * passages. Below this, the answer is treated as unanchored invention.
 */
export const ASSIST_ANCHOR_RATIO = 0.35;

/** Absolute floor: a short answer can pass with this many overlapping words. */
export const ASSIST_ANCHOR_MIN_HITS = 4;

/** Lines of a README head kept when injecting an overview hit the retriever missed. */
const README_HEAD_LINES = 40;

/**
 * Deep how-it-is-built docs. Useful for "how does ingestion work?", wrong lead
 * for "what is this product?".
 */
const PIPELINE_DOC =
  /(?:^|\/)(?:docs?\/)?(?:architecture(?:[-_.].+)?|.*(?:pipeline|ingest|tools?-?spec|template-detection).*)\.(?:md|mdx|txt|rst|docx?|pdf)$/i;

const SIBLING_EXT = /\.(mdx?|txt|rst|docx?|pdf)$/i;

const STOP = new Set([
  "a",
  "an",
  "the",
  "and",
  "or",
  "to",
  "of",
  "in",
  "on",
  "for",
  "is",
  "are",
  "was",
  "were",
  "be",
  "by",
  "with",
  "as",
  "at",
  "from",
  "that",
  "this",
  "it",
  "its",
  "into",
  "than",
  "then",
  "also",
  "not",
  "no",
  "yes",
  "you",
  "your",
  "we",
  "our",
  "they",
  "their",
  "can",
  "may",
  "must",
  "should",
  "will",
  "does",
  "do",
  "did",
  "has",
  "have",
  "had",
  "if",
  "when",
  "what",
  "which",
  "who",
  "how",
  "why",
]);

/** Folder / pack names that mean "this project" for overview detection. */
export function assistProjectNames(pack?: RepoPack, material?: SpaceMaterialView): string[] {
  if (!pack) return [];
  const roots = rootsOfPack(pack, material);
  return [...new Set([pack.name, ...rootNames(roots)].filter(Boolean))];
}

function hitFromReadme(file: RepoFile): Hit {
  const lines = file.content.split("\n");
  const text = lines.slice(0, README_HEAD_LINES).join("\n");
  return {
    id: `${file.path}:overview-head`,
    kind: "code",
    path: file.path,
    startLine: 1,
    endLine: Math.min(README_HEAD_LINES, lines.length),
    startOffset: 0,
    text,
    score: 100,
    boosts: { readmeOverview: 12 },
  };
}

function siblingStem(path: string): string {
  return path.replace(SIBLING_EXT, "").toLowerCase();
}

function prosePreference(path: string): number {
  if (/\.mdx?$/i.test(path)) return 3;
  if (/\.(txt|rst)$/i.test(path)) return 2;
  return 1;
}

/**
 * Drop Office twins of the same stem when a markdown sibling is already in the
 * list (architecture.docx next to architecture.md). Keeps prompt slots for
 * distinct files.
 */
export function dedupeAssistSiblings(hits: Hit[]): Hit[] {
  const best = new Map<string, Hit>();
  const order: string[] = [];
  for (const hit of hits) {
    const key = siblingStem(hit.path);
    const prior = best.get(key);
    if (!prior) {
      best.set(key, hit);
      order.push(key);
      continue;
    }
    if (prosePreference(hit.path) > prosePreference(prior.path)) best.set(key, hit);
  }
  return order.map((key) => best.get(key)!);
}

/** Rank for overview assist: README first, pipeline docs last. */
function overviewAssistRank(path: string, roots: readonly string[]): number {
  const tier = overviewTier(path, roots);
  if (tier >= 3) return 40;
  if (tier === 2) return 30;
  if (PIPELINE_DOC.test(path)) return -10;
  if (tier === 1) return 10;
  return 0;
}

/**
 * Hits the assist prompt should see: for whole-project questions, README /
 * overview heads first, pipeline specs last, Office twins collapsed.
 */
export function preferAssistHits(
  query: string,
  hits: Hit[],
  opts?: { pack?: RepoPack; material?: SpaceMaterialView },
): Hit[] {
  const pack = opts?.pack;
  const roots = pack ? rootsOfPack(pack, opts?.material) : [];
  const names = assistProjectNames(pack, opts?.material);
  const overview = asksAboutWholeProject(query, names);

  let ordered = [...hits];
  if (overview && pack && roots.length > 0) {
    const have = new Set(ordered.map((hit) => hit.path));
    const injected: Hit[] = [];
    for (const top of projectTops(pack, roots)) {
      const file = top.readme ?? top.docs[0];
      if (!file || have.has(file.path)) continue;
      injected.push(hitFromReadme(file));
      have.add(file.path);
    }
    ordered = [...injected, ...ordered];
  }

  ordered = dedupeAssistSiblings(ordered);

  if (!overview) return ordered;

  return ordered
    .map((hit, index) => ({ hit, index, rank: overviewAssistRank(hit.path, roots) }))
    .sort((a, b) => b.rank - a.rank || a.index - b.index)
    .map((row) => row.hit);
}

export function buildAssistPrompt(
  query: string,
  hits: Hit[],
  material?: SpaceMaterialView,
  turns?: PromptTurn[],
  overview = false,
): string {
  const instruction = overview ? `${ASSIST_INSTRUCTION}\n${ASSIST_OVERVIEW_INSTRUCTION}` : ASSIST_INSTRUCTION;
  return `${instruction}
${turns?.length ? historyBlock(undefined, turns) : ""}
DOCUMENTS:
${formatChunksForAssist(hits, material, ASSIST_CHUNK_CAP, ASSIST_CHUNK_CHARS)}

QUESTION: "${query}"`;
}

/** Content words used for the soft anchor check. */
export function assistContentWords(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9_]+/i)
    .map((w) => w.trim())
    .filter((w) => w.length >= 3 && !STOP.has(w));
}

/**
 * True when the answer is grounded enough in the cited passages.
 * Not verifyClaim: the model may paraphrase. Still blocks citing [1] while
 * inventing an unrelated paragraph.
 */
export function assistAnchored(
  say: string,
  evidence: Evidence[],
  ratio = ASSIST_ANCHOR_RATIO,
  minHits = ASSIST_ANCHOR_MIN_HITS,
): boolean {
  const words = assistContentWords(say);
  if (words.length === 0) return false;
  const corpus = evidence.map(evidenceText).join("\n").toLowerCase();
  if (!corpus.trim()) return false;
  const hits = words.filter((word) => corpus.includes(word)).length;
  return hits >= minHits || hits / words.length >= ratio;
}

/** Keep more of a helpful answer than the two-sentence extract path. */
export function assistSay(text: string): string {
  const clean = stripCitationMarkers(text).replace(/\s+/g, " ").trim();
  if (!clean) return "";
  const ends = [...clean.matchAll(/[.!?]+(?=\s|$)/g)];
  if (ends.length <= ASSIST_MAX_SENTENCES) return clean;
  const cut = ends[ASSIST_MAX_SENTENCES - 1]!;
  return clean.slice(0, cut.index! + cut[0].length).trim();
}

/**
 * Grounded explanation from retrieved hits. Citations come from [n] markers.
 * No verifyClaim — the Card is badged as assisted, not as a verbatim quote.
 */
export async function assistAnswer(
  query: string,
  hits: Hit[],
  t0: number,
  opts?: GenerateOpts,
): Promise<AnswerResult> {
  if (hits.length === 0) return { ok: false, reason: "insufficient" };
  const preferred = preferAssistHits(query, hits, { pack: opts?.pack, material: opts?.material });
  if (preferred.length === 0) return { ok: false, reason: "insufficient" };
  const overview = asksAboutWholeProject(query, assistProjectNames(opts?.pack, opts?.material));
  const llmStart = performance.now();
  const remote = await completePrompt(
    query,
    buildAssistPrompt(query, preferred, opts?.material, opts?.threadTurns, overview),
    "assist",
    { ...opts, maxTokens: Math.min(opts?.maxTokens ?? ASSIST_MAX_TOKENS, ASSIST_MAX_TOKENS) },
  );
  const llmMs = Math.round(performance.now() - llmStart);
  if (!remote.ok) return { ...remote, timing: { llmMs, verifyMs: 0 } };
  if (isInsufficient(remote.text)) return { ok: false, reason: "insufficient", timing: { llmMs, verifyMs: 0 } };
  const say = assistSay(remote.text);
  if (!say) return { ok: false, reason: "insufficient", timing: { llmMs, verifyMs: 0 } };

  // Resolve citations against the same ordered list the prompt showed.
  const found = evidenceForMarkers(remote.text, preferred, opts?.pack, opts?.material, ASSIST_CHUNK_CAP);
  if (found.evidence.length === 0) {
    return { ok: false, reason: "insufficient", timing: { llmMs, verifyMs: 0 } };
  }
  if (!assistAnchored(say, found.evidence)) {
    return { ok: false, reason: "insufficient", timing: { llmMs, verifyMs: 0 } };
  }

  return {
    ok: true,
    answer: {
      say,
      usedEvidence: true,
      citations: found.citations,
      evidence: found.evidence,
      latencyMs: Math.round(performance.now() - t0),
      modelName: remote.modelName,
      answerMode: "assisted",
    },
    timing: { llmMs, verifyMs: 0 },
  };
}
