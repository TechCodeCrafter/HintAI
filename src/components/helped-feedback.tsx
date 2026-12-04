"use client";

import { useState } from "react";
import { Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { recordBetaFeedback, type NegativeFeedbackCategory } from "@/lib/instrumentation/beta-telemetry";
import { isFlightRecorder } from "@/lib/debug";
import { recordAnswerFeedback } from "@/lib/instrumentation/flight-recorder";
import type { AnswerTier } from "@/lib/search/answer-route";
import { getFeedbackRepository } from "@/lib/feedback/repository";
import {
  newFeedbackRecord,
  answerKindFromCard,
  NEGATIVE_REASONS,
  legacyReason,
  type AnswerKind,
} from "@/lib/feedback/types";

export { answerKindFromCard, NEGATIVE_REASONS, legacyReason };

type HelpedFeedbackProps = {
  /** Required: unique answer identifier */
  answerId: string;
  /** Required: answer type for local storage */
  answerKind: AnswerKind;
  tier: AnswerTier;
  latencyMs: number;
  workspaceId?: string;
  /** Required for local storage - feedback is stored per space */
  spaceId: string;
  sourceIds?: string[];
};

/**
 * "Helped / Didn't help" feedback buttons.
 * Shows on every answer card (cited, reasoned, silent).
 * Clicking "Didn't help" opens an 8-reason picker.
 * Records feedback locally per space (upsert by answerId) and to telemetry.
 */
export function HelpedFeedback({
  answerId,
  answerKind,
  tier,
  latencyMs,
  workspaceId,
  spaceId,
  sourceIds,
}: HelpedFeedbackProps) {
  const [showReasons, setShowReasons] = useState(false);
  const [sent, setSent] = useState<"helped" | "didnt-help" | null>(null);

  async function submitHelped() {
    // Mark as sent immediately to prevent double-click sending telemetry twice
    setSent("helped");
    setShowReasons(false);
    
    recordBetaFeedback({
      traceId: answerId,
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
        answerId,
        reason: "helped",
        tier,
        latencyMs,
        result: "useful",
      });
    }
    try {
      const repo = getFeedbackRepository();
      await repo.put(newFeedbackRecord({
        spaceId,
        answerId,
        answerKind,
        result: "helped",
      }));
    } catch {
      // Storage failure doesn't block UI - telemetry already sent
    }
  }

  async function submitDidntHelp(category: NegativeFeedbackCategory) {
    // Mark as sent immediately to prevent double-click sending telemetry twice
    setSent("didnt-help");
    setShowReasons(false);
    
    recordBetaFeedback({
      traceId: answerId,
      answerId,
      workspaceId,
      spaceId,
      sourceIds,
      tier,
      latencyMs,
      result: "not-useful",
      failureCategory: category,
    });
    if (isFlightRecorder()) {
      recordAnswerFeedback({
        answerId,
        reason: legacyReason(category),
        tier,
        latencyMs,
        result: "not-useful",
        failureCategory: category,
      });
    }
    try {
      const repo = getFeedbackRepository();
      await repo.put(newFeedbackRecord({
        spaceId,
        answerId,
        answerKind,
        result: "didnt-help",
        reason: category,
      }));
    } catch {
      // Storage failure doesn't block UI - telemetry already sent
    }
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
    <div className="relative inline-flex items-center gap-2" data-testid="helped-feedback">
      <span className="text-xs text-muted">Did this help?</span>
      <div className="inline-flex items-center gap-1">
        <Button
          type="button"
          variant="quiet"
          size="sm"
          data-testid="helped-feedback-yes"
          onClick={() => void submitHelped()}
          className="text-xs"
        >
          Helped
        </Button>
        <span className="text-muted">/</span>
        <Button
          type="button"
          variant="quiet"
          size="sm"
          data-testid="helped-feedback-no"
          aria-expanded={showReasons}
          onClick={() => setShowReasons((v) => !v)}
          className="text-xs"
        >
          {"Didn't help"}
        </Button>
      </div>
      {showReasons && (
        <div
          className="absolute right-0 top-full z-20 mt-1 min-w-[12rem] rounded-md border border-border bg-surface p-1 shadow-md"
          data-testid="helped-feedback-picker"
          role="menu"
        >
          {NEGATIVE_REASONS.map((reason) => (
            <button
              key={reason.id}
              type="button"
              role="menuitem"
              data-testid={`helped-feedback-reason-${reason.id}`}
              className="block w-full rounded px-2 py-1.5 text-left text-xs text-fg hover:bg-muted/40"
              onClick={() => void submitDidntHelp(reason.id)}
            >
              {reason.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
