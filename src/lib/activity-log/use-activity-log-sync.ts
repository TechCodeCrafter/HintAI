/**
 * Hook to sync activity log entries to the pack when the space changes.
 * Runs on initial load, space switch, and pack reset.
 */
import { useEffect, useRef } from "react";
import { useMeetHint } from "@/lib/store";
import { getActivityLogRepository } from "./repository";

/**
 * Loads activity log entries for the given space and updates the pack.
 * Called on initial load, space switch, and pack reset.
 */
async function loadActivityLogForSpace(spaceId: string | null): Promise<void> {
  try {
    const repo = getActivityLogRepository();
    const entries = spaceId ? await repo.listForSpace(spaceId) : [];
    useMeetHint.getState().updateActivityLogFiles(entries);
  } catch {
    // Repository not available (e.g., no bound account)
  }
}

/**
 * Syncs activity log entries to the pack whenever the active space changes.
 * Also runs on mount to ensure entries are loaded on initial page load.
 */
export function useActivityLogSync(): void {
  const activeSpaceId = useMeetHint((s) => s.activeSpaceId);
  const contextStatus = useMeetHint((s) => s.contextStatus);
  const packId = useMeetHint((s) => s.pack.id);
  
  // Track previous values to detect changes
  const prevRef = useRef<{ spaceId: string | null; packId: string }>({
    spaceId: null,
    packId: "",
  });

  useEffect(() => {
    // Only load when context is ready
    if (contextStatus !== "ready") return;
    
    const prev = prevRef.current;
    const spaceChanged = prev.spaceId !== activeSpaceId;
    const packChanged = prev.packId !== packId;
    
    // Load on space change, pack change (reset), or initial mount
    if (spaceChanged || packChanged || prev.packId === "") {
      prevRef.current = { spaceId: activeSpaceId, packId };
      void loadActivityLogForSpace(activeSpaceId);
    }
  }, [activeSpaceId, contextStatus, packId]);
}
