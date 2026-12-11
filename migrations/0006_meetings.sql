-- Live sessions for an account.
--
-- File bodies stay in IndexedDB. A meeting row is the session. A meeting_events
-- row is one card: the question, the spoken answer or the silence reason, and
-- citation coordinates (path, line, page, label). Not the file text.

create table if not exists meetings (
  id text primary key,
  user_id text not null,
  space_id text not null,
  name text not null,
  started_at timestamptz not null,
  ended_at timestamptz,
  constraint meetings_user_id_chk check (char_length(user_id) between 1 and 80),
  constraint meetings_id_chk check (char_length(id) between 1 and 80),
  constraint meetings_space_id_chk check (char_length(space_id) between 1 and 80),
  constraint meetings_name_chk check (char_length(name) between 1 and 200),
  constraint meetings_ended_chk check (ended_at is null or ended_at >= started_at)
);

create index if not exists meetings_user_space_started_idx
  on meetings (user_id, space_id, started_at desc);

create table if not exists meeting_events (
  id text primary key,
  user_id text not null,
  meeting_id text not null references meetings (id) on delete cascade,
  space_id text not null,
  occurred_at timestamptz not null,
  question text,
  outcome text not null,
  answer text,
  silence_reason text,
  citations jsonb not null default '[]'::jsonb,
  constraint meeting_events_user_id_chk check (char_length(user_id) between 1 and 80),
  constraint meeting_events_id_chk check (char_length(id) between 1 and 80),
  constraint meeting_events_outcome_chk check (outcome in ('answer', 'silence')),
  constraint meeting_events_question_chk check (question is null or char_length(question) <= 4000),
  constraint meeting_events_answer_chk check (answer is null or char_length(answer) <= 8000),
  constraint meeting_events_reason_chk check (silence_reason is null or char_length(silence_reason) <= 2000),
  constraint meeting_events_pair_chk check (
    (outcome = 'answer' and answer is not null and silence_reason is null)
    or (outcome = 'silence' and silence_reason is not null and answer is null)
  )
);

create index if not exists meeting_events_meeting_time_idx
  on meeting_events (user_id, meeting_id, occurred_at);

alter table meetings enable row level security;
alter table meeting_events enable row level security;

drop policy if exists meetings_own_rows on meetings;
create policy meetings_own_rows on meetings
  for all
  using (user_id = public.account_user_id())
  with check (user_id = public.account_user_id());

drop policy if exists meeting_events_own_rows on meeting_events;
create policy meeting_events_own_rows on meeting_events
  for all
  using (user_id = public.account_user_id())
  with check (
    user_id = public.account_user_id()
    and exists (
      select 1 from meetings m
      where m.id = meeting_id and m.user_id = public.account_user_id()
    )
  );

revoke all on table meetings, meeting_events from public;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on table meetings, meeting_events from anon';
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    execute 'grant select, insert, update, delete on table meetings, meeting_events to authenticated';
  end if;
end $$;
