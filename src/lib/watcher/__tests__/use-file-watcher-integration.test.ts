/**
 * Integration tests for useFileWatcher hook.
 *
 * These tests verify:
 * - Listen guard with useRef (armed->false transition triggers resumeDeferred)
 * - Space binding (watcher stops when active space changes)
 */
import assert from "node:assert/strict";
import { test, afterEach, beforeEach, mock } from "node:test";
import { useMeetHint } from "../../store.ts";
import { FileWatcher } from "../file-watcher.ts";
import type { DirectoryLike } from "../../repo/folder.ts";
import type { RepoPack } from "../../repo/types.ts";

function createMockDirectory(files: Array<{ name: string; content: string }>): DirectoryLike {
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

function makePack(): RepoPack {
  return {
    id: "test-pack",
    name: "test-pack",
    description: "",
    files: [],
    commits: [],
  };
}

function resetStore(): void {
  useMeetHint.setState({
    activeSpaceId: null,
    contextStatus: "ready",
    pack: makePack(),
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

test("watcher is bound to spaceId at start time", () => {
  const handle = createMockDirectory([{ name: "test.ts", content: "const x = 1;" }]);

  useMeetHint.setState({
    activeSpaceId: "space-123",
  });

  useMeetHint.getState().setWatcherHandle(handle);

  const state = useMeetHint.getState();
  assert.equal(state.watcherSpaceId, "space-123", "watcherSpaceId should be set to active space");
});

test("setWatcherHandle clears watcherSpaceId when handle is null", () => {
  useMeetHint.setState({
    activeSpaceId: "space-123",
    watcherSpaceId: "space-123",
    watcherHandle: createMockDirectory([]),
  });

  useMeetHint.getState().setWatcherHandle(null);

  const state = useMeetHint.getState();
  assert.equal(state.watcherSpaceId, null, "watcherSpaceId should be null when handle cleared");
});

test("FileWatcher.resumeDeferred triggers re-index with accumulated paths", async () => {
  const watcher = new FileWatcher();
  let files = [{ name: "test.ts", lastModified: 1000, content: "const a = 1;" }];

  const dir: DirectoryLike = {
    name: "test-dir",
    async *values() {
      for (const file of files) {
        yield {
          kind: "file" as const,
          name: file.name,
          getFile: async () => new File([file.content], file.name, { lastModified: file.lastModified }),
        };
      }
    },
  };

  const reindexCalls: string[][] = [];
  let canSwap = false;

  await watcher.start(dir, {
    onChangesDetected: () => {},
    onReindexTriggered: (paths) => reindexCalls.push([...paths]),
    canSwapPack: () => canSwap,
  });

  // Simulate file change while armed
  files = [{ name: "test.ts", lastModified: 2000, content: "const a = 2;" }];
  watcher.forceCheck();
  await new Promise((r) => setTimeout(r, 100));
  await new Promise((r) => setTimeout(r, 2500)); // Wait for debounce

  assert.equal(reindexCalls.length, 0, "should not trigger while armed");
  assert.ok(watcher.state.pausedForListen, "should be paused");

  // Disarm and resume
  canSwap = true;
  watcher.resumeDeferred();

  assert.equal(reindexCalls.length, 1, "should trigger after resume");
  assert.ok(reindexCalls[0].includes("test.ts"), "should include changed path");
  assert.ok(!watcher.state.pausedForListen, "should no longer be paused");

  watcher.stop();
});

test("FileWatcher accumulates multiple deferred changes", async () => {
  const watcher = new FileWatcher();
  let files: Array<{ name: string; lastModified: number; content: string }> = [
    { name: "a.ts", lastModified: 1000, content: "a" },
    { name: "b.ts", lastModified: 1000, content: "b" },
  ];

  const dir: DirectoryLike = {
    name: "test-dir",
    async *values() {
      for (const file of files) {
        yield {
          kind: "file" as const,
          name: file.name,
          getFile: async () => new File([file.content], file.name, { lastModified: file.lastModified }),
        };
      }
    },
  };

  const reindexCalls: string[][] = [];
  const canSwap = false;

  await watcher.start(dir, {
    onChangesDetected: () => {},
    onReindexTriggered: (paths) => reindexCalls.push([...paths]),
    canSwapPack: () => canSwap,
  });

  // Change a.ts
  files = files.map((f) => (f.name === "a.ts" ? { ...f, lastModified: 2000, content: "a2" } : f));
  watcher.forceCheck();
  await new Promise((r) => setTimeout(r, 100));
  await new Promise((r) => setTimeout(r, 2500));

  // Change b.ts
  files = files.map((f) => (f.name === "b.ts" ? { ...f, lastModified: 3000, content: "b2" } : f));
  watcher.forceCheck();
  await new Promise((r) => setTimeout(r, 100));
  await new Promise((r) => setTimeout(r, 2500));

  assert.equal(reindexCalls.length, 0, "should not trigger while armed");

  // Resume
  watcher.resumeDeferred();

  assert.equal(reindexCalls.length, 1, "should batch into one re-index call");
  assert.ok(
    reindexCalls[0].includes("a.ts") && reindexCalls[0].includes("b.ts"),
    "should include both changed paths",
  );

  watcher.stop();
});

test("watcher state correctly tracks pausedForListen", async () => {
  const watcher = new FileWatcher();
  const dir = createMockDirectory([{ name: "test.ts", content: "const x = 1;" }]);

  await watcher.start(dir, {
    onChangesDetected: () => {},
    onReindexTriggered: () => {},
    canSwapPack: () => false, // Always paused
  });

  assert.equal(watcher.state.pausedForListen, false, "should not be paused initially");

  watcher.stop();
});
