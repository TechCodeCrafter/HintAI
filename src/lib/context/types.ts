import type { SkippedFile } from "../repo/folder.ts";
import type { FileChange } from "../repo/git-history.ts";

export const CONTEXT_SCHEMA_VERSION = 2;

/** Why this context exists. Optional so older IndexedDB rows stay valid. */
export type ContextKind = "work" | "course" | "client" | "presentation" | "research" | "other";

export type ContextRecord = {
  id: string;
  /** Account/team boundary — required on new rows; backfilled on read for legacy data. */
  workspaceId?: string;
  name: string;
  description?: string;
  kind?: ContextKind;
  createdAt: number;
  updatedAt: number;
  /** Cached count. Truth is `sources WHERE contextId = X`. */
  sourceCount: number;
  status: "indexing" | "ready" | "error";
  schemaVersion: number;
  /** Paths and globs omitted from chunks. Sources stay stored. */
  excludePatterns?: string[];
  /**
   * Files a folder or file selection left out before anything was stored
   * (a size limit, an unsupported type, the file cap, a file that could not
   * be read). They never become sources, so this list is the only record of
   * them once the page reloads. Paths and reasons only, never content.
   */
  notLoaded?: SkippedFile[];
  /**
   * Stored files a recent commit changed, read from the folder's `.git` at
   * load time. Ranking only: a path, a short commit id, a date and how many
   * commits back. No commit message and no author. Absent for a folder with
   * no readable history.
   */
  recentChanges?: FileChange[];
};

export type SourceType = "repo" | "pdf" | "file" | "meeting" | "diagram";

export type TextStoredSource = {
  id: string;
  workspaceId?: string;
  contextId: string;
  /** Stable ingest unit (repo bundle). Shared by all files from one folder attach. */
  sourceId: string;
  sourceType: SourceType;
  displayName: string;
  pathPrefix: string;
  path: string;
  language?: string;
  kind: "file";
  byteLength: number;
  contentHash: string;
  content: string;
  createdAt: number;
  updatedAt: number;
};

export type PdfReadiness = "pending" | "ready" | "scanned" | "unreadable" | "refused";
export type PdfTerminalReadiness = Exclude<PdfReadiness, "pending">;

export function isTerminalPdfReadiness(readiness: PdfReadiness): readiness is PdfTerminalReadiness {
  return readiness !== "pending";
}

export type PdfStoredSource = {
  id: string;
  workspaceId?: string;
  contextId: string;
  /** Same as `id` for PDFs — one document per source. */
  sourceId: string;
  sourceType: "pdf";
  displayName: string;
  pathPrefix: string;
  path: string;
  kind: "pdf";
  mimeType: "application/pdf";
  byteLength: number;
  /** Active snapshot. Citations resolve this hash. */
  contentHash: string;
  /** Candidate revision stored in sourceBlobs; not active until activation completes. */
  stagedContentHash?: string;
  /** Terminal class of the staged revision. Absent while that parse is still pending. */
  stagedReadiness?: PdfReadiness;
  stagedReadinessNote?: string;
  stagedPageCount?: number;
  stagedByteLength?: number;
  stagedExtractedChars?: number;
  pageCount?: number;
  extractedChars?: number;
  /** True when document chunks for the active revision are persisted (or 0-chunk terminal). */
  chunked?: boolean;
  /** True when the staged revision's document chunks are persisted. */
  stagedChunked?: boolean;
  readiness: PdfReadiness;
  readinessNote?: string;
  /** Last abandoned replacement. Active revision stays the previous ready hash. */
  lastFailedHash?: string;
  lastFailedReadiness?: PdfReadiness;
  lastFailedNote?: string;
  createdAt: number;
  updatedAt: number;
};

export type StoredSource = TextStoredSource | PdfStoredSource;

export type ContextRuntimeStatus = "booting" | "hydrating" | "ready" | "error";

export type TextSourceDraft = {
  path: string;
  language?: string;
  content: string;
};

export type PdfSourceDraft = {
  path: string;
  kind: "pdf";
  mimeType?: "application/pdf";
  blob: Blob;
};

/** Full context text replace (tests / legacy). Prefer repo bundle upsert for attach flows. */
export type SourceDraft = TextSourceDraft;

export type RepoBundleInput = {
  displayName: string;
  bundleSourceId?: string;
  pathPrefix?: string;
  files: TextSourceDraft[];
};

export type UpsertDraft = TextSourceDraft | PdfSourceDraft;

export function isTextSource(source: StoredSource): source is TextStoredSource {
  return source.kind === "file";
}

export function isPdfSource(source: StoredSource): source is PdfStoredSource {
  return source.kind === "pdf";
}

export function isPdfDraft(draft: UpsertDraft): draft is PdfSourceDraft {
  return "kind" in draft && draft.kind === "pdf";
}

export function isTextDraft(draft: UpsertDraft): draft is TextSourceDraft {
  return !isPdfDraft(draft);
}

/** Strip any accidental blob so listSources never materializes bytes. */
export function metadataOnly(source: StoredSource): StoredSource {
  if (!isPdfSource(source)) return source;
  const { stagedContentHash, ...rest } = source;
  const next: PdfStoredSource = { ...rest };
  if (stagedContentHash) next.stagedContentHash = stagedContentHash;
  return next;
}
