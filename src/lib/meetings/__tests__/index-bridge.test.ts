import assert from "node:assert/strict";
import { test } from "node:test";

import { defaultWorkspaceId } from "../../auth/workspace.ts";
import { isFileChunk, isFileHit, type FileChunk, type IndexedChunk } from "../../repo/types.ts";
import { routeSearchAnswer } from "../../search/answer-route.ts";
import { citationChipText } from "../../search/cite.ts";
import { retrieveHits } from "../../search/retrieve.ts";
import { filterChunksForScope } from "../../search/retrieval-scope.ts";
import type { MeetingEventRow } from "../catalog.ts";
import {
  chunksForQuestion,
  clearMeetingChunks,
  meetingEventChunks,
  meetingEventText,
  pastMeetingLabel,
  replaceMeetingChunks,
} from "../index-bridge.ts";

const STARTED = Date.parse("2026-06-01T15:00:00Z");
const SPACE = "space-1";
const MEETING = "meeting-1";
const ANSWER = "The budget moved to the platform team in June after the design review.";
const LABEL = "Past meeting · Design review · Jun 1, 2026";

const meeting = { id: MEETING, spaceId: SPACE, name: "Design review", startedAt: STARTED };

function event(overrides: Partial<MeetingEventRow> = {}): MeetingEventRow {
  return {
    id: "event-1",
    meetingId: MEETING,
    spaceId: SPACE,
    occurredAt: STARTED,
    question: "Where did the budget move?",
    outcome: "answer",
    answer: ANSWER,
    silenceReason: null,
    citations: [{ kind: "file", label: "ledger", path: "notes/secret-ledger.md", line: 4 }],
    ...overrides,
  };
}

const code: FileChunk = {
  id: "retry",
  kind: "code",
  sourceId: "repo-1",
  path: "src/retry.ts",
  startLine: 1,
  endLine: 3,
  startOffset: 0,
  text: "export function retry() {\n  return 3;\n}\n",
};

function scope(spaceId: string) {
  return {
    workspaceId: defaultWorkspaceId(),
    spaceId,
    contextId: spaceId,
    sourceIds: ["repo-1"],
  };
}

test("a meeting event becomes one chunk of the question and the answer", () => {
  const text = meetingEventText(event());
  assert.equal(text, `Question: Where did the budget move?\nAnswer: ${ANSWER}`);
  assert.equal(text?.includes("secret-ledger"), false);

  const [chunk] = meetingEventChunks(meeting, [event()]);
  assert.ok(chunk && isFileChunk(chunk));
  assert.equal(chunk.sourceType, "meeting");
  assert.equal(chunk.spaceId, SPACE);
  assert.equal(chunk.eventId, "event-1");
  assert.equal(chunk.sourceId, MEETING);
  assert.equal(chunk.heading, pastMeetingLabel("Design review", STARTED));
  assert.equal(chunk.heading, LABEL);
  assert.equal(chunk.date, "2026-06-01");
  assert.match(chunk.path, /__meethint_meetings__\/space-1\/meeting-1\/event-1\.md$/);
  assert.equal(chunk.text.includes("secret-ledger"), false);
});

test("silence is the question plus the silence reason", () => {
  const text = meetingEventText(
    event({
      id: "event-2",
      outcome: "silence",
      answer: null,
      silenceReason: "No line in the notes names an owner.",
    }),
  );
  assert.equal(
    text,
    "Question: Where did the budget move?\nSilence: No line in the notes names an owner.",
  );
});

test("a question searches code and past meetings in one retrieve", async () => {
  const local = meetingEventChunks(meeting, [event()]);
  const foreign = meetingEventChunks(
    { id: "meeting-2", spaceId: "other-space", name: "Other", startedAt: STARTED },
    [event({ id: "event-9", meetingId: "meeting-2", spaceId: "other-space" })],
  );
  replaceMeetingChunks(SPACE, local);
  const combined = chunksForQuestion([code], SPACE);
  assert.equal(combined.length, 2);
  assert.equal(combined.some((chunk) => isFileChunk(chunk) && chunk.sourceType === "meeting"), true);
  assert.equal(combined.some((chunk) => chunk.path === "src/retry.ts"), true);

  const kept = filterChunksForScope([...combined, ...foreign], scope(SPACE));
  assert.equal(kept.some((chunk) => chunk.path.includes("other-space")), false);
  assert.equal(kept.some((chunk) => isFileChunk(chunk) && chunk.eventId === "event-1"), true);

  const vectorStore = { async get() { return null; } };
  const hitsOptions = {
    scope: scope(SPACE),
    vectorStore: vectorStore as never,
    semantic: false as const,
    hybrid: true,
    excludePatterns: undefined,
  };
  const budget = await retrieveHits("Where did the budget move?", kept, hitsOptions);
  assert.ok(budget[0] && isFileHit(budget[0]));
  assert.equal(budget[0].sourceType, "meeting");
  assert.equal(budget[0].heading, LABEL);

  const retry = await retrieveHits("Why does retry return three?", kept, hitsOptions);
  assert.equal(retry[0]?.path, "src/retry.ts");
  clearMeetingChunks();
});

test("a past meeting that states the answer is cited, and an unsupported question stays silent", async () => {
  const chunks: IndexedChunk[] = [...meetingEventChunks(meeting, [event()]), code];
  const kept = filterChunksForScope(chunks, scope(SPACE));
  const hits = await retrieveHits("Where did the budget move?", kept, {
    scope: scope(SPACE),
    vectorStore: { async get() { return null; } } as never,
    semantic: false,
    hybrid: true,
    excludePatterns: undefined,
  });
  const pack = { id: "p", name: "Demo", description: "", files: [], commits: [] };
  const cited = await routeSearchAnswer("Where did the budget move?", hits, 0, {
    pack,
    indexedChunks: chunks.length,
    ask: async () => ({ text: `${ANSWER} [1]` }),
  });
  assert.equal(cited.card.say?.includes("budget moved"), true);
  const chip = cited.card.citations[0];
  assert.ok(chip);
  assert.equal(chip.kind, "file");
  if (chip.kind === "file") assert.equal(chip.sourceType, "meeting");
  assert.equal(citationChipText(chip), LABEL);

  const invented = await routeSearchAnswer("What is the weather in Boston?", hits, 0, {
    pack,
    indexedChunks: chunks.length,
    ask: async () => ({ text: "It will rain in Boston tomorrow. [1]" }),
  });
  assert.equal(invented.card.say, null);
});
