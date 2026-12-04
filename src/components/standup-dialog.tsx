"use client";

import { useEffect, useId, useState } from "react";
import { ClipboardList, Copy, Check, Loader2, X, AlertTriangle, User } from "lucide-react";
import { Button } from "@/components/ui/button";
import { 
  generateStandup, 
  commitsFromLast24Hours, 
  filterCommitsByAuthor,
  detectAuthor,
  commitsFromMostRecentDay,
} from "@/lib/standup/generate";
import type { StandupDraft, RepoCommit, STANDUP_CONSENT_KEY, STANDUP_AUTHOR_KEY } from "@/lib/standup/types";

const CONSENT_KEY = "meethint.standup.consentAcknowledged";
const AUTHOR_KEY = "meethint.standup.preferredAuthor";

function readConsent(): boolean {
  try {
    return localStorage.getItem(CONSENT_KEY) === "true";
  } catch {
    return false;
  }
}

function writeConsent(): void {
  try {
    localStorage.setItem(CONSENT_KEY, "true");
  } catch {
    // Storage not available
  }
}

function readPreferredAuthor(): string | null {
  try {
    return localStorage.getItem(AUTHOR_KEY);
  } catch {
    return null;
  }
}

function writePreferredAuthor(author: string): void {
  try {
    localStorage.setItem(AUTHOR_KEY, author);
  } catch {
    // Storage not available
  }
}

type StandupDialogProps = {
  open: boolean;
  onClose: () => void;
  commits: RepoCommit[];
  activityLogEntries?: Array<{ content: string; createdAt: number }>;
};

export function StandupDialog({
  open,
  onClose,
  commits,
  activityLogEntries,
}: StandupDialogProps) {
  const titleId = useId();
  const [generating, setGenerating] = useState(false);
  const [draft, setDraft] = useState<StandupDraft | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [consentAcknowledged, setConsentAcknowledged] = useState(readConsent);
  const [useMostRecentDay, setUseMostRecentDay] = useState(false);

  // Detect author from commits or use saved preference
  const detectedAuthor = detectAuthor(commits);
  const preferredAuthor = readPreferredAuthor();
  const author = preferredAuthor ?? detectedAuthor ?? "Unknown";

  // Filter commits by author
  const authorCommits = filterCommitsByAuthor(commits, author);
  const recentCommits = commitsFromLast24Hours(authorCommits);
  const mostRecentDayResult = commitsFromMostRecentDay(authorCommits);

  const hasRecentCommits = recentCommits.length > 0;
  const hasAnyCommits = authorCommits.length > 0;
  const hasNotes = (activityLogEntries?.length ?? 0) > 0;

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        handleClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open]);

  function handleAcknowledgeConsent() {
    writeConsent();
    setConsentAcknowledged(true);
  }

  async function handleGenerate() {
    setGenerating(true);
    setError(null);
    setDraft(null);

    // Save the author preference
    writePreferredAuthor(author);

    const result = await generateStandup(
      {
        commits,
        authorFilter: author,
        activityLogEntries,
      },
      { useMostRecentDay },
    );

    setGenerating(false);

    if (result.ok) {
      setDraft(result.draft);
    } else {
      setError(result.reason);
    }
  }

  async function handleCopy() {
    if (!draft) return;
    try {
      await navigator.clipboard.writeText(draft.text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard access failed
    }
  }

  function handleClose() {
    setDraft(null);
    setError(null);
    setUseMostRecentDay(false);
    onClose();
  }

  if (!open) return null;

  return (
    <div className="key-settings-backdrop" role="presentation" onClick={handleClose}>
      <div
        className="key-settings"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-line pb-3">
          <h2 id={titleId} className="flex items-center gap-2 text-sm font-semibold text-fg">
            <ClipboardList className="size-4" />
            Standup Draft
          </h2>
          <button
            type="button"
            aria-label="Close"
            className="rounded p-1 text-muted hover:bg-line hover:text-fg"
            onClick={handleClose}
          >
            <X className="size-4" />
          </button>
        </div>

        <p className="mt-2 text-xs text-muted">
          Generate a 3-line standup from your recent commits and notes.
        </p>

        <div className="mt-4 space-y-4">
          {/* Consent notice - shown before first generate */}
          {!consentAcknowledged && !draft && !error && (
            <div className="space-y-3">
              <div className="rounded-lg border border-warn/40 bg-warn/5 p-3">
                <div className="flex gap-2">
                  <AlertTriangle className="size-4 shrink-0 text-warn" />
                  <div className="space-y-2">
                    <p className="text-sm font-medium text-fg">Data sent to model provider</p>
                    <p className="text-xs text-muted">
                      Generating a standup sends your commit messages, file paths, and notes 
                      to the configured model provider (xAI, OpenAI, or Anthropic).
                    </p>
                  </div>
                </div>
              </div>
              <Button onClick={handleAcknowledgeConsent} className="w-full">
                I understand, continue
              </Button>
            </div>
          )}

          {/* Main content - shown after consent */}
          {consentAcknowledged && !draft && !error && (
            <div className="space-y-3">
              {/* Author info */}
              <div className="flex items-center gap-2 text-xs text-muted">
                <User className="size-3.5" />
                <span>Filtering commits by: <span className="font-medium text-fg">{author}</span></span>
              </div>

              <div className="rounded-lg border border-line bg-surface p-3">
                {hasRecentCommits ? (
                  <p className="text-sm text-muted">
                    {recentCommits.length} commit{recentCommits.length !== 1 ? "s" : ""}{" "}
                    {hasNotes && <>and {activityLogEntries?.length} note{(activityLogEntries?.length ?? 0) !== 1 ? "s" : ""} </>}
                    from the last 24 hours.
                  </p>
                ) : (
                  <div className="space-y-2">
                    <p className="text-sm text-muted">
                      No commits from the last 24 hours.
                    </p>
                    {mostRecentDayResult && (
                      <p className="text-xs text-muted">
                        Most recent: {mostRecentDayResult.commits.length} commit{mostRecentDayResult.commits.length !== 1 ? "s" : ""}{" "}
                        on {mostRecentDayResult.date.toLocaleDateString(undefined, { weekday: "long", month: "short", day: "numeric" })}.
                      </p>
                    )}
                  </div>
                )}
              </div>

              {/* Option to use most recent day */}
              {!hasRecentCommits && mostRecentDayResult && (
                <label className="flex items-center gap-2 text-xs text-muted">
                  <input
                    type="checkbox"
                    checked={useMostRecentDay}
                    onChange={(e) => setUseMostRecentDay(e.target.checked)}
                    className="size-3.5 rounded border-line"
                  />
                  Use most recent day with commits
                </label>
              )}

              <Button
                onClick={() => void handleGenerate()}
                disabled={generating || (!hasRecentCommits && !useMostRecentDay && !hasNotes)}
                className="w-full"
              >
                {generating ? (
                  <>
                    <Loader2 className="size-4 animate-spin" />
                    Generating...
                  </>
                ) : (
                  "Generate Draft"
                )}
              </Button>

              {!hasRecentCommits && !useMostRecentDay && !hasNotes && (
                <p className="text-center text-xs text-muted">
                  Nothing to report yet.
                </p>
              )}
            </div>
          )}

          {error && (
            <div className="space-y-3">
              <div className="rounded-lg border border-warn/40 bg-warn/5 p-3">
                <p className="text-sm text-fg">{error}</p>
              </div>
              <Button variant="quiet" onClick={() => setError(null)} className="w-full">
                Try again
              </Button>
            </div>
          )}

          {draft && (
            <div className="space-y-3">
              <div className="relative">
                <div className="absolute -top-2 left-3 bg-bg px-1">
                  <span className="text-xs font-medium text-warn">DRAFT</span>
                </div>
                <div className="rounded-lg border-2 border-dashed border-warn/40 bg-surface p-4">
                  <p className="whitespace-pre-wrap text-sm leading-relaxed text-fg">
                    {draft.text}
                  </p>
                </div>
              </div>

              <div className="flex items-center justify-between">
                <p className="text-xs text-muted">
                  Based on {draft.sources.commitCount} commit{draft.sources.commitCount !== 1 ? "s" : ""}
                  {draft.sources.activityLogCount > 0 && (
                    <> and {draft.sources.activityLogCount} note{draft.sources.activityLogCount !== 1 ? "s" : ""}</>
                  )}
                  {" "}by {draft.author}
                </p>
                <Button variant="quiet" size="sm" onClick={() => void handleCopy()}>
                  {copied ? (
                    <>
                      <Check className="size-3.5" />
                      Copied
                    </>
                  ) : (
                    <>
                      <Copy className="size-3.5" />
                      Copy
                    </>
                  )}
                </Button>
              </div>

              <div className="flex gap-2">
                <Button
                  variant="quiet"
                  onClick={() => {
                    setDraft(null);
                    void handleGenerate();
                  }}
                  disabled={generating}
                  className="flex-1"
                >
                  Regenerate
                </Button>
                <Button onClick={handleClose} className="flex-1">
                  Done
                </Button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
