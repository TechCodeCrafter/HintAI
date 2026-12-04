"use client";

import { useState } from "react";
import { ClipboardList } from "lucide-react";
import { StandupDialog } from "@/components/standup-dialog";
import { useMeetHint } from "@/lib/store";

type StandupButtonProps = {
  className?: string;
  iconOnly?: boolean;
};

export function StandupButton({ className, iconOnly }: StandupButtonProps) {
  const [open, setOpen] = useState(false);
  const pack = useMeetHint((s) => s.pack);

  return (
    <>
      <button
        type="button"
        className={className}
        aria-label="Standup draft"
        title="Generate standup draft"
        onClick={() => setOpen(true)}
      >
        <ClipboardList className="size-4" />
        {!iconOnly && <span className="ml-2">Standup</span>}
      </button>
      <StandupDialog
        open={open}
        onClose={() => setOpen(false)}
        commits={pack.commits}
        activityLogEntries={undefined}
      />
    </>
  );
}
