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

const STANDUP_SYSTEM = `You draft standups for a software engineer. Write exactly 3 lines with these REQUIRED labels:

Yesterday: <summarize the commits and notes — use ONLY what is in the input, never invent>
Today: <plans from notes, or "…" if notes say nothing about today>
Blockers: <blockers from notes, or "…" if notes mention no blockers>

Rules:
- Each line MUST start with its label (Yesterday:/Today:/Blockers:)
- Write in first person as the engineer
- Be concise and human, like a senior engineer at standup
- No bullet points, headers, or markdown
- NEVER invent information not present in the commits or notes
- If notes don't mention plans, write exactly: Today: …
- If notes don't mention blockers, write exactly: Blockers: …`;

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

const TODAY_KEYWORDS = /\b(today|tomorrow|next|plan|planning|will|going to|need to|todo|to-do|to do)\b/i;
const BLOCKER_KEYWORDS = /\b(block|stuck|wait|issue|problem|question|help|blocker|blocked|unclear)\b/i;

/** Check if notes mention today/plans/next steps */
export function notesHaveTodayContent(notes: StandupInput["activityLogEntries"]): boolean {
  if (!notes || notes.length === 0) return false;
  return notes.some((note) => TODAY_KEYWORDS.test(note.content));
}

/** Check if notes mention blockers/issues/questions */
export function notesHaveBlockerContent(notes: StandupInput["activityLogEntries"]): boolean {
  if (!notes || notes.length === 0) return false;
  return notes.some((note) => BLOCKER_KEYWORDS.test(note.content));
}

/** Extract first note containing today/plan keywords, trimmed to first sentence or 100 chars. */
export function extractTodayQuote(notes: Array<{ content: string; createdAt: number }>): string | null {
  const note = notes.find((n) => TODAY_KEYWORDS.test(n.content));
  if (!note) return null;
  return trimQuote(note.content);
}

/** Extract first note containing blocker keywords, trimmed to first sentence or 100 chars. */
export function extractBlockerQuote(notes: Array<{ content: string; createdAt: number }>): string | null {
  const note = notes.find((n) => BLOCKER_KEYWORDS.test(n.content));
  if (!note) return null;
  return trimQuote(note.content);
}

/** Trim a note to first sentence or 100 chars, whichever is shorter. */
function trimQuote(text: string): string {
  const firstSentence = text.split(/[.!?]\s/)[0];
  const trimmed = firstSentence.length > 100 ? firstSentence.slice(0, 97) + "..." : firstSentence;
  return trimmed.trim();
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
    parts.push("NOTE: The notes do NOT mention blockers, so LINE 3 must be exactly: Blockers: …");
  }

  return parts.join("\n");
}

/** Extract meaningful tokens from text (lowercase, 3+ chars, no stopwords). */
export function extractTokens(text: string): Set<string> {
  const stopwords = new Set([
    "the", "and", "for", "are", "but", "not", "you", "all", "can", "had", "her",
    "was", "one", "our", "out", "has", "his", "how", "its", "may", "new", "now",
    "old", "see", "way", "who", "did", "get", "got", "let", "put", "say", "she",
    "too", "use", "been", "call", "each", "find", "from", "have", "here", "just",
    "made", "make", "more", "most", "much", "must", "need", "some", "than", "that",
    "them", "then", "they", "this", "very", "what", "when", "will", "with", "work",
    "about", "after", "being", "could", "doing", "going", "other", "their", "there",
    "these", "thing", "think", "those", "which", "would", "working", "yesterday",
    "today", "blocker", "blockers",
  ]);
  const words = text.toLowerCase().match(/\b[a-z]{3,}\b/g) ?? [];
  return new Set(words.filter((w) => !stopwords.has(w)));
}

/**
 * Check if outputLine has meaningful token overlap with sourceTexts.
 * Requires ≥70% of non-stopword tokens to appear in source material.
 */
export function hasTokenOverlap(outputLine: string, sourceTexts: string[]): boolean {
  const outputTokens = extractTokens(outputLine);
  if (outputTokens.size === 0) return false;

  const sourceTokens = new Set<string>();
  for (const source of sourceTexts) {
    for (const token of extractTokens(source)) {
      sourceTokens.add(token);
    }
  }

  let overlap = 0;
  for (const token of outputTokens) {
    if (sourceTokens.has(token)) overlap++;
  }

  return overlap >= 1 && overlap / outputTokens.size >= 0.7;
}

/** Create a plain list of commit subjects for fallback. */
export function commitSubjectsFallback(commits: RepoCommit[]): string {
  if (commits.length === 0) return "No commits to report.";
  const subjects = commits.slice(0, 5).map((c) => c.message.split("\n")[0].trim());
  return subjects.join("; ");
}

export type ValidateInput = {
  commits: RepoCommit[];
  notes: Array<{ content: string; createdAt: number }>;
  hasTodayContent: boolean;
  hasBlockerContent: boolean;
};

/**
 * Post-check: parse model output by labels (Yesterday/Today/Blockers),
 * verify content references only source material, replace invalid lines with placeholders.
 * For Today/Blockers, prefer verbatim note quotes over model paraphrase.
 * Consistent labels: all three lines labeled (Yesterday/Today/Blockers).
 */
export function enforceNoInvention(
  text: string,
  hasTodayContent: boolean,
  hasBlockerContent: boolean,
  input?: ValidateInput,
): string {
  const rawLines = text.split("\n").filter((line) => line.trim());

  const labeled: { yesterday?: string; today?: string; blockers?: string } = {};
  const unlabeled: string[] = [];

  for (const line of rawLines) {
    const lower = line.toLowerCase().trim();
    if (lower.startsWith("yesterday:")) {
      labeled.yesterday = line.replace(/^yesterday:\s*/i, "").trim();
    } else if (lower.startsWith("today:")) {
      labeled.today = line.replace(/^today:\s*/i, "").trim();
    } else if (lower.startsWith("blocker:") || lower.startsWith("blockers:")) {
      labeled.blockers = line.replace(/^blockers?:\s*/i, "").trim();
    } else {
      unlabeled.push(line);
    }
  }

  let line1 = labeled.yesterday ?? unlabeled[0] ?? "";
  let line2 = labeled.today ?? unlabeled[1] ?? "";
  let line3 = labeled.blockers ?? unlabeled[2] ?? "";

  if (input) {
    const commitTexts = input.commits.map((c) => c.message);
    const noteTexts = input.notes.map((n) => n.content);
    const allSources = [...commitTexts, ...noteTexts];

    // Line 1: validate overlap, fall back to commit subjects if invalid or empty
    if (!line1 || !hasTokenOverlap(line1, allSources)) {
      line1 = input.commits.length > 0
        ? commitSubjectsFallback(input.commits)
        : "";
    }

    // Lines 2/3: prefer verbatim note quote over model paraphrase
    // Placeholder if no content keywords present
    if (hasTodayContent) {
      const quote = extractTodayQuote(input.notes);
      line2 = quote ?? "…";
    } else {
      line2 = "…";
    }

    if (hasBlockerContent) {
      const quote = extractBlockerQuote(input.notes);
      line3 = quote ?? "…";
    } else {
      line3 = "…";
    }
  } else {
    if (!hasTodayContent) {
      const isPlaceholder = line2.toLowerCase().includes("…");
      if (!isPlaceholder) line2 = "…";
    }

    if (!hasBlockerContent) {
      const isPlaceholder = line3.toLowerCase().includes("…");
      if (!isPlaceholder) line3 = "…";
    }
  }

  // Empty line 1 with commits -> fallback, never "No commits to report."
  if (!line1 && input && input.commits.length > 0) {
    line1 = commitSubjectsFallback(input.commits);
  }
  if (!line1) line1 = "…";
  if (!line2) line2 = "…";
  if (!line3) line3 = "…";

  // Consistent labels: all three lines labeled
  return `Yesterday: ${line1}\nToday: ${line2}\nBlockers: ${line3}`;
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
 * Filter activity log entries to the same calendar day as the given date.
 * Used when "most recent day" mode is active to match notes to commits.
 */
export function notesFromSameDay(
  entries: StandupInput["activityLogEntries"],
  targetDate: Date,
): NonNullable<StandupInput["activityLogEntries"]> {
  if (!entries) return [];
  const dayStart = new Date(targetDate);
  dayStart.setHours(0, 0, 0, 0);
  const dayEnd = new Date(dayStart);
  dayEnd.setDate(dayEnd.getDate() + 1);
  return entries.filter((entry) => entry.createdAt >= dayStart.getTime() && entry.createdAt < dayEnd.getTime());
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
  let filteredNotes: NonNullable<StandupInput["activityLogEntries"]>;

  if (options?.useMostRecentDay) {
    const result = commitsFromMostRecentDay(authorCommits);
    filteredCommits = result?.commits ?? [];
    // Filter notes to the same day as commits
    filteredNotes = result ? notesFromSameDay(input.activityLogEntries, result.date) : [];
  } else {
    filteredCommits = commitsFromLast24Hours(authorCommits, now);
    filteredNotes = notesFromLast24Hours(input.activityLogEntries, now);
  }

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

  const enforced = enforceNoInvention(raw.trim(), hasTodayContent, hasBlockerContent, {
    commits: filteredCommits,
    notes: filteredNotes,
    hasTodayContent,
    hasBlockerContent,
  });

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
