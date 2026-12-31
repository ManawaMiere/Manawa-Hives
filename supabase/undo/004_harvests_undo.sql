-- Puts the database back to 003, DELETING ALL HARVESTS, THE LIST OF FILES MADE,
-- AND THE HONEY TYPE AND BLEND LISTS.
begin;
drop table public.hive_exports, public.hive_harvests;
drop function hive_private.keep_as_made();
delete from public.hive_lists where kind in ('honey_type', 'blend');
alter table public.hive_lists drop constraint hive_lists_kind_check,
  add constraint hive_lists_kind_check check (kind in ('treatment', 'feed', 'problem'));
commit;
