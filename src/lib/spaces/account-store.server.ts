import type { Sql } from "@/lib/db";
import type { AccountCatalog, AccountSourceRow, AccountSpaceRow, AccountSpaceWrite } from "./catalog.ts";

function epoch(value: unknown): number {
  if (value instanceof Date) return value.getTime();
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string") {
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return 0;
}

function asMirror(value: unknown): Record<string, unknown> {
  if (value && typeof value === "object") return value as Record<string, unknown>;
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value) as unknown;
      if (parsed && typeof parsed === "object") return parsed as Record<string, unknown>;
    } catch {
      return {};
    }
  }
  return {};
}

function spaceFromRow(row: Record<string, unknown>): AccountSpaceRow {
  const mirror = asMirror(row.mirror);
  const members = Array.isArray(mirror.memberContextIds)
    ? mirror.memberContextIds.filter((id): id is string => typeof id === "string")
    : [];
  const id = String(row.id);
  return {
    id,
    name: String(row.name ?? ""),
    description: row.description == null ? null : String(row.description),
    createdAt: epoch(row.created_at),
    updatedAt: epoch(row.updated_at),
    memberContextIds: members.length > 0 ? members : [id],
    primaryContextId: typeof mirror.primaryContextId === "string" ? mirror.primaryContextId : id,
    settings:
      mirror.settings && typeof mirror.settings === "object"
        ? (mirror.settings as AccountSpaceRow["settings"])
        : undefined,
  };
}

function sourceFromRow(row: Record<string, unknown>): AccountSourceRow {
  return {
    id: String(row.id),
    spaceId: String(row.space_id),
    contextId: String(row.context_id),
    name: String(row.name ?? ""),
    type: String(row.type ?? "file"),
    pathOrUrl: String(row.path_or_url ?? ""),
    contentHash: String(row.content_hash ?? ""),
    createdAt: epoch(row.created_at),
    updatedAt: epoch(row.updated_at),
  };
}

export async function listAccountCatalog(sql: Sql, userId: string): Promise<AccountCatalog> {
  const spaces = await sql<Record<string, unknown>>`
    select id, name, description, created_at, updated_at, mirror
    from spaces
    where user_id = ${userId}
    order by updated_at desc
  `;
  const sources = await sql<Record<string, unknown>>`
    select id, space_id, context_id, name, "type", path_or_url, content_hash, created_at, updated_at
    from sources
    where user_id = ${userId}
  `;
  return {
    spaces: spaces.map(spaceFromRow),
    sources: sources.map(sourceFromRow),
  };
}

export async function upsertAccountSpace(sql: Sql, userId: string, write: AccountSpaceWrite): Promise<void> {
  const mirror = JSON.stringify({
    memberContextIds: write.memberContextIds,
    primaryContextId: write.primaryContextId,
    settings: write.settings?.includeNotesInSearch === undefined ? {} : { includeNotesInSearch: write.settings.includeNotesInSearch === true },
  });
  const sources = JSON.stringify(
    write.sources.map((source) => ({
      id: source.id,
      context_id: source.contextId,
      name: source.name,
      type: source.type,
      path_or_url: source.pathOrUrl,
      content_hash: source.contentHash,
      created_at: source.createdAt,
      updated_at: source.updatedAt,
    })),
  );
  // One statement so the space and its sources commit together. A conflict on
  // another account's id updates nothing: the WHERE keeps that row, and the
  // source insert then sees no space for this user.
  await sql`
    with space_upsert as (
      insert into spaces (id, user_id, name, description, created_at, updated_at, mirror)
      values (
        ${write.id},
        ${userId},
        ${write.name},
        ${write.description},
        to_timestamp(${write.createdAt} / 1000.0),
        to_timestamp(${write.updatedAt} / 1000.0),
        ${mirror}::jsonb
      )
      on conflict (id) do update
      set name = excluded.name,
          description = excluded.description,
          updated_at = excluded.updated_at,
          mirror = excluded.mirror
      where spaces.user_id = excluded.user_id
        and spaces.updated_at <= excluded.updated_at
      returning id
    ),
    incoming as (
      select *
      from jsonb_to_recordset(${sources}::jsonb) as row(
        id text,
        context_id text,
        name text,
        "type" text,
        path_or_url text,
        content_hash text,
        created_at double precision,
        updated_at double precision
      )
    )
    insert into sources (
      id, user_id, space_id, context_id, name, "type", path_or_url, content_hash, created_at, updated_at
    )
    select
      incoming.id,
      ${userId},
      ${write.id},
      incoming.context_id,
      incoming.name,
      incoming."type",
      incoming.path_or_url,
      incoming.content_hash,
      to_timestamp(incoming.created_at / 1000.0),
      to_timestamp(incoming.updated_at / 1000.0)
    from incoming
    where exists (select 1 from space_upsert)
      or exists (
        select 1 from spaces owned
        where owned.id = ${write.id} and owned.user_id = ${userId}
      )
    on conflict (id) do update
    set name = excluded.name,
        "type" = excluded."type",
        path_or_url = excluded.path_or_url,
        content_hash = excluded.content_hash,
        context_id = excluded.context_id,
        updated_at = excluded.updated_at
    where sources.user_id = excluded.user_id
      and sources.space_id = excluded.space_id
      and sources.updated_at <= excluded.updated_at
  `;
}
