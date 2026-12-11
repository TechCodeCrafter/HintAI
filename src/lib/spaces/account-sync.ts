import { currentAccountId } from "../auth/account-boundary";
import { authEnabled } from "../auth/client";
import { getContextRepository } from "../context/service";
import type { SpaceRecord } from "../context/space-types";
import { SPACE_SCHEMA_VERSION } from "../context/space-types";
import type { SourceType, StoredSource } from "../context/types";
import type { AccountSourceRow, AccountSpaceRow } from "./catalog";
import { remoteIsNewer } from "./catalog";
import { rememberAccountSpaces, rememberPublishedSpace, settleSpaceSync, startSpaceSync } from "./sync-status";

const SOURCE_TYPES = new Set<SourceType>(["repo", "pdf", "file", "meeting", "diagram"]);

function sourceType(value: string): SourceType {
  return SOURCE_TYPES.has(value as SourceType) ? (value as SourceType) : "file";
}

function shellSource(workspaceId: string, source: AccountSourceRow): StoredSource {
  const createdAt = source.createdAt || Date.now();
  if (source.type === "pdf") {
    return {
      id: source.id,
      workspaceId,
      contextId: source.contextId,
      sourceId: source.id,
      sourceType: "pdf",
      displayName: source.name,
      pathPrefix: "",
      path: source.pathOrUrl,
      kind: "pdf",
      mimeType: "application/pdf",
      byteLength: 0,
      contentHash: source.contentHash,
      readiness: "pending",
      createdAt,
      updatedAt: createdAt,
    };
  }
  return {
    id: source.id,
    workspaceId,
    contextId: source.contextId,
    sourceId: source.id,
    sourceType: sourceType(source.type),
    displayName: source.name,
    pathPrefix: "",
    path: source.pathOrUrl,
    kind: "file",
    byteLength: 0,
    contentHash: source.contentHash,
    content: "",
    createdAt,
    updatedAt: createdAt,
  };
}

function spaceRecord(workspaceId: string, row: AccountSpaceRow): SpaceRecord {
  return {
    id: row.id,
    workspaceId,
    name: row.name,
    memberContextIds: row.memberContextIds,
    primaryContextId: row.primaryContextId,
    settings: row.settings,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    schemaVersion: SPACE_SCHEMA_VERSION,
  };
}

function hasLocalBody(source: StoredSource): boolean {
  if (source.kind === "pdf") return source.byteLength > 0;
  return source.content.trim().length > 0;
}

function sourceRow(spaceId: string, source: StoredSource): AccountSourceRow {
  return {
    id: source.id,
    spaceId,
    contextId: source.contextId,
    name: source.displayName,
    type: source.sourceType,
    pathOrUrl: source.path,
    contentHash: source.contentHash,
    createdAt: source.createdAt,
    updatedAt: source.updatedAt,
  };
}

async function spaceWrite(spaceId: string) {
  const repo = getContextRepository();
  const space = await repo.getSpace(spaceId);
  if (!space) return null;
  const context = await repo.getContext(space.primaryContextId);
  const sources: AccountSourceRow[] = [];
  for (const contextId of space.memberContextIds) {
    for (const source of await repo.listSources(contextId)) {
      // A shell mirrored from another device has no bytes. Publishing it would
      // present an empty file as the current copy.
      if (!hasLocalBody(source)) continue;
      sources.push(sourceRow(space.id, source));
    }
  }
  const row: AccountSpaceRow = {
    id: space.id,
    name: space.name,
    description: context?.description ?? null,
    createdAt: space.createdAt,
    updatedAt: space.updatedAt,
    memberContextIds: space.memberContextIds,
    primaryContextId: space.primaryContextId,
    settings: space.settings,
  };
  return { ...row, sources };
}

const publishTimers = new Map<string, ReturnType<typeof setTimeout>>();

/**
 * Write one local space and its source records (name, type, path, hash).
 * File bodies and embeddings stay on this device.
 */
export async function publishSpaceNow(spaceId: string): Promise<boolean> {
  if (!authEnabled || !currentAccountId()) return false;
  const write = await spaceWrite(spaceId);
  if (!write) return false;
  const { saveAccountSpace } = await import("./account-api");
  const saved = await saveAccountSpace({ data: write }).catch(() => null);
  return saved?.ok === true;
}

/** Coalesce creates, renames, and index passes into one write. */
export function schedulePublishSpace(spaceId: string): void {
  if (typeof window === "undefined") return;
  const pending = publishTimers.get(spaceId);
  if (pending) window.clearTimeout(pending);
  publishTimers.set(
    spaceId,
    window.setTimeout(() => {
      publishTimers.delete(spaceId);
      void publishSpaceNow(spaceId);
    }, 400),
  );
}

/** Write a local-only space after the person confirms. Metadata only. */
export async function publishLocalSpace(spaceId: string): Promise<boolean> {
  const ok = await publishSpaceNow(spaceId);
  if (ok) rememberPublishedSpace(spaceId);
  return ok;
}

/**
 * Pull the account's spaces and sources, and mirror any this device is missing.
 * Spaces that exist only in IndexedDB stay local until the person syncs them.
 */
export async function syncAccountSpaces(): Promise<boolean> {
  if (!authEnabled || !currentAccountId()) return false;
  const workspaceId = currentAccountId();
  if (!workspaceId) return false;
  const token = startSpaceSync();
  const { loadAccountCatalog } = await import("./account-api");
  const loaded = await loadAccountCatalog().catch(() => null);
  if (!loaded?.ok) {
    settleSpaceSync(token, loaded?.reason === "unavailable" ? "idle" : "error");
    return false;
  }
  try {
    const repo = getContextRepository();
    const local = await repo.listSpaces();
    const remoteIds = new Set(loaded.catalog.spaces.map((space) => space.id));
    let changed = false;

    for (const row of loaded.catalog.spaces) {
      const existing = local.find((space) => space.id === row.id);
      if (existing && remoteIsNewer(existing.updatedAt, row.updatedAt)) {
        changed = (await publishSpaceNow(existing.id)) || changed;
        continue;
      }
      if (existing && !remoteIsNewer(row.updatedAt, existing.updatedAt)) continue;
      const sources = loaded.catalog.sources
        .filter((source) => source.spaceId === row.id)
        .map((source) => shellSource(workspaceId, source));
      await repo.importAccountSpace({
        space: spaceRecord(workspaceId, row),
        description: row.description,
        sources,
      });
      changed = true;
    }

    rememberAccountSpaces(remoteIds);
    settleSpaceSync(token, "synced");
    if (changed) {
      const { useMeetHint } = await import("../store");
      useMeetHint.setState((state) => ({ spaceCatalogEpoch: state.spaceCatalogEpoch + 1 }));
    }
    return changed;
  } catch (error) {
    console.error("[spaces] sync failed:", error);
    settleSpaceSync(token, "error");
    return false;
  }
}
