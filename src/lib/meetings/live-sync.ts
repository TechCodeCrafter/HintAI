import { currentAccountId } from "../auth/account-boundary";
import { authEnabled } from "../auth/client";
import { meetingEventFromCard } from "./catalog";

type OpenMeeting = { id: string; spaceId: string; name: string; startedAt: number; ready: Promise<boolean> };

let open: OpenMeeting | null = null;
let last: OpenMeeting | null = null;
let lastUntil = 0;
const pending = new Set<Promise<unknown>>();

function settle(task: Promise<unknown>): void {
  pending.add(task);
  void task.finally(() => pending.delete(task));
}

function canSync(): boolean {
  return authEnabled && Boolean(currentAccountId());
}

/** Create the account meeting when a live session starts. Does not block the session. */
export function beginLiveMeeting(input: { spaceId: string; name: string }): void {
  if (!canSync() || open) return;
  const id = crypto.randomUUID();
  const startedAt = Date.now();
  const ready = import("./api")
    .then((api) => api.startMeeting({ data: { id, spaceId: input.spaceId, name: input.name.slice(0, 200), startedAt } }))
    .then((saved) => saved?.ok === true)
    .catch(() => false);
  open = { id, spaceId: input.spaceId, name: input.name.slice(0, 200), startedAt, ready };
  void ready.then((ok) => {
    if (!ok && open?.id === id) open = null;
  });
}

/** Stamp ended_at when the live session stops. */
export function endLiveMeeting(): void {
  const current = open;
  last = current;
  lastUntil = Date.now() + 60_000;
  open = null;
  if (!current) return;
  const endedAt = Date.now();
  void current.ready.then(async (ok) => {
    if (!ok) return;
    const { finishMeetingSession } = await import("./api");
    await finishMeetingSession({ data: { id: current.id, endedAt } }).catch(() => undefined);
    // Cards still in flight write their events first. Then the saved Q&A is
    // indexed. File contents are not part of that read.
    await Promise.allSettled([...pending]);
    const { indexEndedMeeting } = await import("./corpus");
    await indexEndedMeeting(current);
  });
}

/**
 * One card from the open live session: the question, the spoken line or the
 * silence reason, and citation coordinates. File text is not sent.
 */
export function recordLiveCard(input: {
  query: string;
  say: string | null;
  reason?: string | null;
  citations?: unknown;
}): void {
  const current = open ?? (last && Date.now() < lastUntil ? last : null);
  if (!current || !input.query.trim()) return;
  const event = meetingEventFromCard({
    meetingId: current.id,
    spaceId: current.spaceId,
    query: input.query,
    say: input.say,
    reason: input.reason,
    citations: input.citations,
  });
  if (!event) return;
  settle(
    current.ready.then(async (ok) => {
      if (!ok) return;
      const { appendMeetingEvent } = await import("./api");
      await appendMeetingEvent({ data: event }).catch(() => undefined);
      // A card that lands after the session stops still has to become searchable.
      if (open?.id === current.id) return;
      const { indexEndedMeeting } = await import("./corpus");
      await indexEndedMeeting(current);
    }),
  );
}
