import type { SpaceMaterialView } from "../context/material-view.ts";
import type { RepoFile, RepoPack } from "../repo/types.ts";

/**
 * Where a loaded project states what it is: the README at its top, then the
 * overview documents beside it.
 *
 * "Its top" is not the start of the path. A folder is stored under a prefix
 * made from its name, so the README of `rdb-windchill-mcp` is the file
 * `rdb-windchill-mcp/README.md`, and a space can hold several folders. The
 * top of each one is the directory all of its files share, which is worked out
 * from the paths themselves and so is right whatever the prefix is.
 */

/** The directory part of a path, with its trailing slash, or "" for a file at the top. */
function dirOf(path: string): string {
  const cut = path.lastIndexOf("/");
  return cut < 0 ? "" : path.slice(0, cut + 1);
}

/** The longest directory two directories share. Both end in a slash or are "". */
function sharedDir(a: string, b: string): string {
  const max = Math.min(a.length, b.length);
  let cut = 0;
  for (let i = 0; i < max && a[i] === b[i]; i += 1) {
    if (a[i] === "/") cut = i + 1;
  }
  return a.slice(0, cut);
}

/** The directory every one of these paths is under: "" or a path ending in a slash. */
export function commonDir(paths: Iterable<string>): string {
  let common: string | null = null;
  for (const path of paths) {
    const dir = dirOf(path);
    common = common === null ? dir : sharedDir(common, dir);
    if (common === "") return "";
  }
  return common ?? "";
}

/** Each top once, in the order the folders were loaded. */
function distinct(roots: Iterable<string>): string[] {
  return [...new Set(roots)];
}

/**
 * The top of each folder the chunks came from. Chunks of one folder attach
 * share a `sourceId`; chunks with none (a pack built in memory) are one folder.
 */
export function rootsOfChunks(chunks: ReadonlyArray<{ path: string; sourceId?: string }>): string[] {
  const bySource = new Map<string, string>();
  let lastPath: string | null = null;
  let lastSource: string | null = null;
  for (const chunk of chunks) {
    const source = chunk.sourceId ?? "";
    // Chunks arrive file by file, so most repeat the path before them.
    if (chunk.path === lastPath && source === lastSource) continue;
    lastPath = chunk.path;
    lastSource = source;
    const dir = dirOf(chunk.path);
    const seen = bySource.get(source);
    bySource.set(source, seen === undefined ? dir : sharedDir(seen, dir));
  }
  return distinct(bySource.values());
}

/** The top of each folder in the loaded material, or of the pack when that is all there is. */
export function rootsOfPack(pack: RepoPack, material?: SpaceMaterialView): string[] {
  if (material && material.filesBySourceId.size > 0) {
    // A file the material has no source for is filed under its own path. Those
    // are one group, not a folder each: a nested README is not a top.
    const known = new Set(material.sources.map((source) => source.sourceId));
    const groups = new Map<string, string[]>();
    for (const [sourceId, files] of material.filesBySourceId) {
      const key = known.has(sourceId) ? sourceId : "";
      const paths = groups.get(key) ?? [];
      for (const file of files) paths.push(file.path);
      groups.set(key, paths);
    }
    const roots = [...groups.values()].filter((paths) => paths.length > 0).map(commonDir);
    if (roots.length > 0) return distinct(roots);
  }
  return pack.files.length > 0 ? [commonDir(pack.files.map((file) => file.path))] : [];
}

/** The folder name a top was stored under: "rdb-windchill-mcp/" is "rdb-windchill-mcp". */
export function rootNames(roots: readonly string[]): string[] {
  return roots.flatMap((root) => {
    const name = root.replace(/\/+$/, "").split("/").pop() ?? "";
    return name ? [name] : [];
  });
}

const PROSE = "(?:md|mdx|rst|txt)";
const README = new RegExp(`^readme\\.${PROSE}$`, "i");
/**
 * Documents named for saying what the project is, in the order they are read
 * when the README says nothing.
 */
const OVERVIEW_DOCS = [
  new RegExp(`^(?:docs?/)?overview\\.${PROSE}$`, "i"),
  new RegExp(`^(?:docs?/)?about\\.${PROSE}$`, "i"),
  new RegExp(`^(?:docs?/)?(?:introduction|intro)\\.${PROSE}$`, "i"),
  new RegExp(`^(?:docs?/)?summary\\.${PROSE}$`, "i"),
  new RegExp(`^docs?/(?:readme|index)\\.${PROSE}$`, "i"),
];
/**
 * Ranked with them, and read alongside a README that states what the project
 * is. Not read in the README's place: it says how the project is built, which
 * is a different statement.
 */
const ARCHITECTURE_DOC = new RegExp(`^(?:docs?/)?architecture\\.${PROSE}$`, "i");
/** A prose file at the top, or directly inside its docs folder. */
const TOP_LEVEL_DOC = new RegExp(`^(?:docs?/)?[^/]+\\.${PROSE}$`, "i");
/** Top-level files about the project's upkeep. They do not say what the project is. */
const HOUSEKEEPING =
  /^(?:docs?\/)?(?:change(?:log|s)|history|release[-_ ]?notes|releases|licen[sc]e|copying|notice|contributing|contributors|authors|maintainers|code[-_ ]of[-_ ]conduct|security|support|governance|codeowners|todo)(?:[-_.][^/]*)?$/i;

/**
 * How much a file is the place a project says what it is:
 * 3 for the README at the top, 2 for an overview document beside it, 1 for any
 * other top-level document, 0 for everything else, code included.
 */
export type OverviewTier = 0 | 1 | 2 | 3;

/** `path` relative to the innermost top it is under, or null when it is under none. */
export function relativeToRoot(path: string, roots: readonly string[]): { root: string; rel: string } | null {
  let best: string | null = null;
  for (const root of roots) {
    if (!path.startsWith(root)) continue;
    if (best === null || root.length > best.length) best = root;
  }
  return best === null ? null : { root: best, rel: path.slice(best.length) };
}

export function overviewTier(path: string, roots: readonly string[]): OverviewTier {
  const rel = relativeToRoot(path, roots)?.rel;
  if (rel === undefined) return 0;
  if (README.test(rel)) return 3;
  if (ARCHITECTURE_DOC.test(rel) || OVERVIEW_DOCS.some((doc) => doc.test(rel))) return 2;
  if (TOP_LEVEL_DOC.test(rel) && !HOUSEKEEPING.test(rel)) return 1;
  return 0;
}

/** What one loaded folder has at its top to answer "what is this project". */
export type ProjectTop = {
  root: string;
  readme: RepoFile | null;
  /** Overview documents beside the README, in the order they are read. */
  docs: RepoFile[];
};

/** The README and overview documents at the top of each loaded folder, in root order. */
export function projectTops(pack: RepoPack, roots: readonly string[]): ProjectTop[] {
  const tops = new Map<string, ProjectTop>(roots.map((root) => [root, { root, readme: null, docs: [] }]));
  const ranked = new Map<string, Array<{ order: number; file: RepoFile }>>();
  for (const file of pack.files) {
    const place = relativeToRoot(file.path, roots);
    if (!place) continue;
    const top = tops.get(place.root);
    if (!top) continue;
    if (README.test(place.rel)) {
      // `README.md` before `README.txt` when a folder has both.
      if (!top.readme || file.path.localeCompare(top.readme.path) < 0) top.readme = file;
      continue;
    }
    const order = OVERVIEW_DOCS.findIndex((doc) => doc.test(place.rel));
    if (order < 0) continue;
    const list = ranked.get(place.root) ?? [];
    list.push({ order, file });
    ranked.set(place.root, list);
  }
  for (const [root, list] of ranked) {
    const top = tops.get(root);
    if (!top) continue;
    top.docs = list
      .sort((a, b) => a.order - b.order || a.file.path.localeCompare(b.file.path))
      .map((item) => item.file);
  }
  return [...tops.values()];
}
