import type { StoredSource } from "../context/types.ts";
import { isPdfSource, isTextSource } from "../context/types.ts";

/**
 * A source row mirrored from the account has a name and a path, and no file
 * body on this device. Search has nothing to read until the folder is added here.
 */
export function sourceIsRemoteListing(source: StoredSource): boolean {
  if (isPdfSource(source)) return source.byteLength === 0;
  if (isTextSource(source)) return source.content.trim().length === 0 && source.byteLength === 0;
  return false;
}

/** Sources are named on the account, and this device has no chunks for them. */
export function listedButNotIndexed(sources: readonly StoredSource[], chunkCount: number): boolean {
  return sources.length > 0 && chunkCount === 0 && sources.every(sourceIsRemoteListing);
}

/**
 * `remoteIds` is null until a fetch succeeds. Until then the local list stays
 * in one place. After a fetch, ids missing from the account stay local-only.
 */
export function groupDeviceSpaces<T>(
  local: readonly T[],
  remoteIds: ReadonlySet<string> | null,
  idOf: (item: T) => string,
): { account: T[]; localOnly: T[] } {
  if (remoteIds == null) return { account: [...local], localOnly: [] };
  const account: T[] = [];
  const localOnly: T[] = [];
  for (const item of local) {
    if (remoteIds.has(idOf(item))) account.push(item);
    else localOnly.push(item);
  }
  return { account, localOnly };
}
