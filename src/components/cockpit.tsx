"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { Link } from "@tanstack/react-router";
import {
  Calendar,
  Check,
  ChevronDown,
  ClipboardList,
  ClipboardPaste,
  Copy,
  Download,
  ExternalLink,
  Eye,
  FileCode2,
  FileText,
  FolderGit2,
  FolderOpen,
  Home,
  KeyRound,
  MoreHorizontal,
  Plus,
  Minimize2,
  Play,
  Search,
  Square,
  Trash2,
} from "lucide-react";
import { HelpedFeedback, answerKindFromCard } from "@/components/helped-feedback";
import { ActivityLogDialog } from "@/components/activity-log-dialog";
import { useActivityLogSync } from "@/lib/activity-log/use-activity-log-sync";
import { StandupButton } from "@/components/standup-button";
import { CockpitStandupDialog } from "@/components/cockpit-standup-dialog";
import { SearchDetailsPanel, SearchDetailsToggle } from "@/components/search-details";
import { SilenceReason } from "@/components/silence-reason";
import { ApiKeySettings } from "@/components/api-key-settings";
import { AnswerSay } from "@/components/answer-say";
import { AnswerHistory } from "@/components/answer-history";
import { SessionReceiptPanel } from "@/components/session-receipt-panel";
import { AnswerModeBadge } from "@/components/answer-mode-control";
import { ClaimMonitor } from "@/components/claim-monitor";
import { ModelPicker } from "@/components/ModelPicker";
import { UpgradeModal } from "@/components/UpgradeModal";
import {
  combineAddOutcomes,
  describeAddStep,
  marksFromSources,
  type AddOutcome,
} from "@/components/add-material-outcome";
import { FolderPickerFields } from "@/components/review-pack-dialog";
import { useFolderPicker } from "@/components/use-folder-picker";
import { MeetHintMark } from "@/components/meethint-mark";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";
import { highlightLine } from "@/lib/highlight";
import { stopHear, toggleHear } from "@/lib/listen/call-share";
import { isFramed, openLiveWindow, useLiveListen } from "@/lib/listen/speech";
import { OverlayPrefsControl, useOverlayPrefs } from "@/components/overlay-prefs-control";
import { sessionWireOrigin, watchSessionWire } from "@/lib/store/session-wire";
import { PdfPane } from "@/components/pdf-pane";
import { AuthChrome } from "@/components/auth-chrome";
import { ThemeToggle } from "@/components/theme-toggle";
import { SourcesExclusionAlert } from "@/components/sources-exclusion-alert";
import { pathExcluded } from "@/lib/context/exclusions";
import { isPdfSource } from "@/lib/context/types";
import {
  ASSISTED_NOTE,
  EXPLAINED_NOTE,
  REASONED_NOTE,
  cardUsedEvidence,
  isAssistedAnswer,
  isExplainedAnswer,
  isGeneratedAnswer,
  isReasonedAnswer,
  receiptKicker,
} from "@/lib/search/answer-mode";
import { VerifiedCitations } from "@/components/verified-citations";
import { ConsideredSources } from "@/components/considered-sources";
import { stillLoaded } from "@/lib/search/considered";
import { citedLineRange, isDocumentCitation, isFileCitation } from "@/lib/search/cite";
import { hashText } from "@/lib/search/evidence";
import type { Citation, ConsideredFile, ConsideredSource } from "@/lib/repo/types";
import { questionChips } from "@/lib/search/local-card";
import { cleanCaption } from "@/lib/search/question";
import { modelFallbackNote } from "@/lib/search/silence";
import { EvidenceCard } from "@/components/evidence-view";
import { WhyAnswer } from "@/components/why-answer";
import { useAccountVaultReady } from "@/lib/auth/account-session";
import { BetaSearchScopeNote } from "@/components/beta-onboarding";
import { ProductStateAlert } from "@/components/product-state-alert";
import { isFlightRecorder } from "@/lib/debug";
import { downloadBetaDiagnostics } from "@/lib/instrumentation/beta-diagnostics";
import { recordBetaEventOnce, noteBetaSessionStart } from "@/lib/instrumentation/beta-telemetry";
import { downloadFlightLog } from "@/lib/instrumentation/flight-recorder";
import { productStateForSilence } from "@/lib/product-states";
import { telemetryFromCard } from "@/lib/search/answer-history";
import { currentWorkspaceId, defaultWorkspaceId } from "@/lib/auth/workspace";
import { useMeetHint } from "@/lib/store";
import { isWeakPack, type FolderLoadOptions } from "@/lib/repo/folder";
import { IndexChip } from "@/components/index-chip";
import { ListenButton } from "@/components/listen-button";
import { LexicalOnlyNote } from "@/components/lexical-only-note";
import { CARD_EMPTY_LINE, LOOP_LINE, QUESTION_PLACEHOLDER, SECOND_SCREEN_LINE } from "@/lib/product-loop";
import { CodeHeavyHint } from "@/components/code-heavy-hint";
import { IndexSummaryNote, SkippedGroups } from "@/components/index-summary-note";
import { useIndexSkipped } from "@/components/use-index-skipped";
import { SourceFileList } from "@/components/source-file-list";
import { useIndexedFileCount } from "@/components/use-indexed-file-count";
import { useFileWatcher } from "@/lib/watcher/use-file-watcher";

type MobilePane = "repo" | "room" | "card";

type SessionPhase =
  | "idle"
  | "listening"
  | "question"
  | "retrieving"
  | "answer"
  | "reasoned"
  | "insufficient"
  | "paused"
  | "error";

const PHASE_LABEL: Record<SessionPhase, string> = {
  idle: "Idle",
  listening: "Listening",
  question: "Question detected",
  retrieving: "Retrieving",
  answer: "Source-backed answer",
  reasoned: "General reasoning",
  insufficient: "Insufficient evidence",
  paused: "Paused",
  error: "Error",
};

export function Cockpit({ spaceId }: { spaceId?: string } = {}) {
  const armed = useMeetHint((s) => s.armed);
  const playing = useMeetHint((s) => s.playing);
  const overlay = useMeetHint((s) => s.overlay);
  const [overlayPrefs, setOverlayPrefs] = useOverlayPrefs();
  const sharingCall = useMeetHint((s) => s.sharingCall);
  const disarm = useMeetHint((s) => s.disarm);
  const card = useMeetHint((s) => s.card);
  const listenError = useMeetHint((s) => s.listenError);
  const folderError = useMeetHint((s) => s.folderError);
  const packNotice = useMeetHint((s) => s.packNotice);
  const dismissPackNotice = useMeetHint((s) => s.dismissPackNotice);
  const currentMeeting = useMeetHint((s) => s.currentMeeting);
  const pack = useMeetHint((s) => s.pack);
  const playMeeting = useMeetHint((s) => s.playMeeting);
  const stopMeeting = useMeetHint((s) => s.stopMeeting);
  const search = useMeetHint((s) => s.search);
  const setOverlay = useMeetHint((s) => s.setOverlay);
  const autoAnswer = useMeetHint((s) => s.autoAnswer);
  const setAutoAnswer = useMeetHint((s) => s.setAutoAnswer);
  const allowTypedReasoning = useMeetHint((s) => s.allowTypedReasoning);
  const setAllowTypedReasoning = useMeetHint((s) => s.setAllowTypedReasoning);
  const activeSpaceId = useMeetHint((s) => s.activeSpaceId);
  const authorizedSourceIds = useMeetHint((s) => s.authorizedSourceIds);
  const contextStatus = useMeetHint((s) => s.contextStatus);
  const contextError = useMeetHint((s) => s.contextError);
  const contextUpdating = useMeetHint((s) => s.contextUpdating);
  const ingestProgress = useMeetHint((s) => s.ingestProgress);
  const setOpenFile = useMeetHint((s) => s.setOpenFile);
  const openDocumentCitation = useMeetHint((s) => s.openDocumentCitation);
  const openPdfSource = useMeetHint((s) => s.openPdfSource);
  const subscription = useMeetHint((s) => s.subscription);
  const selectedModelId = useMeetHint((s) => s.selectedModelId);
  const setSelectedModelId = useMeetHint((s) => s.setSelectedModelId);
  const clearUpgrade = useMeetHint((s) => s.clearUpgrade);
  const upgradeFeature = useMeetHint((s) => s.upgradeFeature);
  const auditOpen = useMeetHint((s) => s.auditOpen);
  const openAudit = useMeetHint((s) => s.openAudit);
  const answerHistory = useMeetHint((s) => s.answerHistory);
  const { ready: vaultReady } = useAccountVaultReady();
  useActivityLogSync();
  const folderPicker = useFolderPicker();
  const fileWatcher = useFileWatcher();
  const filesRef = useRef<HTMLInputElement>(null);
  const pdfRef = useRef<HTMLInputElement>(null);
  const lastQuery = useRef<string | null>(null);
  const [citeReveal, setCiteReveal] = useState(0);
  // The considered file the user asked to see. Set only by a click, so a new
  // answer never scrolls or marks a file the user is reading on its own.
  const [looked, setLooked] = useState<ConsideredFile | null>(null);
  const [keysOpen, setKeysOpen] = useState(false);
  const [receiptOpen, setReceiptOpen] = useState(false);
  const [activityLogOpen, setActivityLogOpen] = useState(false);
  const handleActivityLogEntriesChange = useCallback(
    (entries: import("@/lib/activity-log/types").ActivityLogEntry[]) => {
      useMeetHint.getState().updateActivityLogFiles(entries);
    },
    [],
  );
  const searching = useMeetHint((s) => s.searching);
  const heardQuestion = useMeetHint((s) => s.heardQuestion);
  const [mobilePane, setMobilePane] = useState<MobilePane>("card");
  const [toolsOpen, setToolsOpen] = useState(false);
  const [leftPane, setLeftPane] = useState(22);
  const [rightPane, setRightPane] = useState(28);
  const [hideKnowledge, setHideKnowledge] = useState(false);
  const [hideEvidence, setHideEvidence] = useState(false);
  const gridRef = useRef<HTMLDivElement>(null);
  const toolsRef = useRef<HTMLDivElement>(null);
  const [adding, setAdding] = useState(false);
  // Until boot finishes, the store may still hold the demo pack or the last
  // space, so an add would land in the wrong place.
  const [booted, setBooted] = useState(false);
  const [addNotice, setAddNotice] = useState<AddOutcome | null>(null);
  /** Which menu opened the folder picker: Add material adds to this space, Open new folder makes one. */
  const folderIntent = useRef<"add" | "new">("add");
  const live = (armed && !playing && !listenError) || sharingCall;
  // Deliberately does NOT read `s.liveDraft`. That value is rewritten on every
  // interim caption (`speech.ts:103`) and oscillates between "" and partial text
  // at segment boundaries (`call-share.ts:152,574,629`), so deriving the cue
  // from it made this boolean flicker and re-rendered the whole 1,800-line
  // cockpit, file viewer included, on every caption while listening. The live
  // caption itself is rendered by RoomPanel, which subscribes on its own.
  // `utterances` is append-only, so this only flips once per finished utterance.
  const cueSearch = useMeetHint(
    (s) => s.armed && s.utterances.some((u) => u.role === "them") && !s.card?.say,
  );
  const demo = pack.id === "northstar-payments";
  const onDemoPack = demo;
  const backed = Boolean(card?.say && cardUsedEvidence(card));
  const phase: SessionPhase =
    listenError || contextStatus === "error"
      ? "error"
      : playing
        ? "paused"
        : searching
          ? "retrieving"
          : backed
            ? "answer"
            : card?.say
              ? "reasoned"
              : card?.silence || (card && !card.say && card.reason)
                ? "insufficient"
                : cueSearch || heardQuestion
                  ? "question"
                  : live
                    ? "listening"
                    : "idle";
  const phaseLabel = PHASE_LABEL[phase];
  const statusLabel = phaseLabel;

  useEffect(() => {
    if (!toolsOpen) return;
    const onPointer = (event: PointerEvent) => {
      if (!toolsRef.current?.contains(event.target as Node)) setToolsOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setToolsOpen(false);
    };
    window.addEventListener("pointerdown", onPointer);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onPointer);
      window.removeEventListener("keydown", onKey);
    };
  }, [toolsOpen]);

  function dragPane(side: "left" | "right", dx: number) {
    const width = gridRef.current?.clientWidth || 1;
    const delta = (dx / width) * 100;
    if (side === "left") {
      setHideKnowledge(false);
      setLeftPane((value) => Math.min(40, Math.max(16, value + delta)));
    } else {
      setHideEvidence(false);
      setRightPane((value) => Math.min(46, Math.max(18, value - delta)));
    }
  }
  const searchReady = contextStatus === "ready";
  const ingestNote =
    ingestProgress && ingestProgress.phase !== "ready"
      ? ingestProgress.total > 1
        ? `Adding ${ingestProgress.current} of ${ingestProgress.total}…`
        : ingestProgress.phase === "indexing"
          ? "Indexing…"
          : "Reading PDF…"
      : contextUpdating
        ? "Updating…"
        : null;
  // While an add-material notice is up it already carries folderError, in a
  // banner that is visible at every width; the header note only shows at xl.
  const statusNote =
    contextError ?? ingestNote ?? (folderError && !listenError && !addNotice && !adding ? folderError : null);

  useEffect(() => {
    if (addNotice?.tone !== "ok") return;
    const timer = window.setTimeout(() => setAddNotice(null), 6000);
    return () => window.clearTimeout(timer);
  }, [addNotice]);

  /**
   * One add, judged by what changed in the active space's sources, not by
   * `contextStatus`: after a failed add the store leaves the space "ready"
   * with its material and reports the failure only in `folderError`.
   */
  async function runAddStep(kind: "files" | "pdfs", action: () => Promise<unknown>): Promise<AddOutcome> {
    const before = useMeetHint.getState();
    let threw = false;
    try {
      await action();
    } catch {
      threw = true;
    }
    const after = useMeetHint.getState();
    return describeAddStep({
      kind,
      before: marksFromSources(before.sources),
      after: marksFromSources(after.sources),
      folderError: after.folderError,
      contextError: after.contextError !== before.contextError ? after.contextError : null,
      threw,
    });
  }

  async function addMaterial(
    files: File[],
    pdfs: File[],
    options: { intent: "add" | "new"; folder?: FolderLoadOptions },
  ) {
    if (adding || !booted || (files.length === 0 && pdfs.length === 0)) return;
    setAdding(true);
    setAddNotice(null);
    const outcomes: AddOutcome[] = [];
    try {
      const state = useMeetHint.getState();
      // The demo pack is not a stored space; adding to it starts a real one.
      const target = state.pack.id === "northstar-payments" ? null : state.activeContextId;
      const newSpace = options.intent === "new" || !target;
      let filesOk = false;
      if (files.length > 0) {
        const outcome = await runAddStep("files", async () => {
          const result = newSpace
            ? await state.loadFolder(files, options.folder)
            : await state.attachFolderToContext(target!, files, options.folder);
          filesOk = result.ok;
        });
        outcomes.push(outcome);
      }
      if (pdfs.length > 0) {
        // After a new folder loaded, its space is active, so the folder's PDFs
        // join it. If the folder's files failed, the old space is still active;
        // the PDFs then start their own space rather than land in that one.
        const pdfNewSpace = newSpace && !filesOk;
        useMeetHint.setState({ folderError: null });
        outcomes.push(await runAddStep("pdfs", () => useMeetHint.getState().addPdfFiles(pdfs, { newSpace: pdfNewSpace })));
      }
      setAddNotice(combineAddOutcomes(outcomes));
    } finally {
      setAdding(false);
    }
  }

  useLiveListen();

  // A live window follows the cockpit beside it: a card answered there shows
  // here as soon as it is on the wire, and the last one is back after a
  // reload. Its own searches still work; it only skips what it wrote itself.
  useEffect(() => {
    if (!booted) return;
    if (new URLSearchParams(window.location.search).get("overlay") !== "1") return;
    const mine = sessionWireOrigin();
    return watchSessionWire((wire) => {
      if (!wire || wire.origin === mine) return;
      const state = useMeetHint.getState();
      // A card from another space cites files this window does not have open.
      if ((wire.spaceId ?? null) !== (state.activeSpaceId ?? null)) return;
      state.mirrorCard(wire.card);
    });
  }, [booted]);

  useEffect(() => {
    useMeetHint.getState().setListenError(null);
    if (typeof window !== "undefined" && window.__MEETHINT_E2E__) return;
    void import("@/lib/listen/local-asr").then((m) => m.warmupAsr());
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("overlay") === "1") setOverlay(true);
    if (!vaultReady) return;
    setBooted(false);
    void useMeetHint.getState().boot(spaceId).finally(() => setBooted(true)).then(() => {
      if (params.get("viewerqa") === "1") {
        void import("@/lib/document/viewer/qa-boot").then((mod) => mod.bootCockpitViewerQa());
      }
      noteBetaSessionStart();
      if (spaceId) recordBetaEventOnce("FIRST_LIVE_SESSION", { spaceId, workspaceId: currentWorkspaceId() ?? defaultWorkspaceId() });
    });
  }, [spaceId, setOverlay, vaultReady]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const typing =
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable);
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        void search();
        return;
      }
      if (e.key === "Escape" && overlay) {
        e.preventDefault();
        setOverlay(false);
        return;
      }
      if (typing) return;
      if (e.key === "s" || e.key === "S" || e.key === "/") {
        e.preventDefault();
        void search();
      }
      if (e.key === "l" || e.key === "L") {
        e.preventDefault();
        toggleHear();
      }
      if (e.key === "o" || e.key === "O") {
        e.preventDefault();
        setOverlay(!overlay);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [search, overlay, setOverlay]);

  useEffect(() => {
    const key = card?.say ? `${card.query ?? ""}|${card.say}` : card?.query;
    if (!key || key === lastQuery.current) return;
    lastQuery.current = key;
    setMobilePane("card");
  }, [card?.query, card?.say]);

  useEffect(() => {
    if (playing) setMobilePane("room");
  }, [playing]);

  useEffect(() => {
    if (overlay && mobilePane === "repo") setMobilePane("room");
  }, [overlay, mobilePane]);

  /**
   * Open a file the answer considered and did not cite. It opens the loaded
   * file at the ranked range; the pane marks that range as looked-at, never as
   * cited evidence.
   */
  function openConsidered(source: ConsideredSource) {
    if (source.kind === "file") {
      setLooked(source);
      setOpenFile(source.path);
      setCiteReveal((n) => n + 1);
      setMobilePane("repo");
      if (overlay) setOverlay(false);
      return;
    }
    // Overlay hides RepoPane. Do not open a PDF the user cannot see.
    if (overlay) return;
    openPdfSource(source.sourceId, source.page);
    setMobilePane("repo");
  }

  const citedKey = card?.citations.map((item) => ("path" in item ? `${item.kind}:${item.path}` : item.kind)).join("|") ?? "";
  const syncedCitations = useRef("");
  useEffect(() => {
    if (!citedKey || syncedCitations.current === citedKey) return;
    const first = card?.citations.find(isFileCitation);
    syncedCitations.current = citedKey;
    if (!first) return;
    setOpenFile(first.path);
    setCiteReveal((n) => n + 1);
  }, [citedKey, card, setOpenFile]);

  function openCited(cite: Citation) {
    if (isFileCitation(cite)) {
      setOpenFile(cite.path);
      setCiteReveal((n) => n + 1);
      setMobilePane("room");
      if (overlay) setOverlay(false);
      return;
    }
    if (isDocumentCitation(cite)) {
      // Overlay hides RepoPane. Do not open a PDF the user cannot see.
      if (overlay) return;
      openDocumentCitation(cite);
      setMobilePane("repo");
    }
  }

  return (
    <div
      className="cockpit-shell text-fg"
      data-testid="cockpit"
      data-phase={phase}
      data-context-status={contextStatus}
      data-space-id={activeSpaceId ?? undefined}
      data-source-count={authorizedSourceIds.length || undefined}
      data-context-updating={contextUpdating ? "true" : undefined}
      data-booted={booted ? "true" : undefined}
      style={
        {
          "--live-left": hideKnowledge || overlay ? "0px" : `${leftPane}%`,
          "--live-right": hideEvidence ? "0px" : `${rightPane}%`,
        } as CSSProperties
      }
    >
      <header className="cockpit-glass-bar shrink-0">
        <div className="cockpit-header">
          <div className="cockpit-brand">
            <Link
              to="/home"
              data-testid="cockpit-home-link"
              title="Knowledge Spaces home"
              className="live-brand"
            >
              <MeetHintMark className="cockpit-mark" />
              <span className="brand-word">MeetHint</span>
            </Link>
            <SpaceSwitcher
              onOpenFolder={() => {
                folderIntent.current = "new";
                void folderPicker.offerFolder();
              }}
            />
            <span className="live-phase" data-phase={phase}>
              <StatusDot on={phase === "answer" || live} down={phase === "error"} label={phaseLabel} live={live || phase === "retrieving"} />
            </span>
            {statusNote ? (
              <span
                className="cockpit-note hidden min-w-0 truncate text-[13px] text-body xl:inline"
                data-ingest-progress={ingestNote ?? undefined}
              >
                {statusNote}
              </span>
            ) : null}
          </div>
          <div className="cockpit-cluster" role="group" aria-label="Session">
            <IndexChip />
            <ListenButton
              live={live}
              onStart={toggleHear}
              onStop={() => {
                stopHear();
                disarm();
              }}
            />
            <div ref={toolsRef} className="relative">
              <Button
                variant="quiet"
                size="sm"
                data-testid="session-settings"
                aria-label="Session settings"
                aria-haspopup="menu"
                aria-expanded={toolsOpen}
                onClick={() => setToolsOpen((value) => !value)}
              >
                <MoreHorizontal className="size-4" />
              </Button>
              {toolsOpen ? (
                <div className="context-menu live-tools" role="menu" aria-label="Session settings">
                  <button
                    type="button"
                    role="menuitemcheckbox"
                    aria-checked={autoAnswer}
                    className="context-option"
                    disabled={!searchReady}
                    onClick={() => setAutoAnswer(!autoAnswer)}
                  >
                    Auto answer
                  </button>
                  <button
                    type="button"
                    role="menuitemcheckbox"
                    className="context-option"
                    data-testid="allow-reasoning-toggle"
                    aria-checked={allowTypedReasoning}
                    disabled={!searchReady}
                    onClick={() => setAllowTypedReasoning(!allowTypedReasoning)}
                  >
                    General reasoning
                  </button>
                  {fileWatcher.hasHandle ? (
                    <button
                      type="button"
                      role="menuitemcheckbox"
                      className="context-option"
                      data-testid="watcher-toggle"
                      aria-checked={fileWatcher.enabled}
                      disabled={!searchReady}
                      onClick={fileWatcher.toggle}
                    >
                      Watch files
                    </button>
                  ) : null}
                  <button
                    type="button"
                    role="menuitem"
                    className="context-option"
                    data-testid="audit-meeting"
                    aria-pressed={auditOpen}
                    disabled={!searchReady}
                    onClick={() => {
                      setToolsOpen(false);
                      void openAudit();
                    }}
                  >
                    Audit
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className="context-option"
                    data-testid="session-receipt-open"
                    disabled={answerHistory.length === 0}
                    onClick={() => {
                      setToolsOpen(false);
                      setReceiptOpen(true);
                    }}
                  >
                    Receipt
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className="context-option"
                    data-testid="export-beta-diagnostics"
                    disabled={!searchReady}
                    onClick={() => downloadBetaDiagnostics()}
                  >
                    Diagnostics
                  </button>
                  {isFlightRecorder() ? (
                    <button
                      type="button"
                      role="menuitem"
                      className="context-option"
                      data-testid="export-flight-log"
                      disabled={!searchReady}
                      onClick={() => downloadFlightLog()}
                    >
                      Export log
                    </button>
                  ) : null}
                  <ModelPicker subscription={subscription} value={selectedModelId} onChange={setSelectedModelId} />
                  <button type="button" role="menuitem" className="context-option" onClick={() => { setToolsOpen(false); setKeysOpen(true); }}>
                    API key
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className="context-option"
                    data-testid="activity-log-open"
                    onClick={() => { setToolsOpen(false); setActivityLogOpen(true); }}
                  >
                    Activity log
                  </button>
                  <a
                    href="/app?overlay=1"
                    target="_blank"
                    rel="noreferrer"
                    role="menuitem"
                    className="context-option"
                    data-testid="live-window-link"
                    onClick={(event) => {
                      setToolsOpen(false);
                      openLiveWindowFromLink(event);
                    }}
                  >
                    Live window
                  </a>
                  <button
                    type="button"
                    role="menuitem"
                    className="context-option"
                    onClick={() => { setToolsOpen(false); setOverlay(!overlay); }}
                  >
                    {overlay ? "Full workspace" : "Focus mode"}
                  </button>
                  <Link to="/home" role="menuitem" className="context-option" data-testid="cockpit-nav-home" onClick={() => setToolsOpen(false)}>
                    Knowledge Spaces
                  </Link>
                  {demo ? (
                    <button type="button" role="menuitem" className="context-option" onClick={() => { setToolsOpen(false); playing ? stopMeeting() : playMeeting(); }}>
                      {playing ? "Stop review" : "Play review"}
                    </button>
                  ) : null}
                  <StandupButton className="context-option" />
                  <div className="flex items-center justify-between gap-2 px-3 py-2">
                    <span className="text-xs text-muted">Appearance</span>
                    <ThemeToggle className="size-11 rounded-sm" />
                  </div>
                  <AuthChrome />
                </div>
              ) : null}
            </div>
          </div>
          <FolderPickerFields
            picker={folderPicker}
            onIndex={(files: File[], options: FolderLoadOptions, pdfs?: File[]) => {
              void addMaterial(files, pdfs ?? [], { intent: folderIntent.current, folder: options });
            }}
          />
          <input
            ref={filesRef}
            type="file"
            multiple
            accept=".md,.mdx,.txt,.ts,.tsx,.js,.jsx,.py,.go,.rs,.java,.kt,.json,.css,.yml,.yaml,.docx,.xlsx,.csv,.ppt,.pptx"
            className="sr-only"
            aria-hidden="true"
            tabIndex={-1}
            data-files-input="true"
            suppressHydrationWarning
            onChange={(e) => {
              const files = e.target.files;
              if (!files || files.length === 0) return;
              const list = [...files];
              e.target.value = "";
              void addMaterial(list, [], { intent: "add" });
            }}
          />
          <input
            ref={pdfRef}
            type="file"
            multiple
            accept=".pdf,application/pdf"
            className="sr-only"
            aria-hidden="true"
            tabIndex={-1}
            data-pdf-input="true"
            suppressHydrationWarning
            onChange={(e) => {
              const files = e.target.files;
              if (!files || files.length === 0) return;
              const list = [...files];
              e.target.value = "";
              void addMaterial([], list, { intent: "add" });
            }}
          />
        </div>
      </header>
      {packNotice ? (
        <div
          role="status"
          data-testid="pack-limit-banner"
          className="flex items-start justify-between gap-3 border-b border-line bg-accent-soft px-4 py-3 text-sm text-fg md:px-8"
        >
          <p>{packNotice}</p>
          <button
            type="button"
            className="shrink-0 text-xs text-body underline-offset-4 hover:text-fg hover:underline"
            onClick={dismissPackNotice}
          >
            Dismiss
          </button>
        </div>
      ) : null}

      {adding ? (
        <div
          role="status"
          data-testid="add-material-busy"
          className="border-b border-line px-4 py-3 text-sm text-body md:px-8"
        >
          Adding material…
        </div>
      ) : addNotice ? (
        <div
          role={addNotice.tone === "error" ? "alert" : "status"}
          data-testid="add-material-notice"
          data-tone={addNotice.tone}
          className={cn(
            "flex items-start justify-between gap-3 border-b px-4 py-3 text-sm text-fg md:px-8",
            addNotice.tone === "ok" && "border-line",
            addNotice.tone === "warn" && "border-warn/40 bg-warn/10",
            addNotice.tone === "error" && "border-bad/40 bg-bad/10",
          )}
        >
          <p>{addNotice.text}</p>
          <button
            type="button"
            className="shrink-0 text-xs text-body underline-offset-4 hover:text-fg hover:underline"
            onClick={() => setAddNotice(null)}
          >
            Dismiss
          </button>
        </div>
      ) : null}

      {onDemoPack ? (
        <div
          role="status"
          data-testid="demo-pack-banner"
          className="border-b border-line bg-warn-soft px-4 py-3 text-sm text-fg md:px-8"
        >
          You are on the <strong>demo pack</strong>, not your uploads. Open the folder menu above and select your
          Knowledge Space, then ask again.
        </div>
      ) : null}

      <nav
        className={cn(
          "grid w-full shrink-0 grid-cols-3 gap-1 border-b border-hairline bg-nav px-3 py-1.5 lg:hidden",
          overlay && "grid-cols-2",
        )}
        aria-label="Cockpit panes"
      >
        {overlay ? null : (
          <PaneTab active={mobilePane === "repo"} onClick={() => setMobilePane("repo")} label="Knowledge" />
        )}
        <PaneTab
          active={mobilePane === "card"}
          onClick={() => setMobilePane("card")}
          label="Answer"
          mark={Boolean(card?.say)}
          pulse={Boolean(card?.say) && mobilePane !== "card"}
        />
        <PaneTab active={mobilePane === "room"} onClick={() => setMobilePane("room")} label="Evidence" />
      </nav>

      {card?.say && mobilePane === "room" ? (
        <MobileAnswerPeek say={card.say} onOpen={() => setMobilePane("card")} />
      ) : null}

      {overlay ? (
        <OverlayPrefsControl className="cockpit-overlay-prefs" prefs={overlayPrefs} onChange={setOverlayPrefs} />
      ) : null}

      <main
        className="cockpit-workspace"
        data-mode={overlay ? "overlay" : "cockpit"}
        style={overlay ? { opacity: overlayPrefs.opacity } : undefined}
        data-audit={auditOpen ? "on" : undefined}
        data-files={mobilePane === "repo" ? "open" : undefined}
      >
      <div
        ref={gridRef}
        className="cockpit-grid"
        data-mode={overlay ? "overlay" : "cockpit"}
        data-audit={auditOpen ? "on" : undefined}
        data-files={mobilePane === "repo" ? "open" : undefined}
        data-knowledge={hideKnowledge ? "closed" : "open"}
        data-evidence={hideEvidence ? "closed" : "open"}
      >
        {auditOpen && currentMeeting ? (
          <div className="cockpit-pane claim-monitor-pane max-md:hidden" data-pane="audit">
            <ClaimMonitor />
          </div>
        ) : null}
        {overlay ? null : (
          <div
            className={cn("cockpit-pane", mobilePane !== "repo" && "max-md:hidden", hideKnowledge && "lg:hidden")}
            data-pane="repo"
            data-active={mobilePane === "repo" ? "true" : undefined}
          >
            <RepoPane
              part="explorer"
              reveal={citeReveal}
              looked={looked}
              onCollapse={() => setHideKnowledge(true)}
              tools={
                <AddMaterial
                  busy={adding || !booted || folderPicker.reading}
                  onOpenFolder={() => {
                    folderIntent.current = "add";
                    void folderPicker.offerFolder();
                  }}
                  filesRef={filesRef}
                  pdfRef={pdfRef}
                />
              }
            />
          </div>
        )}
        {!overlay ? (
          <PaneSplit label="Resize knowledge" onDrag={(dx) => dragPane("left", dx)} />
        ) : null}
        <div
          className={cn("cockpit-pane cockpit-card-col", mobilePane !== "card" && "max-md:hidden")}
          data-pane="card"
          data-active={mobilePane === "card" ? "true" : undefined}
        >
          <CardPane
            compact={overlay}
            onOpenCited={openCited}
            onOpenConsidered={openConsidered}
            overlay={overlay}
            active={Boolean(card?.query)}
            onKeys={() => setKeysOpen(true)}
          />
          <div id="live-composer" className="live-composer" />
        </div>
        {!overlay ? (
          <PaneSplit label="Resize evidence" onDrag={(dx) => dragPane("right", dx)} />
        ) : null}
        <div
          className={cn("cockpit-pane", mobilePane !== "room" && "max-md:hidden", hideEvidence && "lg:hidden")}
          data-pane="room"
          data-active={mobilePane === "room" ? "true" : undefined}
        >
          <div className="live-evidence">
            {overlay ? null : (
              <RepoPane part="preview" reveal={citeReveal} looked={looked} onCollapse={() => setHideEvidence(true)} />
            )}
            <TranscriptPane active={live && !card?.query} extras={null} />
          </div>
        </div>
        {hideKnowledge && !overlay ? (
          <button type="button" className="live-reopen live-reopen-left" onClick={() => setHideKnowledge(false)}>
            Knowledge
          </button>
        ) : null}
        {hideEvidence ? (
          <button type="button" className="live-reopen live-reopen-right" onClick={() => setHideEvidence(false)}>
            Evidence
          </button>
        ) : null}
      </div>
      </main>
      {keysOpen ? <ApiKeySettings onClose={() => setKeysOpen(false)} /> : null}
      <SessionReceiptPanel
        open={receiptOpen}
        onClose={() => setReceiptOpen(false)}
        spaceName={pack.name}
        history={answerHistory}
      />
      <UpgradeModal
        open={upgradeFeature !== null}
        feature={upgradeFeature}
        onClose={clearUpgrade}
      />
      <CockpitStandupDialog />
      <ActivityLogDialog
        open={activityLogOpen}
        onClose={() => setActivityLogOpen(false)}
        spaceId={activeSpaceId ?? undefined}
        onEntriesChange={handleActivityLogEntriesChange}
      />
    </div>
  );
}

function AddMaterial({
  busy,
  onOpenFolder,
  filesRef,
  pdfRef,
}: {
  busy: boolean;
  onOpenFolder: () => void;
  filesRef: RefObject<HTMLInputElement | null>;
  pdfRef: RefObject<HTMLInputElement | null>;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("pointerdown", onPointer);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onPointer);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div ref={rootRef} className="relative">
      <Button
        variant="quiet"
        size="sm"
        aria-label={busy ? "Adding material" : "Add material"}
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={busy}
        data-add-material="true"
        onClick={() => setOpen((value) => !value)}
      >
        <Plus className="size-4" />
        <span className="hidden md:inline">Add material</span>
        <ChevronDown className="size-3.5 shrink-0 text-faint" />
      </Button>
      {open ? (
        <div className="context-menu" role="menu" aria-label="Add material">
          <button
            type="button"
            role="menuitem"
            className="context-option"
            onClick={() => {
              setOpen(false);
              onOpenFolder();
            }}
          >
            <FolderOpen className="size-3.5 shrink-0" />
            Open folder
          </button>
          <button
            type="button"
            role="menuitem"
            className="context-option"
            data-add-files="true"
            onClick={() => {
              setOpen(false);
              filesRef.current?.click();
            }}
          >
            <FileCode2 className="size-3.5 shrink-0" />
            Upload files
          </button>
          <button
            type="button"
            role="menuitem"
            className="context-option"
            data-add-pdf="true"
            onClick={() => {
              setOpen(false);
              pdfRef.current?.click();
            }}
          >
            <FileText className="size-3.5 shrink-0" />
            Add PDF files
          </button>
        </div>
      ) : null}
    </div>
  );
}

function SpaceSwitcher({ onOpenFolder }: { onOpenFolder: () => void }) {
  const pack = useMeetHint((s) => s.pack);
  const activeSpaceId = useMeetHint((s) => s.activeSpaceId);
  const authorizedSourceIds = useMeetHint((s) => s.authorizedSourceIds);
  const storedSourceCount = useMeetHint((s) => s.sources.length);
  const contextStatus = useMeetHint((s) => s.contextStatus);
  const loadingFolder = useMeetHint((s) => s.loadingFolder);
  const activateSpace = useMeetHint((s) => s.activateSpace);
  const deleteStoredContext = useMeetHint((s) => s.deleteStoredContext);
  const spaceCatalogEpoch = useMeetHint((s) => s.spaceCatalogEpoch);
  const resetPack = useMeetHint((s) => s.resetPack);
  const [open, setOpen] = useState(false);
  const [spaces, setSpaces] = useState<Array<{ id: string; name: string; primaryContextId: string }>>([]);
  const [removeId, setRemoveId] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const hydrating = contextStatus === "booting" || contextStatus === "hydrating" || loadingFolder;
  // Files added together share one retrieval id, so counting those ids showed
  // "2 sources" for a space every other screen called three. Stored rows are
  // what the person added; the demo pack has none and keeps the id count.
  const sourceCount = storedSourceCount || authorizedSourceIds.length;
  const sourceNote = sourceCount > 0 ? `${sourceCount} source${sourceCount === 1 ? "" : "s"}` : null;
  const label = hydrating ? "Loading…" : sourceNote ? `${pack.name} · ${sourceNote}` : pack.name;

  useEffect(() => {
    if (!open) {
      setRemoveId(null);
      return;
    }
    void import("@/lib/context/service").then((mod) =>
      mod.listSpaceSummaries().then((rows) =>
        setSpaces(rows.map((row) => ({ id: row.space.id, name: row.space.name, primaryContextId: row.space.primaryContextId }))),
      ),
    );
    const onPointer = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        if (removeId) setRemoveId(null);
        else setOpen(false);
      }
    };
    window.addEventListener("pointerdown", onPointer);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onPointer);
      window.removeEventListener("keydown", onKey);
    };
  }, [open, removeId, spaceCatalogEpoch]);

  return (
    <div ref={rootRef} className="relative">
      <Button
        variant="quiet"
        size="sm"
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={open}
        title={label}
        disabled={hydrating}
        data-testid="space-switcher"
        onClick={() => setOpen((value) => !value)}
      >
        <FolderOpen className="size-4" />
        <span className="hidden max-w-52 truncate md:inline">{label}</span>
        <ChevronDown className="size-3.5 shrink-0 text-faint" />
      </Button>
      {open ? (
        <div className="context-menu" role="listbox" aria-label="Knowledge Spaces">
          {spaces.map((space) =>
            removeId === space.id ? (
              <div key={space.id} className="context-remove-confirm" data-testid="confirm-remove-space">
                <p>
                  Remove <span className="text-fg">{space.name}</span> from this device?
                </p>
                <div className="flex gap-2">
                  <button
                    type="button"
                    className="context-option context-option-danger"
                    onClick={() => {
                      void deleteStoredContext(space.id);
                      setRemoveId(null);
                      setOpen(false);
                    }}
                  >
                    Remove
                  </button>
                  <button type="button" className="context-option" onClick={() => setRemoveId(null)}>
                    Keep
                  </button>
                </div>
              </div>
            ) : (
              <div key={space.id} className="context-row">
                <button
                  type="button"
                  role="option"
                  aria-selected={space.id === activeSpaceId}
                  className="context-option"
                  data-active={space.id === activeSpaceId ? "true" : undefined}
                  onClick={() => {
                    void activateSpace(space.id);
                    setOpen(false);
                  }}
                >
                  {space.name}
                </button>
                <button
                  type="button"
                  className="context-remove"
                  data-testid={`remove-space-${space.id}`}
                  aria-label={`Remove ${space.name}`}
                  title="Remove from this device"
                  onClick={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    setRemoveId(space.id);
                  }}
                >
                  <Trash2 className="size-3.5" />
                </button>
              </div>
            ),
          )}
          {spaces.length === 0 ? (
            <>
              <div className="context-menu-rule" />
              <button
                type="button"
                role="option"
                aria-selected={pack.id === "northstar-payments"}
                className="context-option text-muted"
                data-active={pack.id === "northstar-payments" ? "true" : undefined}
                onClick={() => {
                  resetPack();
                  setOpen(false);
                }}
              >
                Demo pack (sample only)
              </button>
            </>
          ) : null}
          <div className="context-menu-rule" />
          {activeSpaceId && pack.id !== "northstar-payments" ? (
            <Link
              to="/context/$id"
              params={{ id: activeSpaceId }}
              className="context-option"
              onClick={() => setOpen(false)}
            >
              <FileText className="size-3.5 shrink-0" />
              Manage documents
            </Link>
          ) : null}
          <Link to="/home" className="context-option" onClick={() => setOpen(false)}>
            <Home className="size-3.5 shrink-0" />
            Knowledge Spaces home
          </Link>
          <Link to="/create" className="context-option" onClick={() => setOpen(false)}>
            <Plus className="size-3.5 shrink-0" />
            New Knowledge Space
          </Link>
          <button
            type="button"
            className="context-option"
            onClick={() => {
              setOpen(false);
              onOpenFolder();
            }}
          >
            <Plus className="size-3.5 shrink-0" />
            Open new folder
          </button>
        </div>
      ) : null}
    </div>
  );
}

/**
 * A plain click on "Live window" opens the pop-up where the second-screen
 * settings put it, on this space, in overlay mode. A modified click, or a
 * browser that blocks the pop-up, falls through to the link.
 */
function openLiveWindowFromLink(event: React.MouseEvent<HTMLAnchorElement>) {
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
    return;
  }
  if (openLiveWindow()) event.preventDefault();
}

function MobileAnswerPeek({ say, onOpen }: { say: string; onOpen: () => void }) {
  const preview = say.length > 120 ? `${say.slice(0, 117).trim()}…` : say;
  return (
    <button
      type="button"
      data-testid="mobile-answer-peek"
      onClick={onOpen}
      className="flex w-full items-center gap-2.5 border-b border-line bg-accent-soft px-3.5 py-2.5 text-left text-fg lg:hidden"
    >
      <span className="shrink-0 text-[11px] font-semibold uppercase tracking-wide text-accent">Answer ready</span>
      <span className="min-w-0 flex-1 truncate text-sm leading-snug">{preview}</span>
      <span className="shrink-0 text-sm font-semibold text-accent">View</span>
    </button>
  );
}

function PaneSplit({ label, onDrag }: { label: string; onDrag: (dx: number) => void }) {
  const last = useRef(0);
  return (
    <div
      className="live-split"
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      onPointerDown={(event) => {
        last.current = event.clientX;
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={(event) => {
        if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
        onDrag(event.clientX - last.current);
        last.current = event.clientX;
      }}
    />
  );
}

function PaneTab({
  active,
  onClick,
  label,
  mark,
  pulse,
}: {
  active: boolean;
  onClick: () => void;
  label: string;
  mark?: boolean;
  pulse?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={active ? "page" : undefined}
      className={cn(
        "flex h-11 items-center justify-center rounded-sm text-sm font-medium",
        active ? "bg-subtle text-fg" : "text-muted hover:bg-subtle hover:text-fg",
        pulse && "ring-1 ring-accent/60",
      )}
    >
      {label}
      {mark ? (
        <span
          className={cn("ml-1 size-1.5 rounded-full bg-ok", pulse && "animate-pulse")}
          aria-hidden="true"
        />
      ) : null}
    </button>
  );
}

function HearMeter() {
  const hearLevel = useMeetHint((s) => s.hearLevel);
  return (
    <div className="hear-meter mt-3" aria-hidden="true">
      <div className="hear-meter-fill" style={{ width: `${Math.round(hearLevel * 100)}%` }} />
    </div>
  );
}

function StatusDot({
  on,
  down,
  label,
  live,
}: {
  on: boolean;
  down?: boolean;
  label: string;
  live: boolean;
}) {
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-muted tabular-nums">
      <span
        className={cn(
          "size-1.5 rounded-full",
          down ? "bg-bad" : on ? "bg-accent" : "bg-gutter",
          (live || down) && "live-dot",
        )}
      />
      {label}
    </span>
  );
}

function ProofLine() {
  const subscription = useMeetHint((s) => s.subscription);
  const remaining = useMeetHint((s) => s.extractRemaining);
  const free = subscription === "free";
  return (
    <p className="quota-line" data-testid="extract-quota">
      {free
        ? remaining > 0
          ? `${remaining} searches remaining · GPT-4o Mini`
          : "Today's 20 searches are used. Upgrade for unlimited cited answers."
        : "Cited from your files, or silence when they can't answer."}
    </p>
  );
}

const NO_PATTERNS: string[] = [];

function filePassage(content: string, start: number, end: number): string {
  const lines = content.replace(/\n$/, "").split("\n");
  return lines.slice(Math.max(0, start - 1), end).join("\n");
}

function EvidenceCards({
  card,
  files,
  activePath,
  onOpen,
}: {
  card: { citations: Citation[] } | null;
  files: { path: string; content: string }[];
  activePath: string | undefined;
  onOpen: (path: string) => void;
}) {
  const cited = (card?.citations ?? []).filter(isFileCitation);
  if (cited.length === 0) return null;
  return (
    <div className="live-sources">
      <div className="live-sources-head">
        <span>Supporting sources</span>
        <span>{cited.length} {cited.length === 1 ? "source" : "sources"}</span>
      </div>
      <ul>
        {cited.map((cite) => {
          const range = citedLineRange(cite);
          const match = files.find((item) => item.path === cite.path);
          const passage = match && range ? filePassage(match.content, range.startLine, range.endLine) : "";
          const name = cite.path.slice(cite.path.lastIndexOf("/") + 1);
          const selected = activePath === cite.path;
          return (
            <li key={`${cite.path}:${range?.startLine ?? 0}`}>
              <button
                type="button"
                className="live-source"
                data-selected={selected ? "true" : undefined}
                onClick={() => onOpen(cite.path)}
              >
                <span className="live-source-name">{name}</span>
                {range ? (
                  <span className="live-source-lines">
                    Lines {range.startLine}–{range.endLine}
                  </span>
                ) : null}
                {passage ? <span className="live-source-passage">{passage}</span> : <span className="live-source-passage">That file is not loaded.</span>}
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function RepoPane({
  reveal = 0,
  looked: asked = null,
  part = "explorer",
  tools = null,
  onCollapse,
}: {
  reveal?: number;
  looked?: ConsideredFile | null;
  part?: "explorer" | "preview";
  tools?: ReactNode;
  onCollapse?: () => void;
}) {
  const pack = useMeetHint((s) => s.pack);
  const sources = useMeetHint((s) => s.sources);
  const openFile = useMeetHint((s) => s.openFile);
  const setOpenFile = useMeetHint((s) => s.setOpenFile);
  const openDocument = useMeetHint((s) => s.openDocument);
  const openPdfSource = useMeetHint((s) => s.openPdfSource);
  const togglePackExclusion = useMeetHint((s) => s.togglePackExclusion);
  const setPackExclusions = useMeetHint((s) => s.setPackExclusions);
  const includeAllSourcesInSearch = useMeetHint((s) => s.includeAllSourcesInSearch);
  const card = useMeetHint((s) => s.card);
  const working = useMeetHint((s) => s.loadingFolder || s.contextStatus === "hydrating");
  const indexed = useIndexSkipped();
  const [filter, setFilter] = useState("");
  const [excludeGlob, setExcludeGlob] = useState("");
  const excludePatterns = pack.excludePatterns ?? NO_PATTERNS;
  const pdfs = useMemo(() => sources.filter(isPdfSource), [sources]);
  const openedFile = pack.files.find((f) => f.path === openFile);
  const firstCited = card?.citations.find(isFileCitation);
  const citedOpened = firstCited ? pack.files.find((item) => item.path === firstCited.path) : undefined;
  // The evidence pane never falls back to whichever file happens to be first.
  // An unrelated file is not supporting evidence.
  const file = part === "preview" ? (openedFile ?? citedOpened) : (openedFile ?? (openDocument ? undefined : pack.files[0]));
  const fileIsCited = Boolean(file && card?.citations.some((item) => isFileCitation(item) && item.path === file.path));
  // Only a file citation has a line to highlight in this pane. A commit
  // citation is about history and deliberately has no position in the file.
  const cite = card?.citations.find((c) => isFileCitation(c) && c.path === file?.path);
  const citeRange = cite ? citedLineRange(cite) : null;
  const citeLine = citeRange?.startLine;
  const citeEnd = citeRange?.endLine;
  // A considered file the user clicked. Its range gets a rule in the gutter,
  // never the cited paint, and only while it belongs to the Card on screen and
  // this file carries no citation of its own.
  const looked =
    !cite && asked && asked.path === file?.path && card?.considered?.some((item) => item === asked)
      ? asked
      : undefined;
  const lookLine = looked?.startLine;
  const lookEnd = looked?.endLine;
  const preRef = useRef<HTMLPreElement>(null);
  const [openedTick, setOpenedTick] = useState(0);
  const why = pack.commits.find(
    (c) =>
      card?.citations.some(
        (item) =>
          (item.kind === "commit" && (item.sha === c.sha || item.pr === c.pr)) ||
          (item.kind === "file" && (item.sha === c.sha || item.pr === c.pr)),
      ) ?? false,
  );
  // This pane renders on every answer. Anything that walks the whole file
  // list is worked out when the list changes, not on each of those renders.
  const weak = useMemo(
    () => pack.id !== "northstar-payments" && isWeakPack(pack.files.map((f) => f.path)),
    [pack.id, pack.files],
  );
  const visible = useMemo(() => {
    const needle = filter.toLowerCase();
    return needle ? pack.files.filter((f) => f.path.toLowerCase().includes(needle)) : pack.files;
  }, [pack.files, filter]);
  const visiblePdfs = useMemo(() => {
    const needle = filter.toLowerCase();
    return needle ? pdfs.filter((source) => source.path.toLowerCase().includes(needle)) : pdfs;
  }, [pdfs, filter]);
  const sourceCount = pack.files.length + pdfs.length;
  const excludedCount = useMemo(
    () =>
      excludePatterns.length === 0
        ? 0
        : pack.files.filter((item) => pathExcluded(item.path, excludePatterns)).length +
          pdfs.filter((source) => pathExcluded(source.path, excludePatterns)).length,
    [pack.files, pdfs, excludePatterns],
  );
  const lines = useMemo(
    () => (file ? file.content.replace(/\n$/, "").split("\n") : []),
    [file],
  );
  const painted = useMemo(() => {
    if (lines.length <= 480) return lines.map((line) => highlightLine(line));
    return lines.map((line, i) => {
      const n = i + 1;
      const near =
        citeLine != null &&
        n >= citeLine - 24 &&
        n <= (citeEnd ?? citeLine) + 24;
      if (near) return highlightLine(line);
      return line;
    });
  }, [lines, citeLine, citeEnd]);

  useEffect(() => {
    if (citeLine == null) return;
    const start = preRef.current?.querySelector(`[data-line="${citeLine}"]`);
    const end = citeEnd != null ? preRef.current?.querySelector(`[data-line="${citeEnd}"]`) : null;
    start?.scrollIntoView({ block: "center" });
    // A range taller than the viewer keeps its first line on screen, not its last.
    const room = preRef.current?.clientHeight ?? 0;
    const tall =
      start && end ? end.getBoundingClientRect().bottom - start.getBoundingClientRect().top > room : false;
    if (tall) start?.scrollIntoView({ block: "start" });
    else end?.scrollIntoView({ block: "nearest" });
  }, [citeLine, citeEnd, file?.path, reveal, openedTick]);

  useEffect(() => {
    if (lookLine == null) return;
    preRef.current?.querySelector(`[data-line="${lookLine}"]`)?.scrollIntoView({ block: "start" });
  }, [lookLine, file?.path, reveal]);

  if (part === "preview" && !file && !openDocument) {
    return (
      <section className="ground-panel">
        <div className="ground-head">
          <span className="ground-head-left">Supporting lines</span>
          {onCollapse ? (
            <button type="button" className="live-collapse" onClick={onCollapse} aria-label="Collapse evidence">
              Hide
            </button>
          ) : null}
        </div>
        <p className="px-4 py-3 text-sm text-body">Citations open the supporting lines here.</p>
      </section>
    );
  }

  if (!file && !openDocument && pdfs.length === 0) {
    return (
      <section className="ground-panel space-y-3 p-5">
        <p className="text-[15px] leading-relaxed text-body">Open a local folder to search your files.</p>
        {working ? <IndexSummaryNote /> : null}
        {tools}
      </section>
    );
  }

  return (
    <section className="ground-panel">
      <div className="ground-head">
        <span className="ground-head-left">
          <FolderGit2 className="size-3.5 shrink-0 text-muted" />
          <span className="truncate">{part === "preview" ? (fileIsCited ? "Supporting evidence" : "Open file") : pack.name}</span>
        </span>
        <span className="ground-status tabular-nums">
          {part === "preview"
            ? file?.path ?? "PDF"
            : `${sourceCount} ${sourceCount === 1 ? "file" : "files"}${excludedCount > 0 ? ` · ${excludedCount} excluded` : ""}`}
        </span>
        {onCollapse ? (
          <button
            type="button"
            className="live-collapse"
            onClick={onCollapse}
            aria-label={part === "preview" ? "Collapse evidence" : "Collapse knowledge"}
          >
            Hide
          </button>
        ) : null}
      </div>
      {part === "explorer" && weak ? (
        <p className="px-3 pb-2 text-xs text-warn">Mostly CI/config. Open the src folder, then Search.</p>
      ) : null}
      {part === "explorer" ? (
      <div className="px-4 pb-3">
        <SourcesExclusionAlert
          sources={sources}
          pack={pack}
          onIncludeAll={() => void includeAllSourcesInSearch()}
        />
      </div>
      ) : null}
      <div className={cn("flex min-h-0 min-w-0 flex-1 flex-col gap-3 overflow-hidden px-4 pb-4", part === "preview" && "pt-3")}>
        {part === "preview" ? (
          <EvidenceCards
            card={card}
            files={pack.files}
            activePath={file?.path}
            onOpen={(path) => {
              setOpenFile(path);
              setOpenedTick((n) => n + 1);
            }}
          />
        ) : null}
        {part === "preview" ? null : (
        <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
          {/* Inside the file-list cell, so it takes its line from the list and
              the code viewer below keeps its height. */}
          <IndexSummaryNote className="mb-2 shrink-0" />
          <label className="relative mb-3 block shrink-0">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-muted" />
            <input
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="Search files..."
              className="ground-input h-10 rounded-[10px] pl-9 pr-3 text-[13px] placeholder:text-muted"
            />
          </label>
          <SourceFileList
            files={visible}
            pdfs={visiblePdfs}
            excludePatterns={excludePatterns}
            activePath={!openDocument && file ? file.path : null}
            activePdfId={openDocument?.sourceId ?? null}
            onOpenFile={setOpenFile}
            onOpenPdf={openPdfSource}
            onToggleExclusion={togglePackExclusion}
          />
          <form
            className="mt-2 shrink-0"
            onSubmit={(event) => {
              event.preventDefault();
              const pattern = excludeGlob.trim();
              if (!pattern) return;
              void setPackExclusions([...excludePatterns, pattern]);
              setExcludeGlob("");
            }}
          >
            <label className="sr-only" htmlFor="pack-exclude-glob">
              Exclude a file or glob from search
            </label>
            <input
              id="pack-exclude-glob"
              value={excludeGlob}
              onChange={(e) => setExcludeGlob(e.target.value)}
              placeholder="Exclude one file, e.g. docs/API_DOCUMENTATION.md"
              className="ground-input h-10 w-full rounded-[10px] px-3 text-[13px] placeholder:text-muted"
            />
          </form>
          {excludePatterns.length > 0 ? (
            <ul className="mt-2 flex shrink-0 flex-wrap gap-1">
              {excludePatterns.map((pattern) => (
                <li key={pattern}>
                  <button
                    type="button"
                    className="exclude-chip"
                    aria-label={`Remove exclusion ${pattern}`}
                    onClick={() => void setPackExclusions(excludePatterns.filter((item) => item !== pattern))}
                  >
                    {pattern}
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
        )}
        {part === "explorer" ? (
          <div className="live-index-foot">
            {indexed.busy ? null : (
              <p className="tabular-nums">
                {indexed.summary.filesIndexed.toLocaleString("en-US")} files indexed
                <span> · </span>
                {indexed.summary.chunkCount.toLocaleString("en-US")} chunks
                <span> · </span>
                {(indexed.failedCount + indexed.leftCount).toLocaleString("en-US")} skipped
              </p>
            )}
            {!indexed.busy && indexed.failedCount + indexed.leftCount > 0 ? (
              <details>
                <summary>Skipped files</summary>
                {indexed.failedCount > 0 ? <SkippedGroups groups={indexed.failedGroups} testId="live-skipped-failed" /> : null}
                {indexed.leftCount > 0 ? <SkippedGroups groups={indexed.leftGroups} testId="live-skipped-left" /> : null}
              </details>
            ) : null}
            {tools}
          </div>
        ) : (
        <div className="ground-code flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden" data-testid="file-viewer">
          {openDocument ? (
            <PdfPane />
          ) : file ? (
            <>
              <div className="ground-code-name shrink-0 truncate text-xs">{file.path}</div>
              <pre
                ref={preRef}
                className="min-h-0 min-w-0 flex-1 overflow-auto px-3 py-2 text-xs leading-6 text-fg"
                tabIndex={0}
              >
                {painted.map((node, i) => {
                  const n = i + 1;
                  const active = citeLine != null && n >= citeLine && n <= (citeEnd ?? citeLine);
                  const lookedAt = lookLine != null && n >= lookLine && n <= (lookEnd ?? lookLine);
                  return (
                    <div
                      key={n}
                      data-line={n}
                      data-cited={active ? "true" : undefined}
                      data-considered={lookedAt ? "true" : undefined}
                      className={cn(
                        "flex gap-3 md:min-w-max",
                        active && "bg-pick",
                        lookedAt && "shadow-[inset_2px_0_0_var(--color-line-strong)]",
                      )}
                    >
                      <span className="w-8 shrink-0 select-none text-right text-muted tabular-nums">{n}</span>
                      <span className="min-w-0 whitespace-pre-wrap break-all md:whitespace-pre md:break-normal">
                        {node}
                      </span>
                    </div>
                  );
                })}
              </pre>
              {why ? (
                <p className="shrink-0 border-t border-line px-3 py-2 font-mono text-xs text-muted">
                  <span className="text-accent">{why.sha}</span>
                  <span className="mx-2 text-fg">{why.message}</span>
                  <span className="text-faint">#{why.pr}</span>
                </p>
              ) : null}
            </>
          ) : null}
        </div>
        )}
      </div>
    </section>
  );
}

function markAsked(transcript: string, asked: string | null): { text: string; hit: boolean }[] {
  if (!transcript) return [];
  const needle = asked?.trim().replace(/[?]+$/, "").trim();
  if (!needle) return [{ text: transcript, hit: false }];
  const idx = transcript.toLowerCase().lastIndexOf(needle.toLowerCase());
  if (idx < 0) return [{ text: transcript, hit: false }];
  const before = transcript.slice(0, idx);
  const mid = transcript.slice(idx, idx + needle.length);
  const after = transcript.slice(idx + needle.length);
  return [
    ...(before ? [{ text: before, hit: false }] : []),
    { text: mid, hit: true },
    ...(after ? [{ text: after, hit: false }] : []),
  ];
}

const BUBBLE_LIMIT = 140;
const LISTEN_HINT_KEY = "meethint.listen-hint-dismissed";
const IFRAME_HINT =
  "This preview cannot hear the mic. Open Live window, allow the mic there, or paste the question.";

function TurnBubble({
  text,
  role,
  asked,
  draft,
}: {
  text: string;
  role: "them" | "you";
  asked: string | null;
  draft?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const long = text.length > BUBBLE_LIMIT;
  const shown = long && !open ? `${text.slice(0, BUBBLE_LIMIT).trimEnd()}…` : text;
  const parts = markAsked(shown, asked);

  return (
    <div className={cn("room-turn", role === "you" && "room-turn-you")} data-testid="room-turn">
      <p className="ground-hint">{role === "them" ? "They" : "You"}</p>
      <p className={cn("ground-transcript", draft && "live-caret")}>
        {parts.map((part, i) =>
          part.hit ? (
            <mark key={i} className="ground-transcript-ask">
              {part.text}
            </mark>
          ) : (
            <span key={i} className={asked ? "ground-transcript-fill" : undefined}>
              {part.text}
            </span>
          ),
        )}
      </p>
      {long ? (
        <button
          type="button"
          className="mt-1 text-xs text-body underline-offset-4 hover:text-fg hover:underline"
          onClick={() => setOpen((value) => !value)}
        >
          {open ? "Show less" : "Show more"}
        </button>
      ) : null}
    </div>
  );
}

function TranscriptPane({ extras }: { active: boolean; extras: ReactNode }) {
  const utterances = useMeetHint((s) => s.utterances);
  const typedQuery = useMeetHint((s) => s.typedQuery);
  const setTypedQuery = useMeetHint((s) => s.setTypedQuery);
  const search = useMeetHint((s) => s.search);
  const searching = useMeetHint((s) => s.searching);
  const searchReady = useMeetHint((s) => s.contextStatus === "ready");
  const playing = useMeetHint((s) => s.playing);
  const armed = useMeetHint((s) => s.armed);
  const liveDraft = useMeetHint((s) => s.liveDraft);
  const draftRole = useMeetHint((s) => s.draftRole);
  const listenError = useMeetHint((s) => s.listenError);
  const listenBlocked = useMeetHint((s) => s.listenBlocked);
  const sharingCall = useMeetHint((s) => s.sharingCall);
  const pack = useMeetHint((s) => s.pack);
  const asrStatus = useMeetHint((s) => s.asrStatus);
  const asrNote = useMeetHint((s) => s.asrNote);
  const asked = useMeetHint((s) => s.card?.query ?? s.heardQuestion);
  const queryRef = useRef<HTMLTextAreaElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const [composerHost, setComposerHost] = useState<HTMLElement | null>(null);
  // How many finished utterances have already been added to the Question box.
  // null until mount, so earlier history is not dumped into the box.
  const consumedRef = useRef<number | null>(null);
  const [asrDismissed, setAsrDismissed] = useState<string | null>(null);
  const [iframeDismissed, setIframeDismissed] = useState(false);
  const [framed, setFramed] = useState(false);
  const draft = liveDraft === "…" ? "…" : cleanCaption(liveDraft);
  const themDraft = draftRole === "them" ? draft : "";
  const youDraft = draftRole === "you" ? draft : "";
  const finals = useMemo(
    () =>
      utterances
        .filter((u) => u.role === "them" || u.role === "you")
        .map((u) => ({
          id: u.id,
          role: u.role as "them" | "you",
          text: cleanCaption(u.text),
        }))
        .filter((u) => u.text),
    [utterances],
  );
  const turns = useMemo(() => {
    const spoken = [...finals];
    if (themDraft) spoken.push({ id: "draft-them", role: "them", text: themDraft });
    if (youDraft) spoken.push({ id: "draft-you", role: "you", text: youDraft });
    return spoken;
  }, [finals, themDraft, youDraft]);
  // Words still being transcribed. Shown at the end of the box until they finish,
  // then they are added to the box for real by the effect below.
  const rawTail = themDraft || youDraft;
  const liveTail =
    rawTail && rawTail !== "…" && !typedQuery.trimEnd().endsWith(rawTail) ? rawTail : "";
  // The box = everything said so far (kept in the store) + the line in progress.
  const boxValue = liveTail
    ? typedQuery.trim()
      ? `${typedQuery.trimEnd()} ${liveTail}`
      : liveTail
    : typedQuery;
  const live = (armed && !playing && !listenError) || sharingCall;
  const demo = pack.id === "northstar-payments";
  const iframeHint =
    !iframeDismissed && (listenBlocked === "iframe" || framed) ? IFRAME_HINT : null;
  const listenHint = (asrNote && asrDismissed !== asrNote ? asrNote : null) || iframeHint;

  useEffect(() => {
    setComposerHost(document.getElementById("live-composer"));
  }, []);

  useEffect(() => {
    setFramed(isFramed());
    try {
      if (sessionStorage.getItem(LISTEN_HINT_KEY) === "1") setIframeDismissed(true);
    } catch {
      /* private mode */
    }
  }, []);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
  }, [turns.length]);

  // Add each finished utterance to the end of the Question box, so
  // "I am Pratik." + "I am a boy." becomes "I am Pratik. I am a boy.".
  useEffect(() => {
    if (consumedRef.current === null || finals.length < consumedRef.current) {
      consumedRef.current = finals.length;
      return;
    }
    if (finals.length === consumedRef.current) return;
    const fresh = finals.slice(consumedRef.current).map((t) => t.text);
    consumedRef.current = finals.length;
    let next = useMeetHint.getState().typedQuery.trim();
    for (const text of fresh) {
      if (next.endsWith(text)) continue; // same line reported twice
      next = next ? `${next} ${text}` : text;
    }
    setTypedQuery(next);
  }, [finals, setTypedQuery]);

  // Search with what is in the box, then clear it so the next question starts fresh.
  async function runSearch() {
    const text = boxValue.trim();
    if (!text) {
      void search();
      return;
    }
    const sent = text;
    setTypedQuery(sent); // bake any in-progress words into the box
    await search(sent);
    if (useMeetHint.getState().typedQuery.trim() === sent) setTypedQuery("");
  }

  function dismissListenHint() {
    if (asrNote && asrDismissed !== asrNote) {
      setAsrDismissed(asrNote);
      return;
    }
    try {
      sessionStorage.setItem(LISTEN_HINT_KEY, "1");
    } catch {
      /* private mode */
    }
    setIframeDismissed(true);
  }

  async function pasteQuery() {
    try {
      const text = await navigator.clipboard.readText();
      if (text.trim()) {
        setTypedQuery(text.trim());
        queryRef.current?.focus();
        return;
      }
    } catch {
      /* fall through */
    }
    queryRef.current?.focus();
  }

  return (
    <section className="ground-panel" data-fit="content">
      <div className="ground-head">
        <span className="ground-head-left">
          <span>Transcript</span>
        </span>
        <span className="ground-status">
          {listenError ? "Error" : playing ? "Paused" : live ? "Listening" : "Idle"}
        </span>
      </div>
      <div className="flex min-h-0 min-w-0 flex-col gap-5 overflow-auto px-5 py-4">
        {listenHint ? (
          <div
            role="status"
            data-testid="listen-hint"
            className="flex items-start justify-between gap-3 rounded-[10px] bg-accent-soft px-3 py-2 text-sm text-fg"
          >
            <p>{listenHint}</p>
            <button
              type="button"
              className="shrink-0 text-xs text-body underline-offset-4 hover:text-fg hover:underline"
              onClick={dismissListenHint}
            >
              Dismiss
            </button>
          </div>
        ) : null}
        <div className="flex min-h-0 min-w-0 flex-col">
          <div className="max-h-[min(16rem,36vh)] min-h-0 overflow-auto" tabIndex={0}>
            {turns.length > 0 ? (
              turns.map((turn) => (
                <TurnBubble
                  key={turn.id}
                  text={turn.text}
                  role={turn.role}
                  asked={asked}
                  draft={turn.id.startsWith("draft-")}
                />
              ))
            ) : asrStatus === "loading" ? (
              <p className="text-[15px] leading-relaxed text-body">Loading captions…</p>
            ) : listenError ? (
              <p className="text-[15px] leading-relaxed text-body" role="alert">{listenError}</p>
            ) : live ? (
              <p className="text-[15px] leading-relaxed text-body">Listening.</p>
            ) : playing ? (
              <p className="text-[15px] leading-relaxed text-body">Paused.</p>
            ) : (
              <div className="empty-listen">
                <p className="text-[15px] font-medium text-fg">Ready to listen</p>
                <p className="max-w-sm text-[13px] leading-relaxed text-body" data-testid="room-empty-loop">
                  {LOOP_LINE}
                </p>
              </div>
            )}
            <div ref={endRef} />
          </div>
          {live ? <HearMeter /> : null}
        </div>
        {extras}
        {composerHost
          ? createPortal(
              <form
          className="live-ask flex min-w-0 flex-col gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void runSearch();
          }}
        >
          <p className="ground-hint">Question</p>
          <textarea
            ref={queryRef}
            data-testid="search-input"
            value={boxValue}
            onChange={(e) => {
              let value = e.target.value;
              // don't bake the in-progress words in; they get added when finished
              if (liveTail && value.endsWith(liveTail)) {
                value = value.slice(0, value.length - liveTail.length).trimEnd();
              }
              setTypedQuery(value);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                void runSearch();
              }
            }}
            rows={1}
            placeholder={demo ? "Why does that retry three times?" : QUESTION_PLACEHOLDER}
            className="ground-input ground-question text-fg"
          />
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <Button type="submit" size="sm" className="min-w-24" disabled={!searchReady}>
              {searching ? <span className="search-spin" aria-hidden="true" /> : <Search className="size-3.5" />}
              Search
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={() => void pasteQuery()}>
              <ClipboardPaste className="size-3.5" />
              Paste question
            </Button>
          </div>
        </form>,
                composerHost,
              )
          : null}
      </div>
    </section>
  );
}

function cardMeta(card: { latencyMs: number } | null) {
  if (!card || card.latencyMs <= 0) return null;
  return `Found in ${(card.latencyMs / 1000).toFixed(2)}s`;
}

function needsApiKey(reason?: string | null) {
  return Boolean(reason && /api key/i.test(reason));
}

function CardPane({
  compact,
  onOpenCited,
  onOpenConsidered,
  overlay,
  onKeys,
}: {
  compact: boolean;
  onOpenCited: (cite: Citation) => void;
  onOpenConsidered: (source: ConsideredSource) => void;
  overlay: boolean;
  active: boolean;
  onKeys: () => void;
}) {
  const card = useMeetHint((s) => s.card);
  const pack = useMeetHint((s) => s.pack);
  const search = useMeetHint((s) => s.search);
  const searching = useMeetHint((s) => s.searching);
  const searchReady = useMeetHint((s) => s.contextStatus === "ready");
  const activeSpaceId = useMeetHint((s) => s.activeSpaceId);
  const sources = useMeetHint((s) => s.sources);
  const indexedFileCount = useIndexedFileCount();
  const heardQuestion = useMeetHint((s) => s.heardQuestion);
  const searchDetailsOn = useMeetHint((s) => s.searchDetailsOn);
  const theySaid = card?.query || heardQuestion;
  const chips = useMemo(
    () => (searchReady && sources.length > 0 ? questionChips(pack) : []),
    [pack, searchReady, sources.length],
  );
  const [copied, setCopied] = useState(false);
  const [sayOpen, setSayOpen] = useState(true);
  const loadedPaths = useMemo(() => new Set(pack.files.map((file) => file.path)), [pack.files]);
  const loadedSourceIds = useMemo(() => new Set(sources.map((source) => source.sourceId)), [sources]);
  // Current content hashes for citation staleness detection
  const currentHashes = useMemo(
    () => new Map(pack.files.map((file) => [file.path, hashText(file.content)])),
    [pack.files],
  );
  // The inline excerpt can only be shown for evidence that is in a file.
  const citedFile = card?.citations.find(isFileCitation);
  const cited = pack.files.find((f) => f.path === citedFile?.path);
  const speaking = Boolean(card?.say);
  const cardKey = `${card?.query ?? ""}|${card?.say ?? ""}|${card?.reason ?? ""}|${card?.latencyMs ?? 0}`;
  const longSay = (card?.say?.length ?? 0) > 180;
  const sayClamped = longSay && !sayOpen;
  const found = cardMeta(card);

  useEffect(() => {
    setSayOpen(false);
  }, [cardKey]);

  function copySay() {
    if (!card?.say) return;
    void navigator.clipboard.writeText(card.say);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1400);
  }

  const usedEvidence = card ? cardUsedEvidence(card) : false;
  const generated = isGeneratedAnswer(card?.answerMode, usedEvidence);
  const citations =
    !generated && card && card.citations.length > 0 ? (
      <VerifiedCitations
        citations={card.citations}
        overlay={overlay}
        explained={isExplainedAnswer(card.answerMode) || isAssistedAnswer(card.answerMode)}
        // While the space is still loading, "not loaded" would be a guess.
        loadedPaths={searchReady ? loadedPaths : undefined}
        // Current file hashes for citation staleness detection
        currentHashes={searchReady ? currentHashes : undefined}
        onOpenCited={onOpenCited}
      />
    ) : null;
  // Only files loaded right now are offered: a Card restored from history may
  // remember a file that has since been removed.
  const consideredNow = useMemo(
    () => stillLoaded(card?.considered, { paths: loadedPaths, sourceIds: loadedSourceIds }),
    [card?.considered, loadedPaths, loadedSourceIds],
  );
  const considered =
    !generated && consideredNow.length > 0 ? (
      <ConsideredSources
        sources={consideredNow}
        silent={!speaking}
        canOpen={(source) => source.kind === "file" || !overlay}
        onOpen={onOpenConsidered}
      />
    ) : null;
  // Before the first question: what will be here, and how to put it on a second screen.
  const cardEmpty = compact ? CARD_EMPTY_LINE : `${CARD_EMPTY_LINE} ${SECOND_SCREEN_LINE}`;
  // A Card with a silence kind says what to do next, and opens to the files
  // behind it. A Card with none (a store-level state, old history) keeps the banner.
  const guided = !speaking && Boolean(card?.silence);
  const productAlert = !speaking && !guided && card?.reason ? productStateForSilence(card) : null;

  return (
    <section className="ground-panel answer-panel" data-testid="card">
      <div className="ground-head">
        <span className="ground-head-left">
          <span>Answer</span>
          {speaking ? <AnswerModeBadge mode={card?.answerMode} usedEvidence={usedEvidence} /> : null}
          <LexicalOnlyNote card={card} />
          {searching ? <span className="search-spin" aria-label="Searching" /> : null}
        </span>
        <span className="ground-head-right flex items-center gap-1">
          <SearchDetailsToggle />
          <span className="ground-status tabular-nums">
            {found ?? (searching ? "Searching" : speaking ? "Ready" : "Ready")}
          </span>
        </span>
      </div>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        <div key={cardKey} className="flex min-h-0 min-w-0 flex-1 flex-col gap-5 overflow-auto px-5 py-5">
          {theySaid || speaking ? (
            // shrink-0: the receipt clips its overflow, so without it a tall
            // sibling below squeezes the answer instead of scrolling the pane.
            <EvidenceCard card={card} className="answer-receipt shrink-0">
              <div className="answer-receipt-body">
                {theySaid ? (
                  <div className="heard-block min-w-0">
                    <p className="receipt-kicker">They asked</p>
                    <p className="mt-2 text-[17px] font-semibold leading-snug text-fg">“{theySaid}”</p>
                  </div>
                ) : null}
                {speaking ? (
                  <div className="space-y-3">
                    <p className="receipt-kicker font-semibold uppercase tracking-wide text-fg">Say this</p>
                    {card?.say ? (
                      <AnswerSay text={card.say} className={sayClamped ? "line-clamp-2" : undefined} />
                    ) : null}
                    <p className="text-xs text-muted" data-testid="answer-confidence">
                      {isAssistedAnswer(card?.answerMode)
                        ? "Answered from your files"
                        : isExplainedAnswer(card?.answerMode)
                          ? "Model explanation"
                          : card?.flightTier === "grounded"
                            ? "High confidence"
                            : card?.flightTier === "synthesis"
                              ? "Synthesized"
                              : card?.flightTier === "assist"
                                ? "Answered from your files"
                                : card?.flightTier === "localCard"
                                  ? "From your files"
                                  : "Supported"}
                      {card?.citations?.length ? ` · ${card.citations.length} source${card.citations.length === 1 ? "" : "s"}` : ""}
                    </p>
                    {isAssistedAnswer(card?.answerMode) ? (
                      <p className="generated-note" data-testid="assisted-note">
                        {ASSISTED_NOTE}
                      </p>
                    ) : null}
                    {isExplainedAnswer(card?.answerMode) ? (
                      <p className="generated-note" data-testid="explained-note">
                        {EXPLAINED_NOTE}
                      </p>
                    ) : null}
                    {isReasonedAnswer(card?.answerMode) ? (
                      <p className="generated-note" data-testid="reasoned-note">
                        {REASONED_NOTE}
                      </p>
                    ) : null}
                    {card?.modelFallback ? (
                      <p className="generated-note" data-testid="model-fallback-note" title={card.modelFallback}>
                        {modelFallbackNote(card.modelFallback)}
                      </p>
                    ) : null}
                    {generated ? (
                      <p
                        className="generated-note"
                        data-testid="generated-note"
                        title="Older answer — not backed by your files."
                      >
                        Older answer — not backed by your files.
                      </p>
                    ) : null}
                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        variant="quiet"
                        size="sm"
                        className={copied ? "text-ok" : undefined}
                        onClick={copySay}
                      >
                        {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
                        {copied ? "Copied" : "Copy"}
                      </Button>
                      {longSay ? (
                        <Button
                          variant="quiet"
                          size="sm"
                          data-testid="card-say-expand"
                          onClick={() => setSayOpen((open) => !open)}
                        >
                          {sayOpen ? "Show less" : "Show the full answer"}
                        </Button>
                      ) : null}
                    </div>
                    <p className="live-ref-label">Supporting references</p>
                    {citations}
                    <details className="live-details">
                      <summary>Technical details</summary>
                      <WhyAnswer card={card} />
                      {considered}
                    </details>
                    {card && card.answerId && activeSpaceId && card.flightTier != null && card.flightLatencyMs != null ? (
                      <HelpedFeedback
                        answerId={card.answerId}
                        answerKind={answerKindFromCard(card)}
                        tier={card.flightTier}
                        latencyMs={card.flightLatencyMs}
                        workspaceId={currentWorkspaceId() ?? defaultWorkspaceId()}
                        spaceId={activeSpaceId}
                        sourceIds={telemetryFromCard(card).sourceIds}
                      />
                    ) : null}
                  </div>
                ) : (
                  <>
                    {productAlert ? <ProductStateAlert state={productAlert} /> : null}
                    {guided && card ? (
                      <SilenceReason
                        card={card}
                        hits={generated ? [] : consideredNow}
                        canOpen={(source) => source.kind === "file" || !overlay}
                        onOpen={onOpenConsidered}
                      />
                    ) : (
                      <p data-testid="card-reason" className="text-[15px] leading-relaxed text-body">
                        {card?.reason ?? cardEmpty}
                      </p>
                    )}
                    {needsApiKey(card?.reason) ? (
                      <Button variant="primary" size="sm" onClick={onKeys}>
                        <KeyRound className="size-4" />
                        Add API key
                      </Button>
                    ) : null}
                    {citations}
                    {/* The reason already opens to these files. */}
                    {guided ? null : considered}
                  </>
                )}
              </div>
              {compact && cited && citedFile ? (
                <pre className="ground-code mx-4 mb-4 max-h-40 overflow-auto whitespace-pre px-3 py-2 font-mono text-xs leading-5 text-muted">
                  {cited.content
                    .split("\n")
                    .slice(Math.max(0, citedFile.line - 3), citedFile.line + 5)
                    .join("\n")}
                </pre>
              ) : null}
            </EvidenceCard>
          ) : (
            <p data-testid="card-reason" className="text-[15px] leading-relaxed text-body">
              {card?.reason ?? cardEmpty}
            </p>
          )}
          {searchDetailsOn ? <SearchDetailsPanel /> : null}
          <AnswerHistory onOpenCited={onOpenCited} overlay={overlay} />
        </div>
        <div className="shrink-0 space-y-3 px-5 py-4">
          {/* Not in the floating window: that one is on screen during the call, and has no room to spare. */}
          {compact ? null : <CodeHeavyHint />}
          <BetaSearchScopeNote spaceName={pack.name} sourceCount={indexedFileCount} ready={searchReady} />
          {chips.length > 0 ? (
            <>
              <p className="ground-hint">Try another question</p>
              <div className="card-chips">
                {chips.map((q) => (
                  <button
                    key={q}
                    type="button"
                    disabled={!searchReady}
                    data-current={theySaid && q.toLowerCase() === theySaid.toLowerCase() ? "true" : undefined}
                    onClick={() => void search(q)}
                    className="ground-chip text-xs disabled:opacity-40"
                  >
                    {q}
                  </button>
                ))}
              </div>
            </>
          ) : null}
          <ProofLine />
        </div>
      </div>
    </section>
  );
}
