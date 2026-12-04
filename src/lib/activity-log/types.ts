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
 * Formats a timestamp as UTC date/time in a fixed, locale-independent format.
 * Example: "2024-03-15T14:30Z"
 * 
 * Uses ISO 8601 format without seconds for consistency across machines.
 * This ensures byte-identical files between in-memory and disk-synced versions.
 */
export function formatTimestamp(timestamp: number): string {
  const date = new Date(timestamp);
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const day = String(date.getUTCDate()).padStart(2, "0");
  const hours = String(date.getUTCHours()).padStart(2, "0");
  const minutes = String(date.getUTCMinutes()).padStart(2, "0");
  return `${year}-${month}-${day}T${hours}:${minutes}Z`;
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
