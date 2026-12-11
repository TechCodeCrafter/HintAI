import { currentAccountId } from "../auth/account-boundary";
import { authEnabled } from "../auth/client";
import type { IndexedChunk } from "../repo/types.ts";
import {
  meetingChunksFor,
  meetingEventChunks,
  replaceMeetingChunks,
  upsertMeetingChunks,
  type MeetingChunkSource,
} from "./index-bridge.ts";

const FRESH_MS = 60_000;

const freshUntil = new Map<string, number>();
const inflight = new Map<string, Promise<void>>();
const listeners = new Set<(spaceId: string) => void>();

export function subscribeMeetingCorpus(listener: (spaceId: string) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function notify(spaceId: string): void {
  for (const listener of listeners) listener(spaceId);
}

/**
 * After a meeting ends, read the Q&A events already stored for it and index
 * those chunks. File bodies are not read and nothing is written back.
 */
export async function indexEndedMeeting(meeting: MeetingChunkSource): Promise<void> {
  const { loadMeetingTimeline } = await import("./api");
  const loaded = await loadMeetingTimeline({ data: { meetingId: meeting.id } });
  if (!loaded?.ok) return;
  upsertMeetingChunks(meeting.spaceId, meeting.id, meetingEventChunks(meeting, loaded.events));
  notify(meeting.spaceId);
}

/**
 * Refresh every saved meeting for a space. Called when a space is opened and
 * about once a minute while questions are asked, so a meeting saved on another
 * device is searchable without uploading files.
 */
export function ensureMeetingIndex(spaceId: string | null): void {
  if (!spaceId || !authEnabled || !currentAccountId()) return;
  if (Date.now() < (freshUntil.get(spaceId) ?? 0) || inflight.has(spaceId)) return;
  const job = refreshSpaceMeetings(spaceId).finally(() => inflight.delete(spaceId));
  inflight.set(spaceId, job);
}

async function refreshSpaceMeetings(spaceId: string): Promise<void> {
  const before = new Set(meetingChunksFor(spaceId).map((chunk) => chunk.id));
  try {
    const { loadSpaceMeetings, loadMeetingTimeline } = await import("./api");
    const listed = await loadSpaceMeetings({ data: { spaceId } });
    if (!listed?.ok) {
      freshUntil.set(spaceId, Date.now() + FRESH_MS);
      return;
    }
    const chunks: IndexedChunk[] = [];
    for (const meeting of listed.meetings) {
      const timeline = await loadMeetingTimeline({ data: { meetingId: meeting.id } });
      if (!timeline?.ok) continue;
      chunks.push(...meetingEventChunks(meeting, timeline.events));
    }
    const loadedIds = new Set(chunks.map((chunk) => chunk.id));
    const raced = meetingChunksFor(spaceId).filter((chunk) => !before.has(chunk.id) && !loadedIds.has(chunk.id));
    replaceMeetingChunks(spaceId, [...chunks, ...raced]);
    freshUntil.set(spaceId, Date.now() + FRESH_MS);
    notify(spaceId);
  } catch (error) {
    console.error("[meetings] index failed:", error);
    freshUntil.set(spaceId, Date.now() + FRESH_MS);
  }
}
