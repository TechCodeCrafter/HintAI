import assert from "node:assert/strict";
import { test } from "node:test";
import { upsertRepoBundle } from "../../context/repo-bundle.ts";
import type { RepoPack } from "../../repo/types.ts";
import { buildChunks, retrieve } from "../../search/retrieve.ts";
import { commitmentGaps } from "../commitments.ts";
import { meetingFileName, parseMeetingFile, renderMeetingFile } from "../format.ts";
import { routeQuestion } from "../route.ts";

const meeting = renderMeetingFile({
  date: "2026-12-08",
  topic: "Platform sync",
  transcript: "Them: We should ship exponential backoff.\nYou: The gateway stops after three tries.",
  summary: "Ship exponential backoff on the gateway. The current cap is three tries.",
});

const pack: RepoPack = {
  id: "space",
  name: "space",
  description: "",
  commits: [],
  files: [
    {
      path: "payments/src/retry.ts",
      language: "typescript",
      content: "export function retry() {\n  return 3;\n}\n",
    },
    {
      path: `meetings/${meetingFileName("2026-12-08", "Platform sync")}`,
      language: "markdown",
      content: meeting,
    },
  ],
};

test("a meeting file is date, topic, transcript, then summary", () => {
  assert.equal(meetingFileName("2026-12-08", "Platform sync"), "2026-12-08-platform-sync.md");
  const parsed = parseMeetingFile(meeting);
  assert.ok(parsed);
  assert.match(parsed.transcript, /exponential backoff/);
  assert.ok(parsed.summaryLine > parsed.transcriptLine);
  assert.match(parsed.summary, /Ship exponential backoff/);
});

test("the summary chunk is weighted above the transcript, and code is searched too", () => {
  const chunks = buildChunks(pack);
  const route = routeQuestion(chunks);
  assert.ok(route.code.some((chunk) => chunk.path.endsWith("retry.ts")));
  assert.ok(route.meetings.some((chunk) => chunk.heading === "Summary"));
  assert.equal(route.searched.length, chunks.length);

  const hits = retrieve("ship exponential backoff on the gateway", route.searched);
  assert.equal(hits[0]?.heading, "Summary");
  assert.ok(hits.some((hit) => hit.heading === "Transcript"));

  const codeHits = retrieve("what does retry return", route.searched);
  assert.equal(codeHits[0]?.path, "payments/src/retry.ts");

  assert.equal(retrieve("quarterly revenue forecast", route.searched).length, 0);
});

test("a meeting file is stored as a meeting source beside the code", async () => {
  const saved = await upsertRepoBundle(
    "ctx",
    {
      displayName: "payments",
      files: pack.files.map((file) => ({ path: file.path, content: file.content, language: file.language })),
    },
    [],
    1,
  );
  const note = saved.sources.find((source) => source.path.endsWith(".md"));
  const code = saved.sources.find((source) => source.path.endsWith(".ts"));
  assert.equal(note && "sourceType" in note ? note.sourceType : "", "meeting");
  assert.equal(code && "sourceType" in code ? code.sourceType : "", "repo");
});

test("a commitment missing from the diff is reported", () => {
  const gaps = commitmentGaps(parseMeetingFile(meeting)?.summary ?? "", "timeout = 3");
  assert.deepEqual(gaps, ["Ship exponential backoff on the gateway. The current cap is three tries."]);
  const kept = commitmentGaps("Ship exponential backoff.", "diff exponential backoff");
  assert.deepEqual(kept, []);
});
