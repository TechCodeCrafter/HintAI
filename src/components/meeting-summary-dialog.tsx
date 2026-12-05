"use client";

import { useId, useState } from "react";
import { Copy, Check, Loader2, X, FileText, Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { generateMeetingSummary, downloadMeetingSummary } from "@/lib/meeting-summary/generate";
import type { MeetingRecord } from "@/lib/audit/types";

type MeetingSummaryDialogProps = {
  open: boolean;
  onClose: () => void;
  meeting: MeetingRecord;
};

export function MeetingSummaryDialog({ open, onClose, meeting }: MeetingSummaryDialogProps) {
  const titleId = useId();
  const [generating, setGenerating] = useState(false);
  const [summary, setSummary] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  async function handleGenerate() {
    setGenerating(true);
    setError(null);
    setSummary(null);

    const result = await generateMeetingSummary(meeting);

    setGenerating(false);

    if (result.ok) {
      setSummary(result.summary);
    } else {
      setError(result.reason);
    }
  }

  async function handleCopy() {
    if (!summary) return;
    try {
      await navigator.clipboard.writeText(summary);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard access failed
    }
  }

  function handleDownload() {
    if (!summary) return;
    downloadMeetingSummary(summary, meeting);
  }

  function handleClose() {
    setSummary(null);
    setError(null);
    onClose();
  }

  if (!open) return null;

  const claimCount = meeting.claims.length;
  const answerCount = meeting.answerHistory?.length ?? 0;
  const hasContent = claimCount > 0 || answerCount > 0;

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
            <FileText className="size-4" />
            Meeting Summary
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
          Generate an AI summary of your meeting.
        </p>

        <div className="mt-4 space-y-4">
          {!summary && !error && (
            <div className="space-y-3">
              <div className="rounded-lg border border-line bg-surface p-3">
                <p className="text-sm font-medium text-fg">{meeting.name}</p>
                <p className="mt-1 text-xs text-muted">
                  {claimCount} claim{claimCount !== 1 ? "s" : ""}
                  {answerCount > 0 && (
                    <> and {answerCount} Q&A{answerCount !== 1 ? "s" : ""}</>
                  )}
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
                  "Generate Summary"
                )}
              </Button>

              {!hasContent && (
                <p className="text-center text-xs text-muted">
                  No claims or questions to summarize.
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

          {summary && (
            <div className="space-y-3">
              <div className="rounded-lg border border-line bg-surface p-4">
                <p className="whitespace-pre-wrap text-sm leading-relaxed text-fg">{summary}</p>
              </div>

              <div className="flex gap-2">
                <Button variant="quiet" size="sm" onClick={() => void handleCopy()} className="flex-1">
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
                <Button variant="quiet" size="sm" onClick={handleDownload} className="flex-1">
                  <Download className="size-3.5" />
                  Download
                </Button>
              </div>

              <div className="flex gap-2">
                <Button
                  variant="quiet"
                  onClick={() => {
                    setSummary(null);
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
