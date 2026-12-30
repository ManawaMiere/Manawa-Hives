# Manawa Hives

Hive records for the field. Work in progress: v0.1 has sign-in and user management only.

**Code only.** Never put apiary names, GPS positions, people, emails, passwords or secret keys in this repository. Tests use invented names.

- `npm install`, then `npm test` runs every test, with no internet or live database needed.
- `npm run build` makes `index.html`, the whole app in one file. Edit `src/`, never `index.html`.
- `supabase/migrations` holds the database tables and access rules. `supabase/functions/hive-users` creates and changes logins.
- `supabase/undo` deletes all hive data. Do not run it on the live project without a backup.
