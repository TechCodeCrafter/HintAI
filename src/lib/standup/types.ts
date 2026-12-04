/**
 * Standup draft — a 3-line first-person summary of recent work.
 * Generated from commits and activity log entries, clearly labeled as a draft.
 */

export type StandupDraft = {
  /** The 3-line standup text */
  text: string;
  /** When the draft was generated */
  generatedAt: number;
  /** Sources used to generate the draft */
  sources: {
    commitCount: number;
    activityLogCount: number;
  };
};

export type StandupInput = {
  /** Recent commits from the loaded repo */
  commits: Array<{
    sha: string;
    message: string;
    author: string;
    date: string;
    files: string[];
  }>;
  /** Recent activity log entries (optional, from #114) */
  activityLogEntries?: Array<{
    content: string;
    createdAt: number;
  }>;
};

export type StandupResult =
  | { ok: true; draft: StandupDraft }
  | { ok: false; reason: string };
