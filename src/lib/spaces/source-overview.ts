import type { StoredSource } from "../context/types.ts";
import { isPdfSource } from "../context/types.ts";
import { listedButNotIndexed, sourceIsRemoteListing } from "./device-space.ts";

/** A folder longer than this stays closed until it is opened. */
export const COLLAPSE_AFTER = 8;

export type SpaceSourceKind = "repo" | "pdf" | "meeting" | "diagram" | "file";

export type SpaceSourceGroup = {
  key: string;
  label: string;
  kind: SpaceSourceKind;
  paths: string[];
  remote: boolean;
};

export type IndexLedger = { chunkCount: number; indexedAt: number };

export type SpaceOverview = {
  fileCount: number;
  chunkCount: number;
  lastIndexedAt: number | null;
  groups: SpaceSourceGroup[];
  listedOnly: boolean;
};

function kindOf(bundle: readonly StoredSource[]): SpaceSourceKind {
  const head = bundle[0];
  if (!head) return "file";
  if (isPdfSource(head) || bundle.every((item) => item.sourceType === "pdf")) return "pdf";
  if (bundle.every((item) => item.sourceType === "meeting")) return "meeting";
  if (bundle.every((item) => item.sourceType === "diagram")) return "diagram";
  if (bundle.every((item) => item.sourceType === "file")) return "file";
  return "repo";
}

/**
 * One row per folder attach. Files mirrored from the account with no body
 * share a display name and would otherwise be one row each; those collapse
 * into a single group. Separate local uploads stay separate, even when the
 * folder name is the same.
 */
export function groupSpaceSources(sources: readonly StoredSource[]): SpaceSourceGroup[] {
  const buckets = new Map<string, StoredSource[]>();
  for (const source of sources) {
    const key = source.sourceId || source.id;
    const bucket = buckets.get(key) ?? [];
    bucket.push(source);
    buckets.set(key, bucket);
  }
  const groups: SpaceSourceGroup[] = [];
  const remoteByLabel = new Map<string, SpaceSourceGroup>();
  for (const [key, bundle] of buckets) {
    const head = bundle[0]!;
    const remote = bundle.every(sourceIsRemoteListing);
    const group: SpaceSourceGroup = {
      key,
      label: head.displayName.trim() || head.path,
      kind: kindOf(bundle),
      paths: bundle.map((item) => item.path).filter(Boolean),
      remote,
    };
    if (remote && bundle.length === 1) {
      const mergeKey = `${group.kind}:${group.label}`;
      const existing = remoteByLabel.get(mergeKey);
      if (existing) {
        existing.paths.push(...group.paths);
        continue;
      }
      remoteByLabel.set(mergeKey, group);
    }
    groups.push(group);
  }
  return groups.sort((a, b) => a.label.localeCompare(b.label) || a.key.localeCompare(b.key));
}

export function spaceOverview(sources: readonly StoredSource[], ledgers: readonly IndexLedger[]): SpaceOverview {
  let chunkCount = 0;
  let lastIndexedAt: number | null = null;
  for (const ledger of ledgers) {
    if (Number.isFinite(ledger.chunkCount) && ledger.chunkCount > 0) chunkCount += ledger.chunkCount;
    if (Number.isFinite(ledger.indexedAt) && ledger.indexedAt > 0 && (lastIndexedAt == null || ledger.indexedAt > lastIndexedAt)) {
      lastIndexedAt = ledger.indexedAt;
    }
  }
  return {
    fileCount: sources.length,
    chunkCount,
    lastIndexedAt: chunkCount > 0 ? lastIndexedAt : null,
    groups: groupSpaceSources(sources),
    listedOnly: listedButNotIndexed(sources, chunkCount),
  };
}
