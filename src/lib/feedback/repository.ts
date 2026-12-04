import type { FeedbackRecord } from "./types.ts";

const STORAGE_KEY_PREFIX = "meethint.feedback.";

export type FeedbackRepository = {
  put(record: FeedbackRecord): Promise<void>;
  get(id: string): Promise<FeedbackRecord | null>;
  getByAnswerId(answerId: string): Promise<FeedbackRecord | null>;
  listForSpace(spaceId: string): Promise<FeedbackRecord[]>;
  delete(id: string): Promise<void>;
};

function newestFirst(rows: FeedbackRecord[]): FeedbackRecord[] {
  return [...rows].sort((a, b) => b.timestamp - a.timestamp);
}

function storageKey(spaceId: string): string {
  return `${STORAGE_KEY_PREFIX}${spaceId}`;
}

function readRecords(spaceId: string): FeedbackRecord[] {
  try {
    const raw = localStorage.getItem(storageKey(spaceId));
    if (!raw) return [];
    return JSON.parse(raw) as FeedbackRecord[];
  } catch {
    return [];
  }
}

function writeRecords(spaceId: string, records: FeedbackRecord[]): void {
  try {
    localStorage.setItem(storageKey(spaceId), JSON.stringify(records));
  } catch {
    // Storage not available or quota exceeded
  }
}

export function createLocalStorageFeedbackRepository(): FeedbackRepository {
  return {
    async put(record) {
      const records = readRecords(record.spaceId);
      const existing = records.findIndex((r) => r.id === record.id);
      if (existing >= 0) {
        records[existing] = record;
      } else {
        records.push(record);
      }
      writeRecords(record.spaceId, records);
    },
    async get(id) {
      // We need to search all spaces - this is inefficient but feedback is rare
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (!key?.startsWith(STORAGE_KEY_PREFIX)) continue;
        const spaceId = key.slice(STORAGE_KEY_PREFIX.length);
        const records = readRecords(spaceId);
        const found = records.find((r) => r.id === id);
        if (found) return found;
      }
      return null;
    },
    async getByAnswerId(answerId) {
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (!key?.startsWith(STORAGE_KEY_PREFIX)) continue;
        const spaceId = key.slice(STORAGE_KEY_PREFIX.length);
        const records = readRecords(spaceId);
        const found = records.find((r) => r.answerId === answerId);
        if (found) return found;
      }
      return null;
    },
    async listForSpace(spaceId) {
      return newestFirst(readRecords(spaceId));
    },
    async delete(id) {
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (!key?.startsWith(STORAGE_KEY_PREFIX)) continue;
        const spaceId = key.slice(STORAGE_KEY_PREFIX.length);
        const records = readRecords(spaceId);
        const idx = records.findIndex((r) => r.id === id);
        if (idx >= 0) {
          records.splice(idx, 1);
          writeRecords(spaceId, records);
          return;
        }
      }
    },
  };
}

export function createMemoryFeedbackRepository(): FeedbackRepository {
  const rows = new Map<string, FeedbackRecord>();
  return {
    async put(record) {
      rows.set(record.id, structuredClone(record));
    },
    async get(id) {
      const row = rows.get(id);
      return row ? structuredClone(row) : null;
    },
    async getByAnswerId(answerId) {
      for (const row of rows.values()) {
        if (row.answerId === answerId) return structuredClone(row);
      }
      return null;
    },
    async listForSpace(spaceId) {
      const matches = [...rows.values()].filter((r) => r.spaceId === spaceId);
      return newestFirst(matches.map((r) => structuredClone(r)));
    },
    async delete(id) {
      rows.delete(id);
    },
  };
}

let repository: FeedbackRepository | null = null;

export function getFeedbackRepository(): FeedbackRepository {
  if (repository) return repository;
  repository = createLocalStorageFeedbackRepository();
  return repository;
}

export function setFeedbackRepository(next: FeedbackRepository | null): void {
  repository = next;
}
