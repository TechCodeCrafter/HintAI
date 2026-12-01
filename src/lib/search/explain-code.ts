/**
 * The explanation path: a model says what a piece of code does.
 *
 * It runs for one kind of question only. `classifyIntent` has said the
 * question asks what a function, component or file does, and
 * `explainWindows` has read that whole function from the loaded file. The
 * model is shown the function and asked to explain it.
 *
 * What is different from the cited-line stages in `generate-answer.ts`:
 *
 * - The model's wording is not checked against the file. A cited line has to
 *   be made of words the source holds (`verifyClaim`). An explanation cannot
 *   be: "it tries three times, waiting longer after each failure" describes
 *   `for (let attempt = 0; attempt < 3; attempt++)` without sharing a word
 *   with it. So nothing here calls `verifyClaim`, and the Card is labelled as
 *   a model's explanation, not as a line from the files.
 *
 * What is the same:
 *
 * - The model sees only code read from the loaded files, and is told to
 *   explain that code and nothing else.
 * - Nothing is said without a citation. The citation is the file and line
 *   range of the function the model was shown. It is built here from the
 *   window, never from what the model wrote, so it cannot point anywhere the
 *   model was not shown.
 * - No window, no explanation. The caller then answers the way it always has.
 */
import { pathExcluded } from "../context/exclusions.ts";
import { enrichFileCitation, sourceLabel, type SpaceMaterialView } from "../context/material-view.ts";
import type { Citation, IndexedChunk } from "../repo/types.ts";
import type { CodeWindow } from "./code-window.ts";
import { textEvidence, type TextEvidence } from "./evidence.ts";
import { classifyIntent, explainRequest, type QuestionIntent } from "./explain-intent.ts";
import { filesIn, type FileLookup } from "./explain-window.ts";
import { completePrompt, isInsufficient, type AnswerResult, type GenerateOpts } from "./generate-answer.ts";

/** The ticket's sentence, word for word. It opens every explanation prompt. */
export const EXPLAIN_INSTRUCTION =
  "Explain what this code does based only on the implementation. Cite the file and lines. Do not invent behavior that is not in the code.";

/** An explanation is cut to this many sentences. The prompt asks for two to five. */
export const EXPLAIN_MAX_SENTENCES = 5;

/**
 * How much code one prompt carries, in characters, over all its windows. A
 * 120-line function is about 5,000. The server refuses a prompt over 24,000.
 */
export const EXPLAIN_CODE_CHARS = 12_000;

/**
 * The intent of a question, checked against the chunks search may draw on.
 *
 * A question that is not phrased as a request to explain anything is settled
 * from its wording, so the chunks are only filtered and read for the few
 * questions that are.
 */
export function explainIntentOf(query: string, chunks: IndexedChunk[], excludePatterns?: string[]): QuestionIntent {
  if (!explainRequest(query)) return classifyIntent(query);
  const usable = excludePatterns?.length ? chunks.filter((chunk) => !pathExcluded(chunk.path, excludePatterns)) : chunks;
  return classifyIntent(query, { chunks: usable });
}

/**
 * Whether a window may be explained as the answer to the question.
 *
 * It may when the name asked about is in it: the window is its declaration,
 * the function that uses it, or the file that was asked for. A window found
 * only by position (the lines around a search hit, with the name nowhere in
 * the file) is code about something else, and explaining it would answer a
 * question nobody asked.
 */
export function explainable(window: CodeWindow): boolean {
  return window.found !== "line" && window.text.trim().length > 0;
}

/** `function withRetry`, `part of class EventQueue, which spans lines 4 to 310`, `the whole file`. */
function describe(window: CodeWindow): string {
  if (window.kind === "file") return window.complete ? "the whole file" : "the first lines of the file. The rest is not shown";
  if (window.kind === "lines" || !window.symbol) return "lines of the file, outside any function";
  const named = `${window.kind === "statement" ? "code" : window.kind} ${window.symbol}`;
  const whole =
    window.complete || !window.declared
      ? named
      : `part of ${named}, which spans lines ${window.declared.startLine} to ${window.declared.endLine}. The rest is not shown`;
  return window.found === "use"
    ? `${whole}. The name asked about is used here. Its own declaration is not in the loaded files`
    : whole;
}

function heading(window: CodeWindow, index: number, material?: SpaceMaterialView): string {
  const label = sourceLabel(material, window.sourceId);
  const where = `${window.path} lines ${window.startLine}-${window.endLine}`;
  return `[${index + 1}] ${label ? `${label} · ` : ""}${where} (${describe(window)})`;
}

/**
 * The windows one prompt shows, best first: every explainable one that fits in
 * `EXPLAIN_CODE_CHARS` together with those before it. The first is always
 * shown; one longer than the budget on its own is not shown at all, because a
 * window cut here would no longer be the lines its citation names.
 */
export function windowsForPrompt(windows: readonly CodeWindow[], maxChars = EXPLAIN_CODE_CHARS): CodeWindow[] {
  const shown: CodeWindow[] = [];
  let used = 0;
  for (const window of windows) {
    if (!explainable(window)) continue;
    if (used + window.text.length > maxChars) {
      if (shown.length === 0) continue;
      break;
    }
    shown.push(window);
    used += window.text.length;
  }
  return shown;
}

/**
 * The explanation prompt. `windows` are shown as given, numbered from 1, each
 * under the path and line range it will be cited by.
 */
export function buildExplainPrompt(query: string, windows: readonly CodeWindow[], material?: SpaceMaterialView): string {
  const blocks = windows.map((window, index) => `${heading(window, index, material)}\n${window.text}`);
  const marker = windows.length > 1 ? "[1] or [2]" : "[1]";
  return `${EXPLAIN_INSTRUCTION}

Rules:
- Answer in 2 to 5 short, plain sentences that can be read aloud. No lists, no markdown, no code blocks.
- Say what the code does when it runs: what it takes in, the steps it takes, and what it returns or changes. Use the names the code uses.
- Say only what the lines below show. When the question asks about something these lines do not show, say that it is not shown here. Do not guess what a function does from its name, and do not describe code that is called but not shown.
- Cite by ending each sentence with ${marker}. Each number stands for the file and lines in that block's heading.

CODE:
${blocks.join("\n\n")}

QUESTION: "${query.replace(/\s+/g, " ").trim()}"`;
}

/**
 * A run of citation markers: `[1]`, `[1][2]`, `[1, 2]`. Only where a sentence
 * would put one, after a space or punctuation, so that `items[0]` in the
 * explanation stays an index.
 */
const MARKERS = /(^|[\s.,;:!?(])((?:\[\d+(?:\s*,\s*\d+)*\][,\s]*)+)/g;

/** The blocks the explanation cites, as 1-based numbers in first-seen order. */
export function citedBlocks(text: string): number[] {
  const found: number[] = [];
  for (const run of text.matchAll(MARKERS)) {
    for (const digits of run[2]!.matchAll(/\d+/g)) {
      const n = Number(digits[0]);
      if (n >= 1 && !found.includes(n)) found.push(n);
    }
  }
  return found;
}

/** Abbreviations whose full stop does not end a sentence. */
const ABBREVIATION = /\b(?:e\.g|i\.e|etc|vs|cf)\.$/i;

/**
 * The first `max` sentences, punctuation kept. A sentence ends at `.`, `!` or
 * `?` followed by a space or the end of the text, so `retry.ts`, `1.5` and
 * `options.retries` are not ends. Neither is "e.g." or "i.e.", nor "etc."
 * unless a capital letter follows it.
 */
export function firstSentences(text: string, max: number): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (!clean) return "";
  let seen = 0;
  for (const end of clean.matchAll(/[.!?]+(?=\s|$)/g)) {
    const upTo = end.index! + end[0].length;
    const before = clean.slice(0, upTo);
    if (ABBREVIATION.test(before)) {
      const next = clean.slice(upTo).trimStart()[0] ?? "";
      const closes = /etc\.$/i.test(before) && (next === "" || /[A-Z]/.test(next));
      if (!closes) continue;
    }
    seen += 1;
    if (seen === max) return before;
  }
  return clean;
}

/**
 * The model's reply as a line to say: citation markers, code fences, backticks
 * and a leading "Explanation:" removed, and no more than five sentences.
 */
export function explanationFrom(text: string): string {
  const plain = text
    .replace(/```[a-z]*/gi, " ")
    .replace(/`/g, "")
    // A space is left where the markers were, so "times.[1] It" stays two sentences.
    .replace(MARKERS, "$1 ")
    .replace(/\(\s*\)/g, " ")
    .replace(/\s+([.,;:!?)])/g, "$1")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^(?:explanation|answer|summary)\s*:\s*/i, "");
  return firstSentences(plain, EXPLAIN_MAX_SENTENCES);
}

/** The window's lines as evidence, located in the file as it is loaded now. Null when they are no longer there. */
function evidenceOf(window: CodeWindow, files: FileLookup): TextEvidence | null {
  const file = files(window.path, window.sourceId);
  if (!file) return null;
  const end = window.startOffset + window.text.length;
  if (file.content.slice(window.startOffset, end) !== window.text) return null;
  return textEvidence({
    path: window.path,
    content: file.content,
    start: window.startOffset,
    end,
    normalizedText: window.text,
    symbol: window.symbol ?? undefined,
    sourceType: "code",
    sourceId: window.sourceId ?? file.sourceId,
  });
}

function citationOf(window: CodeWindow, evidence: TextEvidence, material?: SpaceMaterialView): Citation {
  return enrichFileCitation(
    {
      kind: "file",
      path: evidence.path,
      line: evidence.startLine,
      endLine: evidence.endLine > evidence.startLine ? evidence.endLine : undefined,
      evidenceId: evidence.id,
      sourceId: window.sourceId,
      contentHash: evidence.contentHash,
      // What the lines are, beside where they are: `withRetry`, `EventQueue.load`.
      label: window.kind === "file" || window.kind === "lines" ? "" : (window.symbol ?? ""),
    },
    material,
    window.sourceId,
  );
}

export type ExplainOpts = GenerateOpts & {
  /** Where the windows' files are read from. Defaults to the pack and material in the options. */
  files?: FileLookup;
};

/**
 * Explain the code in `windows` as the answer to `query`.
 *
 * - `ok`: two to five sentences from the model, cited to the file and lines
 *   of each window it was shown and cited (all of those shown, when its reply
 *   marks none).
 * - `insufficient`: there was no window to show, the model returned nothing
 *   that can be said, or the lines could not be located for a citation.
 * - `error`: the model could not be reached.
 *
 * The explanation is not checked word by word against the code. See the note
 * at the top of this file.
 */
export async function explainCode(
  query: string,
  windows: readonly CodeWindow[],
  t0: number,
  opts?: ExplainOpts,
): Promise<AnswerResult> {
  const shown = windowsForPrompt(windows);
  if (shown.length === 0) return { ok: false, reason: "insufficient" };
  const files = opts?.files ?? filesIn(opts?.pack, opts?.material);
  // The citation is decided before the model is asked: a window that cannot be
  // cited is not shown, so the model is never asked about lines nothing can point to.
  const citable = shown
    .map((window) => ({ window, evidence: evidenceOf(window, files) }))
    .filter((entry): entry is { window: CodeWindow; evidence: TextEvidence } => entry.evidence !== null);
  if (citable.length === 0) return { ok: false, reason: "insufficient" };

  const llmStart = performance.now();
  const remote = await completePrompt(
    query,
    buildExplainPrompt(
      query,
      citable.map((entry) => entry.window),
      opts?.material,
    ),
    "explain",
    opts,
  );
  const timing = { llmMs: Math.round(performance.now() - llmStart), verifyMs: 0 };
  if (!remote.ok) return { ...remote, timing };
  if (isInsufficient(remote.text)) return { ok: false, reason: "insufficient", timing };
  const say = explanationFrom(remote.text);
  if (!/[A-Za-z]{2}/.test(say)) return { ok: false, reason: "insufficient", timing };

  const marked = citedBlocks(remote.text)
    .map((n) => citable[n - 1])
    .filter((entry): entry is (typeof citable)[number] => entry !== undefined);
  const cited = marked.length > 0 ? marked : citable;
  return {
    ok: true,
    answer: {
      say,
      usedEvidence: true,
      citations: cited.map((entry) => citationOf(entry.window, entry.evidence, opts?.material)),
      evidence: cited.map((entry) => entry.evidence),
      latencyMs: Math.round(performance.now() - t0),
      modelName: remote.modelName,
      answerMode: "explained",
    },
    timing,
  };
}
