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
