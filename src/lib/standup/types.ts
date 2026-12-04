import type { RepoCommit } from "../repo/types.ts";
import type { ActivityLogEntry } from "../activity-log/types.ts";

export type StandupInput = {
  commits: RepoCommit[];
  activityEntries: ActivityLogEntry[];
  spaceName: string;
};

export type StandupResult = {
  draft: string;
  commitCount: number;
  entryCount: number;
  generatedAt: number;
  modelName?: string;
};

export function commitsFromLast24Hours(commits: RepoCommit[]): RepoCommit[] {
  const cutoff = Date.now() - 24 * 60 * 60 * 1000;
  return commits.filter((commit) => {
    const date = new Date(commit.date).getTime();
    return date >= cutoff;
  });
}

export function formatCommitForStandup(commit: RepoCommit): string {
  const date = new Date(commit.date).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
  const files = commit.files.length > 0 ? ` (${commit.files.length} files)` : "";
  const pr = commit.pr ? ` PR #${commit.pr}` : "";
  return `- ${date}: ${commit.message}${pr}${files}`;
}

export function formatEntryForStandup(entry: ActivityLogEntry): string {
  const date = new Date(entry.createdAt).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
  const preview =
    entry.content.length > 100 ? `${entry.content.slice(0, 97).trim()}...` : entry.content;
  return `- ${date}: ${preview.replace(/\n/g, " ")}`;
}

export function hasStandupMaterial(input: StandupInput): boolean {
  return input.commits.length > 0 || input.activityEntries.length > 0;
}
