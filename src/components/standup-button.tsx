"use client";

import { ClipboardList } from "lucide-react";
import { useMeetHint } from "@/lib/store";

type StandupButtonProps = {
  className?: string;
  iconOnly?: boolean;
};

/**
 * Button that opens the standup dialog.
 * The dialog itself is rendered at cockpit level (see CockpitStandupDialog)
 * so it doesn't unmount when the mobile menu closes.
 */
export function StandupButton({ className, iconOnly }: StandupButtonProps) {
  const setStandupDialogOpen = useMeetHint((s) => s.setStandupDialogOpen);

  return (
    <button
      type="button"
      className={className}
      aria-label="Standup draft"
      title="Generate standup draft"
      onClick={() => setStandupDialogOpen(true)}
    >
      <ClipboardList className="size-4" />
      {!iconOnly && <span className="ml-2">Standup</span>}
    </button>
  );
}
