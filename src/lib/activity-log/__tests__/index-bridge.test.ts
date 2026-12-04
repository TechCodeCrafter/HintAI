import assert from "node:assert/strict";
import { test } from "node:test";
import {
  activityLogPath,
  activityLogFileName,
  isActivityLogPath,
  entriesToPackFiles,
  mergeActivityLogIntoFiles,
  filterOutActivityLogChunks,
  dayLogContent,
  extractEntriesFromPackFiles,
  ACTIVITY_LOG_LABEL,
  ACTIVITY_LOG_PREFIX,
} from "../index-bridge.ts";
import { newActivityLogEntry } from "../types.ts";
import type { RepoFile, RepoPack } from "../../repo/types.ts";
import { citationChipText } from "../../search/cite.ts";
import type { FileCitation } from "../../repo/types.ts";
import { shouldSkipDirectory, pathSkipReason } from "../../repo/folder.ts";
import { buildChunks, retrieve } from "../../search/retrieve.ts";
import { verifyClaim, textEvidence, hashText } from "../../search/evidence.ts";
import { createEvidenceSpan } from "../../search/evidence-span.ts";

test("ACTIVITY_LOG_PREFIX uses reserved synthetic path", () => {
  assert.equal(ACTIVITY_LOG_PREFIX, "__meethint_notes__");
});

test("activityLogPath formats date correctly with reserved prefix", () => {
  const date = new Date("2024-03-15T10:30:00Z");
  assert.equal(activityLogPath(date), "__meethint_notes__/2024-03-15.md");
});

test("isActivityLogPath identifies reserved paths only", () => {
  // Reserved prefix paths are activity log
  assert.equal(isActivityLogPath("__meethint_notes__/2024-03-15.md"), true);
  assert.equal(isActivityLogPath("__meethint_notes__/2024-01-01.md"), true);
  // Regular code paths are NOT activity log
  assert.equal(isActivityLogPath("src/index.ts"), false);
  assert.equal(isActivityLogPath("__meethint_notes__/"), false);
  assert.equal(isActivityLogPath("__meethint_notes__.md"), false);
});

test("real repo folder named activity-log is NOT treated as activity log", () => {
  // A real repo folder named "activity-log" should NOT be dropped or audit-ignored
  assert.equal(isActivityLogPath("activity-log/2024-03-15.md"), false);
  assert.equal(isActivityLogPath("activity-log/notes.md"), false);
  assert.equal(isActivityLogPath("src/activity-log/index.ts"), false);
});

test("entriesToPackFiles creates one file per entry for stable citations", () => {
  const now = Date.now();
  const yesterday = now - 24 * 60 * 60 * 1000;

  const entries = [
    { ...newActivityLogEntry("Entry 1"), createdAt: now },
    { ...newActivityLogEntry("Entry 2"), createdAt: now - 1000 },
    { ...newActivityLogEntry("Yesterday entry"), createdAt: yesterday },
  ];

  const files = entriesToPackFiles(entries);

  assert.equal(files.length, 3, "one file per entry for stable line numbers");
  assert.ok(files.every((f) => f.language === "markdown"));
  assert.ok(files.every((f) => isActivityLogPath(f.path)));
  for (const entry of entries) {
    assert.ok(files.some((f) => f.path.includes(entry.id)), `file for entry ${entry.id} should exist`);
  }
});

test("entriesToPackFiles returns empty array for no entries", () => {
  const files = entriesToPackFiles([]);
  assert.equal(files.length, 0);
});

test("entriesToPackFiles includes entry content in file", () => {
  const entry = newActivityLogEntry("Fixed a tricky bug in the auth flow");
  const files = entriesToPackFiles([entry]);

  assert.equal(files.length, 1);
  assert.ok(files[0].content.includes("Fixed a tricky bug in the auth flow"));
  assert.ok(files[0].path.includes(entry.id), "file path should include entry ID");
});

test("mergeActivityLogIntoFiles replaces old activity log files", () => {
  const existing: RepoFile[] = [
    { path: "src/index.ts", language: "typescript", content: "// code" },
    { path: "__meethint_notes__/2024-03-14.md", language: "markdown", content: "# Old" },
    { path: "README.md", language: "markdown", content: "# Project" },
  ];

  const newLogFiles: RepoFile[] = [
    { path: "__meethint_notes__/2024-03-15.md", language: "markdown", content: "# New" },
  ];

  const merged = mergeActivityLogIntoFiles(existing, newLogFiles);

  assert.equal(merged.length, 3);
  assert.ok(merged.some((f) => f.path === "src/index.ts"));
  assert.ok(merged.some((f) => f.path === "README.md"));
  assert.ok(merged.some((f) => f.path === "__meethint_notes__/2024-03-15.md"));
  assert.ok(!merged.some((f) => f.path === "__meethint_notes__/2024-03-14.md"));
});

test("mergeActivityLogIntoFiles preserves non-activity-log files including real activity-log folders", () => {
  const existing: RepoFile[] = [
    { path: "src/app.ts", language: "typescript", content: "app code" },
    { path: "docs/guide.md", language: "markdown", content: "guide" },
    // A real repo folder named activity-log should be preserved
    { path: "activity-log/team-notes.md", language: "markdown", content: "real team notes" },
  ];

  const newLogFiles: RepoFile[] = [
    { path: "__meethint_notes__/2024-03-15.md", language: "markdown", content: "log" },
  ];

  const merged = mergeActivityLogIntoFiles(existing, newLogFiles);

  assert.equal(merged.length, 4);
  assert.ok(merged.some((f) => f.path === "src/app.ts"));
  assert.ok(merged.some((f) => f.path === "docs/guide.md"));
  assert.ok(merged.some((f) => f.path === "activity-log/team-notes.md"), 
    "real repo activity-log folder must be preserved");
  assert.ok(merged.some((f) => f.path === "__meethint_notes__/2024-03-15.md"));
});

test("empty entries clears all activity-log files from pack", () => {
  const existing: RepoFile[] = [
    { path: "src/index.ts", language: "typescript", content: "// code" },
    { path: "__meethint_notes__/2024-03-14.md", language: "markdown", content: "# Day 1" },
    { path: "__meethint_notes__/2024-03-15.md", language: "markdown", content: "# Day 2" },
    { path: "README.md", language: "markdown", content: "# Project" },
  ];

  // Empty array removes all activity-log files
  const merged = mergeActivityLogIntoFiles(existing, []);

  assert.equal(merged.length, 2, "should only have non-activity-log files");
  assert.ok(merged.some((f) => f.path === "src/index.ts"));
  assert.ok(merged.some((f) => f.path === "README.md"));
  assert.ok(!merged.some((f) => isActivityLogPath(f.path)), "no activity-log files remain");
});

test("deleting last entry removes activity-log files from pack", () => {
  const existing: RepoFile[] = [
    { path: "src/index.ts", language: "typescript", content: "// code" },
    { path: "__meethint_notes__/2024-03-15.md", language: "markdown", content: "# Log" },
  ];

  // After deleting the last entry, entriesToPackFiles returns []
  const afterDelete = entriesToPackFiles([]);
  const merged = mergeActivityLogIntoFiles(existing, afterDelete);

  assert.equal(merged.length, 1);
  assert.equal(merged[0].path, "src/index.ts");
  assert.ok(!merged.some((f) => isActivityLogPath(f.path)));
});

test("same-day addition creates separate files (stable citations)", () => {
  const now = Date.now();
  const entry1 = { ...newActivityLogEntry("First note"), createdAt: now - 1000 };
  
  const files1 = entriesToPackFiles([entry1]);
  assert.equal(files1.length, 1);
  assert.ok(files1[0].content.includes("First note"));
  
  // Add second entry on same day — gets its own file
  const entry2 = { ...newActivityLogEntry("Second note"), createdAt: now };
  const files2 = entriesToPackFiles([entry1, entry2]);
  
  // Each entry has its own file for stable line numbers
  assert.equal(files2.length, 2, "each entry gets its own file");
  assert.ok(files2.some((f) => f.path.includes(entry1.id)), "first entry file exists");
  assert.ok(files2.some((f) => f.path.includes(entry2.id)), "second entry file exists");
  
  // First entry's file is unchanged
  const file1After = files2.find((f) => f.path.includes(entry1.id));
  assert.equal(file1After?.content, files1[0].content, "first entry content unchanged");
});

test("edit updates content for same path", () => {
  const now = Date.now();
  const entry = { ...newActivityLogEntry("Original note"), createdAt: now };
  
  const files1 = entriesToPackFiles([entry]);
  assert.ok(files1[0].content.includes("Original note"));
  
  // Edit the entry content
  const edited = { ...entry, content: "Edited note", updatedAt: Date.now() };
  const files2 = entriesToPackFiles([edited]);
  
  assert.equal(files2[0].path, files1[0].path, "same path");
  assert.ok(files2[0].content.includes("Edited note"));
  assert.ok(!files2[0].content.includes("Original note"));
  assert.notEqual(files2[0].content, files1[0].content, "content must change after edit");
});

test("space-switch produces different files (different entry IDs)", () => {
  const now = Date.now();
  
  // Space A entry
  const spaceAEntry = { ...newActivityLogEntry("Space A secret data", "space-a"), createdAt: now };
  const spaceAFiles = entriesToPackFiles([spaceAEntry]);
  
  // Space B entry (different entry, different ID even if same timestamp)
  const spaceBEntry = { ...newActivityLogEntry("Space B confidential data", "space-b"), createdAt: now };
  const spaceBFiles = entriesToPackFiles([spaceBEntry]);
  
  // Different entries = different paths (different IDs)
  assert.notEqual(spaceAFiles[0].path, spaceBFiles[0].path, "different entries = different paths");
  
  assert.ok(spaceAFiles[0].content.includes("Space A"));
  assert.ok(!spaceAFiles[0].content.includes("Space B"));
  assert.ok(spaceBFiles[0].content.includes("Space B"));
  assert.ok(!spaceBFiles[0].content.includes("Space A"));
});

test("activity log citations show 'Your note' label", () => {
  const activityLogCitation: FileCitation = {
    kind: "file",
    path: "__meethint_notes__/2024-03-15.md",
    line: 5,
    label: "__meethint_notes__/2024-03-15.md:5",
  };
  
  const regularCitation: FileCitation = {
    kind: "file",
    path: "src/index.ts",
    line: 10,
    label: "src/index.ts:10",
  };
  
  // Real repo folder named activity-log should NOT get the label
  const realActivityLogCitation: FileCitation = {
    kind: "file",
    path: "activity-log/team-notes.md",
    line: 3,
    label: "activity-log/team-notes.md:3",
  };
  
  const activityChip = citationChipText(activityLogCitation);
  const regularChip = citationChipText(regularCitation);
  const realActivityLogChip = citationChipText(realActivityLogCitation);
  
  assert.ok(activityChip.includes(ACTIVITY_LOG_LABEL), 
    `activity log citation should show "${ACTIVITY_LOG_LABEL}" label`);
  assert.ok(!regularChip.includes(ACTIVITY_LOG_LABEL),
    "regular citation should not show activity log label");
  assert.ok(!realActivityLogChip.includes(ACTIVITY_LOG_LABEL),
    "real repo folder named activity-log should not show activity log label");
});

test("ACTIVITY_LOG_LABEL is 'Your note'", () => {
  assert.equal(ACTIVITY_LOG_LABEL, "Your note");
});

test("Search citation into __meethint_notes__/ matches in-memory note text word-for-word", () => {
  const content = "This is my exact note content verbatim.";
  const entry = newActivityLogEntry(content);
  const files = entriesToPackFiles([entry]);

  assert.equal(files.length, 1);
  assert.ok(isActivityLogPath(files[0].path));

  const lines = files[0].content.split("\n").filter((line) => line.trim());
  const contentLineIndex = lines.findIndex((line) => line === content);
  assert.ok(contentLineIndex >= 0, "note content must appear word-for-word in pack file");
});

test("pack file content is deterministic for same entry", () => {
  const now = new Date(2024, 2, 15, 20, 30).getTime();
  const entry = { ...newActivityLogEntry("Test note"), createdAt: now };
  const files = entriesToPackFiles([entry]);

  const content1 = files[0].content;

  const files2 = entriesToPackFiles([entry]);
  const content2 = files2[0].content;

  assert.equal(content1, content2, "content must be byte-identical across calls");
  assert.ok(content1.includes("2024-03-15 20:30"), "timestamp must include local time");
  assert.ok(content1.includes("(UTC"), "timestamp must include UTC offset");
});

test("pack path uses entry ID (stable citations)", () => {
  const evening = new Date(2024, 2, 15, 20, 0).getTime();
  const entry = { ...newActivityLogEntry("Evening note"), createdAt: evening };
  const files = entriesToPackFiles([entry]);

  assert.ok(files[0].path.startsWith("__meethint_notes__/"));
  assert.ok(files[0].path.includes(entry.id), "pack path must include entry ID");
  assert.ok(files[0].path.endsWith(".md"));
});

test("activityLogPath still works for disk sync (day-based)", () => {
  const date = new Date(2024, 2, 15, 20, 0);
  const packPath = activityLogPath(date);
  const diskFileName = activityLogFileName(date);

  assert.ok(packPath.endsWith(diskFileName), "activityLogPath for disk sync");
  assert.equal(packPath, `${ACTIVITY_LOG_PREFIX}/${diskFileName}`);
});

test("dayLogContent formats entries by date for disk sync", () => {
  const evening = new Date(2024, 2, 15, 20, 0);
  const entry = { ...newActivityLogEntry("Evening note"), createdAt: evening.getTime() };
  
  const diskContent = dayLogContent([entry], evening);

  assert.ok(diskContent.includes("# Activity Log — 2024-03-15"), "disk file has date header");
  assert.ok(diskContent.includes("Evening note"), "disk file has entry content");
});

test("filterOutActivityLogChunks removes only activity log chunks", () => {
  const chunks = [
    { path: "src/index.ts", content: "code" },
    { path: "__meethint_notes__/2024-03-15.md", content: "note" },
    { path: "README.md", content: "readme" },
    { path: "__meethint_notes__/2024-03-14.md", content: "older note" },
  ];

  const filtered = filterOutActivityLogChunks(chunks);

  assert.equal(filtered.length, 2);
  assert.ok(filtered.every((c) => !isActivityLogPath(c.path)));
  assert.ok(filtered.some((c) => c.path === "src/index.ts"));
  assert.ok(filtered.some((c) => c.path === "README.md"));
});

test("filterOutActivityLogChunks preserves empty array", () => {
  const filtered = filterOutActivityLogChunks([]);
  assert.deepEqual(filtered, []);
});

test("filterOutActivityLogChunks keeps real activity-log folder paths", () => {
  const chunks = [
    { path: "activity-log/team-notes.md", content: "real team notes" },
    { path: "__meethint_notes__/2024-03-15.md", content: "my notes" },
  ];

  const filtered = filterOutActivityLogChunks(chunks);

  assert.equal(filtered.length, 1);
  assert.equal(filtered[0].path, "activity-log/team-notes.md");
});

test("__meethint_notes__ is skipped by folder loader", () => {
  assert.ok(shouldSkipDirectory("__meethint_notes__"), "root __meethint_notes__ should be skipped");
  assert.ok(shouldSkipDirectory("src/__meethint_notes__"), "nested __meethint_notes__ should be skipped");
  assert.ok(!shouldSkipDirectory("activity-log"), "activity-log folder should NOT be skipped");
  assert.ok(!shouldSkipDirectory("src/notes"), "other folders should NOT be skipped");
});

test("real query through retrieve+verify cites note content verbatim", () => {
  const noteContent = "The backend deploys to us-east-1 every Tuesday at 3pm";
  const entry = newActivityLogEntry(noteContent);
  const files = entriesToPackFiles([entry]);
  
  const pack: RepoPack = {
    id: "test-notes",
    name: "Test",
    description: "Test",
    files,
    commits: [],
  };
  
  const chunks = buildChunks(pack);
  assert.ok(chunks.length > 0, "chunks should be built from notes");
  
  const hits = retrieve("When does the backend deploy?", chunks);
  assert.ok(hits.length > 0, "retrieve should find the note");
  
  const hit = hits[0];
  assert.ok(hit && "text" in hit, "hit should have text");
  assert.ok(hit.path.startsWith(ACTIVITY_LOG_PREFIX), "hit should be from activity log");
  
  const evidence = createEvidenceSpan({
    path: hit.path,
    content: files[0].content,
    start: files[0].content.indexOf(noteContent),
    end: files[0].content.indexOf(noteContent) + noteContent.length,
    contentHash: hashText(files[0].content),
    normalizedText: noteContent,
  });
  
  assert.ok(evidence, "evidence span should be created");
  const check = verifyClaim("The backend deploys to us-east-1 every Tuesday at 3pm", [evidence]);
  assert.ok(check.ok, "exact note content must pass verifyClaim");
  assert.ok(check.checked > 0, "claim must be checked against evidence");
});

test("toggle OFF (filterOutActivityLogChunks) yields silence for notes-only pack", () => {
  const noteContent = "Authentication uses OAuth 2.0 with PKCE flow";
  const entry = newActivityLogEntry(noteContent);
  const files = entriesToPackFiles([entry]);
  
  const pack: RepoPack = {
    id: "test-notes-only",
    name: "Test",
    description: "Test",
    files,
    commits: [],
  };
  
  const allChunks = buildChunks(pack);
  assert.ok(allChunks.length > 0, "chunks should exist before filtering");
  
  const filteredChunks = filterOutActivityLogChunks(allChunks);
  assert.equal(filteredChunks.length, 0, "all chunks should be filtered when toggle OFF");
  
  const hits = retrieve("What authentication flow do we use?", filteredChunks);
  assert.equal(hits.length, 0, "no hits when chunks are filtered (toggle OFF)");
});

test("disk-synced notes in pack are excluded from Claim Audit and respect toggle OFF", () => {
  const noteContent = "Project deadline is March 15th";
  const realCodeContent = "export const deadline = '2024-03-15'";
  
  const pack: RepoPack = {
    id: "mixed-with-disk-synced-notes",
    name: "Test",
    description: "Test",
    files: [
      {
        path: `${ACTIVITY_LOG_PREFIX}/2024-03-15.md`,
        language: "markdown" as const,
        content: `# Activity Log — 2024-03-15\n\n## 2024-03-15 10:30 (UTC+00:00)\n\n${noteContent}\n`,
      },
      {
        path: "src/config.ts",
        language: "ts" as const,
        content: realCodeContent,
      },
    ],
    commits: [],
  };
  
  const allChunks = buildChunks(pack);
  
  const noteChunks = allChunks.filter((c) => isActivityLogPath(c.path));
  const codeChunks = allChunks.filter((c) => !isActivityLogPath(c.path));
  assert.ok(noteChunks.length > 0, "note chunks should exist");
  assert.ok(codeChunks.length > 0, "code chunks should exist");
  
  const eligibleChunks = filterOutActivityLogChunks(allChunks);
  assert.equal(eligibleChunks.length, codeChunks.length, "only code chunks after filtering");
  assert.ok(eligibleChunks.every((c) => !isActivityLogPath(c.path)), "no note paths in eligible chunks");
  
  const noteHits = retrieve("What is the project deadline?", eligibleChunks);
  const matchesNote = noteHits.some((h) => "path" in h && isActivityLogPath(h.path));
  assert.ok(!matchesNote, "disk-synced notes must not appear in filtered retrieval");
});

test("editing one entry does not change another entry's file (citation stability)", () => {
  const now = Date.now();
  const entry1 = { ...newActivityLogEntry("First note with important info"), createdAt: now - 2000 };
  const entry2 = { ...newActivityLogEntry("Second note"), createdAt: now - 1000 };
  
  const filesBefore = entriesToPackFiles([entry1, entry2]);
  const file1Before = filesBefore.find((f) => f.path.includes(entry1.id));
  const file2Before = filesBefore.find((f) => f.path.includes(entry2.id));
  
  assert.ok(file1Before);
  assert.ok(file2Before);
  
  // Edit entry1 to add more content
  const edited1 = { ...entry1, content: "First note with LOTS MORE important info and details" };
  const filesAfter = entriesToPackFiles([edited1, entry2]);
  const file1After = filesAfter.find((f) => f.path.includes(entry1.id));
  const file2After = filesAfter.find((f) => f.path.includes(entry2.id));
  
  // Entry1's file changed
  assert.notEqual(file1After?.content, file1Before.content, "edited entry file should change");
  
  // Entry2's file is UNCHANGED (critical for citation stability)
  assert.equal(file2After?.path, file2Before.path, "unedited entry path unchanged");
  assert.equal(file2After?.content, file2Before.content, "unedited entry content unchanged");
});

test("citation to earlier entry never silently points at different text", () => {
  const now = Date.now();
  const entry1 = { ...newActivityLogEntry("API key stored in vault"), createdAt: now - 2000 };
  const entry2 = { ...newActivityLogEntry("Meeting at 3pm"), createdAt: now - 1000 };
  
  const files = entriesToPackFiles([entry1, entry2]);
  const pack: RepoPack = {
    id: "test-citation-stability",
    name: "Test",
    description: "Test",
    files,
    commits: [],
  };
  
  const chunks = buildChunks(pack);
  const entry1Chunk = chunks.find((c) => c.path.includes(entry1.id));
  assert.ok(entry1Chunk, "entry1 should have a chunk");
  
  const originalLine = entry1Chunk.startLine;
  const originalText = entry1Chunk.text;
  
  // Simulate editing entry1
  const edited1 = { ...entry1, content: "Secret API key is now in a different vault system\nWith extra lines\nAnd more" };
  const filesAfter = entriesToPackFiles([edited1, entry2]);
  const packAfter: RepoPack = { ...pack, files: filesAfter };
  
  const chunksAfter = buildChunks(packAfter);
  
  // Entry2's chunk should be UNCHANGED (line numbers, text, everything)
  const entry2ChunkBefore = chunks.find((c) => c.path.includes(entry2.id));
  const entry2ChunkAfter = chunksAfter.find((c) => c.path.includes(entry2.id));
  
  assert.ok(entry2ChunkBefore);
  assert.ok(entry2ChunkAfter);
  assert.equal(entry2ChunkAfter.startLine, entry2ChunkBefore.startLine, "line number stable");
  assert.equal(entry2ChunkAfter.text, entry2ChunkBefore.text, "text unchanged");
});

test("extractEntriesFromPackFiles parses activity log files", () => {
  const now = Date.now();
  const entry = newActivityLogEntry("Test note content");
  entry.createdAt = now;
  const files = entriesToPackFiles([entry]);

  const extracted = extractEntriesFromPackFiles(files);

  assert.equal(extracted.length, 1);
  assert.equal(extracted[0].content, "Test note content");
  assert.ok(Math.abs(extracted[0].createdAt - now) < 60000, "timestamp within 1 minute");
});

test("extractEntriesFromPackFiles ignores non-activity-log files", () => {
  const files = [
    { path: "src/index.ts", content: "// code" },
    { path: "README.md", content: "# Project" },
  ];

  const extracted = extractEntriesFromPackFiles(files);
  assert.equal(extracted.length, 0);
});

test("extractEntriesFromPackFiles handles multiple entries per day", () => {
  const now = Date.now();
  const entries = [
    { ...newActivityLogEntry("First note"), createdAt: now - 3600000 },
    { ...newActivityLogEntry("Second note"), createdAt: now },
  ];
  const files = entriesToPackFiles(entries);

  const extracted = extractEntriesFromPackFiles(files);

  assert.equal(extracted.length, 2);
  const contents = extracted.map((e) => e.content).sort();
  assert.deepEqual(contents, ["First note", "Second note"]);
});

test("extractEntriesFromPackFiles returns empty for empty files", () => {
  const extracted = extractEntriesFromPackFiles([]);
  assert.deepEqual(extracted, []);
});

test("extractEntriesFromPackFiles sorts by most recent first", () => {
  const now = Date.now();
  const entries = [
    { ...newActivityLogEntry("Old"), createdAt: now - 3600000 },
    { ...newActivityLogEntry("New"), createdAt: now },
  ];
  const files = entriesToPackFiles(entries);

  const extracted = extractEntriesFromPackFiles(files);

  assert.equal(extracted[0].content, "New");
  assert.equal(extracted[1].content, "Old");
});
