# Manawa Hives

Hive records for the field, with or without signal. Work in progress.

**Code only.** Never put apiary names, GPS positions, people, emails, passwords or secret keys in this repository. Tests use invented names.

- `npm install`, then `npm test` runs every test, with no internet or live database needed.
- `npm run build` makes `index.html` (the whole app) and `sw.js` (which keeps a copy on each device). Edit `src/`, never those two.
- `supabase/migrations` holds the database tables and access rules. `supabase/functions/hive-users` creates and changes logins.
- `supabase/undo` deletes all hive data. Do not run it on the live project without a backup.
