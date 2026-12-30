-- Puts the database back to 002, DELETING ALL VISITS, TREATMENTS, FEEDS,
-- PHOTO RECORDS AND LISTS.
--
-- First empty and delete the hive-photos store in the Supabase dashboard
-- (Storage). Supabase doesn't allow that from a script. Until it is gone this
-- stops with an error and changes nothing.
begin;
do $$ begin
  if exists (select 1 from storage.buckets where id = 'hive-photos') then
    raise exception 'Delete the hive-photos store in the dashboard first.';
  end if;
end $$;
drop policy hive_photo_files_read on storage.objects;
drop policy hive_photo_files_add on storage.objects;
drop table public.hive_photos, public.hive_feeds, public.hive_treatments, public.hive_visits, public.hive_lists;
commit;
