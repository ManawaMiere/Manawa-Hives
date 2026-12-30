-- What crew record in the field: visits, treatments, feeds and photos, plus
-- the lists they choose from. Each record belongs to a site, and to a single
-- hive only when one was chosen. The site is kept on the record itself, so a
-- hive that moves later doesn't take its history to the new place.

begin;

create table public.hive_visits (
  id            uuid primary key,
  created_at    timestamptz not null default now(),
  created_by    uuid not null references public.hive_members (user_id),
  changed_at    timestamptz not null default now(),
  changed_by    uuid not null references public.hive_members (user_id),
  received_at   timestamptz not null default now(),
  archived_at   timestamptz,
  apiary_id     uuid not null references public.hive_apiaries (id),
  hive_id       uuid references public.hive_hives (id),
  -- One day's grace on every "not in the future" date: the server runs on
  -- UTC and New Zealand is ahead of it.
  visited_on    date not null check (visited_on <= current_date + 1),
  hives_checked smallint check (hives_checked between 0 and 2000),
  problems      text[] not null default '{}' check (cardinality(problems) <= 20),
  queen         text check (queen in ('seen', 'not_seen')),
  eggs          text check (eggs in ('yes', 'no')),
  brood         text check (brood in ('good', 'patchy', 'none')),
  strength      smallint check (strength between 1 and 5),
  temper        text check (temper in ('calm', 'nervous', 'aggressive')),
  stores        text check (stores in ('good', 'low', 'none')),
  notes         text check (length(notes) <= 5000)
);

create table public.hive_treatments (
  id            uuid primary key,
  created_at    timestamptz not null default now(),
  created_by    uuid not null references public.hive_members (user_id),
  changed_at    timestamptz not null default now(),
  changed_by    uuid not null references public.hive_members (user_id),
  received_at   timestamptz not null default now(),
  archived_at   timestamptz,
  apiary_id     uuid not null references public.hive_apiaries (id),
  hive_id       uuid references public.hive_hives (id),
  visit_id      uuid references public.hive_visits (id),
  -- The name at the time, so renaming a list entry doesn't rewrite history.
  product       text not null check (btrim(product) <> '' and length(product) <= 100),
  batch         text check (length(batch) <= 100),
  hives_treated smallint check (hives_treated between 0 and 2000),
  date_in       date not null check (date_in <= current_date + 1),
  -- From the product label, entered by a person. Blank for treatments that
  -- have nothing to take out. More than a year is a typing mistake.
  due_out       date check (due_out between date_in and date_in + 366),
  date_out      date check (date_out >= date_in and date_out <= current_date + 1),
  note          text check (length(note) <= 2000)
);

create table public.hive_feeds (
  id          uuid primary key,
  created_at  timestamptz not null default now(),
  created_by  uuid not null references public.hive_members (user_id),
  changed_at  timestamptz not null default now(),
  changed_by  uuid not null references public.hive_members (user_id),
  received_at timestamptz not null default now(),
  archived_at timestamptz,
  apiary_id   uuid not null references public.hive_apiaries (id),
  hive_id     uuid references public.hive_hives (id),
  visit_id    uuid references public.hive_visits (id),
  feed        text not null check (btrim(feed) <> '' and length(feed) <= 100),
  amount      numeric(8, 2) check (amount > 0),
  unit        text check (unit in ('L', 'kg', 'g', 'each')),
  hives_fed   smallint check (hives_fed between 0 and 2000),
  fed_on      date not null check (fed_on <= current_date + 1),
  note        text check (length(note) <= 2000),
  check ((amount is null) = (unit is null))
);

-- The picture itself is in the hive-photos store, named after this id.
create table public.hive_photos (
  id          uuid primary key,
  created_at  timestamptz not null default now(),
  created_by  uuid not null references public.hive_members (user_id),
  changed_at  timestamptz not null default now(),
  changed_by  uuid not null references public.hive_members (user_id),
  received_at timestamptz not null default now(),
  archived_at timestamptz,
  apiary_id   uuid not null references public.hive_apiaries (id),
  hive_id     uuid references public.hive_hives (id),
  visit_id    uuid references public.hive_visits (id),
  taken_at    timestamptz not null,
  bytes       integer not null check (bytes between 1 and 1048576),
  caption     text check (length(caption) <= 500)
);

create table public.hive_lists (
  id          uuid primary key,
  created_at  timestamptz not null default now(),
  created_by  uuid not null references public.hive_members (user_id),
  changed_at  timestamptz not null default now(),
  changed_by  uuid not null references public.hive_members (user_id),
  received_at timestamptz not null default now(),
  archived_at timestamptz,
  kind        text not null check (kind in ('treatment', 'feed', 'problem')),
  name        text not null check (btrim(name) <> '' and length(name) <= 100),
  place       smallint not null default 0,
  active      boolean not null default true
);
create unique index hive_lists_live on public.hive_lists (kind, lower(btrim(name))) where archived_at is null;

create index hive_visits_apiary on public.hive_visits (apiary_id, visited_on desc);
create index hive_visits_hive on public.hive_visits (hive_id);
create index hive_treatments_apiary on public.hive_treatments (apiary_id, date_in desc);
create index hive_treatments_hive on public.hive_treatments (hive_id);
create index hive_treatments_visit on public.hive_treatments (visit_id);
create index hive_feeds_apiary on public.hive_feeds (apiary_id, fed_on desc);
create index hive_feeds_hive on public.hive_feeds (hive_id);
create index hive_feeds_visit on public.hive_feeds (visit_id);
create index hive_photos_apiary on public.hive_photos (apiary_id);
create index hive_photos_hive on public.hive_photos (hive_id);
create index hive_photos_visit on public.hive_photos (visit_id);
create index hive_visits_received on public.hive_visits (received_at);
create index hive_treatments_received on public.hive_treatments (received_at);
create index hive_feeds_received on public.hive_feeds (received_at);
create index hive_photos_received on public.hive_photos (received_at);
create index hive_lists_received on public.hive_lists (received_at);

create trigger hive_before_save before insert or update on public.hive_visits for each row execute function hive_private.before_save();
create trigger hive_before_save before insert or update on public.hive_treatments for each row execute function hive_private.before_save();
create trigger hive_before_save before insert or update on public.hive_feeds for each row execute function hive_private.before_save();
create trigger hive_before_save before insert or update on public.hive_photos for each row execute function hive_private.before_save();
create trigger hive_before_save before insert or update on public.hive_lists for each row execute function hive_private.before_save();

-- ---------------------------------------------------------------- access

alter table public.hive_visits     enable row level security;
alter table public.hive_treatments enable row level security;
alter table public.hive_feeds      enable row level security;
alter table public.hive_photos     enable row level security;
alter table public.hive_lists      enable row level security;

revoke all on public.hive_visits, public.hive_treatments, public.hive_feeds, public.hive_photos, public.hive_lists
  from public, anon, authenticated, service_role;
grant select, insert, update on public.hive_visits, public.hive_treatments, public.hive_feeds, public.hive_photos, public.hive_lists
  to authenticated;

create policy hive_visits_read on public.hive_visits for select to authenticated
  using ((select hive_private.my_role()) is not null);
create policy hive_visits_add on public.hive_visits for insert to authenticated
  with check ((select hive_private.my_role()) in ('manager', 'beekeeper'));
create policy hive_visits_change on public.hive_visits for update to authenticated
  using ((select hive_private.my_role()) = 'manager' or ((select hive_private.my_role()) = 'beekeeper' and created_by = (select auth.uid())))
  with check ((select hive_private.my_role()) = 'manager' or ((select hive_private.my_role()) = 'beekeeper' and created_by = (select auth.uid())));

-- Any beekeeper may change a treatment: the person taking strips out is often
-- not the one who put them in.
create policy hive_treatments_read on public.hive_treatments for select to authenticated
  using ((select hive_private.my_role()) is not null);
create policy hive_treatments_add on public.hive_treatments for insert to authenticated
  with check ((select hive_private.my_role()) in ('manager', 'beekeeper'));
create policy hive_treatments_change on public.hive_treatments for update to authenticated
  using ((select hive_private.my_role()) in ('manager', 'beekeeper'))
  with check ((select hive_private.my_role()) in ('manager', 'beekeeper'));

create policy hive_feeds_read on public.hive_feeds for select to authenticated
  using ((select hive_private.my_role()) is not null);
create policy hive_feeds_add on public.hive_feeds for insert to authenticated
  with check ((select hive_private.my_role()) in ('manager', 'beekeeper'));
create policy hive_feeds_change on public.hive_feeds for update to authenticated
  using ((select hive_private.my_role()) = 'manager' or ((select hive_private.my_role()) = 'beekeeper' and created_by = (select auth.uid())))
  with check ((select hive_private.my_role()) = 'manager' or ((select hive_private.my_role()) = 'beekeeper' and created_by = (select auth.uid())));

create policy hive_photos_read on public.hive_photos for select to authenticated
  using ((select hive_private.my_role()) is not null);
create policy hive_photos_add on public.hive_photos for insert to authenticated
  with check ((select hive_private.my_role()) in ('manager', 'beekeeper'));
create policy hive_photos_change on public.hive_photos for update to authenticated
  using ((select hive_private.my_role()) = 'manager' or ((select hive_private.my_role()) = 'beekeeper' and created_by = (select auth.uid())))
  with check ((select hive_private.my_role()) = 'manager' or ((select hive_private.my_role()) = 'beekeeper' and created_by = (select auth.uid())));

create policy hive_lists_read on public.hive_lists for select to authenticated
  using ((select hive_private.my_role()) is not null);
create policy hive_lists_add on public.hive_lists for insert to authenticated
  with check ((select hive_private.my_role()) = 'manager');
create policy hive_lists_change on public.hive_lists for update to authenticated
  using ((select hive_private.my_role()) = 'manager')
  with check ((select hive_private.my_role()) = 'manager');

-- ---------------------------------------------------------------- photo files

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('hive-photos', 'hive-photos', false, 1048576, array['image/jpeg']);

-- Files are named <photo id>.jpg. There is no change or delete policy, so
-- nobody can replace or remove a picture from the app.
create policy hive_photo_files_read on storage.objects for select to authenticated
  using (bucket_id = 'hive-photos' and (select hive_private.my_role()) is not null);
create policy hive_photo_files_add on storage.objects for insert to authenticated
  with check (bucket_id = 'hive-photos' and (select hive_private.my_role()) in ('manager', 'beekeeper')
    and name ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\.jpg$');

commit;
