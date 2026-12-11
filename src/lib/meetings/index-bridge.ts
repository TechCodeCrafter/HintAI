import type { FileCitation, IndexedChunk } from "../repo/types.ts";
import type { MeetingEventRow } from "./catalog.ts";

/** Reserved prefix. These paths are not files and are never uploaded. */
export const PAST_MEETING_PREFIX = "__meethint_meetings__";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export type MeetingChunkSource = {
  id: string;
  spaceId: string;
  name: string;
  startedAt: number;
};

export function isPastMeetingPath(path: string): boolean {
  return path.startsWith(`${PAST_MEETING_PREFIX}/`) && path.endsWith(".md");
}

export function pastMeetingLabel(name: string, at: number): string {
  const date = new Date(at);
  const when = `${MONTHS[date.getUTCMonth()]} ${date.getUTCDate()}, ${date.getUTCFullYear()}`;
  return `Past meeting · ${name} · ${when}`;
}

/** Chip fields for a past-meeting hit. Null for every other path. */
export function meetingCiteFields(
  path: string,
  heading?: string,
): Pick<FileCitation, "sourceType" | "displayName" | "label"> | null {
  if (!isPastMeetingPath(path)) return null;
  const label = heading?.trim() || "Past meeting";
  return { sourceType: "meeting", displayName: label, label };
}

/**
 * Question plus the spoken answer, or the silence reason. Citation coordinates
 * stored on the event are not copied: they can name a file, and file text
 * never belongs in this chunk.
 */
export function meetingEventText(
  event: Pick<MeetingEventRow, "question" | "outcome" | "answer" | "silenceReason">,
): string | null {
  const question = event.question?.trim() ?? "";
  const body = (event.outcome === "silence" ? event.silenceReason : event.answer)?.trim() ?? "";
  if (!question && !body) return null;
  const lines: string[] = [];
  if (question) lines.push(`Question: ${question}`);
  if (body) lines.push(`${event.outcome === "silence" ? "Silence" : "Answer"}: ${body}`);
  return lines.join("\n");
}

/** One chunk per stored Q&A event. `sourceType` is `meeting` so retrieval can tell it from code. */
export function meetingEventChunks(meeting: MeetingChunkSource, events: readonly MeetingEventRow[]): IndexedChunk[] {
  const heading = pastMeetingLabel(meeting.name, meeting.startedAt);
  const date = new Date(meeting.startedAt).toISOString().slice(0, 10);
  const chunks: IndexedChunk[] = [];
  for (const event of events) {
    const text = meetingEventText(event);
    if (!text) continue;
    const lines = text.split("\n").length;
    chunks.push({
      id: event.id,
      kind: "code",
      sourceType: "meeting",
      sourceId: meeting.id,
      spaceId: meeting.spaceId,
      eventId: event.id,
      path: `${PAST_MEETING_PREFIX}/${meeting.spaceId}/${meeting.id}/${event.id}.md`,
      startLine: 1,
      endLine: lines,
      startOffset: 0,
      text,
      heading,
      date,
      language: "markdown",
    });
  }
  return chunks;
}

/** Code and docs, then the past-meeting chunks already indexed for this space. One list, one retrieve. */
export function chunksForQuestion(codeChunks: readonly IndexedChunk[], spaceId: string | null): IndexedChunk[] {
  return mergeMeetingChunks(codeChunks, meetingChunksFor(spaceId));
}

const bySpace = new Map<string, IndexedChunk[]>();

export function meetingChunksFor(spaceId: string | null): IndexedChunk[] {
  if (!spaceId) return [];
  return bySpace.get(spaceId) ?? [];
}

export function mergeMeetingChunks(chunks: readonly IndexedChunk[], meetings: readonly IndexedChunk[]): IndexedChunk[] {
  if (meetings.length === 0) return chunks.filter((chunk) => !isPastMeetingPath(chunk.path));
  const ids = new Set(meetings.map((chunk) => chunk.id));
  return [...chunks.filter((chunk) => !ids.has(chunk.id) && !isPastMeetingPath(chunk.path)), ...meetings];
}

export function replaceMeetingChunks(spaceId: string, chunks: readonly IndexedChunk[]): void {
  bySpace.set(spaceId, [...chunks]);
}

/** Replace one meeting's chunks and keep every other meeting in the space. */
export function upsertMeetingChunks(spaceId: string, meetingId: string, chunks: readonly IndexedChunk[]): void {
  const rest = (bySpace.get(spaceId) ?? []).filter((chunk) => chunk.sourceId !== meetingId);
  bySpace.set(spaceId, [...rest, ...chunks]);
}

/** Test hook. Production indexing goes through `corpus.ts`. */
export function clearMeetingChunks(): void {
  bySpace.clear();
}
