import { useEffect, useState } from "react";

import { useAccountVaultReady } from "@/lib/auth/account-session";
import { authEnabled } from "@/lib/auth/client";
import type { MeetingEventRow, MeetingSummary } from "@/lib/meetings/catalog";

function when(ms: number): string {
  return new Date(ms).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

export function SpaceMeetings({ spaceId }: { spaceId: string }) {
  const vault = useAccountVaultReady();
  const signedIn = authEnabled && Boolean(vault.accountId);
  const [meetings, setMeetings] = useState<MeetingSummary[] | null>(null);
  const [hidden, setHidden] = useState(false);
  const [failed, setFailed] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [events, setEvents] = useState<MeetingEventRow[] | null>(null);
  const [eventsFailed, setEventsFailed] = useState(false);

  useEffect(() => {
    if (!signedIn) return;
    let cancelled = false;
    setMeetings(null);
    setFailed(false);
    setOpenId(null);
    void import("@/lib/meetings/api")
      .then((api) => api.loadSpaceMeetings({ data: { spaceId } }))
      .then((loaded) => {
        if (cancelled) return;
        if (!loaded || loaded.ok === false) {
          setHidden(!loaded || loaded.reason === "unavailable");
          setFailed(loaded?.reason === "failed");
          setMeetings([]);
          return;
        }
        setHidden(false);
        setMeetings(loaded.meetings);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [spaceId, signedIn]);

  async function toggle(id: string) {
    if (openId === id) {
      setOpenId(null);
      setEvents(null);
      return;
    }
    setOpenId(id);
    setEvents(null);
    setEventsFailed(false);
    const loaded = await import("@/lib/meetings/api")
      .then((api) => api.loadMeetingTimeline({ data: { meetingId: id } }))
      .catch(() => null);
    if (!loaded || loaded.ok === false) {
      setEventsFailed(true);
      setEvents([]);
      return;
    }
    setEvents(loaded.events);
  }

  if (!signedIn || hidden) return null;
  if (meetings == null && !failed) return <p className="space-meetings-wait">Loading meetings…</p>;

  return (
    <section className="space-meetings" data-testid="space-meetings">
      <h2>Past meetings</h2>
      {failed ? (
        <p className="space-meetings-note" role="alert">
          Couldn’t load meetings.
        </p>
      ) : (meetings ?? []).length === 0 ? (
        <p className="space-meetings-note">
          No meetings yet. A live session on this space is saved here, with each question and its answer or silence.
        </p>
      ) : (
        <ul>
          {(meetings ?? []).map((meeting) => {
            const open = openId === meeting.id;
            return (
              <li key={meeting.id}>
                <button type="button" aria-expanded={open} onClick={() => void toggle(meeting.id)}>
                  <span>{meeting.name}</span>
                  <small>
                    {when(meeting.startedAt)}
                    {meeting.endedAt ? ` to ${when(meeting.endedAt)}` : " · In progress"}
                  </small>
                </button>
                {open ? (
                  eventsFailed ? (
                    <p className="space-meetings-note" role="alert">
                      Couldn’t load this meeting.
                    </p>
                  ) : events == null ? (
                    <p className="space-meetings-note">Loading…</p>
                  ) : events.length === 0 ? (
                    <p className="space-meetings-note">No questions were captured in this session.</p>
                  ) : (
                    <ol className="space-meeting-timeline" data-testid="meeting-timeline">
                      {events.map((event) => (
                        <li key={event.id}>
                          <p className="space-meeting-q">{event.question ?? "Question"}</p>
                          {event.outcome === "answer" ? (
                            <p>{event.answer}</p>
                          ) : (
                            <p className="space-meeting-silence">{event.silenceReason}</p>
                          )}
                          {event.citations.length > 0 ? (
                            <ul className="space-meeting-cites">
                              {event.citations.map((cite, index) => (
                                <li key={`${cite.label}-${index}`}>{cite.label}</li>
                              ))}
                            </ul>
                          ) : null}
                        </li>
                      ))}
                    </ol>
                  )
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
