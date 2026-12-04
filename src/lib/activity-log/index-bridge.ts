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
 * Returns the file path for a single activity log entry.
 * Uses entry ID for stable file identity so edits don't shift other entries' lines.
 */
export function activityLogEntryPath(entry: ActivityLogEntry): string {
  return `${ACTIVITY_LOG_PREFIX}/${entry.id}.md`;
}

/**
 * Creates one file per entry with stable line numbers.
 * Returns RepoFile objects ready to be merged into the pack.
 * 
 * Each entry gets its own file so edits don't shift other entries' lines.
 * File path uses entry ID for stable identity: `__meethint_notes__/{id}.md`
 */
export function entriesToPackFiles(entries: ActivityLogEntry[]): RepoFile[] {
  if (entries.length === 0) return [];

  const files: RepoFile[] = [];

  for (const entry of entries) {
    const path = activityLogEntryPath(entry);
    const time = formatTimestamp(entry.createdAt);
    const content = `## ${time}\n\n${entry.content}\n`;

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

/**
 * Timestamp pattern in activity log markdown headers.
 * Matches "## YYYY-MM-DD HH:MM (UTC±X)" or "## YYYY-MM-DD HH:MM (UTC±X:XX)"
 */
const TIMESTAMP_PATTERN = /^## (\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}) \(UTC([+-])(\d+)(?::(\d{2}))?\)$/;

/**
 * Parse a timestamp string from activity log format back to a Date.
 * Returns null if the string doesn't match the expected format.
 */
function parseActivityLogTimestamp(header: string): number | null {
  const match = header.match(TIMESTAMP_PATTERN);
  if (!match) return null;

  const [, year, month, day, hours, minutes, sign, offsetHours, offsetMins] = match;
  const y = parseInt(year, 10);
  const mo = parseInt(month, 10) - 1;
  const d = parseInt(day, 10);
  const h = parseInt(hours, 10);
  const m = parseInt(minutes, 10);

  const offsetH = parseInt(offsetHours, 10);
  const offsetM = parseInt(offsetMins ?? "0", 10);
  const totalOffsetMinutes = (offsetH * 60 + offsetM) * (sign === "+" ? 1 : -1);

  const utc = Date.UTC(y, mo, d, h, m);
  return utc - totalOffsetMinutes * 60 * 1000;
}

export type ParsedActivityLogEntry = {
  content: string;
  createdAt: number;
};

/**
 * Extract activity log entries from pack files.
 * Parses markdown files under ACTIVITY_LOG_PREFIX to recover entry content and timestamps.
 */
export function extractEntriesFromPackFiles(
  files: Array<{ path: string; content: string }>,
): ParsedActivityLogEntry[] {
  const entries: ParsedActivityLogEntry[] = [];

  for (const file of files) {
    if (!isActivityLogPath(file.path)) continue;

    const sections = file.content.split(/(?=^## )/m);
    for (const section of sections) {
      const lines = section.split("\n");
      const header = lines[0]?.trim();
      if (!header?.startsWith("## ")) continue;

      const createdAt = parseActivityLogTimestamp(header);
      if (createdAt === null) continue;

      const content = lines
        .slice(1)
        .join("\n")
        .trim();
      if (!content) continue;

      entries.push({ content, createdAt });
    }
  }

  return entries.sort((a, b) => b.createdAt - a.createdAt);
}
