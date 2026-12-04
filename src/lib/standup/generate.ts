/**
 * Standup draft generation.
 * Gathers last 24h commits and activity log entries, calls LLM to draft a 3-line standup.
 *
 * Line 1 (yesterday): from commits and notes only — no invention
 * Lines 2 (today) and 3 (blockers): only from what notes actually say;
 *   if notes don't mention them, emit editable placeholders instead.
 *
 * Author filtering uses exact match on email (or exact name), no substring includes.
 */
import { readClientKeys } from "../ai/client-keys.ts";
import { completeChat } from "../ai/synthesis-client.ts";
import { getDefaultModel } from "../ai/models.ts";
import type { StandupInput, StandupResult, StandupDraft, RepoCommit, AuthorIdentity } from "./types.ts";

const STANDUP_SYSTEM = `You draft standups for a software engineer. Write exactly 3 lines:

LINE 1 (Yesterday): Summarize the commits and notes provided. Use ONLY what is in the input — do not invent or assume anything.

LINE 2 (Today): ONLY write about today's plans if the notes explicitly mention plans, next steps, or "today" items. If notes say nothing about today's plans, output exactly: Today: …

LINE 3 (Blockers): ONLY write about blockers if the notes explicitly mention blockers, questions, or issues. If notes say nothing about blockers, output exactly: Blockers: none noted.

Rules:
- Write in first person as the engineer
- Be concise and human, like a senior engineer at standup
- No bullet points, headers, or markdown
- Each line must start directly with content (no "Yesterday:", "Today:", "Blockers:" prefixes except for placeholders)
- NEVER invent information not present in the commits or notes`;

function formatCommit(commit: RepoCommit): string {
  const files = commit.files.length > 3
    ? `${commit.files.slice(0, 3).join(", ")}... (+${commit.files.length - 3})`
    : commit.files.join(", ");
  return `- ${commit.message} (${files})`;
}

function formatActivityLogEntry(entry: { content: string; createdAt: number }): string {
  const date = new Date(entry.createdAt);
  const time = date.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
  return `- [${time}] ${entry.content.slice(0, 200)}`;
}

/** Check if notes mention today/plans/next steps */
export function notesHaveTodayContent(notes: StandupInput["activityLogEntries"]): boolean {
  if (!notes || notes.length === 0) return false;
  const keywords = /\b(today|tomorrow|next|plan|planning|will|going to|need to|todo|to-do|to do)\b/i;
  return notes.some((note) => keywords.test(note.content));
}

/** Check if notes mention blockers/issues/questions */
export function notesHaveBlockerContent(notes: StandupInput["activityLogEntries"]): boolean {
  if (!notes || notes.length === 0) return false;
  const keywords = /\b(block|stuck|wait|issue|problem|question|help|blocker|blocked|unclear)\b/i;
  return notes.some((note) => keywords.test(note.content));
}

function buildPrompt(
  commits: RepoCommit[],
  activityLogEntries?: StandupInput["activityLogEntries"],
  hasTodayContent?: boolean,
  hasBlockerContent?: boolean,
): string {
  const parts: string[] = [];

  if (commits.length > 0) {
    parts.push("Recent commits (use for LINE 1 — yesterday):");
    parts.push(...commits.slice(0, 10).map(formatCommit));
  }

  if (activityLogEntries && activityLogEntries.length > 0) {
    parts.push("");
    parts.push("My notes (use for all lines where relevant):");
    parts.push(...activityLogEntries.slice(0, 10).map(formatActivityLogEntry));
  }

  if (parts.length === 0) {
    return "No recent commits or notes to report.";
  }

  parts.push("");
  parts.push("Draft the 3-line standup.");
  if (!hasTodayContent) {
    parts.push("NOTE: The notes do NOT mention today's plans, so LINE 2 must be exactly: Today: …");
  }
  if (!hasBlockerContent) {
    parts.push("NOTE: The notes do NOT mention blockers, so LINE 3 must be exactly: Blockers: none noted.");
  }

  return parts.join("\n");
}

/** Post-check: ensure lines 2 and 3 have placeholders if no supporting content. */
export function enforceNoInvention(
  text: string,
  hasTodayContent: boolean,
  hasBlockerContent: boolean,
): string {
  const lines = text.split("\n").filter((line) => line.trim());

  if (lines.length < 1) return text;

  if (lines.length >= 2 && !hasTodayContent) {
    const line2 = lines[1].toLowerCase();
    const isPlaceholder = line2.startsWith("today:") && line2.includes("…");
    if (!isPlaceholder) {
      lines[1] = "Today: …";
    }
  }

  if (lines.length >= 3 && !hasBlockerContent) {
    const line3 = lines[2].toLowerCase();
    const isPlaceholder =
      (line3.startsWith("blockers:") || line3.startsWith("blocker:")) &&
      (line3.includes("none") || line3.includes("…"));
    if (!isPlaceholder) {
      lines[2] = "Blockers: none noted.";
    }
  }

  while (lines.length < 3) {
    if (lines.length === 1) lines.push("Today: …");
    else if (lines.length === 2) lines.push("Blockers: none noted.");
  }

  return lines.slice(0, 3).join("\n");
}

/**
 * Parse git author string "Name <email>" into components.
 */
export function parseAuthor(raw: string): AuthorIdentity {
  const match = raw.match(/^(.+?)\s*<([^>]+)>$/);
  if (match) {
    return { name: match[1].trim(), email: match[2].trim(), raw };
  }
  if (raw.includes("@")) {
    return { name: raw, email: raw, raw };
  }
  return { name: raw, email: "", raw };
}

/**
 * Extract unique authors from commits (by email, deduplicated).
 */
export function extractUniqueAuthors(commits: RepoCommit[]): AuthorIdentity[] {
  const byEmail = new Map<string, AuthorIdentity>();
  for (const commit of commits) {
    const parsed = parseAuthor(commit.author);
    const key = parsed.email.toLowerCase() || parsed.name.toLowerCase();
    if (!byEmail.has(key)) {
      byEmail.set(key, parsed);
    }
  }
  return Array.from(byEmail.values());
}

/**
 * Filter commits by author — exact match on email or exact match on name.
 * No substring matching.
 */
export function filterCommitsByAuthor(
  commits: RepoCommit[],
  author: string,
  matchByEmail: boolean,
): RepoCommit[] {
  const needle = author.toLowerCase();
  return commits.filter((commit) => {
    const parsed = parseAuthor(commit.author);
    if (matchByEmail) {
      return parsed.email.toLowerCase() === needle;
    }
    return parsed.name.toLowerCase() === needle;
  });
}

/**
 * Filter commits from the last 24 hours.
 */
export function commitsFromLast24Hours(commits: RepoCommit[], now = Date.now()): RepoCommit[] {
  const cutoff = now - 24 * 60 * 60 * 1000;
  return commits.filter((commit) => {
    const commitTime = new Date(commit.date).getTime();
    return commitTime >= cutoff;
  });
}

/**
 * Filter activity log entries from the last 24 hours.
 */
export function notesFromLast24Hours(
  entries: StandupInput["activityLogEntries"],
  now = Date.now(),
): NonNullable<StandupInput["activityLogEntries"]> {
  if (!entries) return [];
  const cutoff = now - 24 * 60 * 60 * 1000;
  return entries.filter((entry) => entry.createdAt >= cutoff);
}

/**
 * Find the most recent day with commits and return those commits.
 */
export function commitsFromMostRecentDay(commits: RepoCommit[]): { commits: RepoCommit[]; date: Date } | null {
  if (commits.length === 0) return null;

  const sorted = [...commits].sort(
    (a, b) => new Date(b.date).getTime() - new Date(a.date).getTime(),
  );

  const mostRecentDate = new Date(sorted[0].date);
  const dayStart = new Date(mostRecentDate);
  dayStart.setHours(0, 0, 0, 0);
  const dayEnd = new Date(dayStart);
  dayEnd.setDate(dayEnd.getDate() + 1);

  const dayCommits = sorted.filter((commit) => {
    const commitDate = new Date(commit.date);
    return commitDate >= dayStart && commitDate < dayEnd;
  });

  return { commits: dayCommits, date: dayStart };
}

export type GenerateOptions = {
  /** Use commits from most recent day instead of last 24h */
  useMostRecentDay?: boolean;
  /** Override now timestamp for testing */
  now?: number;
};

/**
 * Generate a standup draft from commits and activity log entries.
 * Uses client-stored API keys (no process.env in browser).
 * Returns graceful message if API key is absent.
 * Filters commits by author so you only report your own work.
 *
 * Line 1 is from commits and notes.
 * Lines 2 and 3 are ONLY from notes — if notes don't mention plans/blockers,
 * we emit editable placeholders, never invented content.
 */
export async function generateStandup(
  input: StandupInput,
  options?: GenerateOptions,
): Promise<StandupResult> {
  const keys = readClientKeys();
  const model = getDefaultModel();
  const now = options?.now ?? Date.now();

  const author = input.authorFilter;
  if (!author) {
    return {
      ok: false,
      reason: "Select an author to filter commits by.",
    };
  }

  const authorCommits = filterCommitsByAuthor(input.commits, author, input.matchByEmail);

  let filteredCommits: RepoCommit[];
  if (options?.useMostRecentDay) {
    const result = commitsFromMostRecentDay(authorCommits);
    filteredCommits = result?.commits ?? [];
  } else {
    filteredCommits = commitsFromLast24Hours(authorCommits, now);
  }

  const filteredNotes = notesFromLast24Hours(input.activityLogEntries, now);

  if (filteredCommits.length === 0 && filteredNotes.length === 0) {
    return {
      ok: false,
      reason: "Nothing to report — no commits or notes in the time window.",
    };
  }

  const hasTodayContent = notesHaveTodayContent(filteredNotes);
  const hasBlockerContent = notesHaveBlockerContent(filteredNotes);

  const prompt = buildPrompt(filteredCommits, filteredNotes, hasTodayContent, hasBlockerContent);
  const { raw, reason } = await completeChat(STANDUP_SYSTEM, prompt, model, keys, 15000, 300);

  if (!raw) {
    if (reason === "Add API key") {
      return {
        ok: false,
        reason: "Add an API key in settings to generate standup drafts.",
      };
    }
    return {
      ok: false,
      reason: reason ?? "Could not generate standup draft.",
    };
  }

  const enforced = enforceNoInvention(raw.trim(), hasTodayContent, hasBlockerContent);

  const draft: StandupDraft = {
    text: enforced,
    generatedAt: Date.now(),
    author,
    sources: {
      commitCount: filteredCommits.length,
      activityLogCount: filteredNotes.length,
    },
  };

  return { ok: true, draft };
}
