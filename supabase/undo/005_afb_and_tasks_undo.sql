-- Puts the database back to 004, DELETING ALL AFB FINDS, TASKS AND SETTINGS.
begin;
drop table public.hive_afb, public.hive_tasks, public.hive_settings;
drop function hive_private.afb_rules(), hive_private.task_rules();
commit;
