import { pathExcluded, sourcePathsForExclusion } from "../context/exclusions.ts";
import { isTextSource, type StoredSource } from "../context/types.ts";
import type { RepoPack } from "../repo/types.ts";
import { readmeOverviewCard } from "./architecture.ts";
import { asksAboutWholeProject } from "./code-only.ts";
import { rootNames, rootsOfChunks, rootsOfPack } from "./project-docs.ts";
import { isSourcePath } from "./query-symbols.ts";
import type { SilenceKind } from "./silence.ts";

/**
 * A hint for a space whose material is mostly code: what answers are made
 * of, and what to add so that "what is this project?" has one.
 *
 * This only decides whether to show a sentence beside the answer. It reads
 * what is loaded and what was already asked. It is never consulted by search,
 * by ranking or by the Card, and nothing here changes what any of them do.
 */

/** The hint, word for word. */
export const CODE_HEAVY_HINT =
  "Answers come from statements in your files. Add a README or docs that explain the project.";

/** The share of the files search can read that has to be code for a space to be "mostly code". */
export const CODE_HEAVY_SHARE = 0.8;

export type MaterialMix = {
  /** Files search can read: loaded, and not excluded from search in this space. */
  files: number;
  /** How many of those are source code, as opposed to a README, a document or a PDF. */
  code: number;
};

type Loaded = Pick<RepoPack, "files" | "excludePatterns">;

/** How much of what search can read is code. Counted from paths. Nothing is opened. */
export function materialMix(pack: Loaded, sources: readonly StoredSource[] = []): MaterialMix {
  const paths = sourcePathsForExclusion([...sources], pack.files).filter(
    (path) => !pathExcluded(path, pack.excludePatterns),
  );
  return { files: paths.length, code: paths.filter(isSourcePath).length };
}

export function isMostlyCode(mix: MaterialMix): boolean {
  return mix.files > 0 && mix.code / mix.files >= CODE_HEAVY_SHARE;
}

/** The top of each loaded folder: from the stored sources when there are any, else from the pack. */
function topsOf(pack: RepoPack, sources: readonly StoredSource[]): string[] {
  const text = sources.filter(isTextSource);
  return text.length > 0 ? rootsOfChunks(text) : rootsOfPack(pack);
}

/**
 * Whether a file at the top of the loaded material says what the project is,
 * in a sentence a Card can say and cite.
 *
 * Asked of the same reader that answers "what is this project?", so the two
 * cannot disagree: when this is true that question has an answer, and a hint
 * to add a README would be wrong.
 */
export function projectIsStated(pack: RepoPack, sources: readonly StoredSource[] = []): boolean {
  if (pack.files.length === 0) return false;
  return readmeOverviewCard(pack, "What is this project?", 0, { roots: topsOf(pack, sources) }).say !== null;
}

/** A question that was asked, and whether it got an answer. A Card or an item of the answer history. */
export type Asked = {
  query: string;
  say: string | null;
  silence?: SilenceKind;
  /** The space it was asked in, when that was recorded. */
  spaceId?: string;
};

/**
 * Silences that mean "the files do not say". A model that could not be
 * reached, or an index that could not be used, says nothing about the files.
 */
const UNSTATED: ReadonlySet<SilenceKind> = new Set<SilenceKind>(["code-only", "not-stated", "no-match", "weak-match"]);

/** True when a question about the project as a whole was asked in this space and nothing could be cited for it. */
export function overviewWentUnanswered(
  asked: ReadonlyArray<Asked | null | undefined>,
  names: string[],
  spaceId?: string | null,
): boolean {
  return asked.some((item) => {
    if (!item || item.say !== null || !item.silence || !UNSTATED.has(item.silence)) return false;
    if (spaceId && item.spaceId && item.spaceId !== spaceId) return false;
    return asksAboutWholeProject(item.query, names);
  });
}

export type CodeHeavyHint = {
  /**
   * - `mostly-code`: most of what search can read is code.
   * - `overview-silence`: a question about the whole project was asked here and went unanswered.
   *
   * Mostly code wins when both are true.
   */
  why: "mostly-code" | "overview-silence";
  mix: MaterialMix;
};

export type CodeHeavyInput = {
  pack: RepoPack;
  /** The stored sources of the space: its loaded files and PDFs. */
  sources?: readonly StoredSource[];
  /** The Card on screen and the answer history, in any order. */
  asked?: ReadonlyArray<Asked | null | undefined>;
  /** The space these belong to. History from another space is not counted. */
  spaceId?: string | null;
};

/**
 * Whether to show the hint, and why. Null when there is nothing to say.
 *
 * Never shown when a file at the top already says what the project is: the
 * advice would be to add what is there. That holds for both reasons, so a
 * hint that appeared after a silent question goes away once a README that
 * answers it is loaded.
 */
export function codeHeavyHint(input: CodeHeavyInput): CodeHeavyHint | null {
  const sources = input.sources ?? [];
  const mix = materialMix(input.pack, sources);
  if (mix.files === 0) return null;

  const mostlyCode = isMostlyCode(mix);
  const names = [
    input.pack.name,
    ...new Set(sources.map((source) => source.displayName)),
    ...rootNames(topsOf(input.pack, sources)),
  ];
  const unanswered = !mostlyCode && overviewWentUnanswered(input.asked ?? [], names, input.spaceId);
  if (!mostlyCode && !unanswered) return null;
  if (projectIsStated(input.pack, sources)) return null;
  return { why: mostlyCode ? "mostly-code" : "overview-silence", mix };
}

/** Spaces the hint was dismissed in are remembered by id, newest last. Old ones fall off the front. */
export const DISMISSED_HINTS_KEPT = 200;

/** The stored list of spaces the hint was dismissed in. Anything unreadable is an empty list. */
export function parseDismissedHints(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const value: unknown = JSON.parse(raw);
    if (!Array.isArray(value)) return [];
    return value.filter((item): item is string => typeof item === "string" && item.length > 0);
  } catch {
    return [];
  }
}

/** The list with one more space in it, to be stored. */
export function withDismissedHint(list: readonly string[], spaceId: string): string[] {
  if (!spaceId) return [...list];
  return [...list.filter((item) => item !== spaceId), spaceId].slice(-DISMISSED_HINTS_KEPT);
}
