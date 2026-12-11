import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { PGlite } from "@electric-sql/pglite";

import type { Sql } from "../../db.ts";
import { meetingEventFromCard } from "../catalog.ts";
import { endMeeting, insertMeeting, insertMeetingEvent, listMeetingEvents, listMeetings } from "../store.server.ts";

test("a meeting and its cards stay with the account that started them", async () => {
  const pg = new PGlite();
  await pg.waitReady;
  await pg.exec(readFileSync(new URL("../../../../migrations/0005_account_spaces.sql", import.meta.url), "utf8"));
  await pg.exec(readFileSync(new URL("../../../../migrations/0006_meetings.sql", import.meta.url), "utf8"));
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
  const startedAt = Date.parse("2026-06-01T00:00:00Z");
  await insertMeeting(sql, "user-a", {
    id: "meet-1",
    spaceId: "space-1",
    name: "Design review",
    startedAt,
  });
  const event = meetingEventFromCard({
    meetingId: "meet-1",
    spaceId: "space-1",
    query: "What changed?",
    say: "The budget moved.",
    citations: [{ kind: "file", label: "notes.md", path: "notes.md", line: 4, text: "private sentence" }],
    occurredAt: startedAt + 1000,
  });
  assert.ok(event);
  await insertMeetingEvent(sql, "user-a", event);
  await insertMeetingEvent(sql, "user-b", { ...event, id: "evt-stolen" });
  await endMeeting(sql, "user-b", { id: "meet-1", endedAt: startedAt + 2000 });
  await endMeeting(sql, "user-a", { id: "meet-1", endedAt: startedAt + 3000 });

  const own = await listMeetings(sql, "user-a", "space-1");
  const other = await listMeetings(sql, "user-b", "space-1");
  assert.equal(own.length, 1);
  assert.equal(own[0]?.name, "Design review");
  assert.equal(own[0]?.endedAt, startedAt + 3000);
  assert.equal(other.length, 0);
  const timeline = await listMeetingEvents(sql, "user-a", "meet-1");
  assert.equal(timeline.length, 1);
  assert.equal(timeline[0]?.answer, "The budget moved.");
  assert.equal(JSON.stringify(timeline[0]?.citations).includes("private"), false);
  assert.equal((await listMeetingEvents(sql, "user-b", "meet-1")).length, 0);

  await pg.exec("create role account_reader nosuperuser");
  await pg.exec("grant usage on schema public to account_reader");
  await pg.exec("grant select on meetings, meeting_events to account_reader");
  await pg.exec("grant execute on function public.account_user_id() to account_reader");
  await pg.exec("set role account_reader");
  await pg.exec(`select set_config('request.jwt.claims', '{"sub":"user-a"}', false)`);
  const visible = await pg.query<{ name: string }>("select name from meetings");
  await pg.query(`select set_config('request.jwt.claims', '{"sub":"user-b"}', false)`);
  const none = await pg.query("select name from meetings");
  assert.deepEqual(visible.rows.map((row) => row.name), ["Design review"]);
  assert.deepEqual(none.rows, []);
  await pg.close();
});
