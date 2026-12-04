/**
 * Bridge between activity log entries and the pack indexer.
 * Exposes entries as markdown documents under a reserved synthetic path
 * so they're searchable and go through the same word-level verification.
 * 
 * Uses __meethint_notes__/ prefix to avoid collision with real repo folders.
 */
import type { RepoFile } from "../repo/types.ts";
import type { ActivityLogEntry } from "./types.ts";
import { formatTimestamp, formatLocalDate, isSameLocalDay } from "./types.ts";

/**
 * Reserved synthetic prefix for activity log files.
 * Uses double-underscore convention to avoid collision with real repo folders.
 */
export const ACTIVITY_LOG_PREFIX = "__meethint_notes__";

/** Label shown in citations for activity log sources */
export const ACTIVITY_LOG_LABEL = "Your note";

/**
 * Returns the file path for activity log entries on a given LOCAL date.
 * Uses LOCAL time (not UTC) so pack files and disk files share the same date boundary.
 */
export function activityLogPath(date: Date): string {
  return `${ACTIVITY_LOG_PREFIX}/${formatLocalDate(date)}.md`;
}

/**
 * Returns the file name (without prefix) for a given LOCAL date.
 * Used by file-sync to match pack file names.
 */
export function activityLogFileName(date: Date): string {
  return `${formatLocalDate(date)}.md`;
}

export function isActivityLogPath(path: string): boolean {
  return path.startsWith(`${ACTIVITY_LOG_PREFIX}/`) && path.endsWith(".md");
}

function formatEntryContent(entry: ActivityLogEntry): string {
  const time = formatTimestamp(entry.createdAt);
  return `## ${time}\n\n${entry.content}\n`;
}

/**
 * Groups entries by LOCAL date and formats them as markdown documents.
 * Returns RepoFile objects ready to be merged into the pack.
 * 
 * Uses LOCAL time boundaries so pack files and disk files are byte-identical.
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
    const header = `# Activity Log — ${formatLocalDate(date)}\n\n`;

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
 * Gets the full markdown content for a LOCAL date, suitable for writing to disk.
 * Uses the same LOCAL date boundaries as pack files for byte-identical content.
 */
export function dayLogContent(entries: ActivityLogEntry[], date: Date): string {
  const sorted = [...entries]
    .filter((e) => isSameLocalDay(e.createdAt, date.getTime()))
    .sort((a, b) => a.createdAt - b.createdAt);

  if (sorted.length === 0) return "";

  const header = `# Activity Log — ${formatLocalDate(date)}\n\n`;

  return header + sorted.map(formatEntryContent).join("\n");
}

/**
 * Filter out activity log chunks from an array of chunks.
 * Used when "Use my notes in search" is OFF.
 */
export function filterOutActivityLogChunks<T extends { path: string }>(chunks: T[]): T[] {
  return chunks.filter((chunk) => !isActivityLogPath(chunk.path));
}
