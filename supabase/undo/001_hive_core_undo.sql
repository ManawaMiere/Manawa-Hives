-- Removes everything 001_hive_core.sql added, INCLUDING ALL HIVE RECORDS.
-- Export the data first. Never run this on the live project without a backup.
begin;
drop table public.hive_changes, public.hive_moves, public.hive_hives, public.hive_apiaries, public.hive_members;
drop function hive_private.before_save(), hive_private.keep_a_manager(), hive_private.my_role();
drop schema hive_private;
commit;
