/**
 * Standup draft generation.
 * Gathers last 24h commits and activity log entries, calls LLM to draft a 3-line standup.
 */
import { readClientKeys } from "../ai/client-keys.ts";
import { completeChat } from "../ai/synthesis-client.ts";
import { getDefaultModel } from "../ai/models.ts";
import type { StandupInput, StandupResult, StandupDraft } from "./types.ts";

const STANDUP_SYSTEM = `You draft standups for a software engineer. Write exactly 3 lines in first person:
1. What I worked on yesterday / recently
2. What I'm working on today / next
3. Any blockers or questions

Be concise, specific, and human. Use the commit messages and notes provided. No bullet points, no headers, no markdown. Just three plain sentences a senior engineer would say in a standup meeting. If there's not much to report, say so briefly.`;

function formatCommit(commit: StandupInput["commits"][0]): string {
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

function buildPrompt(input: StandupInput): string {
  const parts: string[] = [];

  if (input.commits.length > 0) {
    parts.push("Recent commits:");
    parts.push(...input.commits.slice(0, 10).map(formatCommit));
  }

  if (input.activityLogEntries && input.activityLogEntries.length > 0) {
    parts.push("");
    parts.push("My notes:");
    parts.push(...input.activityLogEntries.slice(0, 10).map(formatActivityLogEntry));
  }

  if (parts.length === 0) {
    return "No recent commits or notes to report.";
  }

  parts.push("");
  parts.push("Draft a 3-line standup based on this.");

  return parts.join("\n");
}

/**
 * Generate a standup draft from commits and activity log entries.
 * Uses client-stored API keys (no process.env in browser).
 * Returns graceful message if API key is absent.
 */
export async function generateStandup(input: StandupInput): Promise<StandupResult> {
  const keys = readClientKeys();
  const model = getDefaultModel();

  if (input.commits.length === 0 && (!input.activityLogEntries || input.activityLogEntries.length === 0)) {
    return {
      ok: false,
      reason: "Nothing to report — no commits or notes from the last 24 hours.",
    };
  }

  const prompt = buildPrompt(input);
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
    sources: {
      commitCount: input.commits.length,
      activityLogCount: input.activityLogEntries?.length ?? 0,
    },
  };

  return { ok: true, draft };
}

/**
 * Filter commits from the last 24 hours.
 */
export function commitsFromLast24Hours(
  commits: StandupInput["commits"],
): StandupInput["commits"] {
  const cutoff = Date.now() - 24 * 60 * 60 * 1000;
  return commits.filter((commit) => {
    const commitTime = new Date(commit.date).getTime();
    return commitTime >= cutoff;
  });
}
