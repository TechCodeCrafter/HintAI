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

  assert.ok(logs.some((l) => l.includes("5 files")));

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
