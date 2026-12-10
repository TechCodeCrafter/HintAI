import type { SpaceSettings } from "../context/space-types.ts";

const ID_PATTERN = /^[A-Za-z0-9_-]{1,80}$/;
const SOURCE_TYPES = new Set(["repo", "pdf", "file", "meeting", "diagram"]);
const MAX_SOURCES = 8000;
const MAX_NAME = 200;
const MAX_DESCRIPTION = 4000;
const MAX_PATH = 2000;
const MAX_HASH = 128;
const MIN_TIME = Date.parse("2020-01-01T00:00:00Z");

export type AccountSpaceWrite = AccountSpaceRow & { sources: AccountSourceRow[] };

/** One Knowledge Space as stored for the account, without file bodies. */
export type AccountSpaceRow = {
  id: string;
  name: string;
  description: string | null;
  createdAt: number;
  updatedAt: number;
  memberContextIds: string[];
  primaryContextId: string;
  settings?: Partial<SpaceSettings>;
};

/** Source metadata. Chunk text and embeddings stay out of this list. */
export type AccountSourceRow = {
  id: string;
  spaceId: string;
  contextId: string;
  name: string;
  type: string;
  pathOrUrl: string;
  contentHash: string;
  createdAt: number;
  updatedAt: number;
};

export type AccountCatalog = {
  spaces: AccountSpaceRow[];
  sources: AccountSourceRow[];
};

export function remoteIsNewer(remoteUpdatedAt: number, localUpdatedAt: number): boolean {
  return remoteUpdatedAt > localUpdatedAt;
}

function text(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > max) return null;
  return trimmed;
}

function stamp(value: unknown, now: number): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  if (value < MIN_TIME || value > now + 24 * 60 * 60 * 1000) return null;
  return value;
}

/**
 * The browser does not choose user_id. This only accepts a space the account
 * can actually store: bounded ids, a real timestamp, and sources that belong
 * to the space.
 */
export function parseAccountSpaceWrite(input: unknown, now = Date.now()): AccountSpaceWrite | null {
  if (!input || typeof input !== "object") return null;
  const row = input as Record<string, unknown>;
  const id = text(row.id, 80);
  const name = text(row.name, MAX_NAME);
  if (!id || !ID_PATTERN.test(id) || !name) return null;
  const createdAt = stamp(row.createdAt, now);
  const updatedAt = stamp(row.updatedAt, now);
  if (createdAt == null || updatedAt == null || updatedAt < createdAt) return null;
  let description: string | null = null;
  if (typeof row.description === "string") {
    if (row.description.trim()) {
      description = text(row.description, MAX_DESCRIPTION);
      if (!description) return null;
    }
  } else if (row.description != null) {
    return null;
  }

  const members = Array.isArray(row.memberContextIds)
    ? row.memberContextIds.filter((item): item is string => typeof item === "string" && ID_PATTERN.test(item))
    : [];
  const primary = text(row.primaryContextId, 80);
  if (!primary || !ID_PATTERN.test(primary)) return null;
  const memberContextIds = members.includes(primary) ? members.slice(0, 32) : [primary, ...members].slice(0, 32);
  if (!memberContextIds.includes(primary)) return null;

  const rawSources = Array.isArray(row.sources) ? row.sources : [];
  if (rawSources.length > MAX_SOURCES) return null;
  const sources: AccountSourceRow[] = [];
  const seen = new Set<string>();
  for (const item of rawSources) {
    if (!item || typeof item !== "object") return null;
    const source = item as Record<string, unknown>;
    const sourceId = text(source.id, 80);
    const contextId = text(source.contextId, 80);
    const sourceName = text(source.name, MAX_NAME);
    const type = text(source.type, 32);
    const pathOrUrl = text(source.pathOrUrl, MAX_PATH);
    const contentHash = text(source.contentHash, MAX_HASH);
    const sourceCreated = stamp(source.createdAt, now);
    const sourceUpdated = stamp(source.updatedAt, now);
    if (
      !sourceId ||
      !ID_PATTERN.test(sourceId) ||
      !contextId ||
      !ID_PATTERN.test(contextId) ||
      !memberContextIds.includes(contextId) ||
      !sourceName ||
      !type ||
      !SOURCE_TYPES.has(type) ||
      !pathOrUrl ||
      !contentHash ||
      sourceCreated == null ||
      sourceUpdated == null ||
      seen.has(sourceId)
    ) {
      return null;
    }
    seen.add(sourceId);
    sources.push({
      id: sourceId,
      spaceId: id,
      contextId,
      name: sourceName,
      type,
      pathOrUrl,
      contentHash,
      createdAt: sourceCreated,
      updatedAt: sourceUpdated,
    });
  }

  const settings =
    row.settings && typeof row.settings === "object" ? (row.settings as Partial<SpaceSettings>) : undefined;

  return {
    id,
    name,
    description,
    createdAt,
    updatedAt,
    memberContextIds,
    primaryContextId: primary,
    settings,
    sources,
  };
}
