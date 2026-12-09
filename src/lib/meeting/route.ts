/**
 * A question searches the code and the meeting files in one pass.
 * Cite-or-silence is unchanged: `retrieve` still returns nothing when neither
 * source supports the question, and the answer route stays silent.
 */
import type { IndexedChunk } from "../repo/types.ts";
import { MEETING_SUMMARY_HEADING, MEETING_TRANSCRIPT_HEADING } from "./format.ts";

const MEETING_HEADING = new Set([MEETING_SUMMARY_HEADING, MEETING_TRANSCRIPT_HEADING]);

export type QuestionRoute = {
  code: IndexedChunk[];
  meetings: IndexedChunk[];
  /** The list `retrieve` scores. Both source kinds stay in it. */
  searched: IndexedChunk[];
};

export function isMeetingChunk(chunk: IndexedChunk): boolean {
  return "heading" in chunk && typeof chunk.heading === "string" && MEETING_HEADING.has(chunk.heading);
}

export function routeQuestion(chunks: IndexedChunk[]): QuestionRoute {
  const meetings: IndexedChunk[] = [];
  const code: IndexedChunk[] = [];
  for (const chunk of chunks) {
    if (isMeetingChunk(chunk)) meetings.push(chunk);
    else code.push(chunk);
  }
  return { code, meetings, searched: chunks };
}
