"use client";

import { useState } from "react";
import { Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";
import { recordBetaFeedback } from "@/lib/instrumentation/beta-telemetry";
import { isFlightRecorder } from "@/lib/debug";
import { recordAnswerFeedback } from "@/lib/instrumentation/flight-recorder";
import type { AnswerTier } from "@/lib/search/answer-route";

type HelpedFeedbackProps = {
  traceId: string;
  answerId?: string;
  tier: AnswerTier;
  latencyMs: number;
  workspaceId?: string;
  spaceId?: string;
  sourceIds?: string[];
};

/**
 * Simple "Helped / Didn't help" feedback buttons.
 * Records positive or negative feedback without requiring detailed categorization.
 */
export function HelpedFeedback({
  traceId,
  answerId,
  tier,
  latencyMs,
  workspaceId,
  spaceId,
  sourceIds,
}: HelpedFeedbackProps) {
  const [sent, setSent] = useState<"helped" | "didnt-help" | null>(null);

  function submitHelped() {
    recordBetaFeedback({
      traceId,
      answerId,
      workspaceId,
      spaceId,
      sourceIds,
      tier,
      latencyMs,
      result: "useful",
    });
    if (isFlightRecorder()) {
      recordAnswerFeedback({
        answerId: answerId ?? traceId,
        reason: "other",
        tier,
        latencyMs,
        result: "useful",
      });
    }
    setSent("helped");
  }

  function submitDidntHelp() {
    recordBetaFeedback({
      traceId,
      answerId,
      workspaceId,
      spaceId,
      sourceIds,
      tier,
      latencyMs,
      result: "not-useful",
      failureCategory: "other",
    });
    if (isFlightRecorder()) {
      recordAnswerFeedback({
        answerId: answerId ?? traceId,
        reason: "other",
        tier,
        latencyMs,
        result: "not-useful",
        failureCategory: "other",
      });
    }
    setSent("didnt-help");
  }

  if (sent) {
    return (
      <div className="inline-flex items-center gap-1 text-xs text-muted" data-testid="helped-feedback-sent">
        <Check className="size-3.5 text-ok" />
        <span>Thanks for your feedback</span>
      </div>
    );
  }

  return (
    <div className="inline-flex items-center gap-2" data-testid="helped-feedback">
      <span className="text-xs text-muted">Did this help?</span>
      <div className="inline-flex items-center gap-1">
        <Button
          type="button"
          variant="quiet"
          size="sm"
          data-testid="helped-feedback-yes"
          onClick={submitHelped}
          className={cn("text-xs", sent === "helped" && "text-ok")}
        >
          Helped
        </Button>
        <span className="text-muted">/</span>
        <Button
          type="button"
          variant="quiet"
          size="sm"
          data-testid="helped-feedback-no"
          onClick={submitDidntHelp}
          className="text-xs"
        >
          Didn't help
        </Button>
      </div>
    </div>
  );
}
