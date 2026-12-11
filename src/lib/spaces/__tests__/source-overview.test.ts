import assert from "node:assert/strict";
import { test } from "node:test";

import type { StoredSource } from "../../context/types.ts";
import { groupSpaceSources, spaceOverview } from "../source-overview.ts";

function shell(id: string, path: string, displayName = "local-repo"): StoredSource {
  return {
    id,
    contextId: "ctx",
    sourceId: id,
    sourceType: "file",
    displayName,
    pathPrefix: "",
    path,
    kind: "file",
    byteLength: 0,
    contentHash: id,
    content: "",
    createdAt: 1,
    updatedAt: 1,
  };
}

function localFile(id: string, sourceId: string, path: string, displayName = "local-repo"): StoredSource {
  return {
    ...shell(id, path, displayName),
    sourceId,
    content: `export const name = ${JSON.stringify(path)};`,
    byteLength: 20,
  };
}

test("account listings with no chunks collapse to one folder and real file count", () => {
  const sources = Array.from({ length: 40 }, (_, index) => shell(`f-${index}`, `src/file-${index}.ts`));
  const overview = spaceOverview(sources, []);
  assert.equal(overview.listedOnly, true);
  assert.equal(overview.fileCount, 40);
  assert.equal(overview.chunkCount, 0);
  assert.equal(overview.lastIndexedAt, null);
  assert.equal(overview.groups.length, 1);
  assert.equal(overview.groups[0]?.paths.length, 40);
  assert.equal(overview.groups[0]?.label, "local-repo");
});

test("two local uploads with the same folder name stay two rows", () => {
  const sources = [localFile("a", "bundle-a", "local-repo/auth.ts"), localFile("b", "bundle-b", "local-repo/billing.ts")];
  const groups = groupSpaceSources(sources);
  assert.equal(groups.length, 2);
});

test("one indexed folder is one group, with chunk and index time from the ledger", () => {
  const sources = Array.from({ length: 12 }, (_, index) => localFile(`f-${index}`, "bundle", `local-repo/src/f-${index}.ts`));
  const indexedAt = Date.parse("2026-06-01T15:00:00Z");
  const overview = spaceOverview(sources, [
    { chunkCount: 4, indexedAt: indexedAt - 1000 },
    { chunkCount: 6, indexedAt },
  ]);
  assert.equal(overview.listedOnly, false);
  assert.equal(overview.fileCount, 12);
  assert.equal(overview.chunkCount, 10);
  assert.equal(overview.lastIndexedAt, indexedAt);
  assert.equal(overview.groups.length, 1);
  assert.equal(overview.groups[0]?.paths.length, 12);
});
