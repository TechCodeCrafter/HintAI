/**
 * Activity log entry — timestamped markdown notes the user writes during their day.
 * Stored locally and indexed so the standup generator can read them.
 */
export type ActivityLogEntry = {
  id: string;
  workspaceId?: string;
  spaceId?: string;
  content: string;
  createdAt: number;
  updatedAt: number;
};

export function newActivityLogEntry(
  content: string,
  spaceId?: string,
  workspaceId?: string,
): ActivityLogEntry {
  const now = Date.now();
  return {
    id: crypto.randomUUID(),
    workspaceId,
    spaceId,
    content: content.trim(),
    createdAt: now,
    updatedAt: now,
  };
}

/**
 * Formats a timezone offset as a string like "UTC-05:00" or "UTC+05:30".
 * getTimezoneOffset returns minutes BEHIND UTC (positive = behind, negative = ahead).
 */
export function formatTimezoneOffset(date: Date): string {
  const offsetMinutes = date.getTimezoneOffset();
  const absOffset = Math.abs(offsetMinutes);
  const offsetHours = Math.floor(absOffset / 60);
  const offsetMins = absOffset % 60;
  const sign = offsetMinutes <= 0 ? "+" : "-";
  return `UTC${sign}${String(offsetHours).padStart(2, "0")}:${String(offsetMins).padStart(2, "0")}`;
}

/**
 * Formats a timestamp as local date/time with UTC offset.
 * Example: "2024-03-15 20:30 (UTC-05:00)"
 * 
 * Uses LOCAL time for consistency between pack files and disk-synced files.
 * Both share the same date boundaries (local midnight to local midnight).
 */
export function formatTimestamp(timestamp: number): string {
  const date = new Date(timestamp);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  const hours = String(date.getHours()).padStart(2, "0");
  const minutes = String(date.getMinutes()).padStart(2, "0");
  const tz = formatTimezoneOffset(date);
  return `${year}-${month}-${day} ${hours}:${minutes} (${tz})`;
}

/**
 * Formats a date as YYYY-MM-DD using LOCAL time (not UTC).
 * This is used for file names to ensure pack and disk files use the same date boundary.
 */
export function formatLocalDate(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

/**
 * Checks if two timestamps fall on the same LOCAL calendar day.
 */
export function isSameLocalDay(a: number, b: number): boolean {
  const dateA = new Date(a);
  const dateB = new Date(b);
  return (
    dateA.getFullYear() === dateB.getFullYear() &&
    dateA.getMonth() === dateB.getMonth() &&
    dateA.getDate() === dateB.getDate()
  );
}

export function formatEntryAsMarkdown(entry: ActivityLogEntry): string {
  const time = formatTimestamp(entry.createdAt);
  return `## ${time}\n\n${entry.content}\n`;
}

export function formatEntriesAsMarkdown(entries: ActivityLogEntry[]): string {
  const sorted = [...entries].sort((a, b) => b.createdAt - a.createdAt);
  const lines = ["# Activity Log\n"];
  for (const entry of sorted) {
    lines.push(formatEntryAsMarkdown(entry));
  }
  return lines.join("\n");
}

export function entriesFromLast24Hours(entries: ActivityLogEntry[]): ActivityLogEntry[] {
  const cutoff = Date.now() - 24 * 60 * 60 * 1000;
  return entries.filter((entry) => entry.createdAt >= cutoff);
}
