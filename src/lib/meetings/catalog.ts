const ID_PATTERN = /^[A-Za-z0-9_-]{1,80}$/;
const MAX_NAME = 200;
const MAX_QUESTION = 4000;
const MAX_ANSWER = 8000;
const MAX_REASON = 2000;
const MAX_LABEL = 180;
const MAX_PATH = 500;
const MAX_CITATIONS = 12;
const MIN_TIME = Date.parse("2020-01-01T00:00:00Z");

export type MeetingCitation = {
  kind: "file" | "document" | "commit";
  label: string;
  path?: string;
  line?: number;
  endLine?: number;
  page?: number;
};

export type MeetingStart = {
  id: string;
  spaceId: string;
  name: string;
  startedAt: number;
};

export type MeetingEnd = {
  id: string;
  endedAt: number;
};

export type MeetingEventWrite = {
  id: string;
  meetingId: string;
  spaceId: string;
  occurredAt: number;
  question: string | null;
  outcome: "answer" | "silence";
  answer: string | null;
  silenceReason: string | null;
  citations: MeetingCitation[];
};

export type MeetingSummary = {
  id: string;
  spaceId: string;
  name: string;
  startedAt: number;
  endedAt: number | null;
};

export type MeetingEventRow = MeetingEventWrite;

function text(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > max) return null;
  return trimmed;
}

function stamp(value: unknown, now: number): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  if (value < MIN_TIME || value > now + 24 * 60 * 60 * 1000) return null;
  return value;
}

function id(value: unknown): string | null {
  const next = text(value, 80);
  if (!next || !ID_PATTERN.test(next)) return null;
  return next;
}

/** Path, line, page, and a short label. File text is not copied. */
export function compactCitations(input: unknown): MeetingCitation[] {
  if (!Array.isArray(input)) return [];
  const citations: MeetingCitation[] = [];
  for (const item of input) {
    if (!item || typeof item !== "object") continue;
    const row = item as Record<string, unknown>;
    const kind = row.kind === "document" || row.kind === "commit" || row.kind === "file" ? row.kind : null;
    const label = text(row.label, MAX_LABEL);
    if (!kind || !label) continue;
    const cite: MeetingCitation = { kind, label };
    const path = text(row.path, MAX_PATH);
    const line = typeof row.line === "number" && Number.isFinite(row.line) ? Math.trunc(row.line) : null;
    const endLine = typeof row.endLine === "number" && Number.isFinite(row.endLine) ? Math.trunc(row.endLine) : null;
    const page = typeof row.page === "number" && Number.isFinite(row.page) ? Math.trunc(row.page) : null;
    if (path) cite.path = path;
    if (line != null) cite.line = line;
    if (endLine != null) cite.endLine = endLine;
    if (page != null) cite.page = page;
    citations.push(cite);
    if (citations.length >= MAX_CITATIONS) break;
  }
  return citations;
}

export function parseMeetingStart(input: unknown, now = Date.now()): MeetingStart | null {
  if (!input || typeof input !== "object") return null;
  const row = input as Record<string, unknown>;
  const meetingId = id(row.id);
  const spaceId = id(row.spaceId);
  const name = text(row.name, MAX_NAME);
  const startedAt = stamp(row.startedAt, now);
  if (!meetingId || !spaceId || !name || startedAt == null) return null;
  return { id: meetingId, spaceId, name, startedAt };
}

export function parseMeetingEnd(input: unknown, now = Date.now()): MeetingEnd | null {
  if (!input || typeof input !== "object") return null;
  const row = input as Record<string, unknown>;
  const meetingId = id(row.id);
  const endedAt = stamp(row.endedAt, now);
  if (!meetingId || endedAt == null) return null;
  return { id: meetingId, endedAt };
}

/**
 * One card. An answer stores the spoken line. A silence stores the reason.
 * Citations are coordinates only.
 */
export function parseMeetingEvent(input: unknown, now = Date.now()): MeetingEventWrite | null {
  if (!input || typeof input !== "object") return null;
  const row = input as Record<string, unknown>;
  const eventId = id(row.id);
  const meetingId = id(row.meetingId);
  const spaceId = id(row.spaceId);
  const occurredAt = stamp(row.occurredAt, now);
  if (!eventId || !meetingId || !spaceId || occurredAt == null) return null;
  const question = row.question == null || row.question === "" ? null : text(row.question, MAX_QUESTION);
  if (row.question != null && row.question !== "" && !question) return null;
  const say = row.answer == null || row.answer === "" ? null : text(row.answer, MAX_ANSWER);
  const reason = row.silenceReason == null || row.silenceReason === "" ? null : text(row.silenceReason, MAX_REASON);
  if (say && reason) return null;
  if (!say && !reason) return null;
  return {
    id: eventId,
    meetingId,
    spaceId,
    occurredAt,
    question,
    outcome: say ? "answer" : "silence",
    answer: say,
    silenceReason: say ? null : reason,
    citations: compactCitations(row.citations),
  };
}

function clip(value: string | null | undefined, max: number): string | null {
  const trimmed = value?.trim() ?? "";
  if (!trimmed) return null;
  return trimmed.slice(0, max);
}

export function meetingEventFromCard(input: {
  meetingId: string;
  spaceId: string;
  query: string;
  say: string | null;
  reason?: string | null;
  citations?: unknown;
  occurredAt?: number;
}): MeetingEventWrite | null {
  const occurredAt = input.occurredAt ?? Date.now();
  const answer = clip(input.say, MAX_ANSWER);
  return parseMeetingEvent(
    {
      id: crypto.randomUUID(),
      meetingId: input.meetingId,
      spaceId: input.spaceId,
      occurredAt,
      question: clip(input.query, MAX_QUESTION),
      answer,
      silenceReason: answer ? null : clip(input.reason, MAX_REASON),
      citations: input.citations ?? [],
    },
    occurredAt,
  );
}
