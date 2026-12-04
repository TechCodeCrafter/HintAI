/**
 * Standup draft generation.
 * Gathers last 24h commits and activity log entries, calls LLM to draft a 3-line standup.
 * Filters commits by author so you never write teammates' work as 'I'.
 */
import { readClientKeys } from "../ai/client-keys.ts";
import { completeChat } from "../ai/synthesis-client.ts";
import { getDefaultModel } from "../ai/models.ts";
import type { StandupInput, StandupResult, StandupDraft, RepoCommit } from "./types.ts";

const STANDUP_SYSTEM = `You draft standups for a software engineer. Write exactly 3 lines in first person:
1. What I worked on yesterday / recently
2. What I'm working on today / next
3. Any blockers or questions

Be concise, specific, and human. Use the commit messages and notes provided. No bullet points, no headers, no markdown. Just three plain sentences a senior engineer would say in a standup meeting. If there's not much to report, say so briefly.`;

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

function buildPrompt(commits: RepoCommit[], activityLogEntries?: StandupInput["activityLogEntries"]): string {
  const parts: string[] = [];

  if (commits.length > 0) {
    parts.push("Recent commits:");
    parts.push(...commits.slice(0, 10).map(formatCommit));
  }

  if (activityLogEntries && activityLogEntries.length > 0) {
    parts.push("");
    parts.push("My notes:");
    parts.push(...activityLogEntries.slice(0, 10).map(formatActivityLogEntry));
  }

  if (parts.length === 0) {
    return "No recent commits or notes to report.";
  }

  parts.push("");
  parts.push("Draft a 3-line standup based on this.");

  return parts.join("\n");
}

/**
 * Detect the most likely author from commits (most recent commit's author).
 */
export function detectAuthor(commits: RepoCommit[]): string | null {
  if (commits.length === 0) return null;
  // Sort by date descending, return most recent author
  const sorted = [...commits].sort((a, b) => 
    new Date(b.date).getTime() - new Date(a.date).getTime()
  );
  return sorted[0]?.author ?? null;
}

/**
 * Filter commits by author (case-insensitive match on name or email).
 */
export function filterCommitsByAuthor(commits: RepoCommit[], author: string): RepoCommit[] {
  const needle = author.toLowerCase();
  return commits.filter((commit) => commit.author.toLowerCase().includes(needle));
}

/**
 * Filter commits from the last 24 hours.
 */
export function commitsFromLast24Hours(commits: RepoCommit[]): RepoCommit[] {
  const cutoff = Date.now() - 24 * 60 * 60 * 1000;
  return commits.filter((commit) => {
    const commitTime = new Date(commit.date).getTime();
    return commitTime >= cutoff;
  });
}

/**
 * Find the most recent day with commits and return those commits.
 */
export function commitsFromMostRecentDay(commits: RepoCommit[]): { commits: RepoCommit[]; date: Date } | null {
  if (commits.length === 0) return null;
  
  const sorted = [...commits].sort((a, b) => 
    new Date(b.date).getTime() - new Date(a.date).getTime()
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
};

/**
 * Generate a standup draft from commits and activity log entries.
 * Uses client-stored API keys (no process.env in browser).
 * Returns graceful message if API key is absent.
 * Filters commits by author so you only report your own work.
 */
export async function generateStandup(
  input: StandupInput,
  options?: GenerateOptions,
): Promise<StandupResult> {
  const keys = readClientKeys();
  const model = getDefaultModel();

  // Determine author to filter by
  const author = input.authorFilter ?? detectAuthor(input.commits);
  if (!author) {
    return {
      ok: false,
      reason: "No commits found to determine author.",
    };
  }

  // Filter commits by author
  const authorCommits = filterCommitsByAuthor(input.commits, author);
  
  // Filter by time window
  let filteredCommits: RepoCommit[];
  if (options?.useMostRecentDay) {
    const result = commitsFromMostRecentDay(authorCommits);
    filteredCommits = result?.commits ?? [];
  } else {
    filteredCommits = commitsFromLast24Hours(authorCommits);
  }

  if (filteredCommits.length === 0 && (!input.activityLogEntries || input.activityLogEntries.length === 0)) {
    return {
      ok: false,
      reason: "Nothing to report — no commits or notes to include.",
    };
  }

  const prompt = buildPrompt(filteredCommits, input.activityLogEntries);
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

  const draft: StandupDraft = {
    text: raw.trim(),
    generatedAt: Date.now(),
    author,
    sources: {
      commitCount: filteredCommits.length,
      activityLogCount: input.activityLogEntries?.length ?? 0,
    },
  };

  return { ok: true, draft };
}
