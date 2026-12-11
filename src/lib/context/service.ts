import { contextDatabaseName, onAccountUnbind, requireBoundAccountId } from "../auth/account-boundary.ts";
import type { RepoPack } from "../repo/types.ts";
import type { SkippedFile } from "../repo/folder.ts";
import type { FileChange } from "../repo/git-history.ts";
import { mergeNotLoaded } from "./index-summary.ts";
import { draftsFromPack, fingerprintPack, fingerprintsMatch, hydrateContext, packFromSources } from "./hydrate.ts";
import { textSourcesInBundle, upsertRepoBundle, verifyRepoBundleFiles } from "./repo-bundle.ts";
import { prefixedPath, sanitizePathPrefix } from "./source-identity.ts";
import { ContextNotFoundError, type ContextRepository } from "./repository.ts";
import type { SpaceRecord } from "./space-types.ts";
import { createIndexedDbRepository } from "./storage/indexeddb.ts";
import type { ContextKind, ContextRecord } from "./types.ts";
import { isPdfSource, isTextSource } from "./types.ts";
import { listedButNotIndexed } from "../spaces/device-space.ts";

let repository: ContextRepository | null = null;

onAccountUnbind(() => {
  repository = null;
});

export function getContextRepository(): ContextRepository {
  if (repository) return repository;
  const accountId = requireBoundAccountId();
  repository = createIndexedDbRepository(contextDatabaseName(accountId));
  return repository;
}

/** Tests inject a memory repository so they never touch Dexie. */
export function setContextRepository(next: ContextRepository | null): void {
  repository = next;
}

export async function listStoredContexts(repo: ContextRepository = getContextRepository()): Promise<ContextRecord[]> {
  return repo.listContexts();
}

export type PersistPackOptions = {
  /** Attach to an existing context instead of creating one. */
  contextId?: string;
  kind?: ContextKind;
  /**
   * Files the selection left out before storing. Kept with the context so
   * the count of skipped files survives a reload and a later load.
   */
  notLoaded?: SkippedFile[];
  /** Loaded files a recent commit changed, by the path they have in `pack`. */
  recentChanges?: FileChange[];
};

export type ContextSummary = {
  context: ContextRecord;
  fileCount: number;
  pdfCount: number;
  chunkCount: number;
  symbolCount: number;
};

export type SpaceSummary = {
  space: SpaceRecord;
  repoCount: number;
  docCount: number;
  fileCount: number;
  chunkCount: number;
  /** Account source names are here, and this device has no chunks for them. */
  needsLocalIndex: boolean;
  status: "ready" | "indexing" | "error";
  updatedAt: number;
};

/**
 * Persist a pruned pack as a Context + sources, then read it back and compare
 * file count, paths, and hashes before returning.
 */
export async function persistPackAsContext(
  pack: RepoPack,
  repo: ContextRepository = getContextRepository(),
  options?: PersistPackOptions,
): Promise<{ context: ContextRecord; pack: RepoPack }> {
  const existing = options?.contextId ? await repo.getContext(options.contextId) : null;
  if (options?.contextId && !existing) throw new ContextNotFoundError(options.contextId);
  const created = existing
    ? null
    : await repo.createContext({
        name: pack.name,
        description: pack.description,
        kind: options?.kind,
      });
  const context = existing ?? created;
  if (!context) throw new Error("Could not create a context");
  try {
    const pathPrefix = sanitizePathPrefix(pack.name);
    // Each write is its own repo bundle. Naming it up front lets the check
    // below look at exactly these rows, not other bundles already in the context.
    const bundleSourceId = crypto.randomUUID();
    await repo.upsertRepoBundle(context.id, {
      displayName: pack.name,
      bundleSourceId,
      files: draftsFromPack(pack),
    });
    const stored = await verifyPersistedPack(repo, context.id, pack, pathPrefix, bundleSourceId);
    if (options?.notLoaded) {
      // A context whose sources were all removed starts its list again.
      const previous = existing && existing.sourceCount > 0 ? existing.notLoaded ?? [] : [];
      const notLoaded = mergeNotLoaded(
        previous,
        options.notLoaded,
        pack.name,
        pack.files.map((file) => file.path),
      );
      if (notLoaded.length > 0 || (existing?.notLoaded?.length ?? 0) > 0) {
        await repo.patchContext(context.id, { notLoaded });
      }
    }
    if (options?.recentChanges) {
      // Kept by stored path. Loading the same folder again replaces its entries.
      const previous = (existing && existing.sourceCount > 0 ? existing.recentChanges ?? [] : []).filter(
        (change) => !change.path.startsWith(pathPrefix),
      );
      const recentChanges = [
        ...previous,
        ...options.recentChanges.map((change) => ({ ...change, path: prefixedPath(pathPrefix, change.path) })),
      ];
      if (recentChanges.length > 0 || (existing?.recentChanges?.length ?? 0) > 0) {
        await repo.patchContext(context.id, { recentChanges });
      }
    }
    const ready = (await repo.getContext(context.id)) ?? { ...context, sourceCount: stored.files.length, status: "ready" as const };
    return { context: ready, pack: stored };
  } catch (error) {
    if (created) await repo.deleteContext(created.id).catch(() => undefined);
    throw error;
  }
}

export async function listContextSummaries(
  repo: ContextRepository = getContextRepository(),
): Promise<ContextSummary[]> {
  const contexts = await repo.listContexts();
  const summaries: ContextSummary[] = [];
  for (const context of contexts) {
    const sources = await repo.listSources(context.id);
    const ledgers = await repo.listIndexed(context.id);
    let symbolCount = 0;
    for (const ledger of ledgers) {
      const chunks = await repo.readIndexedChunks(context.id, ledger.sourceId, ledger.contentHash);
      if (!chunks) continue;
      for (const chunk of chunks) {
        if ("symbol" in chunk && chunk.symbol) symbolCount += 1;
      }
    }
    summaries.push({
      context,
      fileCount: sources.filter(isTextSource).length,
      pdfCount: sources.filter(isPdfSource).length,
      chunkCount: ledgers.reduce((sum, row) => sum + row.chunkCount, 0),
      symbolCount,
    });
  }
  return summaries;
}

export async function listSpaceSummaries(
  repo: ContextRepository = getContextRepository(),
): Promise<SpaceSummary[]> {
  const spaces = await repo.listSpaces();
  const summaries: SpaceSummary[] = [];
  for (const space of spaces) {
    const sources = (
      await Promise.all(space.memberContextIds.map((contextId) => repo.listSources(contextId)))
    ).flat();
    const repoIds = new Set(sources.filter(isTextSource).map((row) => row.sourceId));
    const contexts = await Promise.all(
      space.memberContextIds.map((contextId) => repo.getContext(contextId)),
    );
    const sourceCount = sources.length;
    let chunkCount = 0;
    for (const contextId of space.memberContextIds) {
      const ledgers = await repo.listIndexed(contextId);
      for (const ledger of ledgers) chunkCount += ledger.chunkCount;
    }
    // A new space is stored as "indexing" before any file exists. That flag is
    // not an active job, so an empty space stays ready until material arrives.
    const status = contexts.some((row) => row?.status === "error")
      ? "error"
      : contexts.some((row) => row?.status === "indexing") && sourceCount > 0
        ? "indexing"
        : "ready";
    summaries.push({
      space,
      repoCount: repoIds.size,
      docCount: sources.filter(isPdfSource).length,
      fileCount: sources.filter(isTextSource).length,
      chunkCount,
      needsLocalIndex: listedButNotIndexed(sources, chunkCount),
      status,
      updatedAt: space.updatedAt,
    });
  }
  return summaries.sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function verifyPersistedPack(
  repo: ContextRepository,
  contextId: string,
  expected: RepoPack,
  pathPrefix?: string,
  /** Verify only this bundle; other bundles in the context are left alone. */
  bundleSourceId?: string,
): Promise<RepoPack> {
  const context = await repo.getContext(contextId);
  if (!context) throw new Error("Context disappeared after write");
  const sources = await repo.listSources(contextId);
  const reconstructed = packFromSources(context, sources);
  const prefix = pathPrefix ?? sanitizePathPrefix(expected.name);
  const text = sources.filter(isTextSource);
  const bundleOk = await verifyRepoBundleFiles(
    bundleSourceId ? textSourcesInBundle(text, bundleSourceId) : text,
    draftsFromPack(expected),
    prefix,
  );
  if (!bundleOk) {
    throw new Error("Persisted repo bundle did not match the pack that was written");
  }
  if (pathPrefix === undefined) {
    const written = await fingerprintPack(expected);
    const readBack = await fingerprintPack(reconstructed);
    if (!fingerprintsMatch(written, readBack)) {
      throw new Error("Persisted sources did not match the pack that was written");
    }
  }
  const counted = await repo.countSources(contextId);
  if (counted !== sources.length || context.sourceCount !== counted) {
    throw new Error("Context sourceCount is out of sync with stored sources");
  }
  return reconstructed;
}

export async function loadPersistedPack(
  contextId: string,
  repo: ContextRepository = getContextRepository(),
): Promise<RepoPack> {
  return hydrateContext(repo, contextId);
}
