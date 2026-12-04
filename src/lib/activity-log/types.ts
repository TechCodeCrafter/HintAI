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

export function formatTimestamp(timestamp: number): string {
  return new Date(timestamp).toISOString().slice(0, 16).replace("T", " ");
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
