"use client";

import { useCallback, useEffect, useState } from "react";
import { Calendar, Check, Copy, RefreshCw, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";
import { getActivityLogRepository } from "@/lib/activity-log/repository";
import type { ActivityLogEntry } from "@/lib/activity-log/types";
import { generateStandup, type GenerateStandupResult } from "@/lib/standup/generate";
import { commitsFromLast24Hours } from "@/lib/standup/types";
import { useMeetHint } from "@/lib/store";

export function StandupPanel({ className }: { className?: string }) {
  const pack = useMeetHint((s) => s.pack);
  const selectedModelId = useMeetHint((s) => s.selectedModelId);

  const [entries, setEntries] = useState<ActivityLogEntry[]>([]);
  const [result, setResult] = useState<GenerateStandupResult | null>(null);
  const [generating, setGenerating] = useState(false);
  const [copied, setCopied] = useState(false);

  const loadEntries = useCallback(async () => {
    try {
      const repo = getActivityLogRepository();
      const rows = await repo.listSince(Date.now() - 24 * 60 * 60 * 1000);
      setEntries(rows);
    } catch {
      setEntries([]);
    }
  }, []);

  useEffect(() => {
    void loadEntries();
  }, [loadEntries]);

  const recentCommits = commitsFromLast24Hours(pack.commits);
  const hasInput = recentCommits.length > 0 || entries.length > 0;

  async function handleGenerate() {
    if (generating) return;
    setGenerating(true);
    setResult(null);

    try {
      const outcome = await generateStandup(
        {
          commits: pack.commits,
          activityEntries: entries,
          spaceName: pack.name,
        },
        { modelId: selectedModelId },
      );
      setResult(outcome);
    } finally {
      setGenerating(false);
    }
  }

  function handleCopy() {
    if (!result?.ok || !result.result.draft) return;
    void navigator.clipboard.writeText(result.result.draft);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }

  return (
    <section
      className={cn("flex flex-col gap-4 rounded-lg border border-line bg-surface p-4", className)}
      data-testid="standup-panel"
    >
      <header className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Sparkles className="size-4 text-accent" />
          <h3 className="text-sm font-semibold text-fg">Daily Standup</h3>
        </div>
        <span className="text-xs text-muted">
          {recentCommits.length} commit{recentCommits.length !== 1 ? "s" : ""} ·{" "}
          {entries.length} note{entries.length !== 1 ? "s" : ""} (24h)
        </span>
      </header>

      {result?.ok ? (
        <div className="space-y-3">
          <div
            className="rounded-lg bg-accent-soft p-3"
            data-testid="standup-draft"
          >
            <p className="mb-2 text-xs font-medium uppercase tracking-wide text-accent">
              Draft from your notes
            </p>
            <p className="whitespace-pre-wrap text-sm leading-relaxed text-fg">
              {result.result.draft}
            </p>
            {result.result.modelName ? (
              <p className="mt-2 text-xs text-muted">
                Generated with {result.result.modelName}
              </p>
            ) : null}
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="quiet"
              size="sm"
              onClick={handleCopy}
              disabled={copied}
            >
              {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
              {copied ? "Copied" : "Copy"}
            </Button>
            <Button
              type="button"
              variant="quiet"
              size="sm"
              onClick={() => void handleGenerate()}
              disabled={generating}
            >
              <RefreshCw className={cn("size-3.5", generating && "animate-spin")} />
              Regenerate
            </Button>
          </div>
        </div>
      ) : result && !result.ok ? (
        <div className="space-y-3">
          <p className="text-sm text-body" data-testid="standup-error">
            {result.reason}
          </p>
          <Button
            type="button"
            size="sm"
            onClick={() => void handleGenerate()}
            disabled={generating || !hasInput}
          >
            <RefreshCw className={cn("size-3.5", generating && "animate-spin")} />
            Try again
          </Button>
        </div>
      ) : (
        <div className="space-y-3">
          <p className="text-sm text-body">
            {hasInput
              ? "Generate a 3-line standup draft from your recent commits and activity notes."
              : "No commits or activity notes from the last 24 hours. Add an activity note first."}
          </p>
          <Button
            type="button"
            size="sm"
            onClick={() => void handleGenerate()}
            disabled={generating || !hasInput}
            data-testid="standup-generate"
          >
            {generating ? (
              <RefreshCw className="size-3.5 animate-spin" />
            ) : (
              <Calendar className="size-3.5" />
            )}
            {generating ? "Generating..." : "Generate standup"}
          </Button>
        </div>
      )}
    </section>
  );
}
