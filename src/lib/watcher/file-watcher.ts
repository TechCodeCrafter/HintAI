/**
 * Local file watcher using the File System Access API.
 *
 * Since the File System Access API doesn't have native file change events,
 * this uses polling to detect changes. When changes are detected in watched
 * file types, it triggers a re-index after a debounce period.
 *
 * The watcher:
 * - Polls recursively, respecting the same skip rules as folder loading
 * - Uses lastModified/size for cheap change detection (no file content reads)
 * - Debounces changes by 2 seconds to batch rapid saves
 * - Has an in-flight guard to prevent overlapping polls
 * - Uses MATERIAL_EXTENSIONS from the loader, not a separate list
 * - Logs each trigger locally for debugging
 *
 * A local mirror script (`scripts/mirror-sync.mjs`) may update this folder
 * with `git pull`. This watcher then re-indexes only the paths that changed.
 * The script owns Git credentials. This watcher only reads files.
 *
 * Safety:
 * - Caps at 10,000 files to prevent runaway scans
 * - Caps at 500MB total to avoid memory issues
 * - Does NOT swap the pack while Listen is armed (caller must check)
 */

import { MATERIAL_EXTENSIONS } from "../material-upload.ts";
import { shouldSkipDirectory, type DirectoryLike } from "../repo/folder.ts";

const POLL_INTERVAL_MS = 3000;
const DEBOUNCE_MS = 2000;
const MAX_FILES = 10_000;
const MAX_TOTAL_BYTES = 500_000_000;

const WATCHED_EXTENSIONS = new Set<string>(MATERIAL_EXTENSIONS);

export type WatcherLog = {
  timestamp: number;
  paths: string[];
  action: "detected" | "reindexed" | "error" | "skipped";
  message?: string;
};

export type FileWatcherState = {
  enabled: boolean;
  watching: boolean;
  lastCheck: number | null;
  changesDetected: number;
  logs: WatcherLog[];
  /** Watcher is paused because Listen is armed */
  pausedForListen: boolean;
};

export type FileSnapshot = {
  path: string;
  lastModified: number;
  size: number;
};

export type WatcherCallbacks = {
  onChangesDetected: (paths: string[]) => void;
  onReindexTriggered: (paths: string[]) => void;
  onError?: (error: Error) => void;
  onLog?: (log: WatcherLog) => void;
  /** Called before swapping pack. Return false to defer the swap (e.g. Listen is armed). */
  canSwapPack?: () => boolean;
};

type DirectoryHandle = DirectoryLike & {
  kind?: "directory";
  getFileHandle?: (name: string) => Promise<{ getFile: () => Promise<File> }>;
  getDirectoryHandle?: (name: string) => Promise<DirectoryHandle>;
  entries?: () => AsyncIterable<[string, DirectoryHandle | { kind: "file"; getFile: () => Promise<File> }]>;
};

function shouldWatchFile(path: string): boolean {
  const dot = path.lastIndexOf(".");
  if (dot < 0) return false;
  const ext = path.slice(dot + 1).toLowerCase();
  return WATCHED_EXTENSIONS.has(ext);
}

function shouldSkipPath(path: string): boolean {
  if (shouldSkipDirectory(path)) return true;
  const parts = path.split("/");
  for (const part of parts) {
    if (part.startsWith(".") && part !== ".") return true;
    if (part === "dist" || part === "build" || part === "out") return true;
  }
  return false;
}

type FileEntry = {
  kind?: "file";
  name: string;
  getFile: () => Promise<File>;
};

export type ScanResult = {
  snapshots: Map<string, FileSnapshot>;
  capped: boolean;
  totalBytes: number;
  fileCount: number;
};

async function scanDirectory(
  handle: DirectoryHandle,
  limits = { maxFiles: MAX_FILES, maxBytes: MAX_TOTAL_BYTES },
): Promise<ScanResult> {
  const snapshots = new Map<string, FileSnapshot>();
  let totalBytes = 0;
  let capped = false;

  async function walk(dir: DirectoryHandle, prefix = ""): Promise<void> {
    if (capped) return;

    const iterator = dir.entries?.() ?? dir.values?.();
    if (!iterator) return;

    for await (const item of iterator) {
      if (capped) return;

      const [name, entry] = Array.isArray(item)
        ? (item as [string, DirectoryHandle | FileEntry])
        : [item.name, item as DirectoryHandle | FileEntry];
      const path = prefix ? `${prefix}/${name}` : name;

      if (shouldSkipPath(path)) continue;

      if ("values" in entry && typeof entry.values === "function") {
        await walk(entry as DirectoryHandle, path);
      } else if ("getFile" in entry && typeof entry.getFile === "function") {
        if (!shouldWatchFile(path)) continue;

        if (snapshots.size >= limits.maxFiles) {
          capped = true;
          return;
        }

        try {
          const file = await entry.getFile();
          if (totalBytes + file.size > limits.maxBytes) {
            capped = true;
            return;
          }
          totalBytes += file.size;
          snapshots.set(path, {
            path,
            lastModified: file.lastModified,
            size: file.size,
          });
        } catch {
          // File may have been deleted between listing and reading
        }
      }
    }
  }

  await walk(handle);
  return { snapshots, capped, totalBytes, fileCount: snapshots.size };
}

function detectChanges(
  previous: Map<string, FileSnapshot>,
  current: Map<string, FileSnapshot>,
): string[] {
  const changed: string[] = [];

  for (const [path, snapshot] of current) {
    const prev = previous.get(path);
    if (!prev) {
      changed.push(path);
    } else if (prev.lastModified !== snapshot.lastModified || prev.size !== snapshot.size) {
      changed.push(path);
    }
  }

  for (const path of previous.keys()) {
    if (!current.has(path)) {
      changed.push(path);
    }
  }

  return changed;
}

export class FileWatcher {
  private handle: DirectoryHandle | null = null;
  private snapshot: Map<string, FileSnapshot> = new Map();
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private pendingChanges: Set<string> = new Set();
  private callbacks: WatcherCallbacks | null = null;
  private logs: WatcherLog[] = [];
  private lastCheck: number | null = null;
  private pollInFlight = false;
  private pausedForListen = false;
  private deferredChanges: string[] = [];
  /** Paths that failed because context wasn't ready - replayed on each poll */
  private notReadyPaths: string[] = [];

  get state(): FileWatcherState {
    return {
      enabled: this.handle !== null,
      watching: this.pollTimer !== null,
      lastCheck: this.lastCheck,
      changesDetected: this.pendingChanges.size,
      logs: [...this.logs],
      pausedForListen: this.pausedForListen,
    };
  }

  private log(entry: Omit<WatcherLog, "timestamp">) {
    const log: WatcherLog = { ...entry, timestamp: Date.now() };
    this.logs.push(log);
    if (this.logs.length > 100) this.logs.shift();
    this.callbacks?.onLog?.(log);
    if (typeof console !== "undefined") {
      const prefix = `[file-watcher] ${new Date(log.timestamp).toISOString()}`;
      if (log.action === "error") {
        console.warn(prefix, log.message);
      } else if (log.action === "skipped") {
        console.log(prefix, "skipped:", log.message);
      } else {
        console.log(prefix, log.action, log.paths.length > 0 ? log.paths : log.message);
      }
    }
  }

  async start(handle: DirectoryLike, callbacks: WatcherCallbacks): Promise<void> {
    this.stop();
    this.handle = handle as DirectoryHandle;
    this.callbacks = callbacks;
    this.logs = [];
    this.pendingChanges.clear();
    this.deferredChanges = [];
    this.pausedForListen = false;

    try {
      const result = await scanDirectory(this.handle);
      this.snapshot = result.snapshots;
      this.lastCheck = Date.now();
      const notice = result.capped
        ? `Started watching ${result.fileCount} files (capped at limit)`
        : `Started watching ${result.fileCount} files`;
      this.log({
        action: "detected",
        paths: [],
        message: notice,
      });
    } catch (error) {
      this.log({
        action: "error",
        paths: [],
        message: `Failed to scan directory: ${error instanceof Error ? error.message : String(error)}`,
      });
      this.callbacks?.onError?.(error instanceof Error ? error : new Error(String(error)));
      return;
    }

    this.pollTimer = setInterval(() => void this.poll(), POLL_INTERVAL_MS);
  }

  stop(): void {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    this.handle = null;
    this.snapshot.clear();
    this.pendingChanges.clear();
    this.deferredChanges = [];
    this.notReadyPaths = [];
    this.callbacks = null;
    this.pollInFlight = false;
    this.pausedForListen = false;
  }

  private async poll(): Promise<void> {
    if (!this.handle) return;

    // In-flight guard: don't start a new poll if the previous one is still running
    if (this.pollInFlight) {
      this.log({
        action: "skipped",
        paths: [],
        message: "Previous poll still in flight",
      });
      return;
    }

    this.pollInFlight = true;
    try {
      const result = await scanDirectory(this.handle);
      this.lastCheck = Date.now();
      const changed = detectChanges(this.snapshot, result.snapshots);

      if (changed.length > 0) {
        for (const path of changed) {
          this.pendingChanges.add(path);
        }
        this.log({ action: "detected", paths: changed });
        this.callbacks?.onChangesDetected(changed);
        this.scheduleReindex();
      }

      // Replay not-ready paths on each poll (they may succeed now)
      if (this.notReadyPaths.length > 0 && this.pendingChanges.size === 0) {
        const paths = [...this.notReadyPaths];
        this.notReadyPaths = [];
        this.log({
          action: "reindexed",
          paths,
          message: `Retrying ${paths.length} not-ready path(s)`,
        });
        this.callbacks?.onReindexTriggered(paths);
      }

      this.snapshot = result.snapshots;
    } catch (error) {
      this.log({
        action: "error",
        paths: [],
        message: `Poll failed: ${error instanceof Error ? error.message : String(error)}`,
      });
      this.callbacks?.onError?.(error instanceof Error ? error : new Error(String(error)));
    } finally {
      this.pollInFlight = false;
    }
  }

  private scheduleReindex(): void {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
    }
    this.debounceTimer = setTimeout(() => this.triggerReindex(), DEBOUNCE_MS);
  }

  private triggerReindex(): void {
    const paths = [...this.pendingChanges];
    this.pendingChanges.clear();

    if (paths.length === 0) return;

    // Check if we can swap the pack (e.g., Listen not armed)
    const canSwap = this.callbacks?.canSwapPack?.() ?? true;
    if (!canSwap) {
      this.pausedForListen = true;
      this.deferredChanges.push(...paths);
      this.log({
        action: "skipped",
        paths,
        message: `Deferring re-index for ${paths.length} file(s) while Listen is armed`,
      });
      return;
    }

    this.pausedForListen = false;
    this.log({
      action: "reindexed",
      paths,
      message: `Triggering re-index for ${paths.length} changed file(s)`,
    });
    this.callbacks?.onReindexTriggered(paths);
  }

  /**
   * Resume deferred changes after Listen is disarmed.
   * Call this when armed state changes from true to false.
   */
  resumeDeferred(): void {
    if (this.deferredChanges.length === 0) return;
    const paths = [...this.deferredChanges];
    this.deferredChanges = [];
    this.pausedForListen = false;
    this.log({
      action: "reindexed",
      paths,
      message: `Resuming deferred re-index for ${paths.length} file(s)`,
    });
    this.callbacks?.onReindexTriggered(paths);
  }

  /**
   * Re-queue paths that were aborted during refresh.
   * @param paths - The paths to re-queue
   * @param reason - Why they were aborted: "not-ready" (context wasn't ready, replay on next poll)
   *                 or "armed" (Listen was armed, replay when disarmed)
   */
  requeuePaths(paths: string[], reason?: "not-ready" | "armed"): void {
    if (paths.length === 0) return;

    if (reason === "not-ready") {
      // Not-ready paths are replayed on each poll
      for (const path of paths) {
        if (!this.notReadyPaths.includes(path)) {
          this.notReadyPaths.push(path);
        }
      }
      this.log({
        action: "skipped",
        paths,
        message: `Queued ${paths.length} path(s) for retry (context not ready)`,
      });
    } else {
      // Armed/other paths are replayed when Listen disarms
      for (const path of paths) {
        if (!this.deferredChanges.includes(path)) {
          this.deferredChanges.push(path);
        }
      }
      this.pausedForListen = true;
      this.log({
        action: "skipped",
        paths,
        message: `Re-queued ${paths.length} aborted path(s) for later`,
      });
    }
  }

  forceCheck(): void {
    if (this.handle && !this.pollInFlight) {
      void this.poll();
    }
  }

  /** Get the directory handle for re-scanning */
  getHandle(): DirectoryLike | null {
    return this.handle;
  }
}

let globalWatcher: FileWatcher | null = null;

export function getFileWatcher(): FileWatcher {
  if (!globalWatcher) {
    globalWatcher = new FileWatcher();
  }
  return globalWatcher;
}

/** Re-export for use in re-indexing */
export { scanDirectory, detectChanges };
