import { create } from "zustand";
import "@/lib/e2e-hooks";
import {
  entriesToPackFiles,
  mergeActivityLogIntoFiles,
  filterOutActivityLogChunks,
  isActivityLogPath,
} from "@/lib/activity-log/index-bridge";
import { ensureMeetingIndex, subscribeMeetingCorpus } from "@/lib/meetings/corpus";
import { chunksForQuestion, isPastMeetingPath } from "@/lib/meetings/index-bridge";
import type { ActivityLogEntry } from "@/lib/activity-log/types";
import { bindAccountId, LOCAL_DEV_ACCOUNT_ID } from "@/lib/auth/account-boundary";
import { authEnabled } from "@/lib/auth/client";
import type { ContextRecord, ContextRuntimeStatus, StoredSource } from "@/lib/context/types";
import { isPdfSource } from "@/lib/context/types";
import { indexSpace } from "@/lib/context/space-index";
import type { SpaceRecord } from "@/lib/context/space-types.ts";
import { getSpaceSettings } from "@/lib/context/space-types.ts";
import {
  authorizedSourceIdsFrom,
  assertSpaceWorkspace,
  buildSearchRetrievalScope,
  runSpaceScopedRetrieval,
  spaceRetrievalQuery,
} from "@/lib/search/search-scope.ts";
import type { ContextRepository } from "@/lib/context/repository";
import type { IndexedSpaceRuntime } from "@/lib/context/space-index";
import { runtimeFromPack } from "@/lib/context/hydrate";
import { pdfWorkPending } from "@/lib/context/source-write";
import { addPdfFilesToContext, planPdfBatch } from "@/lib/document/pdf/add-files";
import { canServeSnapshot, resumePdfWork, type IngestProgress } from "@/lib/document/pdf/ingest-flow";
import {
  migrateLegacyPack,
  persistActiveSpaceId,
  readActiveSpaceId,
  readSavedPack,
} from "@/lib/context/migration";
import {
  allSourcesExcluded,
  dropExcludedEvidence,
  normalizeExcludePatterns,
  pathExcluded,
  SOURCES_EXCLUDED_REASON,
  toggleExcludePath,
} from "@/lib/context/exclusions";
import { getVectorStore } from "@/lib/search/vector-access";
import {
  addKeepsSession,
  listenGate,
  markLexicalOnly,
  pendingWarmth,
  searchModeFor,
  type ListenGate,
  type SearchWarmth,
} from "@/lib/search/readiness";
import { warmSearch, warmWords } from "@/lib/search/warm";
import { getContextRepository, listSpaceSummaries, listStoredContexts, persistPackAsContext } from "@/lib/context/service";
import type { CreateContextInput } from "@/lib/context/repository";
import { evidenceForOpenTarget, resolveDocumentOpen } from "@/lib/document/viewer/resolve";
import { syncViewerBlobPins } from "@/lib/document/viewer/retain";
import type { DocumentOpenTarget } from "@/lib/document/viewer/types";
import { NORTHSTAR } from "@/lib/repo/northstar";
import {
  SYNTHESIZE_MAX_TOKENS,
  getDefaultModel,
  getModelById,
  readSelectedModelId,
  writeSelectedModelId,
} from "@/lib/ai/models";
import {
  EXTRACT_DAILY_LIMIT,
  consumeExtractQuestion,
  extractExhausted,
  extractRemaining,
} from "@/lib/billing/extract-quota";
import {
  canDetectContradictions,
  readSubscription,
  writeSubscription,
  type SubscriptionTier,
} from "@/lib/billing/subscription";
import type { Card, DocumentCitation, HeardEvent, IndexedChunk, RepoPack, Utterance } from "@/lib/repo/types";
import { buildSpaceMaterialView } from "@/lib/context/material-view";
import {
  appendAnswerHistory,
  cardFromHistory,
  findHistoryItem,
  telemetryFromCard,
  type AnswerHistoryItem,
} from "@/lib/search/answer-history";
import { newTraceId, summarizeTranscript } from "@/lib/instrumentation/answer-latency";
import {
  isBetaTelemetryEnabled,
  recordBetaAnswer,
  recordBetaEvent,
  recordBetaEventOnce,
} from "@/lib/instrumentation/beta-telemetry";
import { isFlightRecorder, isSearchDebug } from "@/lib/debug";
import {
  buildSearchDetails,
  reportSearchDebug,
  SEARCH_DEBUG_TOP,
  stageOfTier,
  type SearchDebugInput,
  type SearchDetails,
} from "@/lib/search/search-debug";
import { loadCodeParser } from "@/lib/search/code-window";
import { explainIntentOf } from "@/lib/search/explain-code";
import { hydratePdfDocumentsForHits } from "@/lib/search/live-card-context";
import type { LocalCardContext } from "@/lib/search/local-card";
import { currentWorkspaceId, defaultWorkspaceId } from "@/lib/auth/workspace.ts";
import { recordAnswerFlight } from "@/lib/instrumentation/flight-recorder";
import { routeSearchAnswer } from "@/lib/search/answer-route";
import { searchFailureSilence, silent } from "@/lib/search/silence";
import {
  emptySelectionMessage,
  officeReadError,
  packFromFiles,
  SKIP_LABEL,
  truncationNotice,
  type FolderLoad,
  type FolderLoadOptions,
  type SkippedFile,
} from "@/lib/repo/folder";
import { recencyByPath, type FileChange } from "@/lib/repo/git-history";
import { isLimitReason } from "@/lib/repo/limits";
import { reportIndexSummary, type IndexSummary } from "@/lib/context/index-summary";
import { indexWorking, type IndexActivity } from "@/lib/context/index-status";
import type { IndexOptions } from "@/lib/context/chunk-index";
import { DESIGN_REVIEW } from "@/lib/meeting/script";
import type { Gate } from "@/lib/search/question";
import { applyHeard, foldTranscriptIntoQuery, newestFrom } from "@/lib/listen/transcript-events";
import { type GateRecord, gateRecords, recordGate } from "@/lib/search/gate-log";
import {
  cleanCaption,
  extractQuestion,
  gateNewest,
  liveQuestionFromTranscript,
  looksLikeQuestion,
} from "@/lib/search/question";
import {
  buildChunks,
  formatFlightRetrievalSummary,
  packVocabulary,
} from "@/lib/search/retrieve";
import { shapeOf, type Shape } from "@/lib/search/intent";
import {
  contentWords,
  normalizeSpokenQuestion,
  previousRetrievalQuestion,
} from "@/lib/search/spoken";
import { subjectTerms } from "@/lib/search/subject";
import { fileWordsReady, warmFileWords } from "@/lib/search/file-words";
import { threadAlive, threadFrom, type ThreadContext } from "@/lib/search/thread";
import {
  type MemoryTurn,
  expandThread,
  followUpQuery,
  isThreadFollowUp,
  memoryForPrompt,
  rememberTurn,
  withdrawRepeat,
} from "@/lib/search/meeting-memory";
import {
  downloadClaimReport as saveClaimReport,
  reportFilename,
} from "@/lib/audit/report";
import { claimAdmit } from "@/lib/audit/admit";
import { detectContradictions } from "@/lib/audit/contradict";
import { isClaimLine } from "@/lib/audit/claim-gate";
import { getMeetingRepository } from "@/lib/audit/repository";
import { finishMeeting, latestOpenMeeting, loadMeetings, meetingTitle, persistMeeting } from "@/lib/audit/session";
import { newClaim, newMeetingRecord, type MeetingRecord } from "@/lib/audit/types";
import {
  persistSessionWire,
  readRelaySession,
  SESSION_KEY,
  type SessionState,
} from "@/lib/store/session-wire.ts";

export { readSavedPack, readRelaySession, SESSION_KEY };

/** Writes the session for the second screens, stamped with the space it belongs to. */
function persist(state: SessionState) {
  persistSessionWire({ ...state, spaceId: useMeetHint.getState().activeSpaceId });
}
const HERO_QUERY = "Why does that retry three times?";
const WEAK_PACK = "This pack is mostly CI/config. Open the src folder, not the repo root.";

function packWarning(weak: boolean, files: number): string | null {
  return weak && files > 0 ? WEAK_PACK : null;
}

function endFolderLoad(token: number, patch: Partial<MeetHintState> = {}) {
  if (token !== folderLoadSeq) return;
  useMeetHint.setState({ loadingFolder: false, indexActivity: null, ...patch });
}

/** At most one status update per interval, so a 5,000-file load does not render 5,000 times. */
const ACTIVITY_INTERVAL_MS = 60;

/**
 * Writes load progress to `indexActivity`. Updates are dropped once the load
 * they belong to is no longer the current one, and thinned to one per
 * interval unless `force` marks a first or last step.
 */
function activityReporter(isCurrent: () => boolean) {
  let last = 0;
  return (activity: IndexActivity, force = false) => {
    if (!isCurrent()) return;
    const now = Date.now();
    if (!force && now - last < ACTIVITY_INTERVAL_MS) return;
    last = now;
    useMeetHint.setState({ indexActivity: activity });
  };
}

/**
 * `indexSpace`, with the indexer's own file and chunk counts published while
 * it runs. A finished pass clears them through `patchFromSpaceRuntime`, in
 * the same update that puts the result on screen; a failed one clears them here.
 */
async function indexSpaceWithProgress(
  repo: ContextRepository,
  spaceId: string,
  options: IndexOptions,
): Promise<IndexedSpaceRuntime> {
  const current = () => !options.isCancelled?.();
  const report = activityReporter(current);
  try {
    return await indexSpace(repo, spaceId, {
      ...options,
      onProgress: (progress) =>
        report(
          { phase: "indexing", done: progress.filesDone, total: progress.filesTotal, chunks: progress.chunks },
          progress.filesDone === 0 || progress.filesDone === progress.filesTotal,
        ),
    });
  } catch (error) {
    if (current()) useMeetHint.setState({ indexActivity: null });
    throw error;
  }
}

/** Why a selection produced nothing to index, in words the person can act on. */
function emptyLoadError(load: FolderLoad): string {
  // Name the files only when failing to open was the whole story; with other
  // reasons in the mix, one unreadable file must not hide the rest.
  const onlyFailures = load.skipLabels.every((label) => label === SKIP_LABEL.failed);
  const named = load.failed.length > 0 && onlyFailures ? officeReadError(load.failed) : null;
  return named ?? emptySelectionMessage(load);
}

function noticesFromFolderLoad(args: {
  failed: string[];
  skipped: number;
  truncated: boolean;
  /** Files left out because the selection was over the file or size limit. */
  overLimit?: number;
  weak: boolean;
  fileCount: number;
}): { folderError: string | null; packNotice: string | null } {
  const readError = args.failed.length > 0 ? officeReadError(args.failed) : null;
  return {
    folderError:
      readError ??
      (args.weak
        ? WEAK_PACK
        : args.skipped && !args.truncated
          ? `Skipped ${args.skipped} ${args.skipped === 1 ? "file that is" : "files that are"} not source or text.`
          : null),
    packNotice: args.truncated ? truncationNotice(args.fileCount, args.overLimit) : null,
  };
}

if (typeof window !== "undefined" && !authEnabled) {
  bindAccountId(LOCAL_DEV_ACCOUNT_ID);
}

export type { SubscriptionTier };

/**
 * How adding files ended. `ok` is false when nothing was indexed, in which
 * case the store is left exactly as it was apart from `folderError`.
 */
export type IngestResult = { ok: boolean; contextId: string | null };

type MeetHintState = {
  pack: RepoPack;
  chunks: IndexedChunk[];
  contexts: ContextRecord[];
  /** Bumps when the Knowledge Space catalog changes (create/delete). */
  spaceCatalogEpoch: number;
  /** Active Knowledge Space — production search corpus boundary. */
  activeSpaceId: string | null;
  /** Legacy route/UI alias — primary member context id. */
  activeContextId: string | null;
  memberContextIds: string[];
  authorizedSourceIds: string[];
  /** Include activity log notes in search retrieval. Default: true (ON). */
  includeNotesInSearch: boolean;
  contextStatus: ContextRuntimeStatus;
  contextError: string | null;
  hydrationEpoch: number;
  sources: StoredSource[];
  contextUpdating: boolean;
  ingestProgress: IngestProgress | null;
  /**
   * What the load in progress is doing, with counts from the reader and the
   * indexer. Null when no load is running. Never the source of the finished
   * "Indexed X files, Y chunks": that is counted from the chunks.
   */
  indexActivity: IndexActivity | null;
  /**
   * How far search has been prepared for `chunks`: the word index built, the
   * vectors read in. Written only by the warm-up that `chunks` started, so it
   * always describes the chunks in use. The chip shows it and Listen waits on it.
   */
  warm: SearchWarmth;
  /** Words the loaded material contains. Drives the question gate. */
  vocab: Set<string>;
  armed: boolean;
  listening: boolean;
  playing: boolean;
  overlay: boolean;
  /**
   * The "Search details" panel in the Answer pane. While this is false the
   * search path builds nothing for it and `searchDetails` stays null.
   */
  searchDetailsOn: boolean;
  /** What the last search indexed, ranked and answered with. Memory only. */
  searchDetails: SearchDetails | null;
  autoAnswer: boolean;
  /**
   * When true, Tier 2 general reasoning is allowed for typed questions outside
   * live meetings. This is the user-visible setting "General reasoning for
   * typed questions". Default ON since the owner asked for auto-select.
   */
  allowTypedReasoning: boolean;
  /**
   * When true, Tier 2 general reasoning is allowed even during live meetings.
   * Off by default to preserve pure cite-or-silence in meetings. When on, the
   * Card still carries the Reasoned badge to distinguish from cited answers.
   * No UI to enable this yet - documented for future use.
   */
  allowLiveReasoning: boolean;
  subscription: SubscriptionTier;
  selectedModelId: string;
  extractRemaining: number;
  upgradeFeature: string | null;
  auditOpen: boolean;
  standupDialogOpen: boolean;
  sharingCall: boolean;
  searching: boolean;
  refining: boolean;
  loadingFolder: boolean;
  liveDraft: string;
  /** Which lane the in-flight draft came from, so the UI never mislabels it. */
  draftRole: "them" | "you";
  hearLevel: number;
  asrStatus: "off" | "loading" | "live" | "down";
  asrNote: string;
  listenError: string | null;
  listenBlocked: "iframe" | "denied" | "missing" | "speech" | null;
  folderError: string | null;
  packNotice: string | null;
  /**
   * Files that folder and file selections left out before storing, with
   * reasons, for the space they were loaded into. The files were never
   * stored; this list is kept with the space and read back when it opens.
   */
  loadSkipped: { spaceId: string; files: SkippedFile[] } | null;
  /**
   * How recently a commit changed each stored file, for the space it was read
   * for. Ranking only. Empty for a space whose folders had no readable history.
   */
  recency: { spaceId: string; byPath: Map<string, number> } | null;
  utterances: Utterance[];
  typedQuery: string;
  heardQuestion: string | null;
  /** The utterance whose question was last acted on, so a re-ask is a new event. */
  handledId: string | null;
  card: Card | null;
  openFile: string | null;
  openDocument: DocumentOpenTarget | null;
  /** Open a loaded PDF in the viewer, at `page` when given (default: the first page). */
  openPdfSource: (sourceId: string, page?: number) => void;
  answerHistory: AnswerHistoryItem[];
  /** Structured context for the open thread. See thread.ts. */
  thread: ThreadContext | null;
  /** The last three answered questions and what they cited. See meeting-memory.ts. */
  memory: MemoryTurn[];
  /** Where the last search looked: the files the thread cited, or the whole index. */
  lastSearchRoute: "thread" | "full" | null;
  /** Directory handle for file watcher (from File System Access API). */
  watcherHandle: import("@/lib/repo/folder").DirectoryLike | null;
  /** Whether the file watcher is enabled. */
  watcherEnabled: boolean;
  /** The spaceId that the watcher handle belongs to. */
  watcherSpaceId: string | null;
  setWatcherHandle: (handle: import("@/lib/repo/folder").DirectoryLike | null) => void;
  setWatcherEnabled: (enabled: boolean) => void;
  /**
   * Incrementally re-index changed files from the directory handle.
   * Only updates the files that changed, preserving citations.
   * Pass boundSpaceId to ensure the refresh only happens if the active space matches.
   * 
   * @returns Object with abortedPaths if the refresh was aborted (Listen armed or not ready),
   *          so the caller can re-queue them. Returns `{}` on success.
   *          `reason: "not-ready"` indicates context wasn't ready (should replay on next poll).
   */
  refreshChangedFiles: (
    handle: import("@/lib/repo/folder").DirectoryLike,
    changedPaths: string[],
    boundSpaceId?: string | null,
  ) => Promise<{ abortedPaths?: string[]; reason?: "not-ready" | "armed" }>;
  arm: () => void;
  disarm: () => void;
  setOverlay: (value: boolean) => void;
  /**
   * Shows a card another window answered. Used by a live window, which
   * follows the cockpit it was opened from. Nothing else changes: no search
   * runs, no history is written, and the session on the wire is left alone.
   */
  mirrorCard: (card: Card | null) => void;
  setSearchDetailsOn: (value: boolean) => void;
  setAutoAnswer: (value: boolean) => void;
  setIncludeNotesInSearch: (value: boolean) => Promise<void>;
  setAllowTypedReasoning: (value: boolean) => void;
  setAllowLiveReasoning: (value: boolean) => void;
  setSubscription: (tier: SubscriptionTier) => void;
  setSelectedModelId: (id: string) => void;
  requestUpgrade: (feature: string) => void;
  clearUpgrade: () => void;
  setStandupDialogOpen: (value: boolean) => void;
  setSharingCall: (value: boolean) => void;
  setTypedQuery: (q: string) => void;
  setHeardQuestion: (q: string | null) => void;
  setOpenFile: (path: string | null) => void;
  setOpenDocument: (target: DocumentOpenTarget | null) => void;
  openDocumentCitation: (cite: DocumentCitation) => void;
  setLiveDraft: (text: string, role?: "them" | "you") => void;
  setHearLevel: (level: number) => void;
  setAsrStatus: (status: MeetHintState["asrStatus"]) => void;
  setAsrNote: (note: string) => void;
  setListenError: (text: string | null, blocked?: MeetHintState["listenBlocked"]) => void;
  boot: (preferredSpaceId?: string) => Promise<void>;
  activateSpace: (spaceId: string) => Promise<void>;
  /** Compatibility — resolves the member space and activates it. */
  activateContext: (contextId: string) => Promise<void>;
  createNamedContext: (input: CreateContextInput) => Promise<string>;
  attachFolderToContext: (
    contextId: string,
    list: FileList | File[],
    options?: FolderLoadOptions,
  ) => Promise<IngestResult>;
  deleteStoredContext: (id: string) => Promise<void>;
  refreshContexts: () => Promise<void>;
  hydratePack: (pack: RepoPack) => void;
  playMeeting: () => void;
  stopMeeting: () => void;
  /**
   * `live` marks a question heard in the meeting and answered on its own,
   * with nobody asking for it. Its Card is pure cite-or-silence: every word
   * checked against a cited line, or nothing. So is every Card while a
   * meeting is being listened to. Only a question asked on purpose, with no
   * meeting running, can be answered by a model's explanation of the code.
   *
   * `resolved` marks a question that only exists because a reference was
   * grounded against the thread, which is what earns it the replay guard.
   */
  search: (explicit?: string, opts?: { live?: boolean; resolved?: boolean }) => Promise<void>;
  appendUtterance: (u: Omit<Utterance, "id"> & { id?: string }) => void;
  /** Single entry point for live speech. Only "them" reaches the question gate. */
  heard: (event: HeardEvent) => void;
  clearThem: () => void;
  lastWindow: (ms?: number) => string;
  loadFolder: (list: FileList | File[], options?: FolderLoadOptions) => Promise<IngestResult>;
  /**
   * Stops a folder load that is still reading files. Nothing has been stored
   * at that point, so nothing is left behind. False once the files are being
   * saved or indexed: from there the load ends by finishing, or by opening
   * another space, which keeps what was indexed so far.
   */
  cancelFolderLoad: () => boolean;
  /** `newSpace` puts the PDFs in a space of their own instead of the active one. */
  addPdfFiles: (list: FileList | File[], options?: { newSpace?: boolean }) => Promise<void>;
  /**
   * Remove single sources from a context, with their indexed chunks. If the
   * context belongs to the active space, its material is reloaded.
   */
  removeSources: (contextId: string, ids: string[]) => Promise<void>;
  setPackExclusions: (patterns: string[]) => Promise<void>;
  includeAllSourcesInSearch: () => Promise<void>;
  togglePackExclusion: (path: string) => Promise<void>;
  resetPack: () => void;
  dismissPackNotice: () => void;
  /**
   * Merges activity log entries into the pack as markdown files under
   * '__meethint_notes__/YYYY-MM-DD.md' paths. These are searchable and go through
   * the same word-level verification as any other source.
   */
  updateActivityLogFiles: (entries: ActivityLogEntry[]) => void;
  currentMeeting: MeetingRecord | null;
  meetingHistory: MeetingRecord[];
  selectedClaimId: string | null;
  claimReport: string | null;
  openAudit: () => Promise<void>;
  startClaimAudit: () => Promise<void>;
  admitHeardClaim: (utterance: Utterance) => Promise<void>;
  endClaimAudit: () => Promise<void>;
  selectAuditClaim: (id: string | null) => void;
  closeClaimAudit: () => void;
  exportClaimReport: () => void;
  restoreAnswer: (id: string) => void;
  reviewMeeting: (id: string) => Promise<void>;
  resetForAccountChange: () => void;
};

const playTimeouts: number[] = [];
let searchEpoch = 0;
let hydrationEpoch = 0;
// Only the most recent folder load may clear the busy flag, so a load that
// was superseded can neither leave it stuck on nor switch off a newer one's.
let folderLoadSeq = 0;
const contextWriteLocks = new Map<string, Promise<unknown>>();

function withContextWrite<T>(contextId: string, work: () => Promise<T>): Promise<T> {
  const previous = contextWriteLocks.get(contextId) ?? Promise.resolve();
  const next = previous.catch(() => undefined).then(work);
  contextWriteLocks.set(
    contextId,
    next.then(
      () => undefined,
      () => undefined,
    ),
  );
  return next;
}

function nextHydrationEpoch(): number {
  hydrationEpoch += 1;
  return hydrationEpoch;
}

function bumpSpaceCatalog() {
  useMeetHint.setState((state) => ({ spaceCatalogEpoch: state.spaceCatalogEpoch + 1 }));
  const spaceId = useMeetHint.getState().activeSpaceId;
  if (!spaceId) return;
  void import("@/lib/spaces/account-sync").then((sync) => sync.schedulePublishSpace(spaceId));
}

function searchIsLive(): boolean {
  return useMeetHint.getState().contextStatus === "ready";
}

/** The chunks `warm` describes. A search over any other array has no report to go by. */
let warmedChunks: IndexedChunk[] | null = null;
let warmRun = 0;

/**
 * Prepares search for the chunks now in use and keeps `warm` current while it
 * does. One run at a time: new chunks end the run for the ones they replaced.
 */
function startSearchWarm(chunks: IndexedChunk[]) {
  const run = ++warmRun;
  warmedChunks = chunks;
  const current = () => run === warmRun;
  // The parser the explanation stage reads a whole function with is a separate
  // file. Fetched now, the first "what does X do?" does not wait for it. It
  // never rejects: a parser that cannot be loaded leaves the pattern reader.
  void loadCodeParser();
  // Read after the chunks are set: a load replaces the pack in the same update.
  const files = useMeetHint.getState().pack.files;
  void warmSearch(chunks, {
    vectorStore: getVectorStore(),
    isCancelled: () => !current(),
    prepare: fileWordsReady(files) ? undefined : () => warmFileWords(files, { isCancelled: () => !current() }),
    onChange: (warm) => {
      if (current()) useMeetHint.setState({ warm });
    },
  }).catch((error) => {
    // Warming is an optimisation. If it breaks, Listen must not stay off for
    // good: search still works, it only pays for what was not prepared.
    console.warn("[search] warm-up failed:", error);
    if (!current()) return;
    const { warm } = useMeetHint.getState();
    useMeetHint.setState({
      warm: {
        words: { ...warm.words, ready: true },
        vectors: { ...warm.vectors, state: warm.vectors.state === "warming" ? "lexical" : warm.vectors.state },
      },
    });
  });
}

/** Whether the index chip reports Ready right now, which is when Listen may start. */
export function listenGateOf(
  state: Pick<
    MeetHintState,
    "contextStatus" | "loadingFolder" | "contextUpdating" | "ingestProgress" | "chunks" | "pack" | "warm"
  >,
): ListenGate {
  const patterns = state.pack.excludePatterns;
  return listenGate({
    working: indexWorking({
      status: state.contextStatus,
      loadingFolder: state.loadingFolder,
      contextUpdating: state.contextUpdating,
      pdf: state.ingestProgress,
    }),
    errored: state.contextStatus === "error",
    // The chip counts the chunks search runs over: the ones no exclusion hides.
    searchable: patterns?.length
      ? state.chunks.some((chunk) => !pathExcluded(chunk.path, patterns))
      : state.chunks.length > 0,
    warmth: state.warm,
  });
}

function clearSessionOnSwitch(): Pick<
  MeetHintState,
  | "thread"
  | "memory"
  | "card"
  | "searchDetails"
  | "answerHistory"
  | "heardQuestion"
  | "handledId"
  | "openFile"
  | "openDocument"
  | "liveDraft"
  | "ingestProgress"
  | "typedQuery"
> {
  syncViewerBlobPins(null, null);
  return {
    thread: null,
    memory: [],
    card: null,
    // It quotes lines of the material that is being left behind.
    searchDetails: null,
    answerHistory: [],
    heardQuestion: null,
    handledId: null,
    openFile: null,
    openDocument: null,
    liveDraft: "",
    ingestProgress: null,
    typedQuery: "",
  };
}

function applyCard(card: Card | null, openDocument: DocumentOpenTarget | null) {
  if (openDocument && !openDocument.evidenceId) {
    syncViewerBlobPins(card, openDocument);
    return { card, openDocument };
  }
  const next = card && openDocument && evidenceForOpenTarget(card, openDocument) ? openDocument : null;
  syncViewerBlobPins(card, next);
  return { card, openDocument: next };
}

/**
 * The file a Card should open in the repo pane, if any of its citations names
 * one. Commit citations name history rather than a location, so they leave the
 * pane where it was instead of jumping it somewhere arbitrary.
 */
function firstCitedPath(card: Card): string | null {
  for (const cite of card.citations) if (cite.kind === "file") return cite.path;
  return null;
}

function windowText(utterances: Utterance[], ms = 15000): string {
  const cutoff = Date.now() - ms;
  return utterances
    .filter((u) => u.at >= cutoff && u.role !== "system")
    .map((u) => `${u.speaker}: ${u.text}`)
    .join("\n");
}

const THREAD_MS = 45000;

/**
 * How many earlier utterances may help interpret the newest one. Enough to
 * resolve "that", short enough that a question from minutes ago cannot.
 */
const CONTEXT_LINES = 4;

/**
 * What the question gate is allowed to know: the words in the loaded material,
 * and whether a cited Card is still fresh enough for a terse follow-up.
 */
function gateFrom(state: Pick<MeetHintState, "vocab" | "answerHistory" | "thread">): Gate {
  const recent = state.answerHistory[0];
  const alive = threadAlive(state.thread, THREAD_MS);
  return {
    vocab: state.vocab,
    threadOpen: Boolean(recent?.say) && Date.now() - (recent?.timestamp ?? 0) < THREAD_MS && alive,
    thread: alive ? state.thread : null,
  };
}

/**
 * What the thread should be after this answer.
 *
 * A Card that spoke becomes the thread — that is the only thing a later pointer
 * may reach. A self-contained question that stayed silent clears it, because the
 * room has moved on and "why?" must not reach back past it. A follow-up that
 * stayed silent leaves the thread alone: the topic is still the topic.
 */
function nextThread(
  current: ThreadContext | null,
  input: { query: string; canonical: string; card: Card; pack: RepoPack; resolved: boolean },
): ThreadContext | null {
  if (input.card.say) {
    return (
      threadFrom({
        utteranceId: input.query,
        canonical: input.canonical,
        shape: shapeOf(input.canonical),
        subject: subjectTerms(contentWords(input.canonical), input.pack),
        card: input.card,
      }) ?? current
    );
  }
  return input.resolved ? current : null;
}

function isTyping(): boolean {
  if (typeof document === "undefined") return false;
  const active = document.activeElement as HTMLElement | null;
  if (!active) return false;
  return active.tagName === "INPUT" || active.tagName === "TEXTAREA" || active.isContentEditable;
}

const NORTHSTAR_CHUNKS = buildChunks(NORTHSTAR);

async function resolveSpaceForActivation(
  repo: ContextRepository,
  contextOrSpaceId: string,
): Promise<SpaceRecord> {
  let space = await repo.getSpace(contextOrSpaceId);
  if (!space) {
    const all = await repo.listSpaces();
    space = all.find((item) => item.memberContextIds.includes(contextOrSpaceId)) ?? null;
  }
  if (!space) {
    const ctx = await repo.getContext(contextOrSpaceId);
    if (!ctx) throw new Error("Context not in this account");
    space = await repo.createSpace({
      id: ctx.id,
      name: ctx.name,
      memberContextIds: [ctx.id],
      primaryContextId: ctx.id,
    });
  }
  assertSpaceWorkspace(space);
  return space;
}

async function listAllSpaceSources(repo: ContextRepository, memberContextIds: string[]): Promise<StoredSource[]> {
  const rows: StoredSource[] = [];
  for (const contextId of memberContextIds) {
    rows.push(...(await repo.listSources(contextId)));
  }
  return rows;
}

function patchFromSpaceRuntime(
  space: SpaceRecord,
  runtime: Pick<
    IndexedSpaceRuntime,
    "memberContextIds" | "allSources" | "pack" | "chunks" | "vocab" | "openFile"
  > & {
    summary?: IndexSummary;
    /** Files left out at load, as stored with the space. Unset leaves the list in memory as it is. */
    notLoaded?: SkippedFile[];
    /** Stored files a recent commit changed. Unset leaves what is in memory as it is. */
    recentChanges?: FileChange[];
  },
  /** Files a folder load left out before storing, for the debug line only. */
  notLoaded: SkippedFile[] = [],
): Pick<
  MeetHintState,
  | "activeSpaceId"
  | "activeContextId"
  | "memberContextIds"
  | "authorizedSourceIds"
  | "sources"
  | "pack"
  | "chunks"
  | "vocab"
  | "openFile"
  | "indexActivity"
  | "includeNotesInSearch"
> &
  Partial<Pick<MeetHintState, "loadSkipped" | "recency">> {
  // Every index pass that reaches the screen goes through here, so this is
  // the one place the "Indexed X files, Y chunks" debug line is written, and
  // the one place a finished pass stops reporting progress.
  if (runtime.summary) reportIndexSummary(space.name, runtime.summary, notLoaded);
  // Putting new chunks in the store is what starts the warm-up for them (the
  // word index, the vectors, the embedding model): see `startSearchWarm`.
  const settings = getSpaceSettings(space);
  const meetings = chunksForQuestion([], space.id);
  const chunks = meetings.length ? chunksForQuestion(runtime.chunks, space.id) : runtime.chunks;
  ensureMeetingIndex(space.id);
  return {
    indexActivity: null,
    activeSpaceId: space.id,
    activeContextId: space.primaryContextId,
    memberContextIds: runtime.memberContextIds,
    authorizedSourceIds: authorizedSourceIdsFrom(runtime.allSources),
    sources: runtime.allSources,
    pack: runtime.pack,
    chunks,
    vocab: meetings.length ? packVocabulary(chunks) : runtime.vocab,
    openFile: runtime.openFile,
    includeNotesInSearch: settings.includeNotesInSearch,
    ...(runtime.notLoaded ? { loadSkipped: { spaceId: space.id, files: runtime.notLoaded } } : {}),
    ...(runtime.recentChanges
      ? { recency: { spaceId: space.id, byPath: recencyByPath(runtime.recentChanges) } }
      : {}),
  };
}

export const useMeetHint = create<MeetHintState>((set, get) => ({
  pack: NORTHSTAR,
  chunks: NORTHSTAR_CHUNKS,
  contexts: [],
  spaceCatalogEpoch: 0,
  activeSpaceId: null,
  activeContextId: null,
  memberContextIds: [],
  authorizedSourceIds: [],
  includeNotesInSearch: true,
  contextStatus: "booting",
  contextError: null,
  hydrationEpoch: 0,
  sources: [],
  contextUpdating: false,
  ingestProgress: null,
  indexActivity: null,
  warm: pendingWarmth(NORTHSTAR_CHUNKS.length, false),
  vocab: packVocabulary(NORTHSTAR_CHUNKS),
  armed: false,
  listening: false,
  playing: false,
  overlay: false,
  searchDetailsOn: false,
  searchDetails: null,
  autoAnswer: true,
  allowTypedReasoning: true,
  allowLiveReasoning: false,
  subscription: "free",
  selectedModelId: getDefaultModel().id,
  extractRemaining: EXTRACT_DAILY_LIMIT,
  upgradeFeature: null,
  auditOpen: false,
  standupDialogOpen: false,
  sharingCall: false,
  searching: false,
  refining: false,
  loadingFolder: false,
  liveDraft: "",
  draftRole: "them",
  hearLevel: 0,
  asrStatus: "off",
  asrNote: "",
  listenError: null,
  listenBlocked: null,
  folderError: null,
  packNotice: null,
  loadSkipped: null,
  recency: null,
  currentMeeting: null,
  meetingHistory: [],
  selectedClaimId: null,
  claimReport: null,
  utterances: [],
  typedQuery: "",
  heardQuestion: null,
  handledId: null,
  card: null,
  openFile: "src/exporter/retry.ts",
  openDocument: null,
  answerHistory: [],
  thread: null,
  memory: [],
  lastSearchRoute: null,
  watcherHandle: null,
  watcherEnabled: false,
  /** The spaceId that the watcher handle belongs to. */
  watcherSpaceId: null as string | null,
  setWatcherHandle: (handle) => {
    const spaceId = useMeetHint.getState().activeSpaceId;
    set({ watcherHandle: handle, watcherSpaceId: handle ? spaceId : null });
  },
  setWatcherEnabled: (enabled) => set({ watcherEnabled: enabled }),
  refreshChangedFiles: (() => {
    type RefreshResult = { abortedPaths?: string[]; reason?: "not-ready" | "armed" };
    // Mutex to serialize overlapping refresh calls
    let refreshMutex: Promise<RefreshResult> = Promise.resolve({});

    return async (
      handle: import("@/lib/repo/folder").DirectoryLike,
      changedPaths: string[],
      boundSpaceId?: string | null,
    ): Promise<RefreshResult> => {
      // Queue behind any in-flight refresh
      const previousRefresh = refreshMutex;
      let resolveThis: (result: RefreshResult) => void;
      refreshMutex = new Promise((resolve) => {
        resolveThis = resolve;
      });

      // Wait for previous refresh to complete
      await previousRefresh;

      try {
        return await doRefresh(handle, changedPaths, boundSpaceId);
      } finally {
        resolveThis!({});
      }
    };

    async function doRefresh(
      handle: import("@/lib/repo/folder").DirectoryLike,
      changedPaths: string[],
      boundSpaceId?: string | null,
    ): Promise<RefreshResult> {
      const state = get();
      // Abort if no active space or not ready - return paths for deferral
      if (!state.activeSpaceId || state.contextStatus !== "ready") {
        console.log(`[file-watcher] Aborting: context not ready`);
        return { abortedPaths: changedPaths, reason: "not-ready" as const };
      }
      if (boundSpaceId && state.activeSpaceId !== boundSpaceId) {
        console.log(`[file-watcher] Ignoring changes: active space differs from watcher space`);
        return {};
      }
      if (changedPaths.length === 0) return {};

      // Re-check armed state - Listen may have armed
      if (state.armed) {
        console.log(`[file-watcher] Deferring: Listen armed at start`);
        return { abortedPaths: changedPaths };
      }

      const { parseFileContent, shouldSkipDirectory } = await import("@/lib/repo/folder");
      const pathSet = new Set(changedPaths);

      // Track which paths we successfully read vs which are deleted/missing/skipped
      const updatedFiles: Array<{ path: string; content: string; language: string }> = [];
      const deletedPaths = new Set(changedPaths);
      const skippedPaths: string[] = [];

      const readFile = async (
        dir: { name: string; values: () => AsyncIterable<{ kind: string; name: string; getFile?: () => Promise<File>; values?: () => AsyncIterable<unknown> }> },
        prefix: string,
      ): Promise<void> => {
        for await (const entry of dir.values()) {
          const path = prefix ? `${prefix}/${entry.name}` : entry.name;
          if (entry.kind === "directory" && entry.values) {
            // Skip vendor/build directories
            if (shouldSkipDirectory(path)) continue;
            await readFile(entry as typeof dir, path);
          } else if (entry.kind === "file" && entry.getFile && pathSet.has(path)) {
            try {
              const file = await entry.getFile();
              // File exists - remove from deleted set
              deletedPaths.delete(path);

              // Use the shared per-file loader (handles office, csv, ipynb, text, skip rules)
              const result = await parseFileContent(path, file);

              if (result.ok) {
                updatedFiles.push({ path, content: result.content, language: result.language });
              } else {
                // File is now skipped (empty, oversized, skip rule, binary, etc.)
                skippedPaths.push(path);
              }
            } catch (error) {
              // NotFoundError or other read error - treat as deleted (keep in deletedPaths)
              if (error instanceof DOMException && error.name === "NotFoundError") {
                // Keep in deletedPaths (already there by default)
              } else {
                console.warn(`[file-watcher] Failed to read ${path}:`, error);
                // Don't delete on other errors - remove from deletedPaths to avoid accidental deletion
                deletedPaths.delete(path);
              }
            }
          }
        }
      };

      try {
        await readFile(handle as Parameters<typeof readFile>[0], "");
      } catch (error) {
        console.warn("[file-watcher] Failed to scan directory:", error);
        return { abortedPaths: changedPaths, reason: "not-ready" as const };
      }

      // === Re-read state after async file read ===
      // Space may have switched, context may have changed, folder may have reloaded
      const currentState = get();

      // Abort if context not ready after read (requeue for retry)
      if (currentState.contextStatus !== "ready") {
        console.log(`[file-watcher] Aborting: context not ready after read`);
        return { abortedPaths: changedPaths, reason: "not-ready" as const };
      }

      // Abort if space switched after read (drop paths - wrong space)
      if (boundSpaceId && currentState.activeSpaceId !== boundSpaceId) {
        console.log(`[file-watcher] Aborting: space switched during read (dropping paths)`);
        return {};
      }

      // Abort if folder reloaded after read (drop paths - stale handle)
      if (currentState.watcherHandle !== handle) {
        console.log(`[file-watcher] Aborting: folder reloaded during read (dropping paths)`);
        return {};
      }

      // Abort if armed after read (requeue for retry)
      if (currentState.armed) {
        console.log(`[file-watcher] Aborting: Listen armed after read`);
        return { abortedPaths: changedPaths };
      }

      // Use CURRENT pack/chunks, not stale pre-read copies
      const existingPathsInPack = new Set(currentState.pack.files.map((f) => f.path));

      // Paths that were in the pack but are now skipped must be removed
      const nowSkippedButWasInPack = skippedPaths.filter((p) => existingPathsInPack.has(p));

      const hasUpdates = updatedFiles.length > 0;
      const hasDeletes = deletedPaths.size > 0;
      const hasSkippedRemovals = nowSkippedButWasInPack.length > 0;

      if (!hasUpdates && !hasDeletes && !hasSkippedRemovals) {
        if (skippedPaths.length > 0) {
          console.log(`[file-watcher] Skipped ${skippedPaths.length} file(s): ${skippedPaths.slice(0, 3).join(", ")}${skippedPaths.length > 3 ? "..." : ""}`);
        }
        return {};
      }

      // Pre-import the chunking module BEFORE final checks (no async between final check and set)
      const { buildChunks, packVocabulary } = await import("@/lib/search/retrieve");

      // === FINAL CHECKS before set() - NO async after this point ===
      const finalState = get();

      // Abort if context not ready (requeue for retry)
      if (finalState.contextStatus !== "ready") {
        console.log(`[file-watcher] Aborting: context not ready before set`);
        return { abortedPaths: changedPaths, reason: "not-ready" as const };
      }

      // Abort if space switched (drop paths - wrong space)
      if (boundSpaceId && finalState.activeSpaceId !== boundSpaceId) {
        console.log(`[file-watcher] Aborting: space switched before set (dropping paths)`);
        return {};
      }

      // Abort if folder reloaded (drop paths - stale handle)
      if (finalState.watcherHandle !== handle) {
        console.log(`[file-watcher] Aborting: folder reloaded before set (dropping paths)`);
        return {};
      }

      // Abort if armed (requeue for retry)
      if (finalState.armed) {
        console.log(`[file-watcher] Aborting: Listen armed before set`);
        return { abortedPaths: changedPaths };
      }

      // Build updated pack from CURRENT state (synchronous from here)
      const updatedPack = { ...finalState.pack };
      const changedPathsSet = new Set<string>();

      // Paths to remove: deleted + skipped (that were previously in pack)
      const pathsToRemove = new Set([...deletedPaths, ...nowSkippedButWasInPack]);

      // Start with existing files, excluding deleted/skipped ones
      updatedPack.files = finalState.pack.files.filter((f) => {
        if (pathsToRemove.has(f.path)) {
          changedPathsSet.add(f.path);
          return false;
        }
        return true;
      });

      // Update or add files
      const finalExistingPaths = new Set(finalState.pack.files.map((f) => f.path));
      const pathToIndex = new Map(updatedPack.files.map((f, i) => [f.path, i]));
      for (const { path, content, language } of updatedFiles) {
        changedPathsSet.add(path);
        const idx = pathToIndex.get(path);
        if (idx !== undefined) {
          updatedPack.files[idx] = { ...updatedPack.files[idx], content, language };
        } else if (!finalExistingPaths.has(path)) {
          // New file
          updatedPack.files.push({ path, content, language });
        }
      }

      // Keep unchanged chunks from CURRENT state, rebuild only changed ones
      const unchangedChunks = finalState.chunks.filter((chunk) => !changedPathsSet.has(chunk.path));
      const changedFilesForChunks = updatedPack.files.filter((f) => changedPathsSet.has(f.path));
      const newChunksForChanged = changedFilesForChunks.length > 0
        ? buildChunks({ ...updatedPack, files: changedFilesForChunks })
        : [];
      const newChunks = [...unchangedChunks, ...newChunksForChanged];
      const newVocab = packVocabulary(newChunks);

      // Update state (synchronous)
      set({
        pack: updatedPack,
        chunks: newChunks,
        vocab: newVocab,
      });

      // Start warming the new chunks
      startSearchWarm(newChunks);

      const summary: string[] = [];
      if (updatedFiles.length > 0) summary.push(`${updatedFiles.length} updated`);
      if (deletedPaths.size > 0) summary.push(`${deletedPaths.size} removed`);
      if (nowSkippedButWasInPack.length > 0) summary.push(`${nowSkippedButWasInPack.length} now-skipped`);
      if (skippedPaths.length > nowSkippedButWasInPack.length) {
        summary.push(`${skippedPaths.length - nowSkippedButWasInPack.length} skipped`);
      }
      console.log(`[file-watcher] Re-indexed: ${summary.join(", ")}`);
      return {};
    }
  })(),
  arm: () => {
    playTimeouts.splice(0).forEach((id) => window.clearTimeout(id));
    set({ armed: true, listening: true, playing: false, listenError: null, listenBlocked: null });
    persist({ card: get().card, armed: true, listening: true, searching: false });
    void get().startClaimAudit();
    const spaceId = get().activeSpaceId;
    const name = (get().pack.name || "Live session").slice(0, 160);
    if (spaceId) {
      void import("@/lib/meetings/live-sync").then((sync) => sync.beginLiveMeeting({ spaceId, name }));
    }
  },
  disarm: () => {
    playTimeouts.splice(0).forEach((id) => window.clearTimeout(id));
    set({
      armed: false,
      listening: false,
      playing: false,
      sharingCall: false,
      liveDraft: "",
      hearLevel: 0,
      asrStatus: "off",
      asrNote: "",
      listenError: null,
      listenBlocked: null,
      // Listening stopped, so the open thread is over: the next session's
      // pointers must not reach into this one.
      thread: null,
      memory: [],
    });
    persist({ card: get().card, armed: false, listening: false, searching: false });
    void get().endClaimAudit();
    void import("@/lib/meetings/live-sync").then((sync) => sync.endLiveMeeting());
  },
  setOverlay: (value) => set({ overlay: value }),
  mirrorCard: (card) => set((s) => applyCard(card, s.openDocument)),
  setSearchDetailsOn: (value) => {
    writeSearchDetailsOn(value);
    // Switching it off drops the record: nothing is kept for a panel that is closed.
    set(value ? { searchDetailsOn: true } : { searchDetailsOn: false, searchDetails: null });
  },
  setAutoAnswer: (value) => set({ autoAnswer: value }),
  setIncludeNotesInSearch: async (value) => {
    set({ includeNotesInSearch: value });
    const spaceId = get().activeSpaceId;
    if (spaceId) {
      try {
        const repo = getContextRepository();
        await repo.patchSpaceSettings(spaceId, { includeNotesInSearch: value });
      } catch {
        // Settings update failed; in-memory value still applied
      }
    }
  },
  setAllowTypedReasoning: (value) => {
    writeAllowTypedReasoning(value);
    set({ allowTypedReasoning: value });
  },
  setAllowLiveReasoning: (value) => {
    writeAllowLiveReasoning(value);
    set({ allowLiveReasoning: value });
  },
  setSubscription: (tier) => {
    writeSubscription(tier);
    set({
      subscription: tier,
      extractRemaining: extractRemaining(),
      folderError: get().folderError?.includes("requires Pro") ? null : get().folderError,
    });
  },
  setSelectedModelId: (id) => set({ selectedModelId: writeSelectedModelId(id) }),
  requestUpgrade: (feature) => set({ upgradeFeature: feature }),
  clearUpgrade: () => set({ upgradeFeature: null }),
  setStandupDialogOpen: (value) => set({ standupDialogOpen: value }),
  setSharingCall: (value) => set({ sharingCall: value }),
  setTypedQuery: (q) => set({ typedQuery: q }),
  setHeardQuestion: (q) => set({ heardQuestion: q }),
  setOpenFile: (path) =>
    set((s) => {
      syncViewerBlobPins(s.card, null);
      return { openFile: path, openDocument: null };
    }),
  setOpenDocument: (target) =>
    set((s) => {
      syncViewerBlobPins(s.card, target);
      return { openDocument: target };
    }),
  openPdfSource: (sourceId, page) =>
    set((s) => {
      const source = s.sources.find((row) => row.id === sourceId);
      if (!source || !isPdfSource(source)) return s;
      const target = {
        sourceId: source.id,
        contentHash: source.contentHash,
        page: page && Number.isInteger(page) && page > 0 ? page : 1,
        evidenceId: "",
      };
      syncViewerBlobPins(s.card, target);
      return { openDocument: target, openFile: null };
    }),
  openDocumentCitation: (cite) =>
    set((s) => {
      const resolved = resolveDocumentOpen(s.card, cite);
      if (!resolved.target) {
        syncViewerBlobPins(s.card, null);
        return {
          openDocument: {
            sourceId: cite.sourceId,
            contentHash: "",
            page: cite.page,
            evidenceId: cite.evidenceId ?? "",
          },
        };
      }
      syncViewerBlobPins(s.card, resolved.target);
      return { openDocument: resolved.target };
    }),
  setLiveDraft: (text, role) =>
    set((s) => ({
      liveDraft: !text || text === "…" ? text : cleanCaption(text),
      draftRole: role ?? s.draftRole,
    })),
  setHearLevel: (level) => set({ hearLevel: Math.max(0, Math.min(1, level)) }),
  setAsrStatus: (status) => set({ asrStatus: status }),
  setAsrNote: (note) => set({ asrNote: note }),
  setListenError: (text, blocked = null) =>
    set({
      listenError: text,
      listenBlocked: text ? (blocked ?? get().listenBlocked) : null,
      listening: text ? false : get().listening,
    }),
  boot: async (preferredId) => {
    // The space asked for can be the one already open: a folder was loaded
    // into a new space and the route followed it there. Its files are in
    // memory and search is warm, so it is left as it is. Reading it all back
    // from storage took the chip off Ready, and Listen with it, for seconds
    // on a large folder. Everything around the space is still refreshed, and
    // `activateSpace` below returns at once for a space that is open and ready.
    const open = get();
    const alreadyOpen =
      Boolean(preferredId) &&
      open.activeSpaceId === preferredId &&
      open.contextStatus === "ready" &&
      !open.loadingFolder &&
      !open.contextUpdating &&
      !open.ingestProgress;
    const epoch = nextHydrationEpoch();
    set({
      ...(alreadyOpen ? {} : { contextStatus: "booting" as const }),
      contextError: null,
      hydrationEpoch: epoch,
    });
    try {
      const migration = await migrateLegacyPack();
      if (epoch !== hydrationEpoch) return;
      const contexts = await listStoredContexts();
      if (epoch !== hydrationEpoch) return;
      set({ contexts });
      if (migration.kind === "failed") {
        set({
          contextStatus: "error",
          contextError: migration.error,
        });
        return;
      }
      const remembered = preferredId ?? readActiveSpaceId();
      const repo = getContextRepository();
      const spaces = await repo.listSpaces();
      if (epoch !== hydrationEpoch) return;
      const targetSpaceId =
        preferredId ??
        (remembered && spaces.some((row) => row.id === remembered) ? remembered : null) ??
        spaces[0]?.id ??
        (migration.kind === "migrated" ? migration.context.id : null) ??
        contexts[0]?.id ??
        null;
      if (preferredId && !spaces.some((row) => row.id === preferredId) && !contexts.some((row) => row.id === preferredId)) {
        persistActiveSpaceId(null);
        set({
          activeSpaceId: null,
          activeContextId: null,
          memberContextIds: [],
          authorizedSourceIds: [],
          contextStatus: "ready",
          contextError: "That Knowledge Space is not in this account.",
          contexts,
          pack: NORTHSTAR,
          chunks: NORTHSTAR_CHUNKS,
          vocab: packVocabulary(NORTHSTAR_CHUNKS),
          sources: [],
          ...clearSessionOnSwitch(),
        });
        persist({ card: null, armed: false, listening: false, searching: false });
        const history = await loadMeetings().catch(() => []);
        if (epoch !== hydrationEpoch) return;
        set({ meetingHistory: history, currentMeeting: latestOpenMeeting(history) });
        return;
      }
      if (!targetSpaceId) {
        get().resetPack();
        const history = await loadMeetings().catch(() => []);
        if (epoch !== hydrationEpoch) return;
        set({ meetingHistory: history, currentMeeting: latestOpenMeeting(history) });
        return;
      }
      await get().activateSpace(targetSpaceId);
      if (epoch !== hydrationEpoch) return;
      const history = await loadMeetings().catch(() => []);
      if (epoch !== hydrationEpoch) return;
      set({ meetingHistory: history, currentMeeting: latestOpenMeeting(history) });
    } catch {
      if (epoch !== hydrationEpoch) return;
      set({
        contextStatus: "error",
        contextError: "Could not open saved contexts.",
      });
    }
  },
  createNamedContext: async (input) => {
    const repo = getContextRepository();
    const context = await repo.createContext(input);
    persistActiveSpaceId(context.id);
    const contexts = await listStoredContexts();
    // A new space starts empty. Leaving the previous pack loaded under the new
    // id made the create screen count its spans and let Search answer from it.
    nextHydrationEpoch();
    folderLoadSeq += 1;
    searchEpoch += 1;
    set({
      contexts,
      activeSpaceId: context.id,
      activeContextId: context.id,
      memberContextIds: [context.id],
      authorizedSourceIds: [],
      sources: [],
      pack: {
        id: context.id,
        name: context.name,
        description: context.description ?? "No sources yet",
        files: [],
        commits: [],
      },
      chunks: [],
      vocab: new Set(),
      folderError: null,
      packNotice: null,
      contextError: null,
      contextUpdating: false,
      // Any load this replaced was cancelled by the new epoch, so the flags
      // it would have cleared are settled here.
      contextStatus: "ready",
      loadingFolder: false,
      hydrationEpoch,
      ...clearSessionOnSwitch(),
    });
    recordBetaEventOnce("SPACE_CREATED", { workspaceId: currentWorkspaceId() ?? defaultWorkspaceId(), spaceId: context.id });
    recordBetaEvent("SPACE_CREATED", { workspaceId: currentWorkspaceId() ?? defaultWorkspaceId(), spaceId: context.id });
    bumpSpaceCatalog();
    return context.id;
  },
  attachFolderToContext: async (contextId, list, options) => {
    // Read first. Until there is something to index, nothing about the active
    // space, its material or the session changes, so a selection with no
    // readable files cannot blank a space or pass for a finished index.
    const none: IngestResult = { ok: false, contextId: null };
    const token = ++folderLoadSeq;
    const startedAt = hydrationEpoch;
    set({ loadingFolder: true, folderError: null, packNotice: null, indexActivity: null });
    const report = activityReporter(() => token === folderLoadSeq);
    let load: FolderLoad;
    try {
      load = await packFromFiles(list, {
        ...options,
        onRead: (done, total) => report({ phase: "reading", done, total }, done === 0 || done === total),
        // Opening another space, or starting another load, stops this one at
        // the next file instead of after the last.
        isCancelled: () => startedAt !== hydrationEpoch || token !== folderLoadSeq,
      });
    } catch {
      endFolderLoad(token, { folderError: "Could not read those files. Nothing was added." });
      return none;
    }
    // Another space, or another account, was opened while the files were
    // being read. That request wins; this one is dropped without a trace.
    if (startedAt !== hydrationEpoch || load.cancelled) {
      endFolderLoad(token);
      return none;
    }
    const { pack: raw, skipped, truncated, failed } = load;
    const overLimit = load.skippedFiles.filter((item) => isLimitReason(item.reason)).length;
    if (raw.files.length === 0) {
      endFolderLoad(token, { folderError: emptyLoadError(load), packNotice: null });
      return none;
    }
    const before = get();
    const sameSpace = before.activeContextId === contextId;
    const keepsMaterial = addKeepsSession({
      sameSpace,
      status: before.contextStatus,
      sourceCount: before.sources.length,
    });
    const epoch = nextHydrationEpoch();
    // A superseded add gives up its own flags and no one else's.
    const dropped = () => endFolderLoad(token, keepsMaterial ? { contextUpdating: false } : {});
    if (keepsMaterial) {
      // Files joining the space in use are indexed behind it. The material
      // already loaded stays in place and stays searchable, so a listen
      // session carries on and a question asked meanwhile is answered from
      // it. The new index replaces it in one step once it is warm. No search
      // in flight is dropped and the space never reads as "hydrating".
      set({ contextUpdating: true, contextError: null, hydrationEpoch: epoch, ingestProgress: null });
    } else {
      searchEpoch += 1;
      set({
        contextStatus: "hydrating",
        contextError: null,
        hydrationEpoch: epoch,
        activeContextId: contextId,
        activeSpaceId: contextId,
        // Adding to the space already in use keeps the answer on screen and
        // the history; only moving to another space starts a clean session.
        ...(sameSpace ? { ingestProgress: null } : clearSessionOnSwitch()),
      });
      persistActiveSpaceId(contextId);
    }
    try {
      report({ phase: "saving", total: raw.files.length }, true);
      const repo = getContextRepository();
      const { context } = await persistPackAsContext(raw, repo, {
        contextId,
        notLoaded: load.skippedFiles,
        recentChanges: load.recentChanges,
      });
      if (epoch !== hydrationEpoch) {
        dropped();
        return none;
      }
      const space = await resolveSpaceForActivation(repo, context.id);
      const hydrated = await indexSpaceWithProgress(repo, space.id, {
        isCancelled: () => epoch !== hydrationEpoch,
      });
      if (epoch !== hydrationEpoch || hydrated.cancelled) {
        dropped();
        return none;
      }
      if (keepsMaterial) {
        // A re-index hands search new chunk objects with no words indexed.
        // Index them before they replace the ones in use, so the question
        // after the swap is as fast as the one before it.
        await warmWords(hydrated.chunks, {
          vectorStore: getVectorStore(),
          isCancelled: () => epoch !== hydrationEpoch,
        });
        if (epoch !== hydrationEpoch) {
          dropped();
          return none;
        }
      }
      persistActiveSpaceId(space.id);
      const contexts = await listStoredContexts();
      if (epoch !== hydrationEpoch) {
        dropped();
        return none;
      }
      const shown = get();
      // The file being read stays open across a background re-index.
      const keepOpen =
        keepsMaterial &&
        (shown.openDocument !== null || hydrated.pack.files.some((file) => file.path === shown.openFile));
      set({
        contexts,
        ...patchFromSpaceRuntime(space, hydrated, load.skippedFiles),
        ...(keepOpen ? { openFile: shown.openFile } : {}),
        loadingFolder: false,
        contextStatus: "ready",
        contextUpdating: false,
        ingestProgress: null,
        contextError: null,
        ...noticesFromFolderLoad({
          failed,
          skipped,
          truncated,
          overLimit,
          weak: hydrated.weak,
          fileCount: hydrated.pack.files.length,
        }),
      });
      const ws = currentWorkspaceId() ?? defaultWorkspaceId();
      recordBetaEvent("SOURCE_CONNECTED", { workspaceId: ws, spaceId: space.id, meta: { fileCount: hydrated.pack.files.length } });
      recordBetaEventOnce("INDEX_READY", { workspaceId: ws, spaceId: space.id });
      recordBetaEvent("INDEX_READY", { workspaceId: ws, spaceId: space.id });
      bumpSpaceCatalog();
      return { ok: true, contextId: context.id };
    } catch {
      if (epoch !== hydrationEpoch) {
        dropped();
        return none;
      }
      // Material that was already loaded and searchable still is.
      set({
        loadingFolder: false,
        indexActivity: null,
        contextUpdating: false,
        contextStatus: keepsMaterial ? "ready" : "error",
        contextError: keepsMaterial ? null : "Could not save that material.",
        folderError: keepsMaterial
          ? "Could not save that material. Your existing material is unchanged."
          : "Could not save that material.",
        packNotice: null,
      });
      recordBetaEvent("SOURCE_CONNECTED", {
        workspaceId: currentWorkspaceId() ?? defaultWorkspaceId(),
        spaceId: contextId,
        meta: { errorCode: "source-index-failure" },
      });
      return none;
    }
  },
  deleteStoredContext: async (id) => {
    const repo = getContextRepository();
    const spaces = await repo.listSpaces();
    const space =
      spaces.find((row) => row.id === id) ?? spaces.find((row) => row.memberContextIds.includes(id));
    const deletedSpaceId = space?.id ?? id;

    if (space) await repo.deleteSpace(space.id);
    else await repo.deleteContext(id);

    const bumpCatalog = async () => {
      set({ contexts: await listStoredContexts() });
      bumpSpaceCatalog();
    };

    const wasActive =
      get().activeSpaceId === deletedSpaceId ||
      (space ? space.memberContextIds.includes(get().activeContextId ?? "") : get().activeContextId === id);

    if (wasActive) {
      persistActiveSpaceId(null);
      const remaining = await listSpaceSummaries();
      const next = remaining[0];
      if (next) {
        await get().activateSpace(next.space.id);
        await bumpCatalog();
        return;
      }
      get().resetPack();
      await bumpCatalog();
      return;
    }
    await bumpCatalog();
  },
  refreshContexts: async () => {
    set({ contexts: await listStoredContexts() });
  },
  activateSpace: async (spaceId) => {
    const current = get();
    if (current.activeSpaceId === spaceId && current.contextStatus === "ready") {
      persistActiveSpaceId(spaceId);
      if (allSourcesExcluded(current.sources, current.pack.files, current.pack.excludePatterns)) {
        await get().includeAllSourcesInSearch();
      }
      return;
    }
    const sameSpace = current.activeSpaceId === spaceId;
    const epoch = nextHydrationEpoch();
    searchEpoch += 1;
    set({
      contextStatus: "hydrating",
      contextError: null,
      contextUpdating: false,
      hydrationEpoch: epoch,
      packNotice: null,
      ...(sameSpace ? {} : clearSessionOnSwitch()),
    });
    // A switch drops the card from the second screen along with everything
    // else. Opening a space in a fresh page is not a switch: the card on the
    // wire may be the one this page showed before a reload, or the one another
    // window is showing now. It stays unless it belongs to a different space.
    const opening = current.activeSpaceId === null && readRelaySession()?.spaceId === spaceId;
    if (!opening)
      persist({ card: null, armed: get().armed, listening: get().listening, searching: false });
    try {
      const repo = getContextRepository();
      const space = await resolveSpaceForActivation(repo, spaceId);
      const primaryId = space.primaryContextId;
      await withContextWrite(primaryId, async () => {
        const record = await repo.getContext(primaryId);
        if (!record) throw new Error("Knowledge space not in this account");
        const allSources = await listAllSpaceSources(repo, space.memberContextIds);
        const primarySources = await repo.listSources(primaryId);
        if (epoch !== hydrationEpoch) return;
        if (allSources.length === 0) {
          persistActiveSpaceId(space.id);
          const contexts = await listStoredContexts();
          if (epoch !== hydrationEpoch) return;
          set({
            ...patchFromSpaceRuntime(space, {
              memberContextIds: space.memberContextIds,
              allSources: [],
              pack: {
                id: space.id,
                name: space.name,
                description: record.description ?? "No sources yet",
                files: [],
                commits: [],
              },
              chunks: [],
              vocab: new Set(),
              openFile: null,
              notLoaded: [],
              recentChanges: [],
            }),
            contexts,
            contextStatus: "ready",
            contextUpdating: false,
            ingestProgress: null,
            contextError: null,
            folderError: "This Knowledge Space has no sources yet. Add a repo, folder, or PDF.",
          });
          return;
        }
        const serveNow = canServeSnapshot(primarySources);
        const pending = pdfWorkPending(primarySources);

        if (serveNow) {
          const runtime = await indexSpaceWithProgress(repo, space.id, {
            isCancelled: () => epoch !== hydrationEpoch,
          });
          if (epoch !== hydrationEpoch || runtime.cancelled) return;
          persistActiveSpaceId(space.id);
          const contexts = await listStoredContexts();
          if (epoch !== hydrationEpoch) return;
          set({
            contexts,
            ...patchFromSpaceRuntime(space, runtime),
            contextStatus: "ready",
            contextUpdating: pending,
            contextError: null,
            folderError: packWarning(runtime.weak, runtime.pack.files.length),
          });
          if (!pending) return;
        }

        const finished = await resumePdfWork(repo, primaryId, {
          isCancelled: () => epoch !== hydrationEpoch,
          onProgress: (progress) => {
            if (epoch !== hydrationEpoch || get().activeSpaceId !== space.id) return;
            set({ ingestProgress: progress, contextUpdating: serveNow, sources: get().sources });
          },
        });
        if (epoch !== hydrationEpoch) return;
        persistActiveSpaceId(space.id);
        const contexts = await listStoredContexts();
        const liveSources = await listAllSpaceSources(repo, space.memberContextIds);
        if (epoch !== hydrationEpoch) return;
        if (!finished.runtime) {
          if (serveNow) {
            set({ contextUpdating: false, ingestProgress: null, sources: liveSources });
            return;
          }
          set({
            ...patchFromSpaceRuntime(space, {
              memberContextIds: space.memberContextIds,
              allSources: liveSources,
              pack: get().pack,
              chunks: get().chunks,
              vocab: get().vocab,
              openFile: get().openFile,
            }),
            contexts,
            contextStatus: "hydrating",
            contextUpdating: false,
            ingestProgress: null,
          });
          return;
        }
        const runtime = await indexSpaceWithProgress(repo, space.id, {
          isCancelled: () => epoch !== hydrationEpoch,
        });
        if (epoch !== hydrationEpoch || runtime.cancelled) return;
        set({
          contexts,
          ...patchFromSpaceRuntime(space, runtime),
          openFile: get().openDocument ? get().openFile : runtime.openFile,
          contextStatus: "ready",
          contextUpdating: false,
          ingestProgress: null,
          contextError: null,
          folderError: packWarning(runtime.weak, runtime.pack.files.length),
        });
      });
      if (epoch !== hydrationEpoch) return;
      const active = get();
      if (
        active.activeSpaceId === space.id &&
        active.contextStatus === "ready" &&
        allSourcesExcluded(active.sources, active.pack.files, active.pack.excludePatterns)
      ) {
        await get().includeAllSourcesInSearch();
      }
    } catch {
      if (epoch !== hydrationEpoch) return;
      set({
        contextStatus: "error",
        contextError: "Could not load that Knowledge Space.",
        contextUpdating: false,
      });
    }
  },
  activateContext: async (contextId) => {
    const repo = getContextRepository();
    const space = await resolveSpaceForActivation(repo, contextId);
    await get().activateSpace(space.id);
  },
  hydratePack: (pack) => {
    const runtime = runtimeFromPack(pack);
    searchEpoch += 1;
    set({
      pack: runtime.pack,
      chunks: runtime.chunks,
      vocab: runtime.vocab,
      openFile: runtime.openFile,
      ...applyCard(null, null),
      thread: null,
      memory: [],
      folderError: packWarning(runtime.weak, runtime.pack.files.length),
      packNotice: null,
    });
  },
  playMeeting: () => {
    playTimeouts.splice(0).forEach((id) => window.clearTimeout(id));
    set({
      playing: true,
      liveDraft: "",
      utterances: [
        {
          id: "sys-0",
          at: Date.now(),
          speaker: "MeetHint",
          role: "system",
          text: "Design review armed. Questions search themselves — the Card is what you say.",
        },
      ],
      ...applyCard(null, null),
    });
    void get().startClaimAudit();
    const started = Date.now();
    for (const beat of DESIGN_REVIEW) {
      const id = window.setTimeout(() => {
        get().appendUtterance({
          at: started + beat.delayMs,
          speaker: beat.speaker,
          role: beat.role,
          text: beat.text,
        });
        if (beat.role === "them") {
          get().setTypedQuery(beat.text);
          if (looksLikeQuestion(beat.text)) {
            void get().search(extractQuestion(beat.text), { live: true });
          }
        }
      }, beat.delayMs);
      playTimeouts.push(id);
    }
    const done = window.setTimeout(() => {
      set({ playing: false });
      void get().endClaimAudit();
    }, 9000);
    playTimeouts.push(done);
  },
  stopMeeting: () => {
    playTimeouts.splice(0).forEach((id) => window.clearTimeout(id));
    set({ playing: false });
    void get().endClaimAudit();
  },
  appendUtterance: (u) =>
    set((s) => {
      const text = u.role === "them" ? cleanCaption(u.text) : u.text;
      if (u.role === "them" && !text) return s;
      return {
        utterances: [...s.utterances, { ...u, text, id: u.id ?? `${u.at}-${s.utterances.length}` }],
      };
    }),
  heard: (event) => {
    const { id, role } = event;
    // Identity is the audio event, never the words. See transcript-events.ts.
    const before = get().utterances.find((item) => item.id === id)?.text;
    const outcome = applyHeard(get().utterances, event, Date.now());
    if (outcome.kind === "empty") return;
    const line = outcome.text;
    const typedQuery = isTyping()
      ? get().typedQuery
      : outcome.kind === "appended"
        ? foldTranscriptIntoQuery(get().typedQuery, line)
        : outcome.kind === "rewritten"
          ? foldTranscriptIntoQuery(get().typedQuery, line, before)
          : get().typedQuery;
    set({ utterances: outcome.utterances, liveDraft: "", typedQuery });
    if (outcome.kind === "appended" || outcome.kind === "rewritten") {
      const uttered = outcome.utterances.find((item) => item.id === id);
      if (uttered) void get().admitHeardClaim(uttered);
    }

    if (outcome.kind === "ignored") {
      if (role === "them") {
        recordGate({
          at: Date.now(),
          candidateId: id,
          candidate: outcome.text,
          context: [],
          verdict: "repeat-of-same-event",
          question: null,
          usedContext: false,
          // A re-emit is not a second utterance, so there is nothing to turn away.
          reason: null,
          lastHandledId: get().handledId,
          dedupe: "same-utterance-and-question",
          triggered: false,
        });
      }
      return;
    }

    // Only the other person's speech can open a question.
    if (role !== "them") return;

    const state = get();
    const them = state.utterances.filter((u) => u.role === "them");
    const newest = newestFrom(state.utterances);
    if (!newest) return;
    // Clips decode out of order, so an older event can be rewritten after a newer
    // one has landed. Only the newest line is ever a candidate; a late rewrite of
    // an earlier line updates the transcript without reopening the gate.
    if (newest.id !== id) return;
    // The newest utterance is the candidate; everything before it is context that
    // may interpret the candidate but may never trigger on its own.
    const context = them.slice(-CONTEXT_LINES - 1, -1).map((u) => u.text);
    const decision = gateNewest(
      { id: newest.id, text: newest.text, speechMs: event.speechMs },
      context,
      gateFrom(state),
    );

    // Identity is the utterance, not the words: the same question asked twice in
    // a meeting is two events and deserves two answers. Re-running the same
    // utterance happens when a longer transcription pass rewrites it in place,
    // and is only skipped when the resulting question is unchanged too.
    const repeat =
      state.handledId === decision.candidateId && state.heardQuestion === decision.question;
    const dedupe: GateRecord["dedupe"] = repeat
      ? "same-utterance-and-question"
      : isTyping()
        ? "suppressed-by-typing"
        : state.autoAnswer
          ? "fresh"
          : "auto-answer-off";
    const triggered = Boolean(decision.question) && dedupe === "fresh";

    recordGate({
      ...decision,
      at: Date.now(),
      lastHandledId: state.handledId,
      dedupe: decision.question ? dedupe : "fresh",
      triggered,
    });

    if (!decision.question || repeat) return;
    set({ heardQuestion: decision.question, handledId: decision.candidateId });
    if (isTyping()) return;
    if (state.autoAnswer && searchIsLive()) {
      void get().search(decision.question, { live: true, resolved: decision.verdict === "follow-up" });
    }
  },
  clearThem: () =>
    set((s) => ({
      liveDraft: "",
      heardQuestion: null,
      handledId: null,
      thread: null,
      memory: [],
      utterances: s.utterances.filter((u) => u.role !== "them"),
    })),
  lastWindow: (ms = 15000) => windowText(get().utterances, ms),
  cancelFolderLoad: () => {
    const { loadingFolder, indexActivity } = get();
    if (!loadingFolder || (indexActivity !== null && indexActivity.phase !== "reading")) return false;
    // The reader checks this before every file and returns without a result.
    folderLoadSeq += 1;
    set({ loadingFolder: false, indexActivity: null, packNotice: "Stopped. Nothing was added." });
    return true;
  },
  loadFolder: async (list, options) => {
    // Same order as attachFolderToContext: read first, switch only when
    // there is something to index.
    const none: IngestResult = { ok: false, contextId: null };
    const token = ++folderLoadSeq;
    const startedAt = hydrationEpoch;
    set({ loadingFolder: true, folderError: null, packNotice: null, indexActivity: null });
    const report = activityReporter(() => token === folderLoadSeq);
    let load: FolderLoad;
    try {
      load = await packFromFiles(list, {
        ...options,
        onRead: (done, total) => report({ phase: "reading", done, total }, done === 0 || done === total),
        // Opening another space, or starting another load, stops this one at
        // the next file instead of after the last.
        isCancelled: () => startedAt !== hydrationEpoch || token !== folderLoadSeq,
      });
    } catch {
      endFolderLoad(token, { folderError: "Could not read that folder. Nothing was added." });
      return none;
    }
    if (startedAt !== hydrationEpoch || load.cancelled) {
      endFolderLoad(token);
      return none;
    }
    const { pack: raw, skipped, truncated, failed } = load;
    const overLimit = load.skippedFiles.filter((item) => isLimitReason(item.reason)).length;
    if (raw.files.length === 0) {
      endFolderLoad(token, { folderError: emptyLoadError(load), packNotice: null });
      return none;
    }
    const epoch = nextHydrationEpoch();
    searchEpoch += 1;
    set({
      contextStatus: "hydrating",
      contextError: null,
      hydrationEpoch: epoch,
      ...clearSessionOnSwitch(),
    });
    try {
      report({ phase: "saving", total: raw.files.length }, true);
      const repo = getContextRepository();
      const { context } = await persistPackAsContext(raw, repo, {
        notLoaded: load.skippedFiles,
        recentChanges: load.recentChanges,
      });
      if (epoch !== hydrationEpoch) {
        endFolderLoad(token);
        return none;
      }
      const space = await resolveSpaceForActivation(repo, context.id);
      const hydrated = await indexSpaceWithProgress(repo, space.id, {
        isCancelled: () => epoch !== hydrationEpoch,
      });
      if (epoch !== hydrationEpoch || hydrated.cancelled) {
        endFolderLoad(token);
        return none;
      }
      persistActiveSpaceId(space.id);
      const contexts = await listStoredContexts();
      if (epoch !== hydrationEpoch) {
        endFolderLoad(token);
        return none;
      }
      const sample = hydrated.pack.files
        .slice(0, 3)
        .map((f) => f.path)
        .join(", ");
      set({
        contexts,
        ...patchFromSpaceRuntime(space, hydrated, load.skippedFiles),
        loadingFolder: false,
        contextStatus: "ready",
        contextUpdating: false,
        ingestProgress: null,
        contextError: null,
        ...noticesFromFolderLoad({
          failed,
          skipped,
          truncated,
          overLimit,
          weak: hydrated.weak,
          fileCount: hydrated.pack.files.length,
        }),
      });
      get().appendUtterance({
        at: Date.now(),
        speaker: "MeetHint",
        role: "system",
        text: hydrated.weak
          ? `Loaded ${hydrated.pack.name}, but these look like CI files. Open the src folder, then Search.`
          : truncated
            ? truncationNotice(hydrated.pack.files.length, overLimit)
            : `Loaded ${hydrated.pack.name} — ${hydrated.pack.files.length} files${skipped ? `, skipped ${skipped}` : ""}. ${sample ? `Keeping ${sample}. ` : ""}Share the call or type a question — the Card is what you say.`,
      });
      return { ok: true, contextId: context.id };
    } catch {
      if (epoch !== hydrationEpoch) {
        endFolderLoad(token);
        return none;
      }
      set({
        loadingFolder: false,
        indexActivity: null,
        contextStatus: "error",
        contextError: "Could not save that folder.",
        folderError: "Could not save that folder.",
        packNotice: null,
      });
      return none;
    }
  },
  removeSources: async (contextId, ids) => {
    if (ids.length === 0) return;
    const repo = getContextRepository();
    // No new epoch: this is not a switch, and another load that starts while
    // this runs wins.
    const epoch = hydrationEpoch;
    await withContextWrite(contextId, () => repo.deleteSources(contextId, ids));
    const contexts = await listStoredContexts();
    set({ contexts });
    bumpSpaceCatalog();
    const current = get();
    if (epoch !== hydrationEpoch) return;
    if (current.activeContextId !== contextId && !current.memberContextIds.includes(contextId)) return;
    const space = await resolveSpaceForActivation(repo, current.activeSpaceId ?? contextId);
    const allSources = await listAllSpaceSources(repo, space.memberContextIds);
    if (epoch !== hydrationEpoch) return;
    searchEpoch += 1;
    if (allSources.length === 0) {
      const record = await repo.getContext(space.primaryContextId);
      if (epoch !== hydrationEpoch) return;
      set({
        ...patchFromSpaceRuntime(space, {
          memberContextIds: space.memberContextIds,
          allSources: [],
          pack: {
            id: space.id,
            name: space.name,
            description: record?.description ?? "No sources yet",
            files: [],
            commits: [],
          },
          chunks: [],
          vocab: new Set(),
          openFile: null,
          notLoaded: [],
          recentChanges: [],
        }),
        contextStatus: "ready",
        contextUpdating: false,
        ingestProgress: null,
        folderError: null,
        packNotice: null,
      });
      return;
    }
    const runtime = await indexSpaceWithProgress(repo, space.id, {
      isCancelled: () => epoch !== hydrationEpoch,
    });
    if (epoch !== hydrationEpoch || runtime.cancelled) return;
    set({
      ...patchFromSpaceRuntime(space, runtime),
      openFile: get().openDocument ? get().openFile : runtime.openFile,
      contextStatus: "ready",
      contextUpdating: false,
      ingestProgress: null,
      folderError: packWarning(runtime.weak, runtime.pack.files.length),
    });
  },
  addPdfFiles: async (list, options) => {
    const files = [...list];
    if (files.length === 0) return;
    const repo = getContextRepository();
    // The demo pack is not a stored space, so PDFs added on top of it (or
    // asked to start a space of their own) create one.
    const activeId = get().activeContextId;
    const existingId = options?.newSpace || activeId === NORTHSTAR.id ? null : activeId;
    const existingSources = existingId ? await repo.listSources(existingId) : [];
    const preview = await planPdfBatch(files, existingSources);
    const rejectNote = preview.rejected.map((item) => `${item.path}: ${item.note}`).join(" ");

    if (preview.accepted.length === 0) {
      set({ folderError: rejectNote || "No PDF files could be added." });
      return;
    }

    let contextId = existingId;
    const created = !existingId;
    const hadSnapshot = Boolean(existingId) && canServeSnapshot(existingSources);
    if (!contextId) {
      const createdContext = await repo.createContext({ name: preview.contextName });
      contextId = createdContext.id;
    }
    const epoch = created ? nextHydrationEpoch() : get().hydrationEpoch;
    if (created) {
      searchEpoch += 1;
      persistActiveSpaceId(contextId);
      const contexts = await listStoredContexts();
      set({
        activeSpaceId: contextId,
        activeContextId: contextId,
        memberContextIds: [contextId],
        authorizedSourceIds: [],
        contexts,
        contextStatus: "hydrating",
        contextUpdating: false,
        contextError: null,
        folderError: rejectNote || null,
        hydrationEpoch: epoch,
        ...clearSessionOnSwitch(),
      });
    } else {
      set({
        contextUpdating: hadSnapshot,
        contextStatus: hadSnapshot ? "ready" : "hydrating",
        // A note left by earlier work is not about this selection.
        folderError: rejectNote || null,
      });
    }

    const targetId = contextId;
    try {
      const outcome = await withContextWrite(targetId, () =>
        addPdfFilesToContext(repo, files, targetId, {
          isCancelled: () => get().hydrationEpoch !== epoch,
          onProgress: (progress) => {
            if (get().activeContextId !== targetId) return;
            void repo.listSources(targetId).then((sources) => {
              if (get().activeContextId !== targetId) return;
              set({ ingestProgress: progress, sources, contextUpdating: hadSnapshot });
            });
          },
        }),
      );

      if (outcome.quotaFailed) {
        if (get().hydrationEpoch !== epoch && created) return;
        if (get().activeContextId && get().activeContextId !== targetId) return;
        set({
          folderError: "Could not save that PDF. Existing material is unchanged.",
          contextUpdating: false,
          ingestProgress: null,
          // Without earlier material there is nothing to serve, and leaving
          // "hydrating" behind would show work in progress forever.
          contextStatus: outcome.hadSnapshot ? "ready" : "error",
          contextError: outcome.hadSnapshot ? null : "Could not save that PDF.",
        });
        return;
      }

      const finished = outcome.ingest;
      const contexts = await listStoredContexts();
      if (get().hydrationEpoch !== epoch) return;
      if (get().activeContextId && get().activeContextId !== targetId) return;

      if (!finished?.runtime) {
        // Every PDF was stored but none could be read, so there is nothing
        // to index. The work is over either way: leaving "hydrating" behind
        // kept the upload controls and Search disabled for good.
        const name = get().contexts.find((context) => context.id === targetId)?.name ?? preview.contextName;
        set({
          activeContextId: targetId,
          sources: finished?.sources ?? [],
          contexts,
          contextUpdating: false,
          ingestProgress: null,
          contextStatus: "ready",
          // A space made for these PDFs has nothing of its own yet, so the
          // pack that was open before must not stay loaded under its id.
          ...(created
            ? {
                pack: { id: targetId, name, description: "No sources yet", files: [], commits: [] },
                chunks: [],
                vocab: new Set<string>(),
              }
            : {}),
        });
        return;
      }

      const space = await resolveSpaceForActivation(repo, targetId);
      const runtime = await indexSpaceWithProgress(repo, space.id, {
        isCancelled: () => get().hydrationEpoch !== epoch,
      });
      if (get().hydrationEpoch !== epoch || runtime.cancelled) return;
      persistActiveSpaceId(space.id);
      set({
        contexts,
        ...patchFromSpaceRuntime(space, runtime),
        openFile: get().openDocument ? get().openFile : runtime.openFile,
        contextStatus: "ready",
        contextUpdating: false,
        ingestProgress: null,
        contextError: null,
        folderError: rejectNote || packWarning(runtime.weak, runtime.pack.files.length),
      });
      bumpSpaceCatalog();
    } catch {
      if (created && get().hydrationEpoch !== epoch) return;
      set({
        folderError: "Could not add those PDFs.",
        contextUpdating: false,
        ingestProgress: null,
        contextStatus: hadSnapshot ? "ready" : "error",
        contextError: hadSnapshot ? null : "Could not add those PDFs.",
      });
    }
  },
  resetForAccountChange: () => {
    playTimeouts.splice(0).forEach((id) => window.clearTimeout(id));
    searchEpoch += 1;
    const epoch = nextHydrationEpoch();
    persist({ card: null, armed: false, listening: false, searching: false });
    set({
      pack: NORTHSTAR,
      chunks: NORTHSTAR_CHUNKS,
      vocab: packVocabulary(NORTHSTAR_CHUNKS),
      contexts: [],
      activeSpaceId: null,
      activeContextId: null,
      memberContextIds: [],
      authorizedSourceIds: [],
      includeNotesInSearch: true,
      contextStatus: "ready",
      contextError: null,
      hydrationEpoch: epoch,
      sources: [],
      contextUpdating: false,
      armed: false,
      listening: false,
      playing: false,
      searching: false,
      refining: false,
      loadingFolder: false,
      hearLevel: 0,
      asrStatus: "off",
      asrNote: "",
      listenError: null,
      listenBlocked: null,
      folderError: null,
      packNotice: null,
      currentMeeting: null,
      meetingHistory: [],
      selectedClaimId: null,
      claimReport: null,
      auditOpen: false,
      standupDialogOpen: false,
      utterances: [],
      sharingCall: false,
      extractRemaining: EXTRACT_DAILY_LIMIT,
      subscription: "free",
      selectedModelId: getDefaultModel().id,
      ...clearSessionOnSwitch(),
      openFile: "src/exporter/retry.ts",
    });
  },
  setPackExclusions: async (patterns) => {
    const next = normalizeExcludePatterns(patterns);
    const state = get();
    const previous = state.pack.excludePatterns ?? [];
    const restored = previous.some((pattern) => !next.includes(pattern));
    const nextPack = { ...state.pack, excludePatterns: next.length ? next : undefined };
    // One save: drop matching chunks, delete their vectors, persist the pack.
    const purged = await dropExcludedEvidence(state.chunks, next, getVectorStore());
    set({
      pack: nextPack,
      chunks: purged.chunks,
      vocab: packVocabulary(purged.chunks),
    });
    const spaceId = state.activeSpaceId ?? state.activeContextId;
    if (!spaceId) return;
    const epoch = nextHydrationEpoch();
    try {
      await withContextWrite(state.activeContextId ?? spaceId, async () => {
        const repo = getContextRepository();
        const space = await repo.getSpace(spaceId);
        if (!space) return;
        for (const memberId of space.memberContextIds) {
          await repo.patchContext(memberId, { excludePatterns: nextPack.excludePatterns });
        }
        const excludedIds = state.sources
          .filter((source) => pathExcluded(source.path, next))
          .map((source) => source.id);
        if (excludedIds.length > 0) {
          for (const memberId of space.memberContextIds) {
            await repo.deleteIndexed(memberId, excludedIds);
          }
        }
        if (!restored) {
          const contexts = await listStoredContexts();
          if (epoch !== hydrationEpoch) return;
          set({ contexts });
          return;
        }
        const runtime = await indexSpaceWithProgress(repo, space.id, {
          isCancelled: () => epoch !== hydrationEpoch,
        });
        if (epoch !== hydrationEpoch || runtime.cancelled) return;
        const contexts = await listStoredContexts();
        if (epoch !== hydrationEpoch) return;
        set({
          contexts,
          ...patchFromSpaceRuntime(space, runtime),
        });
      });
    } catch {
      if (epoch !== hydrationEpoch) return;
      set({ folderError: "Could not update pack exclusions." });
    }
  },
  includeAllSourcesInSearch: async () => {
    const patterns = get().pack.excludePatterns;
    if (!patterns?.length) return;
    await get().setPackExclusions([]);
  },
  togglePackExclusion: async (path) => {
    await get().setPackExclusions(toggleExcludePath(get().pack.excludePatterns, path));
  },
  resetPack: () => {
    const epoch = nextHydrationEpoch();
    searchEpoch += 1;
    persistActiveSpaceId(null);
    set({
      pack: NORTHSTAR,
      chunks: NORTHSTAR_CHUNKS,
      vocab: packVocabulary(NORTHSTAR_CHUNKS),
      sources: [],
      activeSpaceId: NORTHSTAR.id,
      activeContextId: NORTHSTAR.id,
      memberContextIds: [NORTHSTAR.id],
      authorizedSourceIds: [],
      contextStatus: "ready",
      contextUpdating: false,
      contextError: null,
      hydrationEpoch: epoch,
      folderError: null,
      packNotice: null,
      ...clearSessionOnSwitch(),
      openFile: "src/exporter/retry.ts",
    });
  },
  dismissPackNotice: () => set({ packNotice: null }),
  updateActivityLogFiles: (entries) => {
    const state = get();
    const activityFiles = entriesToPackFiles(entries);
    // Always merge (even with empty activityFiles) to clear stale activity-log files
    const mergedFiles = mergeActivityLogIntoFiles(state.pack.files, activityFiles);
    // Skip update if file list AND content are unchanged (compare content, not just paths)
    if (
      mergedFiles.length === state.pack.files.length &&
      mergedFiles.every((f, i) => {
        const existing = state.pack.files[i];
        return existing?.path === f.path && existing?.content === f.content;
      })
    ) {
      return;
    }
    const updatedPack = { ...state.pack, files: mergedFiles };

    // Incremental update: keep non-activity-log chunks, build only for activity-log files
    const nonActivityChunks = state.chunks.filter((c) => !isActivityLogPath(c.path));
    const activityLogPack = { ...updatedPack, files: activityFiles };
    const activityLogChunks = buildChunks(activityLogPack);
    const mergedChunks = [...nonActivityChunks, ...activityLogChunks];
    const vocab = packVocabulary(mergedChunks);

    set({
      pack: updatedPack,
      chunks: mergedChunks,
      vocab,
    });
  },
  openAudit: async () => {
    if (get().subscription === "free") {
      set({ upgradeFeature: "audit" });
      return;
    }
    await get().startClaimAudit();
    set({ auditOpen: true });
  },
  startClaimAudit: async () => {
    const state = get();
    if (state.subscription === "free") return;
    const live = state.currentMeeting;
    if (live && live.endedAt == null) return;
    // After a reload the store can be empty even though the open meeting is
    // still saved. Resume it instead of starting a second, empty audit.
    if (!live) {
      const saved = await loadMeetings().catch(() => [] as Awaited<ReturnType<typeof loadMeetings>>);
      const open = saved.find((row) => row.endedAt == null);
      if (open && !get().currentMeeting) {
        set({
          currentMeeting: open,
          meetingHistory: saved.filter((row) => row.id !== open.id),
          selectedClaimId: null,
          claimReport: null,
        });
        return;
      }
      if (get().currentMeeting) return;
    }
    const startedAt = Date.now();
    const meeting = newMeetingRecord(meetingTitle(get().pack, startedAt), startedAt);
    set({ currentMeeting: meeting, selectedClaimId: null, claimReport: null });
    try {
      await getMeetingRepository().put(meeting);
      set({ meetingHistory: await getMeetingRepository().listPast(meeting.id) });
    } catch {
      /* Dexie unavailable — monitor still tracks this session in memory */
    }
  },
  admitHeardClaim: async (utterance) => {
    if (utterance.role === "system") return;
    const live = get().currentMeeting;
    if (!live || live.endedAt != null) await get().startClaimAudit();
    const meeting = get().currentMeeting;
    if (!meeting || meeting.endedAt != null) return;

    if (!isClaimLine(utterance.text)) {
      if (!meeting.claims.some((claim) => claim.id === utterance.id)) return;
      const next = { ...meeting, claims: meeting.claims.filter((claim) => claim.id !== utterance.id), utterances: get().utterances };
      set({ currentMeeting: next });
      await persistMeeting(next).catch(() => undefined);
      return;
    }

    const admitted = claimAdmit(utterance.text, get().pack, get().chunks);
    const drafted = {
      ...newClaim({
        meetingId: meeting.id,
        speaker: utterance.speaker,
        text: utterance.text,
        timestamp: utterance.at,
      }),
      id: utterance.id,
      status: admitted.status,
      evidence: admitted.evidence,
    };
    const claim =
      canDetectContradictions(get().subscription)
        ? detectContradictions(drafted, get().meetingHistory) ?? drafted
        : drafted;
    const claims = [...meeting.claims.filter((item) => item.id !== utterance.id), claim];
    const next = { ...meeting, claims, utterances: get().utterances };
    set({ currentMeeting: next });
    await persistMeeting(next).catch(() => undefined);
  },
  endClaimAudit: async () => {
    const meeting = get().currentMeeting;
    if (!meeting || meeting.endedAt != null) return;
    try {
      const finished = await finishMeeting(
        meeting,
        get().utterances,
        get().subscription,
        get().answerHistory,
      );
      if (get().currentMeeting?.id !== meeting.id) return;
      set({
        currentMeeting: finished.meeting,
        claimReport: finished.report,
        meetingHistory: finished.history,
      });
    } catch {
      set({
        currentMeeting: {
          ...meeting,
          endedAt: Date.now(),
          utterances: get().utterances,
          answerHistory: get().answerHistory,
        },
      });
    }
  },
  selectAuditClaim: (id) => set({ selectedClaimId: id }),
  closeClaimAudit: () => {
    const meeting = get().currentMeeting;
    if (meeting && meeting.endedAt == null) {
      set({ auditOpen: false, selectedClaimId: null });
      return;
    }
    set({ currentMeeting: null, selectedClaimId: null, claimReport: null, auditOpen: false });
  },
  exportClaimReport: () => {
    const meeting = get().currentMeeting;
    const report = get().claimReport;
    if (!meeting || !report) return;
    saveClaimReport(report, reportFilename(meeting));
  },
  restoreAnswer: (id) => {
    const state = get();
    const item = findHistoryItem(
      id,
      state.answerHistory,
      state.currentMeeting?.answerHistory,
      ...state.meetingHistory.map((meeting) => meeting.answerHistory),
    );
    if (!item) return;
    const card = cardFromHistory(item);
    set((s) => ({
      ...applyCard(card, s.openDocument),
      typedQuery: item.query,
      heardQuestion: item.query,
      openFile: firstCitedPath(card) ?? s.openFile,
    }));
  },
  reviewMeeting: async (id) => {
    const state = get();
    let meeting =
      state.currentMeeting?.id === id
        ? state.currentMeeting
        : (state.meetingHistory.find((row) => row.id === id) ?? null);
    if (!meeting) {
      try {
        meeting = await getMeetingRepository().get(id);
      } catch {
        meeting = null;
      }
    }
    if (!meeting) return;
    const live = get().currentMeeting;
    if (live && live.endedAt == null && live.id !== meeting.id) {
      set({ auditOpen: true });
      return;
    }
    const history = meeting.answerHistory ?? [];
    const latest = history[0];
    set((s) => ({
      currentMeeting: meeting,
      answerHistory: history.length ? history : s.answerHistory,
      auditOpen: true,
      selectedClaimId: null,
      claimReport: null,
      ...(latest ? applyCard(cardFromHistory(latest), s.openDocument) : {}),
    }));
  },
  search: async (explicit, opts) => {
    let state = get();
    if (state.contextStatus !== "ready") return;
    if (allSourcesExcluded(state.sources, state.pack.files, state.pack.excludePatterns)) {
      await get().includeAllSourcesInSearch();
      state = get();
    }
    const typed = state.typedQuery.trim();
    const fromRoom = liveQuestionFromTranscript(
      state.utterances
        .filter((u) => u.role === "them")
        .slice(-8)
        .map((u) => u.text)
        .join(" "),
      gateFrom(state),
    );
    const demo = state.pack.id === "northstar-payments";
    const query = (explicit ?? (typed || fromRoom || (demo && !state.armed ? HERO_QUERY : ""))).trim();
    if (!query) {
      set({
        ...applyCard(
          {
            say: null,
            reason: "No question in the transcript yet. Ask about this repo, or type it.",
            citations: [],
            query: "",
            latencyMs: 0,
            source: "local",
          },
          null,
        ),
      });
      return;
    }
    // The daily limit counts model answers. Once it is spent the files are
    // still searched and the offline composer still answers, cited, from what
    // they state. Only a question the composer cannot answer shows the limit.
    const modelQuotaSpent = state.subscription === "free" && extractExhausted();
    const epoch = ++searchEpoch;
    const t0 = performance.now();
    const sessionLive = state.armed || state.listening;
    // One search, reported where someone asked to see it: the Search details
    // panel when it is switched on, the console when VITE_DEBUG_SEARCH is set.
    // With both off this is two flag reads and nothing else.
    const noteSearch = (input: SearchDebugInput) => {
      if (get().searchDetailsOn) set({ searchDetails: buildSearchDetails(input) });
      reportSearchDebug(input);
    };
    const gate = gateRecords().at(-1);
    const transcriptFinalizeMs =
      gate?.triggered && gate.at != null ? Math.max(0, Math.round(t0 - gate.at)) : null;

    const canonT0 = performance.now();
    const canonical = normalizeSpokenQuestion(query).canonical;
    const canonicalizeMs = Math.round(performance.now() - canonT0);
    const questionShape: Shape = shapeOf(canonical);
    const resolved = Boolean(opts?.resolved);
    const previousQuestion = previousRetrievalQuestion(state.answerHistory.map((item) => item.query));
    set({ searching: true, refining: false, typedQuery: explicit ?? get().typedQuery });
    const workspaceId = currentWorkspaceId() ?? defaultWorkspaceId();
    const contextId = state.activeContextId ?? state.pack.id;
    const spaceId = state.activeSpaceId ?? contextId;
    recordBetaEventOnce("FIRST_QUESTION", { workspaceId, spaceId });
    recordBetaEventOnce("FIRST_ASK", { workspaceId, spaceId });
    recordBetaEvent("QUESTION_DETECTED", { workspaceId, spaceId });

    const materialT0 = performance.now();
    const material = buildSpaceMaterialView({
      workspaceId,
      spaceId,
      primaryContextId: contextId,
      memberContextIds: state.memberContextIds.length ? state.memberContextIds : [contextId],
      pack: state.pack,
      sources: state.sources,
    });
    const materialPrepMs = Math.round(performance.now() - materialT0);

    const scopeT0 = performance.now();
    buildSearchRetrievalScope(state, workspaceId);
    const scopePrepMs = Math.round(performance.now() - scopeT0);

    if (allSourcesExcluded(state.sources, state.pack.files, state.pack.excludePatterns)) {
      const blocked = {
        say: null,
        reason: SOURCES_EXCLUDED_REASON,
        citations: [],
        query,
        latencyMs: Math.round(performance.now() - t0),
        source: "local" as const,
      };
      set({
        searching: false,
        refining: false,
        ...applyCard(blocked, get().openDocument),
      });
      persist({ card: blocked, armed: get().armed, listening: get().listening, searching: false });
      if (sessionLive) {
        void import("@/lib/meetings/live-sync").then((sync) =>
          sync.recordLiveCard({ query, say: null, reason: blocked.reason, citations: [] }),
        );
      }
      noteSearch({
        query,
        chunks: state.chunks,
        excludePatterns: state.pack.excludePatterns,
        filesLoaded: state.pack.files.length,
        ranked: [],
        sent: [],
        stage: "silence",
        reason: blocked.reason,
        totalMs: blocked.latencyMs,
      });
      return;
    }

    // Retrieval, document hydration, and routing can throw (a workspace-scope
    // violation, an unreadable index). Without this the pane spins forever with
    // no Card. A failed search is silent like any other: it says nothing, costs
    // nothing, and names the cause instead of blaming the material.
    const searchFailed = (error: unknown) => {
      console.warn("[search] failed:", error);
      if (epoch !== searchEpoch) return;
      const failed: Card = {
        say: null,
        ...silent(searchFailureSilence(error)),
        citations: [],
        query,
        latencyMs: Math.round(performance.now() - t0),
        source: "local",
      };
      set({ searching: false, refining: false, ...applyCard(failed, get().openDocument) });
      persist({ card: failed, armed: get().armed, listening: get().listening, searching: false });
      if (sessionLive) {
        void import("@/lib/meetings/live-sync").then((sync) =>
          sync.recordLiveCard({ query, say: null, reason: failed.reason, citations: [] }),
        );
      }
      noteSearch({
        query,
        chunks: state.chunks,
        excludePatterns: state.pack.excludePatterns,
        filesLoaded: state.pack.files.length,
        ranked: [],
        sent: [],
        stage: "silence",
        reason: failed.reason,
        silence: failed.silence,
        totalMs: failed.latencyMs,
      });
    };

    // A follow-up is looked up in the files the thread already cited before
    // the whole index is searched. The offline composer reads those files; when
    // it finds a cited line that is not the one just spoken, that is the answer
    // and no full search or model call is made. Otherwise the full search runs
    // as it always has. The question itself is not rewritten either way.
    const followUp = isThreadFollowUp(canonical, state.memory, { resolved });
    // Live questions still skip the explain-code classifier (that path is for
    // typed "what does this function do?" outside a meeting). They do use the
    // assist path below: a grounded explanation from retrieved passages.
    const live = Boolean(opts?.live) || state.armed || state.playing || (explicit === undefined && !typed);
    // What a question asked on purpose, outside a meeting, is after. One that
    // asks what a piece of code does is answered by a model explaining the
    // whole function, read from the file, on a Card badged as an explanation.
    const intent = live ? undefined : explainIntentOf(query, state.chunks, state.pack.excludePatterns);
    // Tier 2 general reasoning: controlled by user settings.
    // - For typed questions (not live): uses allowTypedReasoning (default ON)
    // - For live meetings: uses allowLiveReasoning (default OFF, no UI yet)
    // The card carries the Reasoned badge either way.
    const allowReasoning = live ? state.allowLiveReasoning : state.allowTypedReasoning;
    // Grounded explanations in Live (and typed Ask): prefer a
    // model answer from the retrieved passages over a single cited line.
    const assist = !modelQuotaSpent;
    // Such a question names its code, so the function is found by name in the
    // whole space. It is not first looked up in the files the thread cited,
    // where the composer would answer it with a line from nearby. With no
    // model answers left today there is nothing to explain it, and the
    // thread's files are tried as for any follow-up.
    const explains = intent?.kind === "explain-code" && !modelQuotaSpent;
    const threadHistory = state.answerHistory.map((item) => item.query).filter(Boolean);
    const threadTurns = memoryForPrompt(state.memory);
    const selectedModel = getModelById(get().selectedModelId) ?? getDefaultModel();
    let threadExpanded = false;
    // Hybrid when the vectors for these chunks are in memory. Until then the
    // question is ranked on words and structure alone, with no vector read
    // and no model call, and its Card says so. Decided per question, so the
    // first one asked after the vectors finish is hybrid.
    const mode = searchModeFor(warmedChunks === state.chunks ? state.warm : null);
    // Recent-commit recency for this space's files, when its folders had history.
    const recency = state.recency && state.recency.spaceId === state.activeSpaceId ? state.recency.byPath : undefined;
    // Filter out activity log chunks when "Use my notes in search" is OFF
    const codeChunks = state.includeNotesInSearch ? state.chunks : filterOutActivityLogChunks(state.chunks);
    // One hybrid retrieve over code, docs, and past-meeting chunks.
    const searchChunks = chunksForQuestion(codeChunks, state.activeSpaceId);
    ensureMeetingIndex(state.activeSpaceId);
    const retrieveT0 = performance.now();
    let hits: Awaited<ReturnType<typeof runSpaceScopedRetrieval>> = [];
    let hydrated: Awaited<ReturnType<typeof hydratePdfDocumentsForHits>> | null = null;
    let routed: Awaited<ReturnType<typeof routeSearchAnswer>> | null = null;
    let retrieveMs = 0;

    try {
      const expanded = explains ? null : await expandThread({
        canonical,
        turns: state.memory,
        chunks: searchChunks,
        resolved,
        retrieve: (threadQuery, scoped) =>
          runSpaceScopedRetrieval({
            query: threadQuery,
            chunks: scoped,
            pack: state.pack,
            spaceState: state,
            workspaceId,
            vectorStore: getVectorStore(),
            semantic: mode.semantic,
            limit: 6,
            recency,
          }),
        answer: async (threadHits) => {
          const threadMs = Math.round(performance.now() - retrieveT0);
          const context = await hydratePdfDocumentsForHits(
            getContextRepository(),
            state.sources,
            threadHits,
            material,
          );
          const answered = await routeSearchAnswer(query, threadHits, t0, {
            pack: state.pack,
            material,
            cardContext: context.context,
            retrieveMs: threadMs,
            indexedChunks: searchChunks.length,
            localOnly: "thread",
            vocab: state.vocab,
          });
          return { ...answered, hydrated: context, threadMs };
        },
      });
      if (epoch !== searchEpoch) return;
      if (expanded) {
        const { hydrated: context, threadMs, ...answered } = expanded.answered;
        hits = expanded.hits;
        hydrated = context;
        routed = answered;
        retrieveMs = threadMs;
        threadExpanded = true;
      }
    } catch (error) {
      searchFailed(error);
      return;
    }

    if (!hydrated) {
      try {
        hits = await runSpaceScopedRetrieval({
          query: canonical,
          previousQuestion,
          chunks: searchChunks,
          pack: state.pack,
          spaceState: state,
          workspaceId,
          vectorStore: getVectorStore(),
          semantic: mode.semantic,
          limit: 6,
          recency,
        });
      } catch (error) {
        searchFailed(error);
        return;
      }
      retrieveMs = Math.round(performance.now() - retrieveT0);
      if (epoch !== searchEpoch) return;

      try {
        hydrated = await hydratePdfDocumentsForHits(
          getContextRepository(),
          state.sources,
          hits,
          material,
        );
      } catch (error) {
        searchFailed(error);
        return;
      }
    }
    const { context: cardContext, documentHydrateMs } = hydrated;
    if (epoch !== searchEpoch) return;

    const finish = (card: Card, remaining = get().extractRemaining) => {
      set((s) => {
        const telemetry = telemetryFromCard(card);
        const answerHistory = appendAnswerHistory(s.answerHistory, card, {
          workspaceId,
          contextId: get().activeContextId ?? state.pack.id,
          spaceId: get().activeSpaceId ?? spaceId,
          sourceIds: telemetry.sourceIds,
          evidenceCount: telemetry.evidenceCount,
        });
        const currentMeeting =
          s.currentMeeting && s.currentMeeting.endedAt == null
            ? { ...s.currentMeeting, answerHistory }
            : s.currentMeeting;
        return {
          searching: false,
          refining: false,
          extractRemaining: remaining,
          ...applyCard(card, s.openDocument),
          openFile: firstCitedPath(card) ?? s.openFile,
          answerHistory,
          currentMeeting,
          thread: nextThread(s.thread, { query, canonical, card, pack: s.pack, resolved }),
          memory: rememberTurn(s.memory, { query, canonical, card }),
          lastSearchRoute: threadExpanded ? "thread" : "full",
        };
      });
      persist({
        card,
        armed: get().armed,
        listening: get().listening,
        searching: false,
      });
      if (sessionLive) {
        void import("@/lib/meetings/live-sync").then((sync) =>
          sync.recordLiveCard({ query, say: card.say, reason: card.reason, citations: card.citations }),
        );
      }
    };

    if (!routed) {
      try {
        routed = await routeSearchAnswer(query, hits, t0, {
          pack: state.pack,
          material,
          cardContext,
          modelId: selectedModel.id,
          maxTokens: SYNTHESIZE_MAX_TOKENS,
          threadHistory,
          threadTurns,
          retrieveMs,
          indexedChunks: searchChunks.length,
          measureProgressive: isFlightRecorder(),
          localOnly: modelQuotaSpent ? "quota" : undefined,
          intent,
          allowReasoning,
          assist,
          vocab: state.vocab,
        });
      } catch (error) {
        searchFailed(error);
        return;
      }
    }
    if (epoch !== searchEpoch) return;
    // A follow-up that comes back with the line just spoken is withdrawn: the
    // room asked for more and nothing loaded takes it further.
    if (followUp) routed = { ...routed, card: withdrawRepeat(routed.card, state.memory) };
    if (routed.modelSkipped === "quota" && !routed.card.say) {
      routed = {
        ...routed,
        card: {
          ...routed.card,
          reason:
            "You've reached your daily limit. Upgrade to Pro for unlimited cited answers and Claim Audit.",
        },
      };
      set({ extractRemaining: 0, upgradeFeature: "extract-limit" });
    }
    if (routed.consumeQuota && get().subscription === "free") consumeExtractQuestion();
    const remaining = extractRemaining();
    const flightTelemetry = telemetryFromCard(routed.card);
    const sourceCount = new Set(flightTelemetry.sourceIds).size || state.sources.length;
    const supported = Boolean(routed.card.say);
    const latency = {
      ...routed.latency,
      transcriptFinalizeMs,
      canonicalizeMs,
      materialPrepMs,
      scopePrepMs,
      documentHydrateMs,
      retrieveMs,
    };
    const traceId = isFlightRecorder() || isBetaTelemetryEnabled() ? newTraceId() : null;
    const uiApplyT0 = performance.now();
    finish(
      markLexicalOnly(
        {
          ...routed.card,
          answerId: traceId ?? undefined,
          flightTier: routed.tier,
          flightLatencyMs: latency.totalMs,
        },
        mode,
      ),
      remaining,
    );
    const uiApplyMs = Math.round(performance.now() - uiApplyT0);
    if (traceId && isBetaTelemetryEnabled()) {
      recordBetaAnswer({
        traceId,
        workspaceId,
        spaceId,
        sourceIds: flightTelemetry.sourceIds,
        tier: routed.tier,
        supported,
        latencyMs: latency.totalMs,
        evidenceCount: flightTelemetry.evidenceCount,
        sourceCount,
      });
      if (supported) {
        recordBetaEventOnce("SUPPORTED_ANSWER", { workspaceId, spaceId });
        recordBetaEvent("SUPPORTED_ANSWER", { workspaceId, spaceId });
      } else {
        recordBetaEvent("SILENT_ANSWER", { workspaceId, spaceId });
      }
    }
    recordAnswerFlight({
      traceId: traceId ?? undefined,
      query,
      contextId: get().activeContextId ?? state.pack.id,
      spaceId: get().activeSpaceId ?? spaceId,
      sourceIds: flightTelemetry.sourceIds,
      sourceCount,
      evidenceCount: flightTelemetry.evidenceCount,
      hitCount: hits.length,
      questionShape,
      supported,
      fallbackReason: supported ? null : (routed.card.reason ?? null),
      workspaceId,
      modelId: selectedModel.id,
      provider: selectedModel.provider,
      modelName: routed.card.modelName ?? selectedModel.name,
      progressive: routed.progressive,
      llmBypassed: routed.llmBypassed,
      transcriptSummary: summarizeTranscript(get().utterances),
      gate: gate
        ? { verdict: gate.verdict, question: gate.question, triggered: gate.triggered }
        : null,
      retrieval: formatFlightRetrievalSummary(state.chunks, hits, state.pack.excludePatterns),
      tier: routed.tier,
      latency: { ...latency, uiApplyMs },
      say: routed.card.say,
      reason: routed.card.reason ?? null,
      citations: routed.card.citations,
      quotaRemaining: remaining,
    });
    if (get().searchDetailsOn) {
      // The panel lists the top three, which are among the six hits the answer
      // stages were sent. No second retrieval is run for it.
      set({
        searchDetails: buildSearchDetails({
          query,
          retrievalQuery: threadExpanded
            ? followUpQuery(canonical)
            : spaceRetrievalQuery(canonical, previousQuestion, state.chunks),
          chunks: state.chunks,
          excludePatterns: state.pack.excludePatterns,
          filesLoaded: state.pack.files.length,
          ranked: hits,
          sent: hits,
          stage: stageOfTier(routed.tier),
          reason: routed.card.reason,
          silence: routed.card.silence,
          totalMs: latency.totalMs,
          intent,
          explain: routed.explain,
          live,
        }),
      });
    }
    if (isSearchDebug()) {
      // The card is already on screen. The answer stages were sent the top 6;
      // the log lists the top 10, so retrieval is run once more for the log
      // only. It does not change the card, the quota, or the timings above.
      void runSpaceScopedRetrieval({
        query: canonical,
        previousQuestion,
        chunks: searchChunks,
        pack: state.pack,
        spaceState: state,
        workspaceId,
        vectorStore: getVectorStore(),
        semantic: mode.semantic,
        limit: SEARCH_DEBUG_TOP,
        recency,
      })
        .then((ranked) => {
          reportSearchDebug({
            query,
            retrievalQuery: threadExpanded
              ? followUpQuery(canonical)
              : spaceRetrievalQuery(canonical, previousQuestion, state.chunks),
            chunks: state.chunks,
            excludePatterns: state.pack.excludePatterns,
            filesLoaded: state.pack.files.length,
            ranked,
            sent: hits,
            stage: stageOfTier(routed.tier),
            reason: routed.card.reason,
            silence: routed.card.silence,
            totalMs: latency.totalMs,
            intent,
            explain: routed.explain,
            live,
          });
        })
        .catch((error) => console.warn("[search] debug log failed:", error));
    }
  },
}));

/** Apply localStorage prefs after hydration so SSR and the first client paint match. */
export function hydrateClientPrefs() {
  useMeetHint.setState({
    subscription: readSubscription(),
    selectedModelId: readSelectedModelId(),
    extractRemaining: extractRemaining(),
    searchDetailsOn: readSearchDetailsOn(),
    allowTypedReasoning: readAllowTypedReasoning(),
    allowLiveReasoning: readAllowLiveReasoning(),
  });
}

const SEARCH_DETAILS_KEY = "meethint.searchDetails";
const TYPED_REASONING_KEY = "meethint.allowTypedReasoning";
const LIVE_REASONING_KEY = "meethint.allowLiveReasoning";

/** The panel stays as it was left, so a reload mid-meeting does not close it. */
function readSearchDetailsOn(): boolean {
  try {
    return typeof localStorage !== "undefined" && localStorage.getItem(SEARCH_DETAILS_KEY) === "on";
  } catch {
    return false;
  }
}

function writeSearchDetailsOn(value: boolean): void {
  try {
    if (typeof localStorage === "undefined") return;
    if (value) localStorage.setItem(SEARCH_DETAILS_KEY, "on");
    else localStorage.removeItem(SEARCH_DETAILS_KEY);
  } catch {
    /* private mode or storage disabled: the toggle still works for this tab */
  }
}

/** Reasoning toggles persist so the user's preference survives reload. */
function readAllowTypedReasoning(): boolean {
  try {
    if (typeof localStorage === "undefined") return true; // default ON
    const stored = localStorage.getItem(TYPED_REASONING_KEY);
    return stored === null ? true : stored === "on"; // default ON if not set
  } catch {
    return true;
  }
}

function writeAllowTypedReasoning(value: boolean): void {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(TYPED_REASONING_KEY, value ? "on" : "off");
  } catch {
    /* private mode or storage disabled: the toggle still works for this tab */
  }
}

function readAllowLiveReasoning(): boolean {
  try {
    if (typeof localStorage === "undefined") return false; // default OFF
    return localStorage.getItem(LIVE_REASONING_KEY) === "on";
  } catch {
    return false;
  }
}

function writeAllowLiveReasoning(value: boolean): void {
  try {
    if (typeof localStorage === "undefined") return;
    if (value) localStorage.setItem(LIVE_REASONING_KEY, "on");
    else localStorage.removeItem(LIVE_REASONING_KEY);
  } catch {
    /* private mode or storage disabled: the toggle still works for this tab */
  }
}

subscribeMeetingCorpus((spaceId) => {
  const state = useMeetHint.getState();
  if (state.activeSpaceId !== spaceId) return;
  const chunks = chunksForQuestion(
    state.chunks.filter((chunk) => !isPastMeetingPath(chunk.path)),
    spaceId,
  );
  useMeetHint.setState({ chunks, vocab: packVocabulary(chunks) });
});

if (typeof window !== "undefined") {
  // Whatever puts chunks in the store (a space opening, a folder load, a
  // re-index, an exclusion) starts the warm-up for them here, so no path can
  // forget to. The first report is written before this returns: a reader never
  // sees new chunks beside the old chunks' report.
  useMeetHint.subscribe((state, previous) => {
    if (state.chunks !== previous.chunks) startSearchWarm(state.chunks);
  });
  startSearchWarm(useMeetHint.getState().chunks);
  window.useMeetHint = useMeetHint as unknown as Window["useMeetHint"];
  window.__meethintSwitchAccount = async (accountId) => {
    const { switchAccount } = await import("@/lib/auth/account-session");
    await switchAccount(accountId);
  };
}

