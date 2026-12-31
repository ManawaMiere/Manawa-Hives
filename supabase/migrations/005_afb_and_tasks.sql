-- AFB finds, tasks, and the settings the HiveHub sheets and yearly reminders
-- use. Touches only hive_ tables. Undo: supabase/undo/005_afb_and_tasks_undo.sql
begin;

create table public.hive_afb (
  id           uuid primary key,
  created_at   timestamptz not null default now(),
  created_by   uuid not null references public.hive_members (user_id),
  changed_at   timestamptz not null default now(),
  changed_by   uuid not null references public.hive_members (user_id),
  received_at  timestamptz not null default now(),
  archived_at  timestamptz,
  apiary_id    uuid not null references public.hive_apiaries (id),
  hive_id      uuid references public.hive_hives (id),
  stage        text not null check (stage in ('suspected', 'confirmed', 'ruled_out')),
  -- One day's grace on every date: the server runs on UTC and New Zealand is
  -- ahead of it.
  suspected_on date not null check (suspected_on <= current_date + 1),
  -- The day someone knew it was AFB. The 7 days to report run from here, so
  -- it is always entered by a person.
  known_on     date check (known_on >= suspected_on and known_on <= current_date + 1),
  hives        smallint check (hives between 1 and 2000),
  destroyed_on date check (destroyed_on >= suspected_on and destroyed_on <= current_date + 1),
  reported_on  date check (reported_on <= current_date + 1),
  reported_by  text check (btrim(reported_by) <> '' and length(reported_by) <= 100),
  severity     text check (severity in ('light', 'moderate', 'heavy')),
  robbed_out   boolean,
  source_note  text check (length(source_note) <= 2000),
  notes        text check (length(notes) <= 5000),
  check (stage <> 'confirmed' or (known_on is not null and hives is not null)),
  check (reported_on is null or (known_on is not null and reported_on >= known_on)),
  check ((reported_on is null) = (reported_by is null))
);
create index hive_afb_apiary on public.hive_afb (apiary_id);
create index hive_afb_hive on public.hive_afb (hive_id);
create index hive_afb_received on public.hive_afb (received_at);

create table public.hive_tasks (
  id          uuid primary key,
  created_at  timestamptz not null default now(),
  created_by  uuid not null references public.hive_members (user_id),
  changed_at  timestamptz not null default now(),
  changed_by  uuid not null references public.hive_members (user_id),
  received_at timestamptz not null default now(),
  archived_at timestamptz,
  what        text not null check (btrim(what) <> '' and length(what) <= 500),
  apiary_id   uuid references public.hive_apiaries (id),
  hive_id     uuid references public.hive_hives (id),
  for_user    uuid references public.hive_members (user_id),
  due_on      date not null,
  done_on     date check (done_on <= current_date + 1),
  done_by     uuid references public.hive_members (user_id),
  notes       text check (length(notes) <= 5000)
);
create index hive_tasks_apiary on public.hive_tasks (apiary_id);
create index hive_tasks_hive on public.hive_tasks (hive_id);
create index hive_tasks_received on public.hive_tasks (received_at);

-- One row for the whole business, always with this id. "dates" holds yearly
-- dates a manager has changed, "done" the last year each was marked as done.
create table public.hive_settings (
  id                  uuid primary key check (id = '5f0a1c00-0000-4000-8000-0000000009e7'),
  created_at          timestamptz not null default now(),
  created_by          uuid not null references public.hive_members (user_id),
  changed_at          timestamptz not null default now(),
  changed_by          uuid not null references public.hive_members (user_id),
  received_at         timestamptz not null default now(),
  archived_at         timestamptz,
  beekeeper_name      text check (length(beekeeper_name) <= 200),
  registration_number text check (length(registration_number) <= 50),
  company             text check (length(company) <= 200),
  address             text check (length(address) <= 500),
  phone               text check (length(phone) <= 50),
  email               text check (length(email) <= 200),
  deca                boolean,
  dates               jsonb not null default '{}' check (jsonb_typeof(dates) = 'object' and length(dates::text) <= 5000),
  done                jsonb not null default '{}' check (jsonb_typeof(done) = 'object' and length(done::text) <= 5000),
  dates_checked       date check (dates_checked <= current_date + 1)
);

-- ---------------------------------------------------------------- rules

-- These run after hive_before_save (triggers go in name order). That one has
-- already turned a repeat, or an edit that arrived too late, back into the
-- saved row, so "nothing changed" passes here.

-- A beekeeper can report a suspicion and add to it. What it turned out to be,
-- and what was done about it, is a manager's to say.
create function hive_private.afb_rules() returns trigger
language plpgsql set search_path = '' as $$
begin
  if auth.uid() is null or hive_private.my_role() = 'manager' then return new; end if;
  if tg_op = 'UPDATE' then
    if new is not distinct from old then return new; end if;
    if old.stage <> 'suspected' then
      raise exception 'Only a manager can change this find now.' using errcode = '42501';
    end if;
  end if;
  if new.stage <> 'suspected' or new.known_on is not null or new.destroyed_on is not null or new.reported_on is not null then
    raise exception 'Only a manager can confirm or close an AFB find.' using errcode = '42501';
  end if;
  return new;
end
$$;

-- Anyone may mark a task done or not done. The login says who did it.
create function hive_private.task_rules() returns trigger
language plpgsql set search_path = '' as $$
declare
  free text[] := array['done_on', 'done_by', 'changed_at', 'changed_by', 'received_at'];
begin
  if tg_op = 'UPDATE' and auth.uid() is not null and new is distinct from old
     and hive_private.my_role() is distinct from 'manager' and old.created_by <> auth.uid()
     and to_jsonb(new) - free <> to_jsonb(old) - free then
    raise exception 'Only the person who added a task, or a manager, can change it.' using errcode = '42501';
  end if;
  if new.done_on is null then
    new.done_by := null;
  elsif tg_op = 'UPDATE' and old.done_on is not null then
    new.done_by := old.done_by;
  else
    new.done_by := coalesce(auth.uid(), new.done_by);
  end if;
  return new;
end
$$;
revoke all on function hive_private.afb_rules(), hive_private.task_rules() from public, anon, authenticated, service_role;

create trigger hive_before_save before insert or update on public.hive_afb for each row execute function hive_private.before_save();
create trigger hive_rules before insert or update on public.hive_afb for each row execute function hive_private.afb_rules();
create trigger hive_before_save before insert or update on public.hive_tasks for each row execute function hive_private.before_save();
create trigger hive_rules before insert or update on public.hive_tasks for each row execute function hive_private.task_rules();
create trigger hive_before_save before insert or update on public.hive_settings for each row execute function hive_private.before_save();

-- ---------------------------------------------------------------- access

alter table public.hive_afb      enable row level security;
alter table public.hive_tasks    enable row level security;
alter table public.hive_settings enable row level security;

revoke all on public.hive_afb, public.hive_tasks, public.hive_settings from public, anon, authenticated, service_role;
grant select, insert, update on public.hive_afb, public.hive_tasks, public.hive_settings to authenticated;

create policy hive_afb_read on public.hive_afb for select to authenticated
  using ((select hive_private.my_role()) is not null);
create policy hive_afb_add on public.hive_afb for insert to authenticated
  with check ((select hive_private.my_role()) in ('manager', 'beekeeper'));
create policy hive_afb_change on public.hive_afb for update to authenticated
  using ((select hive_private.my_role()) = 'manager' or ((select hive_private.my_role()) = 'beekeeper' and created_by = (select auth.uid())))
  with check ((select hive_private.my_role()) = 'manager' or ((select hive_private.my_role()) = 'beekeeper' and created_by = (select auth.uid())));

create policy hive_tasks_read on public.hive_tasks for select to authenticated
  using ((select hive_private.my_role()) is not null);
create policy hive_tasks_add on public.hive_tasks for insert to authenticated
  with check ((select hive_private.my_role()) in ('manager', 'beekeeper'));
create policy hive_tasks_change on public.hive_tasks for update to authenticated
  using ((select hive_private.my_role()) in ('manager', 'beekeeper'))
  with check ((select hive_private.my_role()) in ('manager', 'beekeeper'));

create policy hive_settings_read on public.hive_settings for select to authenticated
  using ((select hive_private.my_role()) = 'manager');
create policy hive_settings_add on public.hive_settings for insert to authenticated
  with check ((select hive_private.my_role()) = 'manager');
create policy hive_settings_change on public.hive_settings for update to authenticated
  using ((select hive_private.my_role()) = 'manager')
  with check ((select hive_private.my_role()) = 'manager');

commit;
