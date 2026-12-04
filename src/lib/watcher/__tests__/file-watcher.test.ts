import assert from "node:assert/strict";
import { afterEach, test, mock } from "node:test";
import { FileWatcher } from "../file-watcher.ts";
import type { DirectoryLike } from "../../repo/folder.ts";

function createMockDirectory(files: Array<{ name: string; lastModified: number; size: number; content: string }>): DirectoryLike {
  return {
    name: "test-dir",
    async *values() {
      for (const file of files) {
        yield {
          kind: "file" as const,
          name: file.name,
          getFile: async () =>
            new File([file.content], file.name, { lastModified: file.lastModified }),
        };
      }
    },
  };
}

afterEach(() => {
  mock.timers.reset();
});

test("watcher starts and scans directory", async () => {
  const watcher = new FileWatcher();
  const dir = createMockDirectory([
    { name: "test.ts", lastModified: 1000, size: 10, content: "const a = 1;" },
    { name: "app.tsx", lastModified: 2000, size: 20, content: "export default App;" },
  ]);

  const logs: string[] = [];
  await watcher.start(dir, {
    onChangesDetected: () => {},
    onReindexTriggered: () => {},
    onLog: (log) => logs.push(log.message ?? ""),
  });

  assert.ok(watcher.state.enabled);
  assert.ok(watcher.state.watching);
  assert.ok(logs.some((l) => l.includes("Started watching 2 files")));

  watcher.stop();
  assert.ok(!watcher.state.enabled);
  assert.ok(!watcher.state.watching);
});

test("watcher ignores node_modules and dist folders", async () => {
  const watcher = new FileWatcher();
  const dir: DirectoryLike = {
    name: "test-dir",
    async *values() {
      yield {
        kind: "directory" as const,
        name: "node_modules",
        async *values() {
          yield {
            kind: "file" as const,
            name: "index.js",
            getFile: async () => new File(["module"], "index.js", { lastModified: 1000 }),
          };
        },
      };
      yield {
        kind: "directory" as const,
        name: "dist",
        async *values() {
          yield {
            kind: "file" as const,
            name: "bundle.js",
            getFile: async () => new File(["bundle"], "bundle.js", { lastModified: 2000 }),
          };
        },
      };
      yield {
        kind: "file" as const,
        name: "src.ts",
        getFile: async () => new File(["source"], "src.ts", { lastModified: 3000 }),
      };
    },
  };

  const logs: string[] = [];
  await watcher.start(dir, {
    onChangesDetected: () => {},
    onReindexTriggered: () => {},
    onLog: (log) => logs.push(log.message ?? ""),
  });

  assert.ok(logs.some((l) => l.includes("1 files")));

  watcher.stop();
});

test("watcher ignores dot-folders", async () => {
  const watcher = new FileWatcher();
  const dir: DirectoryLike = {
    name: "test-dir",
    async *values() {
      yield {
        kind: "directory" as const,
        name: ".git",
        async *values() {
          yield {
            kind: "file" as const,
            name: "config",
            getFile: async () => new File(["config"], "config", { lastModified: 1000 }),
          };
        },
      };
      yield {
        kind: "file" as const,
        name: "app.ts",
        getFile: async () => new File(["app"], "app.ts", { lastModified: 2000 }),
      };
    },
  };

  const logs: string[] = [];
  await watcher.start(dir, {
    onChangesDetected: () => {},
    onReindexTriggered: () => {},
    onLog: (log) => logs.push(log.message ?? ""),
  });

  assert.ok(logs.some((l) => l.includes("1 files")));

  watcher.stop();
});

test("watcher only watches relevant file extensions", async () => {
  const watcher = new FileWatcher();
  const dir = createMockDirectory([
    { name: "app.ts", lastModified: 1000, size: 10, content: "ts" },
    { name: "app.tsx", lastModified: 1000, size: 10, content: "tsx" },
    { name: "app.js", lastModified: 1000, size: 10, content: "js" },
    { name: "app.py", lastModified: 1000, size: 10, content: "py" },
    { name: "docs.md", lastModified: 1000, size: 10, content: "md" },
    { name: "image.png", lastModified: 1000, size: 10, content: "png" },
    { name: "data.json", lastModified: 1000, size: 10, content: "json" },
  ]);

  const logs: string[] = [];
  await watcher.start(dir, {
    onChangesDetected: () => {},
    onReindexTriggered: () => {},
    onLog: (log) => logs.push(log.message ?? ""),
  });

  // Should watch ts, tsx, js, py, md, json (6 files), excluding png
  assert.ok(logs.some((l) => l.includes("6 files")));

  watcher.stop();
});

test("watcher state logs have limited history", async () => {
  const watcher = new FileWatcher();
  const dir = createMockDirectory([
    { name: "test.ts", lastModified: 1000, size: 10, content: "const a = 1;" },
  ]);

  await watcher.start(dir, {
    onChangesDetected: () => {},
    onReindexTriggered: () => {},
  });

  assert.ok(watcher.state.logs.length <= 100);

  watcher.stop();
});

test("watcher stop clears all state", async () => {
  const watcher = new FileWatcher();
  const dir = createMockDirectory([
    { name: "test.ts", lastModified: 1000, size: 10, content: "const a = 1;" },
  ]);

  await watcher.start(dir, {
    onChangesDetected: () => {},
    onReindexTriggered: () => {},
  });

  assert.ok(watcher.state.enabled);
  assert.ok(watcher.state.watching);

  watcher.stop();

  assert.ok(!watcher.state.enabled);
  assert.ok(!watcher.state.watching);
  assert.equal(watcher.state.changesDetected, 0);
});

test("watcher defers re-index when canSwapPack returns false", async () => {
  const watcher = new FileWatcher();
  let fileContent = "const a = 1;";
  let lastModified = 1000;
  
  const dir: DirectoryLike = {
    name: "test-dir",
    async *values() {
      yield {
        kind: "file" as const,
        name: "test.ts",
        getFile: async () => new File([fileContent], "test.ts", { lastModified }),
      };
    },
  };

  const reindexCalls: string[][] = [];
  const skippedLogs: string[] = [];
  let canSwap = true;

  await watcher.start(dir, {
    onChangesDetected: () => {},
    onReindexTriggered: (paths) => reindexCalls.push(paths),
    onLog: (log) => {
      if (log.action === "skipped") skippedLogs.push(log.message ?? "");
    },
    canSwapPack: () => canSwap,
  });

  // Block swapping (simulate Listen armed)
  canSwap = false;
  
  // Simulate file change
  fileContent = "const a = 2;";
  lastModified = 2000;
  
  // Force a check
  watcher.forceCheck();
  await new Promise((resolve) => setTimeout(resolve, 100));
  // Wait for the debounce (2000ms) to trigger
  await new Promise((resolve) => setTimeout(resolve, 2500));
  
  // Should not have re-indexed yet
  assert.equal(reindexCalls.length, 0, "should not re-index while canSwapPack returns false");
  assert.ok(watcher.state.pausedForListen, "should be paused for Listen");
  assert.ok(skippedLogs.some((l) => l.includes("Deferring")), "should log deferral");

  // Now allow swapping and resume
  canSwap = true;
  watcher.resumeDeferred();
  
  // Should have re-indexed now
  assert.equal(reindexCalls.length, 1, "should re-index after resumeDeferred");
  assert.ok(reindexCalls[0].includes("test.ts"), "should include the changed file");
  assert.ok(!watcher.state.pausedForListen, "should no longer be paused");

  watcher.stop();
});

test("watcher getHandle returns the directory handle", async () => {
  const watcher = new FileWatcher();
  const dir = createMockDirectory([
    { name: "test.ts", lastModified: 1000, size: 10, content: "const a = 1;" },
  ]);

  assert.equal(watcher.getHandle(), null, "handle should be null before start");

  await watcher.start(dir, {
    onChangesDetected: () => {},
    onReindexTriggered: () => {},
  });

  assert.ok(watcher.getHandle() !== null, "handle should be set after start");
  assert.equal(watcher.getHandle()?.name, "test-dir", "handle name should match");

  watcher.stop();
  assert.equal(watcher.getHandle(), null, "handle should be null after stop");
});

test("watcher detects deleted files", async () => {
  const watcher = new FileWatcher();
  const files = [
    { name: "a.ts", lastModified: 1000, size: 10, content: "const a = 1;" },
    { name: "b.ts", lastModified: 2000, size: 15, content: "const b = 2;" },
  ];

  let currentFiles = [...files];

  const dir: DirectoryLike = {
    name: "test-dir",
    async *values() {
      for (const file of currentFiles) {
        yield {
          kind: "file" as const,
          name: file.name,
          getFile: async () =>
            new File([file.content], file.name, { lastModified: file.lastModified }),
        };
      }
    },
  };

  const changedPaths: string[][] = [];
  await watcher.start(dir, {
    onChangesDetected: (paths) => changedPaths.push(paths),
    onReindexTriggered: () => {},
  });

  // Delete b.ts
  currentFiles = currentFiles.filter((f) => f.name !== "b.ts");

  watcher.forceCheck();
  await new Promise((resolve) => setTimeout(resolve, 100));

  // Should have detected b.ts as changed (deleted)
  assert.ok(changedPaths.length > 0, "should detect deleted file");
  const allDetected = changedPaths.flat();
  assert.ok(allDetected.includes("b.ts"), "should include deleted file in changes");

  watcher.stop();
});

test("watcher deferred changes survive snapshot advance", async () => {
  const watcher = new FileWatcher();
  let files = [
    { name: "a.ts", lastModified: 1000, size: 10, content: "const a = 1;" },
  ];

  const dir: DirectoryLike = {
    name: "test-dir",
    async *values() {
      for (const file of files) {
        yield {
          kind: "file" as const,
          name: file.name,
          getFile: async () =>
            new File([file.content], file.name, { lastModified: file.lastModified }),
        };
      }
    },
  };

  const reindexCalls: string[][] = [];
  let canSwap = false; // Listen armed initially

  await watcher.start(dir, {
    onChangesDetected: () => {},
    onReindexTriggered: (paths) => reindexCalls.push(paths),
    canSwapPack: () => canSwap,
  });

  // Change a.ts while Listen armed
  files = [{ name: "a.ts", lastModified: 2000, size: 15, content: "const a = 2;" }];
  watcher.forceCheck();
  await new Promise((resolve) => setTimeout(resolve, 100));
  await new Promise((resolve) => setTimeout(resolve, 2500)); // Wait for debounce

  // Should not have re-indexed yet
  assert.equal(reindexCalls.length, 0, "should not re-index while armed");
  assert.ok(watcher.state.pausedForListen, "should be paused");

  // Add another change while still armed
  files = [{ name: "a.ts", lastModified: 3000, size: 20, content: "const a = 3;" }];
  watcher.forceCheck();
  await new Promise((resolve) => setTimeout(resolve, 100));
  await new Promise((resolve) => setTimeout(resolve, 2500)); // Wait for debounce

  // Still no re-index
  assert.equal(reindexCalls.length, 0, "should still not re-index");

  // Now disarm Listen
  canSwap = true;
  watcher.resumeDeferred();

  // Should have one re-index with the accumulated path
  assert.equal(reindexCalls.length, 1, "should re-index on resume");
  assert.ok(reindexCalls[0].includes("a.ts"), "should include the changed file");

  watcher.stop();
});

test("watcher requeuePaths adds paths to deferred changes", async () => {
  const watcher = new FileWatcher();
  const dir = createMockDirectory([
    { name: "test.ts", lastModified: 1000, size: 10, content: "const a = 1;" },
  ]);

  const reindexCalls: string[][] = [];

  await watcher.start(dir, {
    onChangesDetected: () => {},
    onReindexTriggered: (paths) => reindexCalls.push([...paths]),
    canSwapPack: () => true,
  });

  // Requeue some paths (simulating abort during refresh)
  watcher.requeuePaths(["a.ts", "b.ts"]);

  assert.ok(watcher.state.pausedForListen, "should be paused after requeuePaths");

  // Resume should trigger re-index with the requeued paths
  watcher.resumeDeferred();

  assert.equal(reindexCalls.length, 1, "should trigger re-index on resume");
  assert.ok(reindexCalls[0].includes("a.ts"), "should include a.ts");
  assert.ok(reindexCalls[0].includes("b.ts"), "should include b.ts");
  assert.ok(!watcher.state.pausedForListen, "should no longer be paused");

  watcher.stop();
});

test("watcher requeuePaths deduplicates paths", async () => {
  const watcher = new FileWatcher();
  const dir = createMockDirectory([
    { name: "test.ts", lastModified: 1000, size: 10, content: "const a = 1;" },
  ]);

  const reindexCalls: string[][] = [];

  await watcher.start(dir, {
    onChangesDetected: () => {},
    onReindexTriggered: (paths) => reindexCalls.push([...paths]),
    canSwapPack: () => true,
  });

  // Requeue same path multiple times
  watcher.requeuePaths(["a.ts"]);
  watcher.requeuePaths(["a.ts", "b.ts"]);
  watcher.requeuePaths(["a.ts"]);

  watcher.resumeDeferred();

  assert.equal(reindexCalls.length, 1, "should trigger once");
  // a.ts should appear only once
  const aPaths = reindexCalls[0].filter((p) => p === "a.ts");
  assert.equal(aPaths.length, 1, "a.ts should appear only once");
  assert.ok(reindexCalls[0].includes("b.ts"), "should include b.ts");

  watcher.stop();
});

test("watcher requeuePaths with not-ready reason replays on next poll", async () => {
  const watcher = new FileWatcher();
  const dir = createMockDirectory([
    { name: "test.ts", lastModified: 1000, size: 10, content: "const a = 1;" },
  ]);

  const reindexCalls: string[][] = [];

  await watcher.start(dir, {
    onChangesDetected: () => {},
    onReindexTriggered: (paths) => reindexCalls.push([...paths]),
    canSwapPack: () => true,
  });

  // Queue paths as not-ready (should replay on next poll, not on resumeDeferred)
  watcher.requeuePaths(["a.ts", "b.ts"], "not-ready");

  // resumeDeferred should NOT replay not-ready paths
  watcher.resumeDeferred();
  assert.equal(reindexCalls.length, 0, "not-ready paths should not replay on resumeDeferred");

  // Force a poll - should replay not-ready paths
  watcher.forceCheck();
  await new Promise((r) => setTimeout(r, 100));

  assert.equal(reindexCalls.length, 1, "not-ready paths should replay on poll");
  assert.ok(reindexCalls[0].includes("a.ts"), "should include a.ts");
  assert.ok(reindexCalls[0].includes("b.ts"), "should include b.ts");

  watcher.stop();
});

test("watcher not-ready paths are cleared on stop", async () => {
  const watcher = new FileWatcher();
  const dir = createMockDirectory([
    { name: "test.ts", lastModified: 1000, size: 10, content: "const a = 1;" },
  ]);

  const reindexCalls: string[][] = [];

  await watcher.start(dir, {
    onChangesDetected: () => {},
    onReindexTriggered: (paths) => reindexCalls.push([...paths]),
    canSwapPack: () => true,
  });

  watcher.requeuePaths(["a.ts"], "not-ready");
  watcher.stop();

  // Start again
  await watcher.start(dir, {
    onChangesDetected: () => {},
    onReindexTriggered: (paths) => reindexCalls.push([...paths]),
    canSwapPack: () => true,
  });

  // Force poll - should NOT replay the old not-ready paths
  watcher.forceCheck();
  await new Promise((r) => setTimeout(r, 100));

  assert.equal(reindexCalls.length, 0, "not-ready paths should be cleared on stop");

  watcher.stop();
});
