/**
 * React hook for the file watcher.
 *
 * Connects the file watcher to the store, triggering re-index when files
 * change. The watcher starts when a folder is loaded via the File System
 * Access API picker and stops when the space changes or watcher is disabled.
 */
import { useEffect, useState } from "react";
import { useMeetHint } from "../store.ts";
import { getFileWatcher, type FileWatcherState, type WatcherLog } from "./file-watcher.ts";
import type { DirectoryLike } from "../repo/folder.ts";

export type UseFileWatcherReturn = {
  state: FileWatcherState;
  enabled: boolean;
  start: (handle: DirectoryLike) => void;
  stop: () => void;
  toggle: () => void;
  forceCheck: () => void;
  logs: WatcherLog[];
};

const WATCHER_ENABLED_KEY = "meethint.fileWatcher";

function readWatcherEnabled(): boolean {
  try {
    return typeof localStorage !== "undefined" && localStorage.getItem(WATCHER_ENABLED_KEY) === "on";
  } catch {
    return false;
  }
}

function writeWatcherEnabled(value: boolean): void {
  try {
    if (typeof localStorage === "undefined") return;
    if (value) localStorage.setItem(WATCHER_ENABLED_KEY, "on");
    else localStorage.removeItem(WATCHER_ENABLED_KEY);
  } catch {
    /* ignore */
  }
}

let storedHandle: DirectoryLike | null = null;

export function setWatcherHandle(handle: DirectoryLike | null): void {
  storedHandle = handle;
}

export function getWatcherHandle(): DirectoryLike | null {
  return storedHandle;
}

export function useFileWatcher(): UseFileWatcherReturn {
  const [state, setState] = useState<FileWatcherState>(() => getFileWatcher().state);
  const [enabled, setEnabled] = useState(readWatcherEnabled);
  const refreshSpaceIndex = useMeetHint((s) => s.activateSpace);
  const activeSpaceId = useMeetHint((s) => s.activeSpaceId);

  useEffect(() => {
    const watcher = getFileWatcher();
    const handle = storedHandle;

    if (!enabled || !handle) {
      watcher.stop();
      setState(watcher.state);
      return;
    }

    void watcher.start(handle, {
      onChangesDetected: (paths) => {
        console.log("[file-watcher] Changes detected:", paths);
        setState(watcher.state);
      },
      onReindexTriggered: (paths) => {
        console.log("[file-watcher] Re-index triggered for:", paths);
        setState(watcher.state);
        if (activeSpaceId) {
          void refreshSpaceIndex(activeSpaceId);
        }
      },
      onError: (error) => {
        console.warn("[file-watcher] Error:", error);
        setState(watcher.state);
      },
      onLog: () => {
        setState(watcher.state);
      },
    });

    setState(watcher.state);

    return () => {
      watcher.stop();
    };
  }, [enabled, activeSpaceId, refreshSpaceIndex]);

  const start = (handle: DirectoryLike) => {
    storedHandle = handle;
    setEnabled(true);
    writeWatcherEnabled(true);
  };

  const stop = () => {
    getFileWatcher().stop();
    setEnabled(false);
    writeWatcherEnabled(false);
    setState(getFileWatcher().state);
  };

  const toggle = () => {
    if (enabled) {
      stop();
    } else if (storedHandle) {
      start(storedHandle);
    }
  };

  const forceCheck = () => {
    getFileWatcher().forceCheck();
  };

  return {
    state,
    enabled,
    start,
    stop,
    toggle,
    forceCheck,
    logs: state.logs,
  };
}
