"use client";

import { useMemo } from "react";
import { StandupDialog } from "@/components/standup-dialog";
import { useMeetHint } from "@/lib/store";
import { extractEntriesFromPackFiles } from "@/lib/activity-log/index-bridge";
import type { RepoCommit } from "@/lib/standup/types";

/**
 * Standup dialog rendered at cockpit level.
 * This ensures the dialog doesn't unmount when the mobile utility menu closes.
 */
export function CockpitStandupDialog() {
  const standupDialogOpen = useMeetHint((s) => s.standupDialogOpen);
  const setStandupDialogOpen = useMeetHint((s) => s.setStandupDialogOpen);
  const pack = useMeetHint((s) => s.pack);

  const commits: RepoCommit[] = useMemo(
    () =>
      pack.commits.map((c) => ({
        sha: c.sha,
        message: c.message,
        author: c.author,
        date: c.date,
        files: c.files,
      })),
    [pack.commits],
  );

  const activityLogEntries = useMemo(
    () => extractEntriesFromPackFiles(pack.files),
    [pack.files],
  );

  return (
    <StandupDialog
      open={standupDialogOpen}
      onClose={() => setStandupDialogOpen(false)}
      commits={commits}
      activityLogEntries={activityLogEntries}
    />
  );
}
