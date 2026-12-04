import assert from "node:assert/strict";
import { test } from "node:test";
import { summaryFilename } from "../generate.ts";
import type { MeetingRecord } from "../../audit/types.ts";

function makeMeeting(overrides: Partial<MeetingRecord> = {}): MeetingRecord {
  return {
    id: "test-meeting-id",
    name: "API Review",
    startedAt: new Date(2024, 2, 15, 10, 0).getTime(),
    endedAt: new Date(2024, 2, 15, 11, 30).getTime(),
    utterances: [],
    claims: [],
    answerHistory: [],
    ...overrides,
  };
}

test("summaryFilename generates valid filename from meeting", () => {
  const meeting = makeMeeting({ name: "API Review Session" });
  const filename = summaryFilename(meeting);

  assert.ok(filename.startsWith("meeting-summary-"));
  assert.ok(filename.endsWith(".md"));
  assert.ok(filename.includes("api-review-session"));
  assert.ok(filename.includes("2024-03-15"));
});

test("summaryFilename handles empty name", () => {
  const meeting = makeMeeting({ name: "" });
  const filename = summaryFilename(meeting);

  assert.ok(filename.startsWith("meeting-summary-meeting-"));
});

test("summaryFilename sanitizes special characters", () => {
  const meeting = makeMeeting({ name: "Q&A: What's New?" });
  const filename = summaryFilename(meeting);

  assert.ok(!filename.includes("&"));
  assert.ok(!filename.includes("'"));
  assert.ok(!filename.includes("?"));
  assert.ok(filename.includes("q-a-what-s-new"));
});
