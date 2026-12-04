import assert from "node:assert/strict";
import { test } from "node:test";
import { createMemoryActivityLogRepository } from "../repository.ts";
import { newActivityLogEntry, entriesFromLast24Hours } from "../types.ts";

test("stores and retrieves an entry", async () => {
  const repo = createMemoryActivityLogRepository();
  const entry = newActivityLogEntry("Fixed bug in auth flow", "space-1", "workspace-1");
  await repo.put(entry);

  const retrieved = await repo.get(entry.id);
  assert.ok(retrieved);
  assert.equal(retrieved.content, "Fixed bug in auth flow");
  assert.equal(retrieved.spaceId, "space-1");
  assert.equal(retrieved.workspaceId, "workspace-1");
});

test("lists entries in reverse chronological order", async () => {
  const repo = createMemoryActivityLogRepository();
  const entry1 = newActivityLogEntry("First entry");
  entry1.createdAt = Date.now() - 2000;
  const entry2 = newActivityLogEntry("Second entry");
  entry2.createdAt = Date.now() - 1000;
  const entry3 = newActivityLogEntry("Third entry");

  await repo.put(entry1);
  await repo.put(entry2);
  await repo.put(entry3);

  const list = await repo.list();
  assert.equal(list.length, 3);
  assert.equal(list[0].content, "Third entry");
  assert.equal(list[1].content, "Second entry");
  assert.equal(list[2].content, "First entry");
});

test("listRecent limits results", async () => {
  const repo = createMemoryActivityLogRepository();
  for (let i = 0; i < 15; i++) {
    const entry = newActivityLogEntry(`Entry ${i}`);
    entry.createdAt = Date.now() - i * 1000;
    await repo.put(entry);
  }

  const recent = await repo.listRecent(5);
  assert.equal(recent.length, 5);
});

test("listSince filters by timestamp", async () => {
  const repo = createMemoryActivityLogRepository();
  const now = Date.now();
  const old = newActivityLogEntry("Old entry");
  old.createdAt = now - 48 * 60 * 60 * 1000;

  const recent = newActivityLogEntry("Recent entry");
  recent.createdAt = now - 2 * 60 * 60 * 1000;

  await repo.put(old);
  await repo.put(recent);

  const since24h = await repo.listSince(now - 24 * 60 * 60 * 1000);
  assert.equal(since24h.length, 1);
  assert.equal(since24h[0].content, "Recent entry");
});

test("deletes an entry", async () => {
  const repo = createMemoryActivityLogRepository();
  const entry = newActivityLogEntry("To be deleted");
  await repo.put(entry);

  await repo.delete(entry.id);

  const retrieved = await repo.get(entry.id);
  assert.equal(retrieved, null);
});

test("returns null for non-existent entry", async () => {
  const repo = createMemoryActivityLogRepository();
  const retrieved = await repo.get("non-existent-id");
  assert.equal(retrieved, null);
});

test("entriesFromLast24Hours filters by timestamp", () => {
  const now = Date.now();
  const entries = [
    { ...newActivityLogEntry("Old"), createdAt: now - 48 * 60 * 60 * 1000 },
    { ...newActivityLogEntry("Recent 1"), createdAt: now - 2 * 60 * 60 * 1000 },
    { ...newActivityLogEntry("Recent 2"), createdAt: now - 12 * 60 * 60 * 1000 },
    { ...newActivityLogEntry("Just outside"), createdAt: now - 25 * 60 * 60 * 1000 },
  ];

  const filtered = entriesFromLast24Hours(entries);
  assert.equal(filtered.length, 2);
  assert.ok(filtered.some((e) => e.content === "Recent 1"));
  assert.ok(filtered.some((e) => e.content === "Recent 2"));
});

test("entriesFromLast24Hours returns empty when no recent entries", () => {
  const now = Date.now();
  const entries = [
    { ...newActivityLogEntry("Old"), createdAt: now - 48 * 60 * 60 * 1000 },
  ];

  const filtered = entriesFromLast24Hours(entries);
  assert.equal(filtered.length, 0);
});
