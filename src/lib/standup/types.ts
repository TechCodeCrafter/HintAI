/**
 * Standup draft — a 3-line first-person summary of recent work.
 * Generated from commits and activity log entries, clearly labeled as a draft.
 */

export type StandupDraft = {
  /** The 3-line standup text */
  text: string;
  /** When the draft was generated */
  generatedAt: number;
  /** The author whose commits were used */
  author: string;
  /** Sources used to generate the draft */
  sources: {
    commitCount: number;
    activityLogCount: number;
  };
};

export type RepoCommit = {
  sha: string;
  message: string;
  author: string;
  date: string;
  files: string[];
};

export type StandupInput = {
  /** All commits from the loaded repo (will be filtered by author) */
  commits: RepoCommit[];
  /** Author name or email to filter commits by. If not provided, uses most recent author. */
  authorFilter?: string;
  /** Recent activity log entries (optional, from #114) */
  activityLogEntries?: Array<{
    content: string;
    createdAt: number;
  }>;
};

export type StandupResult =
  | { ok: true; draft: StandupDraft }
  | { ok: false; reason: string };

/** Storage key for standup consent acknowledgement */
export const STANDUP_CONSENT_KEY = "meethint.standup.consentAcknowledged";

/** Storage key for preferred author filter */
export const STANDUP_AUTHOR_KEY = "meethint.standup.preferredAuthor";
