import { createServerFn } from "@tanstack/react-start";

import { authMiddleware } from "@/lib/auth/middleware";
import { parseMeetingEnd, parseMeetingEvent, parseMeetingStart, type MeetingEventRow, type MeetingSummary } from "./catalog.ts";

function noDatabase(): boolean {
  return !process.env.DATABASE_URL?.trim();
}

export const startMeeting = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: unknown) => input)
  .handler(async ({ context, data }): Promise<{ ok: boolean }> => {
    const meeting = parseMeetingStart(data);
    if (!meeting || noDatabase()) return { ok: false };
    try {
      const { getSql } = await import("@/lib/db");
      const { insertMeeting } = await import("./store.server");
      await insertMeeting(await getSql(), context.userId, meeting);
      return { ok: true };
    } catch (error) {
      console.error("[meetings] start failed:", error);
      return { ok: false };
    }
  });

export const finishMeetingSession = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: unknown) => input)
  .handler(async ({ context, data }): Promise<{ ok: boolean }> => {
    const meeting = parseMeetingEnd(data);
    if (!meeting || noDatabase()) return { ok: false };
    try {
      const { getSql } = await import("@/lib/db");
      const { endMeeting } = await import("./store.server");
      await endMeeting(await getSql(), context.userId, meeting);
      return { ok: true };
    } catch (error) {
      console.error("[meetings] end failed:", error);
      return { ok: false };
    }
  });

export const appendMeetingEvent = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: unknown) => input)
  .handler(async ({ context, data }): Promise<{ ok: boolean }> => {
    const event = parseMeetingEvent(data);
    if (!event || noDatabase()) return { ok: false };
    try {
      const { getSql } = await import("@/lib/db");
      const { insertMeetingEvent } = await import("./store.server");
      await insertMeetingEvent(await getSql(), context.userId, event);
      return { ok: true };
    } catch (error) {
      console.error("[meetings] event failed:", error);
      return { ok: false };
    }
  });

export const loadSpaceMeetings = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: unknown) => input)
  .handler(async ({ context, data }): Promise<{ ok: true; meetings: MeetingSummary[] } | { ok: false; reason: "unavailable" | "failed" }> => {
    const spaceId = data && typeof data === "object" && typeof (data as { spaceId?: unknown }).spaceId === "string"
      ? (data as { spaceId: string }).spaceId
      : "";
    if (!/^[A-Za-z0-9_-]{1,80}$/.test(spaceId)) return { ok: false, reason: "failed" };
    if (noDatabase()) return { ok: false, reason: "unavailable" };
    try {
      const { getSql } = await import("@/lib/db");
      const { listMeetings } = await import("./store.server");
      return { ok: true, meetings: await listMeetings(await getSql(), context.userId, spaceId) };
    } catch (error) {
      console.error("[meetings] list failed:", error);
      return { ok: false, reason: "failed" };
    }
  });

export const loadMeetingTimeline = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: unknown) => input)
  .handler(async ({ context, data }): Promise<{ ok: true; events: MeetingEventRow[] } | { ok: false; reason: "unavailable" | "failed" }> => {
    const meetingId = data && typeof data === "object" && typeof (data as { meetingId?: unknown }).meetingId === "string"
      ? (data as { meetingId: string }).meetingId
      : "";
    if (!/^[A-Za-z0-9_-]{1,80}$/.test(meetingId)) return { ok: false, reason: "failed" };
    if (noDatabase()) return { ok: false, reason: "unavailable" };
    try {
      const { getSql } = await import("@/lib/db");
      const { listMeetingEvents } = await import("./store.server");
      return { ok: true, events: await listMeetingEvents(await getSql(), context.userId, meetingId) };
    } catch (error) {
      console.error("[meetings] timeline failed:", error);
      return { ok: false, reason: "failed" };
    }
  });
