import type { NormalizedDocument } from "../document/types.ts";
import type { IndexedChunk } from "../repo/types.ts";
import type { IndexedSourceRecord } from "./index-types.ts";
import type { PdfParsePatch } from "./source-write.ts";
import type { SpaceRecord, SpaceSettings } from "./space-types.ts";
import type { ContextKind, ContextRecord, RepoBundleInput, SourceDraft, StoredSource, UpsertDraft } from "./types.ts";

export type CreateContextInput = {
  name: string;
  description?: string;
  kind?: ContextKind;
};

/**
 * Persistence seam. Search, the store, and the cockpit talk to this — never
 * to Dexie or IndexedDB. A later SQLite backend implements the same methods.
 */
/** One source's ledger row and the chunks it says are current. */
export type IndexedWrite = { record: IndexedSourceRecord; chunks: IndexedChunk[] };

export type ContextRepository = {
  listContexts(): Promise<ContextRecord[]>;
  getContext(id: string): Promise<ContextRecord | null>;
  listSpaces(): Promise<SpaceRecord[]>;
  getSpace(id: string): Promise<SpaceRecord | null>;
  createSpace(input: {
    name: string;
    memberContextIds: string[];
    primaryContextId: string;
    id?: string;
  }): Promise<SpaceRecord>;
  /**
   * Insert an account space this device does not have yet, or take a newer
   * name from the account. Existing source bodies are left as stored.
   */
  importAccountSpace(input: {
    space: SpaceRecord;
    description: string | null;
    sources: StoredSource[];
  }): Promise<void>;
  patchSpaceSettings(spaceId: string, settings: Partial<SpaceSettings>): Promise<SpaceRecord>;
  /** Rename a Knowledge Space. Member context names are left as stored. */
  patchSpace(spaceId: string, patch: { name: string }): Promise<SpaceRecord>;
  createContext(input: CreateContextInput): Promise<ContextRecord>;
  patchContext(
    id: string,
    patch: Partial<Pick<ContextRecord, "name" | "description" | "excludePatterns" | "notLoaded" | "recentChanges">>,
  ): Promise<ContextRecord>;
  replaceSources(contextId: string, drafts: SourceDraft[]): Promise<StoredSource[]>;
  /** Add or update one repo bundle without removing other bundles in the context. */
  upsertRepoBundle(contextId: string, bundle: RepoBundleInput): Promise<StoredSource[]>;
  upsertSources(contextId: string, drafts: UpsertDraft[]): Promise<StoredSource[]>;
  /**
   * Remove single source rows with their indexed chunks, blobs, and parsed
   * documents, and recount the context. Unknown ids are ignored.
   */
  deleteSources(contextId: string, ids: string[]): Promise<StoredSource[]>;
  listSources(contextId: string): Promise<StoredSource[]>;
  countSources(contextId: string): Promise<number>;
  deleteContext(id: string): Promise<void>;
  /** Remove a Knowledge Space and all member contexts on this device. */
  deleteSpace(spaceId: string): Promise<void>;
  listIndexed(contextId: string): Promise<IndexedSourceRecord[]>;
  readIndexedChunks(contextId: string, sourceId: string, contentHash?: string): Promise<IndexedChunk[] | null>;
  writeIndexed(record: IndexedSourceRecord, chunks: IndexedChunk[]): Promise<void>;
  /**
   * `readIndexedChunks` for many text sources of one context in one read.
   * Each source maps to what `readIndexedChunks(contextId, sourceId)` would
   * return for it. Optional: a repository without it is read a source at a time.
   */
  readIndexedChunksMany?(contextId: string, sourceIds: string[]): Promise<Map<string, IndexedChunk[] | null>>;
  /**
   * `writeIndexed` for many sources in one write: all of them are stored, or
   * none. Optional: a repository without it is written a source at a time.
   */
  writeIndexedBatch?(entries: IndexedWrite[]): Promise<void>;
  deleteIndexed(contextId: string, sourceIds?: string[]): Promise<void>;
  getSourceBlob(sourceId: string, contentHash: string): Promise<Blob | null>;
  getNormalizedDocument(sourceId: string, contentHash?: string): Promise<NormalizedDocument | null>;
  putNormalizedDocument(contextId: string, document: NormalizedDocument): Promise<void>;
  applyPdfParseResult(
    contextId: string,
    sourceId: string,
    contentHash: string,
    result: PdfParsePatch & { document?: NormalizedDocument },
  ): Promise<StoredSource | null>;
  beginContextActivation(contextId: string): Promise<ContextRecord>;
  completeContextActivation(contextId: string): Promise<ContextRecord>;
};

export class ContextNotFoundError extends Error {
  constructor(id: string) {
    super(`Context ${id} was not found`);
    this.name = "ContextNotFoundError";
  }
}
