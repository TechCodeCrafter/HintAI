import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { compactCitations, meetingEventFromCard, parseMeetingEvent } from "../catalog.ts";

test("citations keep coordinates and drop passage text", () => {
  const cites = compactCitations([
    {
      kind: "file",
      label: "notes.md",
      path: "notes.md",
      line: 4,
      endLine: 6,
      contentHash: "abc",
      text: "the private sentence",
    },
  ]);
  assert.equal(cites.length, 1);
  assert.deepEqual(cites[0], { kind: "file", label: "notes.md", path: "notes.md", line: 4, endLine: 6 });
  assert.equal("text" in cites[0], false);
});

test("an event is an answer or a silence, never both", () => {
  const now = Date.now();
  const rejected = parseMeetingEvent(
    {
      id: "evt-1",
      meetingId: "meet-1",
      spaceId: "space-1",
      occurredAt: now,
      question: "What changed?",
      answer: "The budget moved.",
      silenceReason: "No supporting line.",
      citations: [],
    },
    now,
  );
  assert.equal(rejected, null);
  const saved = meetingEventFromCard({
    meetingId: "meet-1",
    spaceId: "space-1",
    query: "What changed?",
    say: null,
    reason: "No supporting line.",
    citations: [{ kind: "file", label: "a.md", path: "a.md", line: 1, text: "drop me" }],
    occurredAt: now,
  });
  assert.equal(saved?.outcome, "silence");
  assert.equal(saved?.answer, null);
  assert.equal(saved?.silenceReason, "No supporting line.");
  assert.equal("text" in (saved?.citations[0] ?? {}), false);
});

test("meeting tables are locked to the signed-in account", () => {
  const sql = readFileSync(new URL("../../../../migrations/0006_meetings.sql", import.meta.url), "utf8");
  assert.match(sql, /alter table meetings enable row level security/i);
  assert.match(sql, /alter table meeting_events enable row level security/i);
  assert.match(sql, /meetings_own_rows/);
  assert.match(sql, /meeting_events_own_rows/);
  assert.match(sql, /public\.account_user_id\(\)/);
  assert.match(sql, /revoke all on table meetings, meeting_events from public/i);
});
