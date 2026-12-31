-- Harvests, and a record of each file made from them for Harvest Decs.
-- Touches only hive_ tables. Undo: supabase/undo/004_harvests_undo.sql
begin;

-- One line is one site, one honey type, one box type and one pallet.
create table public.hive_harvests (
  id           uuid primary key,
  created_at   timestamptz not null default now(),
  created_by   uuid not null references public.hive_members (user_id),
  changed_at   timestamptz not null default now(),
  changed_by   uuid not null references public.hive_members (user_id),
  received_at  timestamptz not null default now(),
  archived_at  timestamptz,
  apiary_id    uuid not null references public.hive_apiaries (id),
  -- One day's grace: the server runs on UTC and New Zealand is ahead of it.
  harvested_on date not null check (harvested_on <= current_date + 1),
  honey_type   text not null check (btrim(honey_type) <> '' and length(honey_type) <= 100),
  blend        text check (btrim(blend) <> '' and length(blend) <= 100),
  box_type     text not null check (box_type in ('FD', '3/4')),
  boxes        smallint not null check (boxes between 1 and 2000),
  hives        smallint check (hives between 0 and 2000),
  -- Harvest Decs treats "n1" and "N1 " as two more pallets, so there is one
  -- way to write each. Blank until the pallet is known.
  pallet       text check (pallet <> '' and pallet = upper(btrim(pallet)) and length(pallet) <= 50),
  quarantine   boolean not null default false,
  rmp_id       text not null default 'MNZ01' check (btrim(rmp_id) <> '' and length(rmp_id) <= 50),
  note         text check (length(note) <= 2000)
);
create index hive_harvests_apiary on public.hive_harvests (apiary_id, harvested_on desc);
create index hive_harvests_received on public.hive_harvests (received_at);

-- "lines" holds each harvest exactly as the file said it, so a change made
-- afterwards can be seen and put right in Harvest Decs by hand.
create table public.hive_exports (
  id          uuid primary key,
  created_at  timestamptz not null default now(),
  created_by  uuid not null references public.hive_members (user_id),
  changed_at  timestamptz not null default now(),
  changed_by  uuid not null references public.hive_members (user_id),
  received_at timestamptz not null default now(),
  archived_at timestamptz,
  file_name   text not null check (btrim(file_name) <> '' and length(file_name) <= 200),
  lines       jsonb not null check (case when jsonb_typeof(lines) = 'array' then jsonb_array_length(lines) between 1 and 2000 else false end)
);
create index hive_exports_received on public.hive_exports (received_at);

-- A file that has been made can't be unmade. Sending the same one again, after
-- a dropped connection, is fine and changes nothing.
create function hive_private.keep_as_made() returns trigger
language plpgsql set search_path = '' as $$
begin
  if (new.file_name, new.lines, new.archived_at) is distinct from (old.file_name, old.lines, old.archived_at) then
    raise exception 'The record of a file can''t be changed.' using errcode = '42501';
  end if;
  return old;
end
$$;
revoke all on function hive_private.keep_as_made() from public, anon, authenticated, service_role;

create trigger hive_before_save before insert or update on public.hive_harvests for each row execute function hive_private.before_save();
create trigger hive_before_save before insert on public.hive_exports for each row execute function hive_private.before_save();
create trigger hive_keep_as_made before update on public.hive_exports for each row execute function hive_private.keep_as_made();

alter table public.hive_lists drop constraint hive_lists_kind_check,
  add constraint hive_lists_kind_check check (kind in ('treatment', 'feed', 'problem', 'honey_type', 'blend'));

-- ---------------------------------------------------------------- access

alter table public.hive_harvests enable row level security;
alter table public.hive_exports  enable row level security;

revoke all on public.hive_harvests, public.hive_exports from public, anon, authenticated, service_role;
grant select, insert, update on public.hive_harvests, public.hive_exports to authenticated;

create policy hive_harvests_read on public.hive_harvests for select to authenticated
  using ((select hive_private.my_role()) is not null);
create policy hive_harvests_add on public.hive_harvests for insert to authenticated
  with check ((select hive_private.my_role()) in ('manager', 'beekeeper'));
create policy hive_harvests_change on public.hive_harvests for update to authenticated
  using ((select hive_private.my_role()) = 'manager' or ((select hive_private.my_role()) = 'beekeeper' and created_by = (select auth.uid())))
  with check ((select hive_private.my_role()) = 'manager' or ((select hive_private.my_role()) = 'beekeeper' and created_by = (select auth.uid())));

-- The app saves with "insert, or update if it is there", which needs both
-- permissions. The trigger above is what stops a change.
create policy hive_exports_read on public.hive_exports for select to authenticated
  using ((select hive_private.my_role()) = 'manager');
create policy hive_exports_add on public.hive_exports for insert to authenticated
  with check ((select hive_private.my_role()) = 'manager');
create policy hive_exports_change on public.hive_exports for update to authenticated
  using ((select hive_private.my_role()) = 'manager')
  with check ((select hive_private.my_role()) = 'manager');

commit;
