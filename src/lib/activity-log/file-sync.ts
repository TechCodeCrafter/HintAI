/**
 * File System Access API integration for activity log.
 * Writes activity log entries as markdown files to a local folder.
 * 
 * Uses __meethint_notes__/ subdirectory to match the synthetic path prefix.
 * This ensures that if the user picks a folder inside a loaded pack,
 * notes are recognized and excluded (not indexed as ordinary repo files).
 */
import { readAccountStorage, writeAccountStorage } from "../auth/account-boundary.ts";
import type { ActivityLogEntry } from "./types.ts";
import { ACTIVITY_LOG_PREFIX, dayLogContent } from "./index-bridge.ts";
import { formatLocalDate } from "./types.ts";

const SYNC_ENABLED_KEY = "meethint.activityLog.syncEnabled";
const FOLDER_HANDLE_KEY = "meethint.activityLog.folderHandle";

export function isFileSyncEnabled(): boolean {
  try {
    const stored = readAccountStorage(SYNC_ENABLED_KEY);
    return stored !== "false";
  } catch {
    return true;
  }
}

export function setFileSyncEnabled(enabled: boolean): void {
  try {
    writeAccountStorage(SYNC_ENABLED_KEY, enabled ? "true" : "false");
  } catch {
    // Storage not available
  }
}

let cachedFolderHandle: FileSystemDirectoryHandle | null = null;

export function hasFolderHandle(): boolean {
  return cachedFolderHandle !== null;
}

export async function requestFolderAccess(): Promise<FileSystemDirectoryHandle | null> {
  if (typeof window === "undefined" || !("showDirectoryPicker" in window)) {
    return null;
  }

  try {
    const showDirectoryPicker = (window as unknown as {
      showDirectoryPicker: (options?: {
        id?: string;
        mode?: "read" | "readwrite";
        startIn?: "desktop" | "documents" | "downloads" | "music" | "pictures" | "videos";
      }) => Promise<FileSystemDirectoryHandle>;
    }).showDirectoryPicker;

    const handle = await showDirectoryPicker({
      id: "activity-log",
      mode: "readwrite",
      startIn: "documents",
    });
    cachedFolderHandle = handle;
    return handle;
  } catch {
    return null;
  }
}

export function clearFolderHandle(): void {
  cachedFolderHandle = null;
}

export function getFolderHandle(): FileSystemDirectoryHandle | null {
  return cachedFolderHandle;
}

/**
 * Ensure the __meethint_notes__ directory exists in the user's folder.
 * Uses the same prefix as the synthetic pack path so the loader can recognize it.
 */
async function ensureActivityLogDir(
  root: FileSystemDirectoryHandle,
): Promise<FileSystemDirectoryHandle> {
  return root.getDirectoryHandle(ACTIVITY_LOG_PREFIX, { create: true });
}

function dateFileName(date: Date): string {
  return `${formatLocalDate(date)}.md`;
}

/**
 * Writes or updates the markdown file for the given date with all entries from that day.
 * If no entries remain for the day, removes the file.
 */
export async function syncDayToFile(
  entries: ActivityLogEntry[],
  date: Date,
  folderHandle?: FileSystemDirectoryHandle | null,
): Promise<boolean> {
  const handle = folderHandle ?? cachedFolderHandle;
  if (!handle || !isFileSyncEnabled()) return false;

  const content = dayLogContent(entries, date);
  const fileName = dateFileName(date);

  try {
    const logDir = await ensureActivityLogDir(handle);

    if (!content) {
      // No entries for this day — remove the file
      try {
        await logDir.removeEntry(fileName);
      } catch {
        // File may not exist, which is fine
      }
      return true;
    }

    const fileHandle = await logDir.getFileHandle(fileName, { create: true });
    const writable = await fileHandle.createWritable();
    await writable.write(content);
    await writable.close();
    return true;
  } catch {
    return false;
  }
}

/**
 * Removes the file for a day if it exists. Use when all entries for a day are deleted.
 */
export async function removeDayFile(
  date: Date,
  folderHandle?: FileSystemDirectoryHandle | null,
): Promise<boolean> {
  const handle = folderHandle ?? cachedFolderHandle;
  if (!handle || !isFileSyncEnabled()) return false;

  try {
    const logDir = await ensureActivityLogDir(handle);
    const fileName = dateFileName(date);
    await logDir.removeEntry(fileName);
    return true;
  } catch {
    return false;
  }
}

/**
 * Syncs a single entry by updating its day's file.
 */
export async function syncEntryToFile(
  entry: ActivityLogEntry,
  allEntriesForDay: ActivityLogEntry[],
  folderHandle?: FileSystemDirectoryHandle | null,
): Promise<boolean> {
  const date = new Date(entry.createdAt);
  return syncDayToFile(allEntriesForDay, date, folderHandle);
}

/**
 * Syncs all entries to files, one file per day.
 */
export async function syncAllEntriesToFiles(
  entries: ActivityLogEntry[],
  folderHandle?: FileSystemDirectoryHandle | null,
): Promise<{ synced: number; failed: number }> {
  const handle = folderHandle ?? cachedFolderHandle;
  if (!handle || !isFileSyncEnabled()) return { synced: 0, failed: 0 };

  const byDate = new Map<string, ActivityLogEntry[]>();

  for (const entry of entries) {
    const date = new Date(entry.createdAt);
    const key = dateFileName(date);
    const existing = byDate.get(key) ?? [];
    existing.push(entry);
    byDate.set(key, existing);
  }

  let synced = 0;
  let failed = 0;

  for (const [, dayEntries] of byDate) {
    const date = new Date(dayEntries[0].createdAt);
    const ok = await syncDayToFile(dayEntries, date, handle);
    if (ok) synced++;
    else failed++;
  }

  return { synced, failed };
}

export function supportsFileSystemAccess(): boolean {
  return typeof window !== "undefined" && "showDirectoryPicker" in window;
}
