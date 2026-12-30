// A throwaway Postgres in memory that behaves like the live Supabase project,
// so access rules are tested without touching real data.
//
// The live project hands every NEW table in "public" to signed-out visitors
// (role anon) by default. That is copied here on purpose: if a migration
// forgets to take that access away, a test fails.
'use strict';
const fs = require('fs');
const path = require('path');
const { PGlite } = require('@electric-sql/pglite');

const SQL = path.join(__dirname, '..', '..', 'supabase');
// Every migration in order, each with the script that undoes it.
const MIGRATIONS = fs.readdirSync(path.join(SQL, 'migrations')).filter((f) => f.endsWith('.sql')).sort().map((f) => ({
  name: f.replace('.sql', ''),
  up: fs.readFileSync(path.join(SQL, 'migrations', f), 'utf8'),
  undo: fs.readFileSync(path.join(SQL, 'undo', f.replace('.sql', '_undo.sql')), 'utf8'),
}));

const uid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const USERS = { manager: uid(1), beekeeper: uid(2), beekeeper2: uid(3), viewer: uid(4), outsider: uid(5) };

async function bareDb() {
  // Dates come back as plain text, like the live project's.
  const pg = new PGlite({ parsers: { 1082: (day) => day } });
  await pg.exec(`
    create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
    grant usage on schema public to anon, authenticated, service_role;
    alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
    alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
    alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
    create schema auth; grant usage on schema auth to anon, authenticated, service_role;
    create table auth.users (id uuid primary key);
    create function auth.uid() returns uuid language sql stable as
      $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    -- Supabase's file store: one row per file, guarded by policies like any table.
    create schema storage; grant usage on schema storage to anon, authenticated, service_role;
    create table storage.buckets (id text primary key, name text not null, public boolean default false, file_size_limit bigint, allowed_mime_types text[]);
    create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text references storage.buckets (id), name text, owner_id text default auth.uid()::text, unique (bucket_id, name));
    alter table storage.objects enable row level security; alter table storage.buckets enable row level security;
    grant all on storage.objects, storage.buckets to anon, authenticated, service_role;
    insert into storage.buckets (id, name) values ('someone-elses', 'someone-elses');
    create table public.honey_records (id int primary key);  -- stands in for Shed Records
    insert into public.honey_records values (1);`);
  for (const id of Object.values(USERS)) await pg.query('insert into auth.users values ($1)', [id]);
  return pg;
}

// Runs fn as one kind of caller, then always returns to the owner.
async function runAs(pg, role, userId, fn) {
  await pg.query(`select set_config('request.jwt.claim.sub', $1, false)`, [userId || '']);
  await pg.exec(`set role ${role}`);
  try { return await fn(async (sql, args) => (await pg.query(sql, args)).rows); }
  finally {
    await pg.exec('reset role');
    await pg.query(`select set_config('request.jwt.claim.sub', '', false)`);
  }
}

async function freshDb() {
  const pg = await bareDb();
  for (const m of MIGRATIONS) await pg.exec(m.up);
  const add = (name, role) => pg.query(
    'insert into public.hive_members (user_id, display_name, role) values ($1, $2, $3)', [USERS[name], name, role]);
  await add('manager', 'manager'); await add('beekeeper', 'beekeeper');
  await add('beekeeper2', 'beekeeper'); await add('viewer', 'viewer');
  return {
    pg,
    owner: async (sql, args) => (await pg.query(sql, args)).rows,
    as: (name, fn) => runAs(pg, 'authenticated', USERS[name], fn),
    asVisitor: (fn) => runAs(pg, 'anon', null, fn),
    asServer: (fn) => runAs(pg, 'service_role', null, fn),
  };
}

module.exports = { freshDb, bareDb, USERS, uid, MIGRATIONS };
