import assert from "node:assert/strict";
import { afterEach, beforeEach, test, mock } from "node:test";
import { useMeetHint } from "../../store.ts";
import type { DirectoryLike } from "../../repo/folder.ts";
import type { RepoPack, RepoFile, IndexedChunk } from "../../repo/types.ts";

function createMockDirectory(
  files: Array<{ name: string; content: string; size?: number }>,
): DirectoryLike {
  return {
    name: "test-dir",
    async *values() {
      for (const file of files) {
        yield {
          kind: "file" as const,
          name: file.name,
          getFile: async () =>
            new File([file.content], file.name, { lastModified: Date.now() }),
        };
      }
    },
  };
}

function createMockDirectoryWithDeletes(
  files: Array<{ name: string; content: string; deleted?: boolean }>,
): DirectoryLike {
  return {
    name: "test-dir",
    async *values() {
      for (const file of files) {
        if (file.deleted) {
          yield {
            kind: "file" as const,
            name: file.name,
            getFile: async () => {
              const error = new Error("File not found") as Error & { name: string };
              error.name = "NotFoundError";
              throw error;
            },
          };
        } else {
          yield {
            kind: "file" as const,
            name: file.name,
            getFile: async () =>
              new File([file.content], file.name, { lastModified: Date.now() }),
          };
        }
      }
    },
  };
}

function makeRepoFile(path: string, content: string, language = "ts"): RepoFile {
  return { path, content, language };
}

function makePack(files: RepoFile[]): RepoPack {
  return {
    id: "test-pack",
    name: "test-pack",
    description: "Test pack",
    files,
    commits: [],
  };
}

function makeChunk(path: string, text: string): IndexedChunk {
  return {
    id: `chunk-${path}`,
    kind: "code",
    path,
    text,
    startLine: 1,
    endLine: 1,
    startOffset: 0,
    language: "ts",
  };
}

function resetStore(): void {
  useMeetHint.setState({
    activeSpaceId: null,
    contextStatus: "ready",
    pack: makePack([]),
    chunks: [],
    vocab: new Set(),
    armed: false,
    watcherHandle: null,
    watcherEnabled: false,
    watcherSpaceId: null,
  });
}

beforeEach(() => {
  resetStore();
});

afterEach(() => {
  resetStore();
  mock.reset();
});

test("refreshChangedFiles detects and removes deleted files", async () => {
  useMeetHint.setState({
    activeSpaceId: "test-space",
    contextStatus: "ready",
    pack: makePack([
      makeRepoFile("a.ts", "const a = 1;"),
      makeRepoFile("b.ts", "const b = 2;"),
    ]),
    chunks: [
      makeChunk("a.ts", "const a = 1;"),
      makeChunk("b.ts", "const b = 2;"),
    ],
    watcherSpaceId: "test-space",
  });

  const handle = createMockDirectoryWithDeletes([
    { name: "a.ts", content: "const a = 1;" },
    { name: "b.ts", content: "", deleted: true },
  ]);

  const { refreshChangedFiles } = useMeetHint.getState();
  await refreshChangedFiles(handle, ["b.ts"]);

  const state = useMeetHint.getState();

  // b.ts should be removed from pack
  assert.equal(state.pack.files.length, 1, "should have 1 file in pack");
  assert.equal(state.pack.files[0].path, "a.ts", "remaining file should be a.ts");

  // Chunks for b.ts should be removed
  const bChunks = state.chunks.filter((c) => c.path === "b.ts");
  assert.equal(bChunks.length, 0, "should have no chunks for deleted file");
});

test("refreshChangedFiles skips .env and secret files", async () => {
  useMeetHint.setState({
    activeSpaceId: "test-space",
    contextStatus: "ready",
    pack: makePack([makeRepoFile("app.ts", "const app = 1;")]),
    chunks: [],
    watcherSpaceId: "test-space",
  });

  const handle = createMockDirectory([
    { name: "app.ts", content: "const app = 1;" },
    { name: ".env", content: "SECRET=foo" },
    { name: ".env.local", content: "LOCAL_SECRET=bar" },
    { name: "new.ts", content: "const newFile = 1;" },
  ]);

  const { refreshChangedFiles } = useMeetHint.getState();
  await refreshChangedFiles(handle, [".env", ".env.local", "new.ts"]);

  const state = useMeetHint.getState();

  // .env files should NOT be added
  const envFiles = state.pack.files.filter(
    (f) => f.path.includes(".env"),
  );
  assert.equal(envFiles.length, 0, ".env files should be skipped");

  // new.ts should be added
  const newFile = state.pack.files.find((f) => f.path === "new.ts");
  assert.ok(newFile, "new.ts should be added");
});

test("refreshChangedFiles uses correct language detection", async () => {
  useMeetHint.setState({
    activeSpaceId: "test-space",
    contextStatus: "ready",
    pack: makePack([]),
    chunks: [],
    watcherSpaceId: "test-space",
  });

  const handle = createMockDirectory([
    { name: "app.tsx", content: "export default App;" },
    { name: "docs.md", content: "# Docs" },
    { name: "config.json", content: '{"key": "value"}' },
    { name: "script.py", content: "print('hello')" },
  ]);

  const { refreshChangedFiles } = useMeetHint.getState();
  await refreshChangedFiles(handle, ["app.tsx", "docs.md", "config.json", "script.py"]);

  const state = useMeetHint.getState();

  const app = state.pack.files.find((f) => f.path === "app.tsx");
  assert.equal(app?.language, "ts", "tsx should map to ts");

  const docs = state.pack.files.find((f) => f.path === "docs.md");
  assert.equal(docs?.language, "md", "md should map to md");

  const config = state.pack.files.find((f) => f.path === "config.json");
  assert.equal(config?.language, "json", "json should map to json");

  const script = state.pack.files.find((f) => f.path === "script.py");
  assert.equal(script?.language, "py", "py should map to py");
});

test("refreshChangedFiles ignores changes from different space", async () => {
  useMeetHint.setState({
    activeSpaceId: "space-1",
    contextStatus: "ready",
    pack: makePack([makeRepoFile("a.ts", "const a = 1;")]),
    chunks: [],
    watcherSpaceId: "space-1",
  });

  const handle = createMockDirectory([
    { name: "a.ts", content: "const a = 999;" },
  ]);

  const { refreshChangedFiles } = useMeetHint.getState();

  // Call with a different spaceId
  await refreshChangedFiles(handle, ["a.ts"], "space-2");

  const state = useMeetHint.getState();

  // Should NOT have updated because space differs
  assert.equal(
    state.pack.files[0].content,
    "const a = 1;",
    "content should not change when space differs",
  );
});

test("refreshChangedFiles rebuilds only changed chunks", async () => {
  useMeetHint.setState({
    activeSpaceId: "test-space",
    contextStatus: "ready",
    pack: makePack([
      makeRepoFile("a.ts", "const a = 1;"),
      makeRepoFile("b.ts", "const b = 2;"),
    ]),
    chunks: [
      makeChunk("a.ts", "const a = 1;"),
      makeChunk("b.ts", "const b = 2;"),
    ],
    watcherSpaceId: "test-space",
  });

  const handle = createMockDirectory([
    { name: "a.ts", content: "const a = 999;" },
    { name: "b.ts", content: "const b = 2;" },
  ]);

  const { refreshChangedFiles } = useMeetHint.getState();
  await refreshChangedFiles(handle, ["a.ts"]);

  const state = useMeetHint.getState();

  // a.ts chunk should be updated
  const aChunk = state.chunks.find((c) => c.path === "a.ts");
  assert.ok(aChunk, "should have chunk for a.ts");
  assert.ok(aChunk?.text.includes("999"), "a.ts chunk should have new content");

  // b.ts chunk should be preserved (unchanged)
  const bChunk = state.chunks.find((c) => c.path === "b.ts");
  assert.ok(bChunk, "should have chunk for b.ts");
  assert.equal(bChunk?.text, "const b = 2;", "b.ts chunk should be unchanged");
});

test("refreshChangedFiles skips empty files", async () => {
  useMeetHint.setState({
    activeSpaceId: "test-space",
    contextStatus: "ready",
    pack: makePack([]),
    chunks: [],
    watcherSpaceId: "test-space",
  });

  const handle = createMockDirectory([
    { name: "empty.ts", content: "" },
    { name: "whitespace.ts", content: "   \n\t  " },
    { name: "normal.ts", content: "const x = 1;" },
  ]);

  const { refreshChangedFiles } = useMeetHint.getState();
  await refreshChangedFiles(handle, ["empty.ts", "whitespace.ts", "normal.ts"]);

  const state = useMeetHint.getState();

  // Empty and whitespace-only files should be skipped
  const emptyFile = state.pack.files.find((f) => f.path === "empty.ts");
  const wsFile = state.pack.files.find((f) => f.path === "whitespace.ts");
  assert.ok(!emptyFile, "empty.ts should be skipped");
  assert.ok(!wsFile, "whitespace.ts should be skipped");

  // normal.ts should be added
  const normalFile = state.pack.files.find((f) => f.path === "normal.ts");
  assert.ok(normalFile, "normal.ts should be added");
});

test("refreshChangedFiles removes files that are now skipped (empty/oversized)", async () => {
  // File was in pack, but is now empty or oversized
  useMeetHint.setState({
    activeSpaceId: "test-space",
    contextStatus: "ready",
    pack: makePack([
      makeRepoFile("was-content.ts", "const x = 1;"),
      makeRepoFile("stays.ts", "const y = 2;"),
    ]),
    chunks: [
      makeChunk("was-content.ts", "const x = 1;"),
      makeChunk("stays.ts", "const y = 2;"),
    ],
    watcherSpaceId: "test-space",
  });

  // was-content.ts is now empty
  const handle = createMockDirectory([
    { name: "was-content.ts", content: "" },
    { name: "stays.ts", content: "const y = 2;" },
  ]);

  const { refreshChangedFiles } = useMeetHint.getState();
  await refreshChangedFiles(handle, ["was-content.ts"]);

  const state = useMeetHint.getState();

  // was-content.ts should be removed from pack (now empty)
  const removed = state.pack.files.find((f) => f.path === "was-content.ts");
  assert.ok(!removed, "empty file should be removed from pack");

  // Chunks for was-content.ts should be removed
  const removedChunks = state.chunks.filter((c) => c.path === "was-content.ts");
  assert.equal(removedChunks.length, 0, "should have no chunks for now-skipped file");

  // stays.ts should still be there
  const stays = state.pack.files.find((f) => f.path === "stays.ts");
  assert.ok(stays, "stays.ts should remain");
});

test("refreshChangedFiles returns abortedPaths when context not ready", async () => {
  useMeetHint.setState({
    activeSpaceId: "test-space",
    contextStatus: "booting", // Not ready
    pack: makePack([]),
    chunks: [],
    watcherSpaceId: "test-space",
  });

  const handle = createMockDirectory([
    { name: "a.ts", content: "const a = 1;" },
  ]);

  const { refreshChangedFiles } = useMeetHint.getState();
  const result = await refreshChangedFiles(handle, ["a.ts"]);

  // Should return aborted paths
  assert.ok(result.abortedPaths, "should return abortedPaths");
  assert.equal(result.abortedPaths?.length, 1, "should have 1 aborted path");
  assert.ok(result.abortedPaths?.includes("a.ts"), "should include a.ts");
});

test("refreshChangedFiles returns abortedPaths when armed at start", async () => {
  useMeetHint.setState({
    activeSpaceId: "test-space",
    contextStatus: "ready",
    pack: makePack([]),
    chunks: [],
    armed: true, // Listen is armed
    watcherSpaceId: "test-space",
  });

  const handle = createMockDirectory([
    { name: "a.ts", content: "const a = 1;" },
  ]);

  const { refreshChangedFiles } = useMeetHint.getState();
  const result = await refreshChangedFiles(handle, ["a.ts"]);

  // Should return aborted paths
  assert.ok(result.abortedPaths, "should return abortedPaths when armed");
  assert.equal(result.abortedPaths?.length, 1, "should have 1 aborted path");
});

test("refreshChangedFiles returns empty object on success", async () => {
  useMeetHint.setState({
    activeSpaceId: "test-space",
    contextStatus: "ready",
    pack: makePack([]),
    chunks: [],
    watcherSpaceId: "test-space",
  });

  const handle = createMockDirectory([
    { name: "a.ts", content: "const a = 1;" },
  ]);

  const { refreshChangedFiles } = useMeetHint.getState();
  const result = await refreshChangedFiles(handle, ["a.ts"]);

  // Should return empty object on success
  assert.ok(!result.abortedPaths, "should not have abortedPaths on success");
});

test("refreshChangedFiles handles CSV files correctly", async () => {
  useMeetHint.setState({
    activeSpaceId: "test-space",
    contextStatus: "ready",
    pack: makePack([]),
    chunks: [],
    watcherSpaceId: "test-space",
  });

  const csvContent = "name,value\nfoo,1\nbar,2";
  const handle = createMockDirectory([
    { name: "data.csv", content: csvContent },
  ]);

  const { refreshChangedFiles } = useMeetHint.getState();
  await refreshChangedFiles(handle, ["data.csv"]);

  const state = useMeetHint.getState();

  const csvFile = state.pack.files.find((f) => f.path === "data.csv");
  assert.ok(csvFile, "CSV file should be added");
  assert.equal(csvFile?.language, "csv", "language should be csv");
  // CSV parsing reformats the content
  assert.ok(csvFile?.content.includes("name"), "content should include header");
});

test("refreshChangedFiles handles ipynb (JSON notebook) files", async () => {
  useMeetHint.setState({
    activeSpaceId: "test-space",
    contextStatus: "ready",
    pack: makePack([]),
    chunks: [],
    watcherSpaceId: "test-space",
  });

  const ipynbContent = JSON.stringify({
    cells: [{ cell_type: "code", source: ["print('hello')"] }],
  });
  const handle = createMockDirectory([
    { name: "notebook.ipynb", content: ipynbContent },
  ]);

  const { refreshChangedFiles } = useMeetHint.getState();
  await refreshChangedFiles(handle, ["notebook.ipynb"]);

  const state = useMeetHint.getState();

  const ipynbFile = state.pack.files.find((f) => f.path === "notebook.ipynb");
  assert.ok(ipynbFile, "ipynb file should be added");
  assert.equal(ipynbFile?.language, "ipynb", "language should be ipynb");
  assert.ok(ipynbFile?.content.includes("print"), "content should include code");
});

test("refreshChangedFiles returns reason not-ready when context not ready", async () => {
  useMeetHint.setState({
    activeSpaceId: "test-space",
    contextStatus: "booting",
    pack: makePack([]),
    chunks: [],
    watcherSpaceId: "test-space",
  });

  const handle = createMockDirectory([{ name: "a.ts", content: "const a = 1;" }]);
  const { refreshChangedFiles } = useMeetHint.getState();
  const result = await refreshChangedFiles(handle, ["a.ts"]);

  assert.ok(result.abortedPaths, "should return abortedPaths");
  assert.equal(result.reason, "not-ready", "should return reason not-ready");
});

test("refreshChangedFiles applies changes to current state, not stale copy", async () => {
  // Start with file a.ts
  useMeetHint.setState({
    activeSpaceId: "test-space",
    contextStatus: "ready",
    pack: makePack([makeRepoFile("a.ts", "const a = 1;")]),
    chunks: [makeChunk("a.ts", "const a = 1;")],
    watcherSpaceId: "test-space",
  });

  // Create a handle that will read updated content
  const handle = createMockDirectory([
    { name: "a.ts", content: "const a = 999;" },
  ]);

  // Simulate: while refresh is in progress, another refresh adds b.ts
  const { refreshChangedFiles } = useMeetHint.getState();

  // Start the first refresh
  const refreshPromise = refreshChangedFiles(handle, ["a.ts"]);

  // Before it completes, add b.ts to the pack (simulating concurrent folder reload)
  useMeetHint.setState({
    pack: makePack([
      makeRepoFile("a.ts", "const a = 1;"),
      makeRepoFile("b.ts", "const b = 2;"),
    ]),
    chunks: [
      makeChunk("a.ts", "const a = 1;"),
      makeChunk("b.ts", "const b = 2;"),
    ],
  });

  await refreshPromise;

  const state = useMeetHint.getState();

  // b.ts should still be there (not clobbered by refresh using stale state)
  const bFile = state.pack.files.find((f) => f.path === "b.ts");
  assert.ok(bFile, "b.ts should not be clobbered by concurrent refresh");
  assert.equal(bFile?.content, "const b = 2;", "b.ts content should be preserved");

  // a.ts should be updated
  const aFile = state.pack.files.find((f) => f.path === "a.ts");
  assert.ok(aFile, "a.ts should exist");
  assert.ok(aFile?.content.includes("999"), "a.ts should be updated");
});

test("refreshChangedFiles serializes overlapping calls", async () => {
  useMeetHint.setState({
    activeSpaceId: "test-space",
    contextStatus: "ready",
    pack: makePack([
      makeRepoFile("a.ts", "const a = 1;"),
      makeRepoFile("b.ts", "const b = 1;"),
    ]),
    chunks: [],
    watcherSpaceId: "test-space",
  });

  // Create handles that return different content
  let aCallCount = 0;
  let bCallCount = 0;

  const handleA: DirectoryLike = {
    name: "test-dir",
    async *values() {
      aCallCount++;
      yield {
        kind: "file" as const,
        name: "a.ts",
        getFile: async () => new File(["const a = 2;"], "a.ts"),
      };
    },
  };

  const handleB: DirectoryLike = {
    name: "test-dir",
    async *values() {
      bCallCount++;
      yield {
        kind: "file" as const,
        name: "b.ts",
        getFile: async () => new File(["const b = 2;"], "b.ts"),
      };
    },
  };

  const { refreshChangedFiles } = useMeetHint.getState();

  // Start both refreshes concurrently
  const [resultA, resultB] = await Promise.all([
    refreshChangedFiles(handleA, ["a.ts"]),
    refreshChangedFiles(handleB, ["b.ts"]),
  ]);

  // Both should succeed (no aborted paths)
  assert.ok(!resultA.abortedPaths, "first refresh should succeed");
  assert.ok(!resultB.abortedPaths, "second refresh should succeed");

  const state = useMeetHint.getState();

  // Both files should be updated
  const aFile = state.pack.files.find((f) => f.path === "a.ts");
  const bFile = state.pack.files.find((f) => f.path === "b.ts");
  assert.ok(aFile?.content.includes("2"), "a.ts should be updated");
  assert.ok(bFile?.content.includes("2"), "b.ts should be updated");
});
