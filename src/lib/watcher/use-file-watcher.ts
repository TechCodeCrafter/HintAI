/**
 * React hook for the file watcher.
 *
 * Connects the file watcher to the store, triggering re-index when files
 * change. The watcher starts when a folder is loaded via the File System
 * Access API picker and stops when the space changes or watcher is disabled.
 *
 * Key behaviors:
 * - Listen guard: Never swaps pack while Listen is armed (canSwapPack)
 * - Deferred changes: Queued when Listen is armed, replayed when disarmed
 * - Handle in store: Kept in zustand so Watch button renders after pick
 * - No persistence without handle: enabled state clears on reload
 * - Space binding: Watcher is bound to the spaceId that opened the folder
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { useMeetHint } from "../store.ts";
import { getFileWatcher, type FileWatcherState, type WatcherLog } from "./file-watcher.ts";
import type { DirectoryLike } from "../repo/folder.ts";

export type UseFileWatcherReturn = {
  state: FileWatcherState;
  enabled: boolean;
  hasHandle: boolean;
  start: (handle: DirectoryLike) => void;
  stop: () => void;
  toggle: () => void;
  forceCheck: () => void;
  logs: WatcherLog[];
};

export function useFileWatcher(): UseFileWatcherReturn {
  const [state, setState] = useState<FileWatcherState>(() => getFileWatcher().state);
  const watcherHandle = useMeetHint((s) => s.watcherHandle);
  const watcherEnabled = useMeetHint((s) => s.watcherEnabled);
  const watcherSpaceId = useMeetHint((s) => s.watcherSpaceId);
  const setWatcherHandle = useMeetHint((s) => s.setWatcherHandle);
  const setWatcherEnabled = useMeetHint((s) => s.setWatcherEnabled);
  const refreshChangedFiles = useMeetHint((s) => s.refreshChangedFiles);
  const activeSpaceId = useMeetHint((s) => s.activeSpaceId);
  const armed = useMeetHint((s) => s.armed);

  // Track previous armed state with useRef to detect armed->false transition
  const prevArmedRef = useRef(armed);

  useEffect(() => {
    // When Listen disarms (armed goes false), resume any deferred file changes
    if (prevArmedRef.current && !armed) {
      getFileWatcher().resumeDeferred();
    }
    prevArmedRef.current = armed;
  }, [armed]);

  // Stop watcher if space changes from the bound space
  useEffect(() => {
    if (watcherSpaceId && activeSpaceId !== watcherSpaceId) {
      console.log(`[file-watcher] Space changed, stopping watcher`);
      getFileWatcher().stop();
      setState(getFileWatcher().state);
    }
  }, [activeSpaceId, watcherSpaceId]);

  useEffect(() => {
    const watcher = getFileWatcher();

    // Don't start if space differs from bound space
    if (watcherSpaceId && activeSpaceId !== watcherSpaceId) {
      watcher.stop();
      setState(watcher.state);
      return;
    }

    if (!watcherEnabled || !watcherHandle) {
      watcher.stop();
      setState(watcher.state);
      return;
    }

    // Capture the spaceId at start time for binding
    const boundSpaceId = watcherSpaceId;

    void watcher.start(watcherHandle, {
      onChangesDetected: (paths) => {
        console.log("[file-watcher] Changes detected:", paths);
        setState(watcher.state);
      },
      onReindexTriggered: (paths) => {
        console.log("[file-watcher] Re-index triggered for:", paths);
        setState(watcher.state);
        if (activeSpaceId && watcherHandle) {
          void (async () => {
            const result = await refreshChangedFiles(watcherHandle, paths, boundSpaceId);
            // If refresh was aborted, re-queue paths for later
            if (result.abortedPaths && result.abortedPaths.length > 0) {
              const reason = result.reason === "not-ready" ? "not-ready" : "armed";
              console.log(`[file-watcher] Re-queuing ${result.abortedPaths.length} aborted path(s) (${reason})`);
              watcher.requeuePaths(result.abortedPaths, reason);
            }
          })();
        }
      },
      onError: (error) => {
        console.warn("[file-watcher] Error:", error);
        setState(watcher.state);
      },
      onLog: () => {
        setState(watcher.state);
      },
      canSwapPack: () => {
        // Never swap pack while Listen is armed
        return !useMeetHint.getState().armed;
      },
    });

    setState(watcher.state);

    return () => {
      watcher.stop();
    };
  }, [watcherEnabled, watcherHandle, watcherSpaceId, activeSpaceId, refreshChangedFiles]);

  const start = useCallback(
    (handle: DirectoryLike) => {
      setWatcherHandle(handle);
      setWatcherEnabled(true);
    },
    [setWatcherHandle, setWatcherEnabled],
  );

  const stop = useCallback(() => {
    getFileWatcher().stop();
    setWatcherEnabled(false);
    setState(getFileWatcher().state);
  }, [setWatcherEnabled]);

  const toggle = useCallback(() => {
    if (watcherEnabled) {
      stop();
    } else if (watcherHandle) {
      setWatcherEnabled(true);
    }
  }, [watcherEnabled, watcherHandle, stop, setWatcherEnabled]);

  const forceCheck = useCallback(() => {
    getFileWatcher().forceCheck();
  }, []);

  return {
    state,
    enabled: watcherEnabled,
    hasHandle: watcherHandle !== null,
    start,
    stop,
    toggle,
    forceCheck,
    logs: state.logs,
  };
}

/**
 * Set the watcher handle from outside the hook (e.g., folder picker).
 * This is a convenience for the folder picker integration.
 */
export function setWatcherHandle(handle: DirectoryLike | null): void {
  useMeetHint.getState().setWatcherHandle(handle);
}

/**
 * Get the current watcher handle.
 */
export function getWatcherHandle(): DirectoryLike | null {
  return useMeetHint.getState().watcherHandle;
}
