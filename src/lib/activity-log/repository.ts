import { contextDatabaseName, onAccountUnbind, requireBoundAccountId } from "../auth/account-boundary.ts";
import { MeetHintDatabase } from "../context/storage/indexeddb.ts";
import { DATABASE_NAME } from "../context/storage/schema.ts";
import type { ActivityLogEntry } from "./types.ts";

/** Default date window: 30 days of whole days */
export const ACTIVITY_LOG_WINDOW_DAYS = 30;

export type ActivityLogRepository = {
  put(entry: ActivityLogEntry): Promise<void>;
  get(id: string): Promise<ActivityLogEntry | null>;
  list(): Promise<ActivityLogEntry[]>;
  listRecent(limit?: number): Promise<ActivityLogEntry[]>;
  listSince(since: number): Promise<ActivityLogEntry[]>;
  /** List entries for a specific space, within the default date window */
  listForSpace(spaceId: string): Promise<ActivityLogEntry[]>;
  /** List entries for a specific space since a given timestamp */
  listForSpaceSince(spaceId: string, since: number): Promise<ActivityLogEntry[]>;
  delete(id: string): Promise<void>;
};

function newestFirst(rows: ActivityLogEntry[]): ActivityLogEntry[] {
  return [...rows].sort((a, b) => b.createdAt - a.createdAt);
}

function windowStart(days: number): number {
  const now = new Date();
  now.setHours(0, 0, 0, 0);
  return now.getTime() - days * 24 * 60 * 60 * 1000;
}

export function createDexieActivityLogRepository(dbName = DATABASE_NAME): ActivityLogRepository {
  const db = new MeetHintDatabase(dbName);
  return {
    async put(entry) {
      await db.activityLogs.put(entry);
    },
    async get(id) {
      return (await db.activityLogs.get(id)) ?? null;
    },
    async list() {
      return newestFirst(await db.activityLogs.toArray());
    },
    async listRecent(limit = 10) {
      const all = await db.activityLogs.orderBy("createdAt").reverse().limit(limit).toArray();
      return all;
    },
    async listSince(since) {
      const rows = await db.activityLogs.where("createdAt").aboveOrEqual(since).toArray();
      return newestFirst(rows);
    },
    async listForSpace(spaceId) {
      const since = windowStart(ACTIVITY_LOG_WINDOW_DAYS);
      const rows = await db.activityLogs.where("spaceId").equals(spaceId).toArray();
      return newestFirst(rows.filter((row) => row.createdAt >= since));
    },
    async listForSpaceSince(spaceId, since) {
      const rows = await db.activityLogs.where("spaceId").equals(spaceId).toArray();
      return newestFirst(rows.filter((row) => row.createdAt >= since));
    },
    async delete(id) {
      await db.activityLogs.delete(id);
    },
  };
}

export function createMemoryActivityLogRepository(): ActivityLogRepository {
  const rows = new Map<string, ActivityLogEntry>();
  return {
    async put(entry) {
      rows.set(entry.id, structuredClone(entry));
    },
    async get(id) {
      const row = rows.get(id);
      return row ? structuredClone(row) : null;
    },
    async list() {
      return newestFirst([...rows.values()].map((row) => structuredClone(row)));
    },
    async listRecent(limit = 10) {
      return newestFirst([...rows.values()].map((row) => structuredClone(row))).slice(0, limit);
    },
    async listSince(since) {
      return newestFirst(
        [...rows.values()]
          .filter((row) => row.createdAt >= since)
          .map((row) => structuredClone(row)),
      );
    },
    async listForSpace(spaceId) {
      const since = windowStart(ACTIVITY_LOG_WINDOW_DAYS);
      return newestFirst(
        [...rows.values()]
          .filter((row) => row.spaceId === spaceId && row.createdAt >= since)
          .map((row) => structuredClone(row)),
      );
    },
    async listForSpaceSince(spaceId, since) {
      return newestFirst(
        [...rows.values()]
          .filter((row) => row.spaceId === spaceId && row.createdAt >= since)
          .map((row) => structuredClone(row)),
      );
    },
    async delete(id) {
      rows.delete(id);
    },
  };
}

let repository: ActivityLogRepository | null = null;

onAccountUnbind(() => {
  repository = null;
});

export function getActivityLogRepository(): ActivityLogRepository {
  if (repository) return repository;
  const accountId = requireBoundAccountId();
  repository = createDexieActivityLogRepository(contextDatabaseName(accountId));
  return repository;
}

export function setActivityLogRepository(next: ActivityLogRepository | null): void {
  repository = next;
}
