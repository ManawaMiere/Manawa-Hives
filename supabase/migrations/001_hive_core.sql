-- Manawa Hives: team members, apiaries, hives, moves and change history.
--
-- Lives in a Supabase project shared with another app. Everything here is
-- named hive_* (or sits in the hive_private schema) and nothing that already
-- exists is altered.
--
-- This project gives every new table in "public" to signed-out visitors by
-- default, so each table below has that access taken away before anything is
-- granted. Do the same for every table added later.

begin;

create schema hive_private;
revoke all on schema hive_private from public;

-- ---------------------------------------------------------------- tables

create table public.hive_members (
  user_id              uuid primary key references auth.users (id) on delete restrict,
  display_name         text not null check (btrim(display_name) <> '' and length(display_name) <= 100),
  role                 text not null check (role in ('manager', 'beekeeper', 'viewer')),
  active               boolean not null default true,
  must_change_password boolean not null default true,
  created_at           timestamptz not null default now(),
  changed_at           timestamptz not null default now()
);

create table public.hive_apiaries (
  id              uuid primary key,
  created_at      timestamptz not null default now(),
  created_by      uuid not null references public.hive_members (user_id),
  changed_at      timestamptz not null default now(),
  changed_by      uuid not null references public.hive_members (user_id),
  received_at     timestamptz not null default now(),
  archived_at     timestamptz,
  source          text not null check (btrim(source) <> '' and length(source) <= 200),
  apiary_number   text not null check (btrim(apiary_number) <> '' and length(apiary_number) <= 50),
  site_name       text not null check (btrim(site_name) <> '' and length(site_name) <= 200),
  hivehub_ref     text check (length(hivehub_ref) <= 100),
  address         text check (length(address) <= 500),
  lat             double precision check (lat between -90 and 90),
  lng             double precision check (lng between -180 and 180),
  landowner_name  text check (length(landowner_name) <= 200),
  landowner_phone text check (length(landowner_phone) <= 50),
  access_notes    text check (length(access_notes) <= 5000),
  active          boolean not null default true,
  check ((lat is null) = (lng is null))
);
-- Same rule as Harvest Decs: several sites can share a source and number.
create unique index hive_apiaries_site_live on public.hive_apiaries
  (lower(btrim(source)), lower(btrim(apiary_number)), lower(btrim(site_name))) where archived_at is null;
create index hive_apiaries_received on public.hive_apiaries (received_at);

create table public.hive_hives (
  id           uuid primary key,
  created_at   timestamptz not null default now(),
  created_by   uuid not null references public.hive_members (user_id),
  changed_at   timestamptz not null default now(),
  changed_by   uuid not null references public.hive_members (user_id),
  received_at  timestamptz not null default now(),
  archived_at  timestamptz,
  label_number text not null check (btrim(label_number) <> '' and length(label_number) <= 50),
  apiary_id    uuid not null references public.hive_apiaries (id),
  hive_type    text check (length(hive_type) <= 100),
  status       text not null default 'alive' check (status in ('alive', 'dead', 'merged', 'sold')),
  queen_year   smallint check (queen_year between 2000 and 2100),
  queen_colour text check (length(queen_colour) <= 50),
  notes        text check (length(notes) <= 5000)
);
create unique index hive_hives_label_live on public.hive_hives (lower(btrim(label_number))) where archived_at is null;
create index hive_hives_apiary on public.hive_hives (apiary_id);
create index hive_hives_received on public.hive_hives (received_at);

create table public.hive_moves (
  id             uuid primary key,
  created_at     timestamptz not null default now(),
  created_by     uuid not null references public.hive_members (user_id),
  changed_at     timestamptz not null default now(),
  changed_by     uuid not null references public.hive_members (user_id),
  received_at    timestamptz not null default now(),
  archived_at    timestamptz,
  hive_id        uuid not null references public.hive_hives (id),
  from_apiary_id uuid not null references public.hive_apiaries (id),
  to_apiary_id   uuid not null references public.hive_apiaries (id),
  moved_on       date not null,
  check (from_apiary_id <> to_apiary_id)
);
create index hive_moves_hive on public.hive_moves (hive_id);
create index hive_moves_received on public.hive_moves (received_at);

-- Replaced and refused versions of records. Only managers can read it, as
-- old apiary rows hold landowner details.
create table public.hive_changes (
  id           bigint generated always as identity primary key,
  at           timestamptz not null default now(),
  table_name   text not null,
  record_id    uuid not null,
  changed_by   uuid,
  old_row      jsonb,
  rejected_row jsonb
);
create index hive_changes_record on public.hive_changes (record_id, at);

-- ---------------------------------------------------------------- helpers

-- The caller's role, or null unless they are an active team member. Read
-- from the table every time, so switching someone off takes effect on their
-- next request instead of when their login token runs out.
-- Security definer because hive_members' own policy calls it. It only ever
-- answers about the caller.
create function hive_private.my_role() returns text
language sql stable security definer set search_path = '' as $$
  select m.role from public.hive_members m where m.user_id = (select auth.uid()) and m.active
$$;

-- Runs before every save of a field record. Decides who and when, which of
-- two edits wins, and keeps the version that lost.
-- Security definer only so it can write hive_changes, which nobody may write
-- to directly. The table policies still decide whether the save is allowed.
create function hive_private.before_save() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  caller  uuid := auth.uid();
  manager boolean := caller is null or coalesce(hive_private.my_role() = 'manager', false);
  ignored text[] := array['created_at', 'created_by', 'changed_at', 'changed_by', 'received_at'];
begin
  -- A phone whose date is set ahead would otherwise win every later edit.
  new.changed_at := least(coalesce(new.changed_at, now()), now());
  new.changed_by := coalesce(caller, new.changed_by);
  new.received_at := now();

  if tg_op = 'INSERT' then
    new.created_at := least(coalesce(new.created_at, now()), now());
    new.created_by := coalesce(caller, new.created_by);
    if new.archived_at is not null and not manager then
      raise exception 'Only a manager can archive records.' using errcode = '42501';
    end if;
    return new;
  end if;

  new.id := old.id;
  new.created_at := old.created_at;
  new.created_by := old.created_by;
  if not manager then
    if old.archived_at is not null then
      -- Usually a phone that hadn't heard about the archiving yet. Keep the
      -- edit, but don't let it bring the record back.
      new.archived_at := old.archived_at;
    elsif new.archived_at is not null then
      raise exception 'Only a manager can archive records.' using errcode = '42501';
    end if;
  end if;

  -- The same record sent again after a dropped connection: nothing to do.
  if to_jsonb(new) - ignored = to_jsonb(old) - ignored then
    return old;
  end if;

  if new.changed_at < old.changed_at then
    insert into public.hive_changes (table_name, record_id, changed_by, rejected_row)
    values (tg_table_name, old.id, new.changed_by, to_jsonb(new));
    return old;
  end if;

  insert into public.hive_changes (table_name, record_id, changed_by, old_row)
  values (tg_table_name, old.id, new.changed_by, to_jsonb(old));
  return new;
end
$$;

create trigger hive_before_save before insert or update on public.hive_apiaries
  for each row execute function hive_private.before_save();
create trigger hive_before_save before insert or update on public.hive_hives
  for each row execute function hive_private.before_save();
create trigger hive_before_save before insert or update on public.hive_moves
  for each row execute function hive_private.before_save();

-- Without a manager nobody could add people or fix anything.
create function hive_private.keep_a_manager() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  -- One at a time, so two managers can't switch each other off together.
  perform pg_advisory_xact_lock(hashtext('hive_members.keep_a_manager'));
  if not exists (select 1 from public.hive_members where role = 'manager' and active) then
    raise exception 'There must be at least one active manager.' using errcode = '23514';
  end if;
  return null;
end
$$;
create trigger hive_keep_a_manager after update or delete on public.hive_members
  for each statement execute function hive_private.keep_a_manager();

-- ---------------------------------------------------------------- access

alter table public.hive_members  enable row level security;
alter table public.hive_apiaries enable row level security;
alter table public.hive_hives    enable row level security;
alter table public.hive_moves    enable row level security;
alter table public.hive_changes  enable row level security;

revoke all on public.hive_members, public.hive_apiaries, public.hive_hives, public.hive_moves, public.hive_changes
  from public, anon, authenticated, service_role;
revoke all on sequence public.hive_changes_id_seq from public, anon, authenticated, service_role;
revoke all on all functions in schema hive_private from public, anon, authenticated, service_role;

grant usage on schema hive_private to authenticated;
grant execute on function hive_private.my_role() to authenticated;

grant select on public.hive_members, public.hive_changes to authenticated;
grant select, insert, update on public.hive_apiaries, public.hive_hives, public.hive_moves to authenticated;
-- The server function that creates logins needs the member list, nothing else.
grant select, insert, update on public.hive_members to service_role;

create policy hive_members_read on public.hive_members for select to authenticated
  using ((select hive_private.my_role()) is not null);

create policy hive_changes_read on public.hive_changes for select to authenticated
  using ((select hive_private.my_role()) = 'manager');

create policy hive_apiaries_read on public.hive_apiaries for select to authenticated
  using ((select hive_private.my_role()) is not null);
create policy hive_apiaries_add on public.hive_apiaries for insert to authenticated
  with check ((select hive_private.my_role()) = 'manager');
create policy hive_apiaries_change on public.hive_apiaries for update to authenticated
  using ((select hive_private.my_role()) = 'manager')
  with check ((select hive_private.my_role()) = 'manager');

create policy hive_hives_read on public.hive_hives for select to authenticated
  using ((select hive_private.my_role()) is not null);
create policy hive_hives_add on public.hive_hives for insert to authenticated
  with check ((select hive_private.my_role()) in ('manager', 'beekeeper'));
create policy hive_hives_change on public.hive_hives for update to authenticated
  using ((select hive_private.my_role()) in ('manager', 'beekeeper'))
  with check ((select hive_private.my_role()) in ('manager', 'beekeeper'));

create policy hive_moves_read on public.hive_moves for select to authenticated
  using ((select hive_private.my_role()) is not null);
create policy hive_moves_add on public.hive_moves for insert to authenticated
  with check ((select hive_private.my_role()) in ('manager', 'beekeeper'));
create policy hive_moves_change on public.hive_moves for update to authenticated
  using ((select hive_private.my_role()) = 'manager'
         or ((select hive_private.my_role()) = 'beekeeper' and created_by = (select auth.uid())))
  with check ((select hive_private.my_role()) = 'manager'
         or ((select hive_private.my_role()) = 'beekeeper' and created_by = (select auth.uid())));

commit;
