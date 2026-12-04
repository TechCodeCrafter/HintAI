"use client";

import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ActivityLogPanel } from "@/components/activity-log-panel";
import type { ActivityLogEntry } from "@/lib/activity-log/types";

export function ActivityLogDialog({
  open,
  onClose,
  spaceId,
  onEntriesChange,
}: {
  open: boolean;
  onClose: () => void;
  spaceId?: string;
  onEntriesChange?: (entries: ActivityLogEntry[]) => void;
}) {
  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Activity Log"
      data-testid="activity-log-dialog"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="relative mx-4 max-h-[80vh] w-full max-w-lg overflow-auto rounded-xl bg-surface p-6 shadow-xl">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="absolute right-3 top-3"
          aria-label="Close"
          onClick={onClose}
        >
          <X className="size-4" />
        </Button>
        <ActivityLogPanel spaceId={spaceId} onEntriesChange={onEntriesChange} />
      </div>
    </div>
  );
}
