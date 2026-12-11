import { currentAccountId } from "../auth/account-boundary";
import { authEnabled } from "../auth/client";
import { meetingEventFromCard } from "./catalog";

type OpenMeeting = { id: string; spaceId: string; ready: Promise<boolean> };

let open: OpenMeeting | null = null;
let last: OpenMeeting | null = null;
let lastUntil = 0;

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
  open = { id, spaceId: input.spaceId, ready };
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
  void current.ready.then(async (ok) => {
    if (!ok) return;
    const { appendMeetingEvent } = await import("./api");
    await appendMeetingEvent({ data: event }).catch(() => undefined);
  });
}
