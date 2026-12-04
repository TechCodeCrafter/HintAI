"use client";

import { useState } from "react";
import { ClipboardList } from "lucide-react";
import { StandupDialog } from "@/components/standup-dialog";
import { useMeetHint } from "@/lib/store";
import type { RepoCommit } from "@/lib/standup/types";

type StandupButtonProps = {
  className?: string;
  iconOnly?: boolean;
};

export function StandupButton({ className, iconOnly }: StandupButtonProps) {
  const [open, setOpen] = useState(false);
  const pack = useMeetHint((s) => s.pack);

  // Convert pack commits to RepoCommit type
  const commits: RepoCommit[] = pack.commits.map((c) => ({
    sha: c.sha,
    message: c.message,
    author: c.author,
    date: c.date,
    files: c.files,
  }));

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
        commits={commits}
        activityLogEntries={undefined}
      />
    </>
  );
}
