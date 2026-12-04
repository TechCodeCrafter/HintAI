/**
 * Hook to sync activity log entries to the pack when the space changes.
 * Runs on initial load, space switch, and pack reset.
 */
import { useEffect, useRef } from "react";
import { useMeetHint } from "@/lib/store";
import { getActivityLogRepository } from "./repository";

/** Monotonic token to detect stale loads. */
let loadEpoch = 0;

/**
 * Loads activity log entries for the given space and updates the pack.
 * Called on initial load, space switch, and pack reset.
 * Uses an epoch token to prevent stale loads from merging into the wrong space.
 */
export async function loadActivityLogForSpace(
  spaceId: string | null,
  requestEpoch?: number,
): Promise<void> {
  try {
    const repo = getActivityLogRepository();
    const entries = spaceId ? await repo.listForSpace(spaceId) : [];
    
    // After the await, check if the space changed (stale load)
    const currentSpaceId = useMeetHint.getState().activeSpaceId;
    if (requestEpoch !== undefined && requestEpoch !== loadEpoch) {
      // A newer load was started; discard this one
      return;
    }
    if (currentSpaceId !== spaceId) {
      // Space changed during the load; don't merge wrong entries
      return;
    }
    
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
      const epoch = ++loadEpoch;
      void loadActivityLogForSpace(activeSpaceId, epoch);
    }
  }, [activeSpaceId, contextStatus, packId]);
}
