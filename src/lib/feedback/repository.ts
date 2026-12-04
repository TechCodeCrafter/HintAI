import type { FeedbackRecord, AnswerKind } from "./types.ts";
import type { NegativeFeedbackCategory } from "../instrumentation/beta-telemetry.ts";

const STORAGE_KEY_PREFIX = "meethint.feedback.";

export type FeedbackRepository = {
  /** Upsert by answerId within the space - replaces any existing record for that answer */
  put(record: FeedbackRecord): Promise<void>;
  get(id: string): Promise<FeedbackRecord | null>;
  /** Returns the latest record for this answerId (after upsert, there's only one per answer) */
  getByAnswerId(answerId: string, spaceId: string): Promise<FeedbackRecord | null>;
  listForSpace(spaceId: string): Promise<FeedbackRecord[]>;
  delete(id: string): Promise<void>;
};

function newestFirst(rows: FeedbackRecord[]): FeedbackRecord[] {
  return [...rows].sort((a, b) => b.timestamp - a.timestamp);
}

function storageKey(spaceId: string): string {
  return `${STORAGE_KEY_PREFIX}${spaceId}`;
}

/** Validate that a parsed object is a valid FeedbackRecord */
function isValidFeedbackRecord(obj: unknown): obj is FeedbackRecord {
  if (!obj || typeof obj !== "object") return false;
  const r = obj as Record<string, unknown>;
  if (typeof r.id !== "string" || !r.id) return false;
  if (typeof r.spaceId !== "string" || !r.spaceId) return false;
  if (typeof r.answerId !== "string" || !r.answerId) return false;
  if (r.answerKind !== "cited" && r.answerKind !== "reasoned" && r.answerKind !== "silent") return false;
  if (r.result !== "helped" && r.result !== "didnt-help") return false;
  if (typeof r.timestamp !== "number") return false;
  if (r.reason !== undefined && typeof r.reason !== "string") return false;
  return true;
}

function readRecords(spaceId: string): FeedbackRecord[] {
  try {
    const raw = localStorage.getItem(storageKey(spaceId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    // Validate and filter out bad entries
    return parsed.filter(isValidFeedbackRecord);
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
      // Upsert by answerId - remove any existing record for this answer
      const filtered = records.filter((r) => r.answerId !== record.answerId);
      filtered.push(record);
      writeRecords(record.spaceId, filtered);
    },
    async get(id) {
      // Search all spaces - inefficient but feedback is rare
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
    async getByAnswerId(answerId, spaceId) {
      const records = readRecords(spaceId);
      return records.find((r) => r.answerId === answerId) ?? null;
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
      // Upsert by answerId within space - remove any existing record
      for (const [id, row] of rows) {
        if (row.spaceId === record.spaceId && row.answerId === record.answerId) {
          rows.delete(id);
          break;
        }
      }
      rows.set(record.id, structuredClone(record));
    },
    async get(id) {
      const row = rows.get(id);
      return row ? structuredClone(row) : null;
    },
    async getByAnswerId(answerId, spaceId) {
      for (const row of rows.values()) {
        if (row.answerId === answerId && row.spaceId === spaceId) {
          return structuredClone(row);
        }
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
