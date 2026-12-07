/**
 * Cursor-style grounded answers from the loaded files.
 *
 * Unlike extract/synthesize, the wording is not checked word for word against
 * the source. The model may explain and combine what the cited passages say.
 * Unlike Tier 2 reasoning, every answer must cite numbered chunks from the
 * prompt, and nothing is said with zero citations.
 *
 * Soft anchor: enough content words from the answer must appear in the cited
 * passages that a random [1] with a free-form invention is refused. This is
 * deliberately weaker than verifyClaim (which requires every content word).
 */
import type { SpaceMaterialView } from "../context/material-view.ts";
import type { Hit } from "../repo/types.ts";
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

/** Soft cap so a Live card stays speakable. */
export const ASSIST_MAX_SENTENCES = 5;

/**
 * Minimum share of content words in the answer that must appear in the cited
 * passages. Below this, the answer is treated as unanchored invention.
 */
export const ASSIST_ANCHOR_RATIO = 0.35;

/** Absolute floor: a short answer can pass with this many overlapping words. */
export const ASSIST_ANCHOR_MIN_HITS = 4;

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

export function buildAssistPrompt(
  query: string,
  hits: Hit[],
  material?: SpaceMaterialView,
  turns?: PromptTurn[],
): string {
  return `${ASSIST_INSTRUCTION}
${turns?.length ? historyBlock(undefined, turns) : ""}
DOCUMENTS:
${formatChunksForAssist(hits, material)}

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
  const llmStart = performance.now();
  const remote = await completePrompt(
    query,
    buildAssistPrompt(query, hits, opts?.material, opts?.threadTurns),
    "assist",
    { ...opts, maxTokens: opts?.maxTokens ?? 500 },
  );
  const llmMs = Math.round(performance.now() - llmStart);
  if (!remote.ok) return { ...remote, timing: { llmMs, verifyMs: 0 } };
  if (isInsufficient(remote.text)) return { ok: false, reason: "insufficient", timing: { llmMs, verifyMs: 0 } };
  const say = assistSay(remote.text);
  if (!say) return { ok: false, reason: "insufficient", timing: { llmMs, verifyMs: 0 } };

  const found = evidenceForMarkers(remote.text, hits, opts?.pack, opts?.material);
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
