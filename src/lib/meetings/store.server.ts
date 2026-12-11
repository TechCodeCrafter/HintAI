import type { Sql } from "@/lib/db";
import type { MeetingCitation, MeetingEnd, MeetingEventWrite, MeetingEventRow, MeetingStart, MeetingSummary } from "./catalog.ts";

function epoch(value: unknown): number {
  if (value instanceof Date) return value.getTime();
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string") {
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return 0;
}

function citationsFrom(value: unknown): MeetingCitation[] {
  const raw = typeof value === "string" ? safeJson(value) : value;
  if (!Array.isArray(raw)) return [];
  return raw.filter((item): item is MeetingCitation => {
    if (!item || typeof item !== "object") return false;
    const row = item as MeetingCitation;
    return (row.kind === "file" || row.kind === "document" || row.kind === "commit") && typeof row.label === "string";
  });
}

function safeJson(value: string): unknown {
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return [];
  }
}

export async function insertMeeting(sql: Sql, userId: string, meeting: MeetingStart): Promise<void> {
  await sql`
    insert into meetings (id, user_id, space_id, name, started_at)
    values (
      ${meeting.id},
      ${userId},
      ${meeting.spaceId},
      ${meeting.name},
      to_timestamp(${meeting.startedAt} / 1000.0)
    )
    on conflict (id) do nothing
  `;
}

export async function endMeeting(sql: Sql, userId: string, meeting: MeetingEnd): Promise<void> {
  await sql`
    update meetings
    set ended_at = to_timestamp(${meeting.endedAt} / 1000.0)
    where id = ${meeting.id}
      and user_id = ${userId}
      and ended_at is null
      and started_at <= to_timestamp(${meeting.endedAt} / 1000.0)
  `;
}

export async function insertMeetingEvent(sql: Sql, userId: string, event: MeetingEventWrite): Promise<void> {
  const citations = JSON.stringify(event.citations);
  await sql`
    insert into meeting_events (
      id, user_id, meeting_id, space_id, occurred_at, question, outcome, answer, silence_reason, citations
    )
    select
      ${event.id},
      ${userId},
      ${event.meetingId},
      ${event.spaceId},
      to_timestamp(${event.occurredAt} / 1000.0),
      ${event.question},
      ${event.outcome},
      ${event.answer},
      ${event.silenceReason},
      ${citations}::jsonb
    where exists (
      select 1 from meetings
      where id = ${event.meetingId} and user_id = ${userId}
    )
    on conflict (id) do nothing
  `;
}

export async function listMeetings(sql: Sql, userId: string, spaceId: string): Promise<MeetingSummary[]> {
  const rows = await sql<Record<string, unknown>>`
    select id, space_id, name, started_at, ended_at
    from meetings
    where user_id = ${userId} and space_id = ${spaceId}
    order by started_at desc
    limit 50
  `;
  return rows.map((row) => ({
    id: String(row.id),
    spaceId: String(row.space_id),
    name: String(row.name ?? ""),
    startedAt: epoch(row.started_at),
    endedAt: row.ended_at == null ? null : epoch(row.ended_at),
  }));
}

export async function listMeetingEvents(sql: Sql, userId: string, meetingId: string): Promise<MeetingEventRow[]> {
  const rows = await sql<Record<string, unknown>>`
    select id, meeting_id, space_id, occurred_at, question, outcome, answer, silence_reason, citations
    from meeting_events
    where user_id = ${userId} and meeting_id = ${meetingId}
    order by occurred_at asc
  `;
  return rows.map((row) => ({
    id: String(row.id),
    meetingId: String(row.meeting_id),
    spaceId: String(row.space_id),
    occurredAt: epoch(row.occurred_at),
    question: row.question == null ? null : String(row.question),
    outcome: row.outcome === "answer" ? "answer" : "silence",
    answer: row.answer == null ? null : String(row.answer),
    silenceReason: row.silence_reason == null ? null : String(row.silence_reason),
    citations: citationsFrom(row.citations),
  }));
}
