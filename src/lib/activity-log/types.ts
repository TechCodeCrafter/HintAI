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
 * Formats a timestamp as local date/time with timezone offset.
 * Example: "2024-03-15 14:30 (UTC+5:30)" or "2024-03-15 14:30 (UTC-7)"
 */
export function formatTimestamp(timestamp: number): string {
  const date = new Date(timestamp);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  const hours = String(date.getHours()).padStart(2, "0");
  const minutes = String(date.getMinutes()).padStart(2, "0");
  
  // getTimezoneOffset returns minutes BEHIND UTC (negative for timezones ahead)
  const offsetMinutes = date.getTimezoneOffset();
  const absOffset = Math.abs(offsetMinutes);
  const offsetHours = Math.trunc(absOffset / 60);
  const offsetMins = absOffset % 60;
  // Positive getTimezoneOffset means behind UTC (e.g., -7 for US Pacific)
  // Negative getTimezoneOffset means ahead of UTC (e.g., +5:30 for India)
  const offsetSign = offsetMinutes <= 0 ? "+" : "-";
  const offset = offsetMins > 0 
    ? `UTC${offsetSign}${offsetHours}:${String(offsetMins).padStart(2, "0")}`
    : `UTC${offsetSign}${offsetHours}`;
  
  return `${year}-${month}-${day} ${hours}:${minutes} (${offset})`;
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
