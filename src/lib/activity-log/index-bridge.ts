/**
 * Bridge between activity log entries and the pack indexer.
 * Exposes entries as markdown documents under a reserved synthetic path
 * so they're searchable and go through the same word-level verification.
 * 
 * Uses __meethint_notes__/ prefix to avoid collision with real repo folders.
 */
import type { RepoFile } from "../repo/types.ts";
import type { ActivityLogEntry } from "./types.ts";
import { formatTimestamp } from "./types.ts";

/**
 * Reserved synthetic prefix for activity log files.
 * Uses double-underscore convention to avoid collision with real repo folders.
 */
export const ACTIVITY_LOG_PREFIX = "__meethint_notes__";

/** Label shown in citations for activity log sources */
export const ACTIVITY_LOG_LABEL = "Your note";

export function activityLogPath(date: Date): string {
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const day = String(date.getUTCDate()).padStart(2, "0");
  return `${ACTIVITY_LOG_PREFIX}/${year}-${month}-${day}.md`;
}

export function isActivityLogPath(path: string): boolean {
  return path.startsWith(`${ACTIVITY_LOG_PREFIX}/`) && path.endsWith(".md");
}

/**
 * Formats a date as a fixed, locale-independent header string.
 * Example: "2024-03-15"
 */
function formatDateHeader(date: Date): string {
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const day = String(date.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function formatEntryContent(entry: ActivityLogEntry): string {
  const time = formatTimestamp(entry.createdAt);
  return `## ${time}\n\n${entry.content}\n`;
}

/**
 * Groups entries by date and formats them as markdown documents.
 * Returns RepoFile objects ready to be merged into the pack.
 */
export function entriesToPackFiles(entries: ActivityLogEntry[]): RepoFile[] {
  if (entries.length === 0) return [];

  const byDate = new Map<string, ActivityLogEntry[]>();

  for (const entry of entries) {
    const date = new Date(entry.createdAt);
    const path = activityLogPath(date);
    const existing = byDate.get(path) ?? [];
    existing.push(entry);
    byDate.set(path, existing);
  }

  const files: RepoFile[] = [];

  for (const [path, dayEntries] of byDate) {
    const sorted = [...dayEntries].sort((a, b) => a.createdAt - b.createdAt);
    const date = new Date(sorted[0].createdAt);
    const header = `# Activity Log — ${formatDateHeader(date)}\n\n`;

    const content = header + sorted.map(formatEntryContent).join("\n");

    files.push({
      path,
      language: "markdown",
      content,
    });
  }

  return files.sort((a, b) => b.path.localeCompare(a.path));
}

/**
 * Merges activity log files into an existing pack files array.
 * Replaces any existing activity-log files with the new ones.
 */
export function mergeActivityLogIntoFiles(
  existingFiles: RepoFile[],
  activityLogFiles: RepoFile[],
): RepoFile[] {
  const withoutOldLogs = existingFiles.filter((file) => !isActivityLogPath(file.path));
  return [...withoutOldLogs, ...activityLogFiles];
}

/**
 * Formats a single entry as markdown for file system writing.
 */
export function entryToMarkdown(entry: ActivityLogEntry): string {
  return formatEntryContent(entry);
}

/**
 * Gets the full markdown content for a date, suitable for writing to disk.
 */
export function dayLogContent(entries: ActivityLogEntry[], date: Date): string {
  const sorted = [...entries]
    .filter((e) => {
      const entryDate = new Date(e.createdAt);
      return (
        entryDate.getUTCFullYear() === date.getUTCFullYear() &&
        entryDate.getUTCMonth() === date.getUTCMonth() &&
        entryDate.getUTCDate() === date.getUTCDate()
      );
    })
    .sort((a, b) => a.createdAt - b.createdAt);

  if (sorted.length === 0) return "";

  const header = `# Activity Log — ${formatDateHeader(date)}\n\n`;

  return header + sorted.map(formatEntryContent).join("\n");
}

/**
 * Filter out activity log chunks from an array of chunks.
 * Used when "Use my notes in search" is OFF.
 */
export function filterOutActivityLogChunks<T extends { path: string }>(chunks: T[]): T[] {
  return chunks.filter((chunk) => !isActivityLogPath(chunk.path));
}
