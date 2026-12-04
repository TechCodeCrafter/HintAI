"use client";

import { useEffect, useId, useState } from "react";
import { ClipboardList, Copy, Check, Loader2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { generateStandup, commitsFromLast24Hours } from "@/lib/standup/generate";
import type { StandupDraft, StandupInput } from "@/lib/standup/types";

type StandupDialogProps = {
  open: boolean;
  onClose: () => void;
  commits: StandupInput["commits"];
  activityLogEntries?: StandupInput["activityLogEntries"];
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

  async function handleGenerate() {
    setGenerating(true);
    setError(null);
    setDraft(null);

    const recentCommits = commitsFromLast24Hours(commits);
    const result = await generateStandup({
      commits: recentCommits,
      activityLogEntries,
    });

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
    onClose();
  }

  if (!open) return null;

  const recentCommits = commitsFromLast24Hours(commits);
  const hasContent = recentCommits.length > 0 || (activityLogEntries?.length ?? 0) > 0;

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
          {!draft && !error && (
            <div className="space-y-3">
              <div className="rounded-lg border border-line bg-surface p-3">
                <p className="text-sm text-muted">
                  {recentCommits.length} commit{recentCommits.length !== 1 ? "s" : ""} and{" "}
                  {activityLogEntries?.length ?? 0} note{(activityLogEntries?.length ?? 0) !== 1 ? "s" : ""}{" "}
                  from the last 24 hours.
                </p>
              </div>

              <Button
                onClick={() => void handleGenerate()}
                disabled={generating || !hasContent}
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

              {!hasContent && (
                <p className="text-center text-xs text-muted">
                  No commits or notes from the last 24 hours.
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
