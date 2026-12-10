-- Knowledge Spaces for an account, on the existing Supabase project.
--
-- IndexedDB remains the search index. These tables are the source of truth for
-- which spaces and sources an account has, so a second device can rebuild that
-- list after login.
--
-- user_id is text because MeetHint sessions are Better Auth ids, not Supabase
-- Auth uuids. The database owner in DATABASE_URL bypasses row level security,
-- so every server query also filters by the verified user id. The policies
-- close PostgREST: anon has no grant, and authenticated sees a row only when
-- user_id matches the JWT sub (or app.user_id for a non-owner role).

create or replace function public.account_user_id() returns text
language sql
stable
security invoker
set search_path = pg_catalog, public
as $$
  select coalesce(
    nullif(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub', ''),
    nullif(current_setting('app.user_id', true), '')
  );
$$;

revoke all on function public.account_user_id() from public;

create table if not exists spaces (
  id text primary key,
  user_id text not null,
  name text not null,
  description text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- Local SpaceRecord fields that are not part of the account list itself.
  mirror jsonb not null default '{}'::jsonb,
  constraint spaces_user_id_chk check (char_length(user_id) between 1 and 80),
  constraint spaces_id_chk check (char_length(id) between 1 and 80),
  constraint spaces_name_chk check (char_length(name) between 1 and 200),
  constraint spaces_description_chk check (description is null or char_length(description) <= 4000)
);

create index if not exists spaces_user_updated_idx on spaces (user_id, updated_at desc);

create table if not exists sources (
  id text primary key,
  user_id text not null,
  space_id text not null references spaces (id) on delete cascade,
  context_id text not null,
  name text not null,
  "type" text not null,
  path_or_url text not null,
  content_hash text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, space_id),
  constraint sources_user_id_chk check (char_length(user_id) between 1 and 80),
  constraint sources_type_chk check (char_length("type") between 1 and 32),
  constraint sources_hash_chk check (char_length(content_hash) between 1 and 128)
);

create index if not exists sources_user_space_idx on sources (user_id, space_id);

create table if not exists chunks (
  id text primary key,
  user_id text not null,
  source_id text not null,
  space_id text not null,
  content text not null,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  constraint chunks_user_id_chk check (char_length(user_id) between 1 and 80),
  constraint chunks_source_space_fk
    foreign key (source_id, space_id) references sources (id, space_id) on delete cascade
);

create index if not exists chunks_user_space_idx on chunks (user_id, space_id);

-- MiniLM embeddings are 384-d. Use pgvector when this Postgres has it
-- (Supabase does). Otherwise keep the same column as jsonb so preview
-- Postgres can still apply the migration.
do $$
declare
  vector_schema text;
begin
  begin
    create extension if not exists vector;
  exception
    when others then
      null;
  end;
  select n.nspname into vector_schema
  from pg_type t
  join pg_namespace n on n.oid = t.typnamespace
  where t.typname = 'vector'
  limit 1;
  if vector_schema is not null then
    execute format(
      'alter table chunks add column if not exists embedding %I.vector(384)',
      vector_schema
    );
  else
    execute 'alter table chunks add column if not exists embedding jsonb';
  end if;
end $$;

alter table spaces enable row level security;
alter table sources enable row level security;
alter table chunks enable row level security;

drop policy if exists spaces_own_rows on spaces;
create policy spaces_own_rows on spaces
  for all
  using (user_id = public.account_user_id())
  with check (user_id = public.account_user_id());

drop policy if exists sources_own_rows on sources;
create policy sources_own_rows on sources
  for all
  using (user_id = public.account_user_id())
  with check (
    user_id = public.account_user_id()
    and exists (
      select 1 from spaces s
      where s.id = space_id and s.user_id = public.account_user_id()
    )
  );

drop policy if exists chunks_own_rows on chunks;
create policy chunks_own_rows on chunks
  for all
  using (user_id = public.account_user_id())
  with check (
    user_id = public.account_user_id()
    and exists (
      select 1 from spaces s
      where s.id = space_id and s.user_id = public.account_user_id()
    )
  );

revoke all on table spaces, sources, chunks from public;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on table spaces, sources, chunks from anon';
    execute 'revoke all on function public.account_user_id() from anon';
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    execute 'grant select, insert, update, delete on table spaces, sources, chunks to authenticated';
    execute 'grant execute on function public.account_user_id() to authenticated';
  end if;
end $$;
