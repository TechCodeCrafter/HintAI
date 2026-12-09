/**
 * One meeting, stored as one markdown file in the Knowledge Space folder.
 * There is no separate database. The existing text source holds the file.
 *
 * Name: `YYYY-MM-DD-topic.md`
 *
 * Body, in this order:
 *
 *     # 2026-12-08 Platform sync
 *
 *     ## Transcript
 *
 *     raw transcript
 *
 *     ## Summary
 *
 *     short summary
 *
 * The transcript is the top of the file. The summary is the bottom. The
 * indexer weights the summary higher. See `meetingMemoryChunks`.
 */

export const MEETING_TRANSCRIPT_HEADING = "Transcript";
export const MEETING_SUMMARY_HEADING = "Summary";

const FILE_NAME = /^(\d{4}-\d{2}-\d{2})-(.+)\.md$/i;

export type MeetingFile = {
  date: string;
  topic: string;
  transcript: string;
  summary: string;
};

export function meetingFileName(date: string, topic: string): string {
  const slug = topic
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "") || "meeting";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    throw new Error("Meeting date must be YYYY-MM-DD.");
  }
  return `${date}-${slug}.md`;
}

export function isMeetingMemoryPath(path: string): boolean {
  const base = path.split("/").pop() ?? path;
  return FILE_NAME.test(base);
}

export function meetingTitle(content: string): string | null {
  const line = content.match(/^#\s+(.+)$/m);
  const title = line?.[1]?.trim();
  return title || null;
}

export function renderMeetingFile(meeting: MeetingFile): string {
  return [
    `# ${meeting.date} ${meeting.topic.trim()}`,
    "",
    `## ${MEETING_TRANSCRIPT_HEADING}`,
    "",
    meeting.transcript.trim(),
    "",
    `## ${MEETING_SUMMARY_HEADING}`,
    "",
    meeting.summary.trim(),
    "",
  ].join("\n");
}

export type ParsedMeeting = {
  transcript: string;
  summary: string;
  /** First line of the transcript body, 1-based. */
  transcriptLine: number;
  /** First line of the summary body, 1-based. */
  summaryLine: number;
};

/** Null when the file is not the meeting format. Other markdown stays ordinary. */
export function parseMeetingFile(content: string): ParsedMeeting | null {
  const lines = content.replace(/\n$/, "").split("\n");
  let transcriptHeading = -1;
  let summaryHeading = -1;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]?.trim();
    if (line === `## ${MEETING_TRANSCRIPT_HEADING}`) transcriptHeading = i;
    if (line === `## ${MEETING_SUMMARY_HEADING}`) summaryHeading = i;
  }
  if (transcriptHeading < 0 || summaryHeading < 0 || summaryHeading <= transcriptHeading) return null;
  const transcript = lines.slice(transcriptHeading + 1, summaryHeading).join("\n").trim();
  const summary = lines.slice(summaryHeading + 1).join("\n").trim();
  if (!transcript || !summary) return null;
  return {
    transcript,
    summary,
    transcriptLine: transcriptHeading + 2,
    summaryLine: summaryHeading + 2,
  };
}
