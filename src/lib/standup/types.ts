/**
 * Standup draft — a 3-line first-person summary of recent work.
 * Generated from commits and activity log entries, clearly labeled as a draft.
 *
 * Line 1 (yesterday): from commits and notes only
 * Lines 2 (today) and 3 (blockers): only from what notes actually say,
 * otherwise emit editable placeholders like "Today: …" / "Blockers: none noted".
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
  /** Git author string, typically "Name <email>" */
  author: string;
  date: string;
  files: string[];
};

/** Parsed author identity from git author string. */
export type AuthorIdentity = {
  /** Display name, e.g. "Alice Smith" */
  name: string;
  /** Email address, e.g. "alice@example.com" */
  email: string;
  /** Raw git author string */
  raw: string;
};

export type StandupInput = {
  /** All commits from the loaded repo (will be filtered by author) */
  commits: RepoCommit[];
  /**
   * Exact author email or name to filter commits by.
   * Required — user must explicitly pick from the author list.
   */
  authorFilter: string;
  /** Whether to match by email (true) or name (false) */
  matchByEmail: boolean;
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
