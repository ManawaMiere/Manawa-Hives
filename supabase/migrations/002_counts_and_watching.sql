-- Whole-site hive counts, and single hives that don't need a label.
-- Most sites are recorded as a whole. A single hive gets its own record only
-- when it needs watching, and may be known by where it sits.

begin;

-- One row per count, so older numbers are kept. The newest counted_on is the
-- site's current number. Kept apart from hive_apiaries because beekeepers
-- count hives but only managers change a site.
create table public.hive_counts (
  id          uuid primary key,
  created_at  timestamptz not null default now(),
  created_by  uuid not null references public.hive_members (user_id),
  changed_at  timestamptz not null default now(),
  changed_by  uuid not null references public.hive_members (user_id),
  received_at timestamptz not null default now(),
  archived_at timestamptz,
  apiary_id   uuid not null references public.hive_apiaries (id),
  hive_count  smallint not null check (hive_count between 0 and 2000),
  -- A date years ahead would stay "newest" for ever. One day's grace because
  -- the server runs on UTC and New Zealand is ahead of it.
  counted_on  date not null check (counted_on <= current_date + 1),
  note        text check (length(note) <= 2000)
);
create index hive_counts_apiary on public.hive_counts (apiary_id, counted_on desc);
create index hive_counts_received on public.hive_counts (received_at);

create trigger hive_before_save before insert or update on public.hive_counts
  for each row execute function hive_private.before_save();

alter table public.hive_counts enable row level security;
revoke all on public.hive_counts from public, anon, authenticated, service_role;
grant select, insert, update on public.hive_counts to authenticated;

create policy hive_counts_read on public.hive_counts for select to authenticated
  using ((select hive_private.my_role()) is not null);
create policy hive_counts_add on public.hive_counts for insert to authenticated
  with check ((select hive_private.my_role()) in ('manager', 'beekeeper'));
create policy hive_counts_change on public.hive_counts for update to authenticated
  using ((select hive_private.my_role()) = 'manager'
         or ((select hive_private.my_role()) = 'beekeeper' and created_by = (select auth.uid())))
  with check ((select hive_private.my_role()) = 'manager'
         or ((select hive_private.my_role()) = 'beekeeper' and created_by = (select auth.uid())));

alter table public.hive_hives
  alter column label_number drop not null,
  add column description  text check (btrim(description) <> '' and length(description) <= 500),
  add column watching     boolean not null default false,
  add column watch_reason text check (length(watch_reason) <= 500),
  add constraint hive_hives_named check (label_number is not null or description is not null);

commit;
