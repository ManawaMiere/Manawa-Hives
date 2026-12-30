-- Puts the database back to 001, DELETING ALL HIVE COUNTS and the watching
-- notes. Stops with an error, changing nothing, if any hive has no label.
begin;
alter table public.hive_hives alter column label_number set not null;
alter table public.hive_hives
  drop constraint hive_hives_named, drop column description, drop column watching, drop column watch_reason;
drop table public.hive_counts;
commit;
