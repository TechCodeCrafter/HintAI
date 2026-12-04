/**
 * Local file watcher using the File System Access API.
 *
 * Since the File System Access API doesn't have native file change events,
 * this uses polling to detect changes. When changes are detected in watched
 * file types (.py, .ts, .tsx, .js, .md), it triggers a re-index after a
 * debounce period.
 *
 * The watcher:
 * - Polls recursively, respecting the same skip rules as folder loading
 * - Debounces changes by 2 seconds to batch rapid saves
 * - Ignores node_modules, dist, and dot-folders
 * - Logs each trigger locally for debugging
 */

import { shouldSkipDirectory, type DirectoryLike } from "../repo/folder.ts";

const POLL_INTERVAL_MS = 3000;
const DEBOUNCE_MS = 2000;
const WATCHED_EXTENSIONS = new Set([".py", ".ts", ".tsx", ".js", ".jsx", ".md", ".mdx"]);

export type WatcherLog = {
  timestamp: number;
  paths: string[];
  action: "detected" | "reindexed" | "error";
  message?: string;
};

export type FileWatcherState = {
  enabled: boolean;
  watching: boolean;
  lastCheck: number | null;
  changesDetected: number;
  logs: WatcherLog[];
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
};

type DirectoryHandle = DirectoryLike & {
  kind?: "directory";
  getFileHandle?: (name: string) => Promise<{ getFile: () => Promise<File> }>;
  getDirectoryHandle?: (name: string) => Promise<DirectoryHandle>;
  entries?: () => AsyncIterable<[string, DirectoryHandle | { kind: "file"; getFile: () => Promise<File> }]>;
};

function shouldWatchFile(path: string): boolean {
  const ext = path.slice(path.lastIndexOf(".")).toLowerCase();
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

async function* walkDirectory(
  handle: DirectoryHandle,
  prefix = "",
): AsyncGenerator<{ path: string; file: File }> {
  if (!handle.entries && !handle.values) return;

  const iterator = handle.entries?.() ?? handle.values?.();
  if (!iterator) return;

  for await (const item of iterator) {
    const [name, entry] = Array.isArray(item)
      ? (item as [string, DirectoryHandle | FileEntry])
      : [item.name, item as DirectoryHandle | FileEntry];
    const path = prefix ? `${prefix}/${name}` : name;

    if (shouldSkipPath(path)) continue;

    if ("values" in entry && typeof entry.values === "function") {
      yield* walkDirectory(entry as DirectoryHandle, path);
    } else if ("getFile" in entry && typeof entry.getFile === "function") {
      if (shouldWatchFile(path)) {
        try {
          const file = await entry.getFile();
          yield { path, file };
        } catch {
          // File may have been deleted
        }
      }
    }
  }
}

async function scanDirectory(handle: DirectoryHandle): Promise<Map<string, FileSnapshot>> {
  const snapshots = new Map<string, FileSnapshot>();
  for await (const { path, file } of walkDirectory(handle)) {
    snapshots.set(path, {
      path,
      lastModified: file.lastModified,
      size: file.size,
    });
  }
  return snapshots;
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

  get state(): FileWatcherState {
    return {
      enabled: this.handle !== null,
      watching: this.pollTimer !== null,
      lastCheck: this.lastCheck,
      changesDetected: this.pendingChanges.size,
      logs: [...this.logs],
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

    try {
      this.snapshot = await scanDirectory(this.handle);
      this.lastCheck = Date.now();
      this.log({
        action: "detected",
        paths: [],
        message: `Started watching ${this.snapshot.size} files`,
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

    this.pollTimer = setInterval(() => this.poll(), POLL_INTERVAL_MS);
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
    this.callbacks = null;
  }

  private async poll(): Promise<void> {
    if (!this.handle) return;

    try {
      const current = await scanDirectory(this.handle);
      this.lastCheck = Date.now();
      const changed = detectChanges(this.snapshot, current);

      if (changed.length > 0) {
        for (const path of changed) {
          this.pendingChanges.add(path);
        }
        this.log({ action: "detected", paths: changed });
        this.callbacks?.onChangesDetected(changed);
        this.scheduleReindex();
      }

      this.snapshot = current;
    } catch (error) {
      this.log({
        action: "error",
        paths: [],
        message: `Poll failed: ${error instanceof Error ? error.message : String(error)}`,
      });
      this.callbacks?.onError?.(error instanceof Error ? error : new Error(String(error)));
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

    if (paths.length > 0) {
      this.log({
        action: "reindexed",
        paths,
        message: `Triggering re-index for ${paths.length} changed file(s)`,
      });
      this.callbacks?.onReindexTriggered(paths);
    }
  }

  forceCheck(): void {
    if (this.handle) {
      void this.poll();
    }
  }
}

let globalWatcher: FileWatcher | null = null;

export function getFileWatcher(): FileWatcher {
  if (!globalWatcher) {
    globalWatcher = new FileWatcher();
  }
  return globalWatcher;
}
