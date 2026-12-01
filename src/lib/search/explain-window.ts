/**
 * The code to show for a question that asks what a piece of code does.
 *
 * `classifyIntent` says a question is `explain-code` and names what it is
 * about. Search has ranked its 28-line chunks. When the best of them is code,
 * `explainWindows` returns the whole function, class or file the question
 * names, read from the file itself by `extractCodeWindow`, with the path and
 * line range to cite.
 *
 * It is a second reading of the files beside the search result, not a change
 * to it. The hits are not replaced, re-ranked or edited, and every other kind
 * of question gets no window at all, so the chunks that a cited answer is
 * built from and checked against are exactly what they were.
 */
import type { SpaceMaterialView } from "../context/material-view.ts";
import type { FileHit, Hit, RepoPack } from "../repo/types.ts";
import {
  extractCodeWindow,
  extractFileWindow,
  type CodeWindow,
  type CodeWindowOptions,
} from "./code-window.ts";
import type { ExplainTarget, QuestionIntent } from "./explain-intent.ts";
import { isSource } from "./query-symbols.ts";
import { isTestEvidencePath } from "./retrieve.ts";

/** How many windows one question gets: one for each of the first two things it names. */
export const EXPLAIN_MAX_WINDOWS = 2;

/** How many files are tried for one name before giving up on it. */
const FILES_TRIED = 4;

export type SourceFile = { path: string; content: string; sourceId?: string };

/** The text of a loaded file, by its path. */
export type FileLookup = (path: string, sourceId?: string) => SourceFile | null | undefined;

/**
 * Why there is no window:
 * - `not-explain-code`: the question asks for a line to cite.
 * - `no-hits`: search found nothing.
 * - `top-hit-not-code`: the best hit is prose, a document or a commit.
 * - `no-source`: the file's text is not loaded, or nothing in it could be given.
 */
export type ExplainWindowSkip = "not-explain-code" | "no-hits" | "top-hit-not-code" | "no-source";

export type ExplainWindows = {
  windows: CodeWindow[];
  /** Null when there is at least one window. */
  skipped: ExplainWindowSkip | null;
};

export type ExplainWindowOptions = CodeWindowOptions & { maxWindows?: number };

const packIndex = new WeakMap<RepoPack, Map<string, SourceFile>>();

/** Looks files up in the loaded material: the space's view when there is one, else the pack. */
export function filesIn(pack: RepoPack | undefined, material?: SpaceMaterialView): FileLookup {
  return (path, sourceId) => {
    if (material) {
      const bySource = sourceId ? material.filesBySourceId.get(sourceId)?.find((file) => file.path === path) : undefined;
      const file = bySource ?? material.filesByPath.get(path);
      if (file) {
        // A file that came with no source row is filed under its own path.
        const known = material.sources.some((source) => source.sourceId === file.sourceId);
        return { path: file.path, content: file.content, sourceId: known ? file.sourceId : undefined };
      }
    }
    if (!pack) return null;
    let index = packIndex.get(pack);
    if (!index) {
      index = new Map(pack.files.map((file) => [file.path, { path: file.path, content: file.content }]));
      packIndex.set(pack, index);
    }
    return index.get(path) ?? null;
  };
}

/** A line of a hit to stand on: the first that has one of the names, else its middle. */
function lineInHit(hit: FileHit, names: string[]): number {
  const lines = hit.text.split("\n");
  for (const name of names) {
    const escaped = name.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    if (!escaped) continue;
    const token = new RegExp(`(?<![\\w$])${escaped}(?![\\w$])`, "i");
    const index = lines.findIndex((line) => token.test(line));
    if (index >= 0) return hit.startLine + index;
  }
  return Math.floor((hit.startLine + hit.endLine) / 2);
}

/** Source code. Not prose, a document or a commit. */
function isCodeHit(hit: Hit): hit is FileHit {
  return isSource(hit);
}

async function windowForTarget(
  target: ExplainTarget,
  hits: FileHit[],
  files: FileLookup,
  options: ExplainWindowOptions,
): Promise<CodeWindow | null> {
  const ranked = [...new Set(hits.map((hit) => hit.path))];
  // Where the material says the name is. A name no material confirmed is
  // looked for in the files search ranked.
  const known = target.paths.length > 0 ? target.paths : ranked;
  // Between two files that both declare it, the one search ranked higher is
  // the one the question is about. A test's stand-in of the same name comes
  // after every file that is not a test, however it ranked.
  const rank = (path: string): number => {
    const at = ranked.indexOf(path);
    return at < 0 ? ranked.length : at;
  };
  const paths = [...new Set(known)]
    .map((path, index) => ({ path, index }))
    .sort(
      (a, b) =>
        Number(isTestEvidencePath(a.path)) - Number(isTestEvidencePath(b.path)) ||
        rank(a.path) - rank(b.path) ||
        a.index - b.index,
    )
    .map((entry) => entry.path);

  for (const path of paths.slice(0, FILES_TRIED)) {
    const hit = hits.find((candidate) => candidate.path === path);
    const file = files(path, hit?.sourceId);
    if (!file) continue;
    const request = { path, content: file.content, sourceId: hit?.sourceId ?? file.sourceId };
    const window =
      target.kind === "file"
        ? await extractFileWindow({ ...request, line: hit ? lineInHit(hit, [target.asked]) : undefined }, options)
        : await extractCodeWindow({ ...request, symbol: target.name }, options);
    if (window) return window;
  }
  return null;
}

function overlaps(a: CodeWindow, b: CodeWindow): boolean {
  return a.path === b.path && a.sourceId === b.sourceId && a.startLine <= b.endLine && b.startLine <= a.endLine;
}

/**
 * The windows for one question, best first. Empty, with the reason, unless
 * the intent is `explain-code` and the top hit is source code.
 *
 * Each thing the question names gets the declaration of that name, from the
 * file the material says declares it. When none of them can be read, the
 * function around the top hit is given instead.
 *
 * `hits` is read and never changed.
 */
export async function explainWindows(
  intent: QuestionIntent,
  hits: readonly Hit[],
  files: FileLookup,
  options: ExplainWindowOptions = {},
): Promise<ExplainWindows> {
  const none = (skipped: ExplainWindowSkip): ExplainWindows => ({ windows: [], skipped });
  if (intent.kind !== "explain-code") return none("not-explain-code");
  const top = hits[0];
  if (!top) return none("no-hits");
  if (!isCodeHit(top)) return none("top-hit-not-code");

  const limit = Math.max(1, Math.floor(options.maxWindows ?? EXPLAIN_MAX_WINDOWS));
  const codeHits = hits.filter(isCodeHit);
  const windows: CodeWindow[] = [];
  for (const target of intent.targets) {
    if (windows.length >= limit) break;
    const window = await windowForTarget(target, codeHits, files, options);
    if (window && !windows.some((kept) => overlaps(kept, window))) windows.push(window);
  }

  if (windows.length === 0) {
    // None of the named files could be read. The top hit is still code about
    // the question: the function in it that uses the name, else the one
    // around the hit's lines.
    const file = files(top.path, top.sourceId);
    const named = intent.targets.find((target) => target.kind !== "file");
    const window = file
      ? await extractCodeWindow(
          {
            path: top.path,
            content: file.content,
            sourceId: top.sourceId ?? file.sourceId,
            symbol: named?.name,
            line: lineInHit(
              top,
              intent.targets.flatMap((target) => [target.name, target.asked]),
            ),
          },
          options,
        )
      : null;
    if (window) windows.push(window);
  }
  return windows.length > 0 ? { windows, skipped: null } : none("no-source");
}
