import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";

import { createMemoryRepository } from "../../context/memory.ts";
import { parseAccountSpaceWrite, remoteIsNewer, type AccountSpaceWrite } from "../catalog.ts";
import { listAccountCatalog, upsertAccountSpace } from "../account-store.server.ts";
import type { Sql } from "../../db.ts";

test("a newer account timestamp wins", () => {
  assert.equal(remoteIsNewer(20, 10), true);
  assert.equal(remoteIsNewer(10, 20), false);
  assert.equal(remoteIsNewer(10, 10), false);
});

test("import keeps source text already on this device", async () => {
  const repo = createMemoryRepository();
  const context = await repo.createContext({ name: "Local" });
  await repo.upsertSources(context.id, [{ path: "README.md", content: "local body" }]);
  const [existing] = await repo.listSources(context.id);
  assert.ok(existing);

  await repo.importAccountSpace({
    space: {
      id: context.id,
      workspaceId: context.workspaceId,
      name: "From the account",
      memberContextIds: [context.id],
      primaryContextId: context.id,
      createdAt: context.createdAt,
      updatedAt: context.updatedAt + 1000,
      schemaVersion: 1,
    },
    description: "Synced",
    sources: [
      {
        ...existing,
        displayName: "README.md",
        content: "",
      },
    ],
  });

  const [after] = await repo.listSources(context.id);
  assert.equal(after && "content" in after ? after.content : "", "local body");
  const space = await repo.getSpace(context.id);
  assert.equal(space?.name, "From the account");
});

function sample(now: number, name = "Northstar"): AccountSpaceWrite {
  return {
    id: "space-1",
    name,
    description: "Retry notes",
    createdAt: now - 10_000,
    updatedAt: now - 5_000,
    memberContextIds: ["space-1"],
    primaryContextId: "space-1",
    sources: [
      {
        id: "source-1",
        spaceId: "space-1",
        contextId: "space-1",
        name: "retry.ts",
        type: "file",
        pathOrUrl: "src/exporter/retry.ts",
        contentHash: "abc123",
        createdAt: now - 10_000,
        updatedAt: now - 5_000,
      },
    ],
  };
}

test("a write without a real id or timestamp is refused", () => {
  const now = Date.parse("2026-06-01T00:00:00Z");
  assert.equal(parseAccountSpaceWrite({ name: "x" }, now), null);
  const parsed = parseAccountSpaceWrite(sample(now), now);
  assert.equal(parsed?.sources[0]?.contentHash, "abc123");
  assert.equal(parseAccountSpaceWrite({ ...sample(now), sources: [{ ...sample(now).sources[0], contextId: "other" }] }, now), null);
});

test("one account cannot read or take over another's space", async () => {
  const pg = new PGlite();
  await pg.waitReady;
  await pg.exec(readFileSync(new URL("../../../../migrations/0005_account_spaces.sql", import.meta.url), "utf8"));
  const sql: Sql = Object.assign(
    async <T>(strings: TemplateStringsArray, ...values: unknown[]): Promise<T[]> => {
      let text = strings[0] ?? "";
      for (let i = 0; i < values.length; i += 1) text += `$${i + 1}${strings[i + 1] ?? ""}`;
      const result = await pg.query<T>(text, values);
      return result.rows;
    },
    {
      query: async <T>(text: string, params: unknown[] = []) => (await pg.query<T>(text, params)).rows,
    },
  );
  const now = Date.parse("2026-06-01T00:00:00Z");
  const write = parseAccountSpaceWrite(sample(now), now);
  assert.ok(write);
  await upsertAccountSpace(sql, "user-a", write);
  await upsertAccountSpace(sql, "user-b", { ...write, name: "Stolen", updatedAt: now });

  const owner = await listAccountCatalog(sql, "user-a");
  const other = await listAccountCatalog(sql, "user-b");
  assert.equal(owner.spaces.length, 1);
  assert.equal(owner.spaces[0]?.name, "Northstar");
  assert.equal(owner.sources[0]?.contentHash, "abc123");
  assert.equal(other.spaces.length, 0);

  await upsertAccountSpace(sql, "user-a", {
    ...write,
    updatedAt: now - 8_000,
    sources: [{ ...write.sources[0]!, contentHash: "older", updatedAt: now - 8_000 }],
  });
  const still = await listAccountCatalog(sql, "user-a");
  assert.equal(still.sources[0]?.contentHash, "abc123");

  await pg.exec("create role account_reader nosuperuser");
  await pg.exec("grant usage on schema public to account_reader");
  await pg.exec("grant select on spaces, sources, chunks to account_reader");
  await pg.exec("grant execute on function public.account_user_id() to account_reader");
  await pg.exec("set role account_reader");
  await pg.exec(`select set_config('request.jwt.claims', '{"sub":"user-a"}', false)`);
  const visible = await pg.query<{ name: string }>("select name from spaces");
  await pg.query("select set_config('request.jwt.claims', '{\"sub\":\"user-b\"}', false)");
  const none = await pg.query("select name from spaces");
  assert.deepEqual(visible.rows.map((row) => row.name), ["Northstar"]);
  assert.deepEqual(none.rows, []);
  await pg.close();
});

test("account tables lock each user to their own rows", () => {
  const sql = readFileSync(new URL("../../../../migrations/0005_account_spaces.sql", import.meta.url), "utf8");
  assert.match(sql, /alter table spaces enable row level security/);
  assert.match(sql, /alter table sources enable row level security/);
  assert.match(sql, /alter table chunks enable row level security/);
  assert.match(sql, /create policy spaces_own_rows on spaces/);
  assert.match(sql, /create policy sources_own_rows on sources/);
  assert.match(sql, /create policy chunks_own_rows on chunks/);
  assert.match(sql, /user_id = public\.account_user_id\(\)/);
  assert.match(sql, /revoke all on table spaces, sources, chunks from public/);
});
