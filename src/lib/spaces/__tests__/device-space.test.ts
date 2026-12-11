import assert from "node:assert/strict";
import { test } from "node:test";

import { createMemoryRepository } from "../../context/memory.ts";
import { listSpaceSummaries } from "../../context/service.ts";
import type { StoredSource } from "../../context/types.ts";
import { groupDeviceSpaces, listedButNotIndexed } from "../device-space.ts";

function shell(id: string): StoredSource {
  return {
    id,
    contextId: "ctx",
    sourceId: id,
    sourceType: "file",
    displayName: "Notes",
    pathPrefix: "",
    path: "notes.md",
    kind: "file",
    byteLength: 0,
    contentHash: "abc",
    content: "",
    createdAt: 1,
    updatedAt: 1,
  };
}

test("an empty account list keeps local spaces out of the account list", () => {
  const local = [{ id: "local-only" }, { id: "also-local" }];
  const split = groupDeviceSpaces(local, new Set(), (item) => item.id);
  assert.deepEqual(split.account, []);
  assert.deepEqual(
    split.localOnly.map((item) => item.id),
    ["local-only", "also-local"],
  );
});

test("before the account fetch, local spaces stay in one list", () => {
  const local = [{ id: "a" }];
  const split = groupDeviceSpaces(local, null, (item) => item.id);
  assert.equal(split.account.length, 1);
  assert.equal(split.localOnly.length, 0);
});

test("a listed source with no chunks is not searchable yet", () => {
  assert.equal(listedButNotIndexed([shell("s")], 0), true);
  const withBody = shell("s");
  if (withBody.kind === "file") withBody.content = "local body";
  assert.equal(listedButNotIndexed([withBody], 0), false);
  assert.equal(listedButNotIndexed([shell("s")], 3), false);
});

test("a mirrored space with an empty source is marked as not indexed here", async () => {
  const repo = createMemoryRepository();
  const now = Date.now();
  await repo.importAccountSpace({
    space: {
      id: "space-1",
      workspaceId: "user-a",
      name: "From the account",
      memberContextIds: ["space-1"],
      primaryContextId: "space-1",
      createdAt: now,
      updatedAt: now,
      schemaVersion: 1,
    },
    description: null,
    sources: [
      {
        id: "src-1",
        workspaceId: "user-a",
        contextId: "space-1",
        sourceId: "src-1",
        sourceType: "file",
        displayName: "README.md",
        pathPrefix: "",
        path: "README.md",
        kind: "file",
        byteLength: 0,
        contentHash: "abc",
        content: "",
        createdAt: now,
        updatedAt: now,
      },
    ],
  });
  const [row] = await listSpaceSummaries(repo);
  assert.equal(row?.needsLocalIndex, true);
  assert.equal(row?.chunkCount, 0);
});
