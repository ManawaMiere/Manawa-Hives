// Who can see and change what, checked against the database itself.
// All names here are invented.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { freshDb, bareDb, USERS, uid, MIGRATIONS } = require('./helpers/db');

const TABLES = ['hive_members', 'hive_apiaries', 'hive_hives', 'hive_moves', 'hive_changes', 'hive_counts', 'hive_visits', 'hive_treatments', 'hive_feeds', 'hive_photos', 'hive_lists', 'hive_harvests', 'hive_exports', 'hive_afb', 'hive_tasks', 'hive_settings'];
const REFUSED = /permission denied|row-level security/;
const C1 = uid(401);
const A1 = uid(101), A2 = uid(102), H1 = uid(201), M1 = uid(301);
const T0 = '2026-01-01T00:00:00Z', T1 = '2026-01-02T00:00:00Z', T2 = '2026-01-03T00:00:00Z';

const addApiary = (q, id = A1, site = 'Test Site', number = 'X1') => q(
  `insert into public.hive_apiaries (id, created_at, changed_at, source, apiary_number, site_name)
   values ($1, $2, $2, 'Test Source', $3, $4)`, [id, T0, number, site]);
const addHive = (q, id = H1, label = '14') => q(
  `insert into public.hive_hives (id, created_at, changed_at, label_number, apiary_id)
   values ($1, $2, $2, $3, $4)`, [id, T0, label, A1]);
const addMove = (q, id = M1) => q(
  `insert into public.hive_moves (id, created_at, changed_at, hive_id, from_apiary_id, to_apiary_id, moved_on)
   values ($1, $2, $2, $3, $4, $5, '2026-01-01')`, [id, T0, H1, A1, A2]);
const addCount = (q, id = C1, n = 40, on = '2026-01-01') => q(
  `insert into public.hive_counts (id, created_at, changed_at, apiary_id, hive_count, counted_on)
   values ($1, $2, $2, $3, $4, $5)`, [id, T0, A1, n, on]);
const rowsIn = async (q, t) => (await q(`select count(*)::int n from public.${t}`))[0].n;

// Two apiaries, one hive and one move, all made by the manager, plus one
// change so the history table isn't empty.
async function filled() {
  const db = await freshDb();
  await db.as('manager', async (q) => {
    await addApiary(q, A1); await addApiary(q, A2, 'Other Site', 'X2'); await addHive(q); await addMove(q); await addCount(q);
    await q(`update public.hive_hives set notes = 'first', changed_at = $1`, [T1]);
  });
  return db;
}

/* ---- Outsiders ---- */

test('a signed-out visitor is refused on every table, for reading and adding', async () => {
  const db = await filled();
  for (const t of TABLES) {
    await db.asVisitor((q) => assert.rejects(q(`select * from public.${t}`), /permission denied/, t));
    await db.asVisitor((q) => assert.rejects(q(`insert into public.${t} default values`), /permission denied/, t));
  }
});

test('a login that is not a team member reads nothing and cannot add', async () => {
  const db = await filled();
  await db.as('outsider', async (q) => {
    for (const t of TABLES) assert.equal(await rowsIn(q, t), 0, t);
    await assert.rejects(addApiary(q, uid(150), 'Z', 'Z'), REFUSED);
    await assert.rejects(addHive(q, uid(250), 'Z'), REFUSED);
  });
});

test('a member switched off loses access on the next request', async () => {
  const db = await filled();
  await db.as('beekeeper', async (q) => assert.equal(await rowsIn(q, 'hive_hives'), 1));
  await db.owner('update public.hive_members set active = false where user_id = $1', [USERS.beekeeper]);
  await db.as('beekeeper', async (q) => {
    for (const t of TABLES) assert.equal(await rowsIn(q, t), 0, t);
    await assert.rejects(addHive(q, uid(251), 'Z'), REFUSED);
  });
});

/* ---- Reading ---- */

for (const who of ['manager', 'beekeeper', 'viewer']) {
  test(`${who} can read members, apiaries, hives, moves and counts`, async () => {
    const db = await filled();
    await db.as(who, async (q) => {
      assert.equal(await rowsIn(q, 'hive_members'), 4);
      assert.equal(await rowsIn(q, 'hive_apiaries'), 2);
      assert.equal(await rowsIn(q, 'hive_hives'), 1);
      assert.equal(await rowsIn(q, 'hive_moves'), 1);
      assert.equal(await rowsIn(q, 'hive_counts'), 1);
      assert.equal(await rowsIn(q, 'hive_changes'), who === 'manager' ? 1 : 0);
    });
  });
}

/* ---- Adding ---- */

for (const [who, apiary, hive, move] of [['manager', 1, 1, 1], ['beekeeper', 0, 1, 1], ['viewer', 0, 0, 0]]) {
  test(`${who} adding: apiary ${apiary ? 'yes' : 'no'}, hive ${hive ? 'yes' : 'no'}, move ${move ? 'yes' : 'no'}`, async () => {
    const db = await filled();
    await db.as(who, async (q) => {
      const check = (ok, p) => (ok ? assert.doesNotReject(p) : assert.rejects(p, REFUSED));
      await check(apiary, addApiary(q, uid(110), 'New', 'X9'));
      await check(hive, addHive(q, uid(210), '99'));
      await check(move, addMove(q, uid(310)));
    });
  });
}

/* ---- Changing ---- */

async function changed(db, who, table, set) {
  const rows = await db.as(who, (q) => q(`update public.${table} set ${set}, changed_at = $1 returning id`, [T2]));
  return rows.length;
}
for (const [who, apiary, hive, move] of [['manager', 2, 1, 1], ['beekeeper', 0, 1, 0], ['viewer', 0, 0, 0]]) {
  test(`${who} changing another person's records reaches ${apiary} apiaries, ${hive} hives, ${move} moves`, async () => {
    const db = await filled();
    assert.equal(await changed(db, who, 'hive_apiaries', `access_notes = 'n'`), apiary);
    assert.equal(await changed(db, who, 'hive_hives', `notes = 'n'`), hive);
    assert.equal(await changed(db, who, 'hive_moves', `moved_on = '2026-01-05'`), move);
  });
}

test('a beekeeper can change their own move', async () => {
  const db = await filled();
  await db.as('beekeeper', (q) => addMove(q, uid(311)));
  assert.equal(await changed(db, 'beekeeper', 'hive_moves', `moved_on = '2026-01-05'`), 1);
  assert.equal(await changed(db, 'beekeeper2', 'hive_moves', `moved_on = '2026-01-06'`), 0);
});

test('nobody, managers included, can change members or history from the app', async () => {
  const db = await filled();
  for (const who of ['manager', 'beekeeper', 'viewer']) {
    await db.as(who, async (q) => {
      await assert.rejects(q(`update public.hive_members set role = 'manager'`), /permission denied/);
      await assert.rejects(q(`insert into public.hive_members (user_id, display_name, role) values ($1, 'x', 'manager')`, [USERS.outsider]), /permission denied/);
      await assert.rejects(q(`update public.hive_changes set old_row = null`), /permission denied/);
      await assert.rejects(q(`insert into public.hive_changes (table_name, record_id) values ('x', $1)`, [A1]), /permission denied/);
    });
  }
});

test('nobody can delete or empty a table', async () => {
  const db = await filled();
  for (const who of ['manager', 'beekeeper', 'viewer']) {
    await db.as(who, async (q) => {
      for (const t of TABLES) {
        await assert.rejects(q(`delete from public.${t}`), /permission denied/, t);
        await assert.rejects(q(`truncate public.${t} cascade`), /permission denied/, t);
      }
    });
  }
});

/* ---- Archiving ---- */

test('a manager can archive and restore', async () => {
  const db = await filled();
  assert.equal(await changed(db, 'manager', 'hive_hives', `archived_at = now()`), 1);
  assert.ok((await db.owner('select archived_at from public.hive_hives'))[0].archived_at);
  await db.as('manager', (q) => q(`update public.hive_hives set archived_at = null, changed_at = now()`));
  assert.equal((await db.owner('select archived_at from public.hive_hives'))[0].archived_at, null);
});

test('a beekeeper cannot archive a hive, or add one already archived', async () => {
  const db = await filled();
  await assert.rejects(changed(db, 'beekeeper', 'hive_hives', `archived_at = now()`), /Only a manager can archive/);
  await db.as('beekeeper', (q) => assert.rejects(
    q(`insert into public.hive_hives (id, label_number, apiary_id, archived_at) values ($1, '50', $2, now())`, [uid(220), A1]),
    /Only a manager can archive/));
});

test('a beekeeper\'s late edit to an archived hive saves without un-archiving it', async () => {
  const db = await filled();
  await changed(db, 'manager', 'hive_hives', `archived_at = now()`);
  await db.as('beekeeper', (q) => q(`update public.hive_hives set notes = 'late', archived_at = null, changed_at = now()`));
  const [h] = await db.owner('select notes, archived_at from public.hive_hives');
  assert.equal(h.notes, 'late');
  assert.ok(h.archived_at);
});

/* ---- Names and times on records ---- */

test('created_by and changed_by come from the login, whatever the phone sends', async () => {
  const db = await filled();
  await db.as('beekeeper', (q) => q(
    `insert into public.hive_hives (id, label_number, apiary_id, created_by, changed_by) values ($1, '77', $2, $3, $3)`,
    [uid(230), A1, USERS.manager]));
  const read = async () => (await db.owner('select created_by, changed_by from public.hive_hives where id = $1', [uid(230)]))[0];
  assert.deepEqual(await read(), { created_by: USERS.beekeeper, changed_by: USERS.beekeeper });
  await db.as('beekeeper2', (q) => q(
    `update public.hive_hives set notes = 'x', created_by = $1, changed_by = $1, changed_at = now() + interval '1 second' where id = $2`, [USERS.manager, uid(230)]));
  assert.deepEqual(await read(), { created_by: USERS.beekeeper, changed_by: USERS.beekeeper2 });
});

test('id and created_at never change after the first save', async () => {
  const db = await filled();
  await db.as('manager', (q) => q(`update public.hive_apiaries set id = $1, created_at = now(), site_name = 'Renamed', changed_at = $2 where id = $3`, [uid(199), T2, A2]));
  const [a] = await db.owner(`select id, created_at from public.hive_apiaries where site_name = 'Renamed'`);
  assert.equal(a.id, A2);
  assert.equal(a.created_at.toISOString(), new Date(T0).toISOString());
});

test('a phone with its date set ahead cannot win for ever', async () => {
  const db = await filled();
  await db.as('beekeeper', (q) => q(`update public.hive_hives set notes = 'from 2099', changed_at = '2099-01-01'`));
  const [h] = await db.owner('select changed_at <= now() ok from public.hive_hives');
  assert.equal(h.ok, true);
  await db.as('manager', (q) => q(`update public.hive_hives set notes = 'later', changed_at = now()`));
  assert.equal((await db.owner('select notes from public.hive_hives'))[0].notes, 'later');
});

/* ---- Two people editing ---- */

test('a newer edit wins and the old version is kept', async () => {
  const db = await filled();
  await db.owner('truncate public.hive_changes');
  await db.as('beekeeper', (q) => q(`update public.hive_hives set notes = 'second', changed_at = $1`, [T2]));
  assert.equal((await db.owner('select notes from public.hive_hives'))[0].notes, 'second');
  const [c] = await db.owner('select * from public.hive_changes');
  assert.equal(c.old_row.notes, 'first');
  assert.equal(c.rejected_row, null);
  assert.equal(c.table_name, 'hive_hives');
  assert.equal(c.record_id, H1);
  assert.equal(c.changed_by, USERS.beekeeper);
});

test('an older edit arriving late loses, but is kept', async () => {
  const db = await filled();
  await db.owner('truncate public.hive_changes');
  await db.as('beekeeper', (q) => q(`update public.hive_hives set notes = 'stale', changed_at = $1`, [T0]));
  assert.equal((await db.owner('select notes from public.hive_hives'))[0].notes, 'first');
  const [c] = await db.owner('select * from public.hive_changes');
  assert.equal(c.rejected_row.notes, 'stale');
  assert.equal(c.changed_by, USERS.beekeeper);
});

test('the same record sent twice is stored once, with no error and no history', async () => {
  const db = await filled();
  await db.owner('truncate public.hive_changes');
  const send = (q) => q(
    `insert into public.hive_hives (id, created_at, changed_at, label_number, apiary_id, notes) values ($1, $2, $2, '60', $3, 'hi')
     on conflict (id) do update set label_number = excluded.label_number, apiary_id = excluded.apiary_id, notes = excluded.notes,
       changed_at = excluded.changed_at, archived_at = excluded.archived_at returning id`, [uid(240), T1, A1]);
  await db.as('beekeeper', async (q) => { assert.equal((await send(q)).length, 1); assert.equal((await send(q)).length, 1); });
  assert.equal((await db.owner(`select count(*)::int n from public.hive_hives where label_number = '60'`))[0].n, 1);
  assert.equal((await db.owner('select count(*)::int n from public.hive_changes'))[0].n, 0);
});

/* ---- Duplicates and bad values ---- */

test('one live hive per label, and the label is free again after archiving', async () => {
  const db = await filled();
  await db.as('manager', async (q) => {
    await assert.rejects(addHive(q, uid(260), ' 14 '), /hive_hives_label_live/);
    await q(`update public.hive_hives set archived_at = now(), changed_at = $1 where id = $2`, [T2, H1]);
    await assert.doesNotReject(addHive(q, uid(260), '14'));
  });
});

test('sites may share source and number, but not the site name too', async () => {
  const db = await filled();
  await db.as('manager', async (q) => {
    await assert.doesNotReject(addApiary(q, uid(160), 'Test Site West', 'X1'));
    await assert.rejects(addApiary(q, uid(161), ' test site ', 'x1'), /hive_apiaries_site_live/);
  });
});

test('impossible values are refused', async () => {
  const db = await filled();
  await db.as('manager', async (q) => {
    const bad = (t, set) => assert.rejects(q(`update public.${t} set ${set}, changed_at = now()`), /check constraint|invalid input/, set);
    await bad('hive_apiaries', 'lat = -95, lng = 177');
    await bad('hive_apiaries', 'lat = -38.5');
    await bad('hive_apiaries', `site_name = ' '`);
    await bad('hive_hives', `status = 'lost'`);
    await bad('hive_hives', 'queen_year = 26');
    await bad('hive_moves', 'to_apiary_id = from_apiary_id');
  });
});

/* ---- Managers ---- */

test('the last active manager cannot be switched off, demoted or removed', async () => {
  const db = await filled();
  const m = USERS.manager;
  await db.asServer(async (q) => {
    await assert.rejects(q('update public.hive_members set active = false where user_id = $1', [m]), /at least one active manager/);
    await assert.rejects(q(`update public.hive_members set role = 'viewer' where user_id = $1`, [m]), /at least one active manager/);
    await q(`update public.hive_members set role = 'manager' where user_id = $1`, [USERS.beekeeper]);
    await assert.doesNotReject(q('update public.hive_members set active = false where user_id = $1', [m]));
  });
  await assert.rejects(db.owner('delete from public.hive_members where user_id = $1', [USERS.beekeeper]), /at least one active manager/);
});

test('the server function can manage members but not read apiaries', async () => {
  const db = await filled();
  await db.asServer(async (q) => {
    await assert.doesNotReject(q(`insert into public.hive_members (user_id, display_name, role) values ($1, 'New', 'viewer')`, [USERS.outsider]));
    await assert.rejects(q('select * from public.hive_apiaries'), /permission denied/);
  });
});

/* ---- Applying and undoing ---- */

const objects = async (pg) => (await pg.query(`
  select 'rel ' || n.nspname || '.' || c.relname || ' ' || coalesce(c.relacl::text, '') as o from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname !~ '^pg_' and n.nspname <> 'information_schema'
  union all select 'fn ' || n.nspname || '.' || p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname !~ '^pg_' and n.nspname <> 'information_schema'
  union all select 'ns ' || nspname from pg_namespace where nspname !~ '^pg_'
  union all select 'acl ' || defaclacl::text from pg_default_acl
  union all select 'col ' || table_name || '.' || column_name || ' ' || is_nullable || coalesce(column_default, '') from information_schema.columns where table_schema = 'public' and (table_name <> 'hive_hives' or column_name <> 'label_number')
  union all select 'bucket ' || id from storage.buckets
  union all select 'pol ' || tablename || '.' || policyname || coalesce(qual, '') || coalesce(with_check, '') from pg_policies
  order by 1`)).rows.map((r) => r.o);

test('each migration changes nothing older, and its undo puts everything back', async () => {
  const pg = await bareDb();
  const states = [await objects(pg)];
  for (const m of MIGRATIONS) {
    await pg.exec(m.up);
    const now = await objects(pg);
    const before = states.at(-1);
    for (const o of before) assert.ok(now.includes(o), `${m.name} changed: ${o}`);
    for (const o of now.filter((x) => !before.includes(x))) assert.match(o, /hive[_-]/);
    states.push(now);
  }
  for (const m of [...MIGRATIONS].reverse()) {
    states.pop();
    if (m.name.startsWith('003')) { // the photo store is removed by hand, in the dashboard
      await assert.rejects(pg.exec(m.undo), /Delete the hive-photos store/); await pg.exec('rollback');
      await pg.exec(`delete from storage.buckets where id = 'hive-photos'`);
    }
    await pg.exec(m.undo);
    assert.deepEqual(await objects(pg), states.at(-1), m.name);
    // Left out of objects() because 002 is allowed to change it.
    const [label] = (await pg.query(`select is_nullable from information_schema.columns where table_name = 'hive_hives' and column_name = 'label_number'`)).rows;
    if (label) assert.equal(label.is_nullable, m.name.startsWith('002') ? 'NO' : 'YES', 'label rule after undo');
  }
  assert.equal((await pg.query('select count(*)::int n from public.honey_records')).rows[0].n, 1);
});

test('row level security is on for every hive table, and visitors hold no permission on any hive object', async () => {
  const db = await freshDb();
  const rows = await db.owner(`select relname, relrowsecurity from pg_class where relname = any($1)`, [TABLES]);
  assert.equal(rows.length, TABLES.length);
  for (const r of rows) assert.equal(r.relrowsecurity, true, r.relname);
  const leaks = await db.owner(`
    select c.relname from pg_class c where c.relname like 'hive\\_%' and c.relkind in ('r', 'S', 'v')
      and (case when c.relkind = 'S' then has_sequence_privilege('anon', c.oid, 'usage,select,update')
           else has_table_privilege('anon', c.oid, 'select,insert,update,delete,truncate,references,trigger') end)
    union all select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'hive_private' and has_function_privilege('anon', p.oid, 'execute')`);
  assert.deepEqual(leaks, []);
});

/* ---- Hive counts, and hives that need watching (002) ---- */

test('counts: managers and beekeepers add, viewers do not', async () => {
  const db = await filled();
  await db.as('manager', (q) => assert.doesNotReject(addCount(q, uid(410))));
  await db.as('beekeeper', (q) => assert.doesNotReject(addCount(q, uid(411))));
  await db.as('viewer', (q) => assert.rejects(addCount(q, uid(412)), REFUSED));
  await db.as('outsider', (q) => assert.rejects(addCount(q, uid(413)), REFUSED));
});

test('counts: a manager changes any, a beekeeper only their own, a viewer none', async () => {
  const db = await filled();
  assert.equal(await changed(db, 'beekeeper', 'hive_counts', 'hive_count = 41'), 0);
  assert.equal(await changed(db, 'viewer', 'hive_counts', 'hive_count = 41'), 0);
  assert.equal(await changed(db, 'manager', 'hive_counts', 'hive_count = 41'), 1);
  await db.as('beekeeper', (q) => addCount(q, uid(414)));
  assert.equal(await changed(db, 'beekeeper', 'hive_counts', 'hive_count = 42'), 1);
  await assert.rejects(changed(db, 'beekeeper', 'hive_counts', 'archived_at = now()'), /Only a manager can archive/);
});

test('counts: the login is recorded and the old number is kept', async () => {
  const db = await filled();
  await db.owner('truncate public.hive_changes');
  await changed(db, 'manager', 'hive_counts', 'hive_count = 39');
  const [c] = await db.owner('select table_name, old_row from public.hive_changes');
  assert.equal(c.table_name, 'hive_counts'); assert.equal(c.old_row.hive_count, 40);
  assert.equal((await db.owner('select created_by from public.hive_counts'))[0].created_by, USERS.manager);
});

test('counts: impossible numbers and dates are refused, zero is fine', async () => {
  const db = await filled();
  const CHECK = /check constraint|out of range/;
  await db.as('beekeeper', async (q) => {
    await assert.rejects(addCount(q, uid(420), -1), CHECK);
    await assert.rejects(addCount(q, uid(421), 2001), CHECK);
    await assert.rejects(addCount(q, uid(422), 10, '2099-01-01'), CHECK);
    await assert.doesNotReject(addCount(q, uid(423), 0));
  });
});

test('a hive needs a label or a description, and unlabelled hives do not clash', async () => {
  const db = await filled();
  const add = (q, id, label, about) => q(
    `insert into public.hive_hives (id, label_number, description, apiary_id, watching, watch_reason) values ($1, $2, $3, $4, true, 'weak')`, [id, label, about, A1]);
  await db.as('beekeeper', async (q) => {
    await assert.rejects(add(q, uid(270), null, null), /hive_hives_named/);
    await assert.rejects(add(q, uid(271), null, '  '), /check constraint/);
    await assert.doesNotReject(add(q, uid(272), null, 'second from the gate'));
    await assert.doesNotReject(add(q, uid(273), null, 'second from the gate'));
    await assert.doesNotReject(add(q, uid(274), '15', null));
    await assert.rejects(add(q, uid(275), '15', 'other'), /hive_hives_label_live/);
  });
});

/* ---- Visits, treatments, feeds, photos and lists (003) ---- */

const V1 = uid(501);
// A good row for each table, and which roles may add, change someone else's,
// and change their own.
const FIELD = {
  hive_visits: { row: { apiary_id: A1, visited_on: '2026-01-01' }, set: `notes = 'n'`, add: ['manager', 'beekeeper'], any: ['manager'], own: ['manager', 'beekeeper'] },
  hive_treatments: { row: { apiary_id: A1, product: 'Strips', date_in: '2026-01-01' }, set: `date_out = '2026-02-01'`, add: ['manager', 'beekeeper'], any: ['manager', 'beekeeper'], own: ['manager', 'beekeeper'] },
  hive_feeds: { row: { apiary_id: A1, feed: 'Syrup', fed_on: '2026-01-01' }, set: `note = 'n'`, add: ['manager', 'beekeeper'], any: ['manager'], own: ['manager', 'beekeeper'] },
  hive_photos: { row: { apiary_id: A1, taken_at: '2026-01-01T00:00:00Z', bytes: 1000 }, set: `caption = 'n'`, add: ['manager', 'beekeeper'], any: ['manager'], own: ['manager', 'beekeeper'] },
  hive_harvests: { row: { apiary_id: A1, harvested_on: '2026-01-01', honey_type: 'Test Honey', box_type: 'FD', boxes: 5 }, set: `note = 'n'`, add: ['manager', 'beekeeper'], any: ['manager'], own: ['manager', 'beekeeper'] },
  hive_lists: { row: { kind: 'feed', name: 'Syrup' }, set: `name = 'Sugar'`, add: ['manager'], any: ['manager'], own: ['manager'] },
};
let next = 600;
const put = (q, table, row) => { const r = { id: uid(next += 1), created_at: T0, changed_at: T0, ...row }; const k = Object.keys(r); return q(`insert into public.${table} (${k}) values (${k.map((_, i) => `$${i + 1}`)}) returning id`, Object.values(r)); };

for (const [table, t] of Object.entries(FIELD)) {
  test(`${table}: who can read, add and change`, async () => {
    const db = await filled();
    await db.as('manager', (q) => put(q, table, t.row));
    for (const who of ['manager', 'beekeeper', 'viewer', 'outsider']) {
      await db.as(who, async (q) => assert.equal(await rowsIn(q, table), who === 'outsider' ? 0 : 1, `${who} reads`));
      assert.equal(await changed(db, who, table, t.set), t.any.includes(who) ? 1 : 0, `${who} changes another's`);
    }
    await db.owner(`truncate public.${table} cascade`);
    for (const who of ['manager', 'beekeeper', 'viewer', 'outsider']) {
      await db.owner(`truncate public.${table} cascade`);
      if (!t.add.includes(who)) { await db.as(who, (q) => assert.rejects(put(q, table, t.row), REFUSED, `${who} adds`)); continue; }
      await db.as(who, (q) => put(q, table, t.row));
      assert.equal(await changed(db, who, table, t.set), t.own.includes(who) ? 1 : 0, `${who} changes own`);
      assert.equal((await db.owner(`select created_by from public.${table}`))[0].created_by, USERS[who]);
      if (who !== 'manager') await assert.rejects(changed(db, who, table, 'archived_at = now()'), /Only a manager can archive/);
    }
  });
}
test('impossible visits, treatments, feeds, photos and list entries are refused', async () => {
  const db = await filled(); const CHECK = /check constraint|foreign key|out of range/;
  const bad = [
    ['hive_visits', { visited_on: '2099-01-01' }], ['hive_visits', { strength: 6 }], ['hive_visits', { strength: 0 }], ['hive_visits', { hives_checked: 2001 }], ['hive_visits', { queen: 'maybe' }], ['hive_visits', { brood: 'x' }],
    ['hive_visits', { temper: 'x' }], ['hive_visits', { stores: 'x' }], ['hive_visits', { eggs: 'x' }], ['hive_visits', { problems: Array(21).fill('x') }], ['hive_visits', { apiary_id: uid(999) }], ['hive_visits', { hive_id: uid(999) }],
    ['hive_treatments', { due_out: '2025-12-31' }], ['hive_treatments', { date_out: '2025-12-31' }], ['hive_treatments', { due_out: '2072-01-01' }], ['hive_treatments', { date_in: '2099-01-01' }], ['hive_treatments', { product: ' ' }], ['hive_treatments', { hives_treated: -1 }],
    ['hive_feeds', { amount: 0 }], ['hive_feeds', { amount: 5 }], ['hive_feeds', { unit: 'buckets', amount: 1 }], ['hive_feeds', { feed: '' }], ['hive_photos', { bytes: 0 }], ['hive_photos', { bytes: 1048577 }], ['hive_photos', { visit_id: uid(999) }], ['hive_lists', { kind: 'x' }], ['hive_lists', { name: ' ' }],
  ];
  await db.as('manager', async (q) => { for (const [t, x] of bad) await assert.rejects(put(q, t, { ...FIELD[t].row, ...x }), CHECK, `${t} ${JSON.stringify(x)}`); });
});
test('a full visit to a single hive, with treatment, feed and photo, is accepted', async () => {
  const db = await filled();
  await db.as('beekeeper', async (q) => {
    await put(q, 'hive_visits', { id: V1, apiary_id: A1, hive_id: H1, visited_on: '2026-01-01', hives_checked: 1, problems: ['Weak', 'Mites'], queen: 'seen', eggs: 'yes', brood: 'patchy', strength: 3, temper: 'calm', stores: 'low', notes: 'n' });
    await put(q, 'hive_treatments', { apiary_id: A1, hive_id: H1, visit_id: V1, product: 'Strips', batch: 'B1', hives_treated: 1, date_in: '2026-01-01', due_out: '2026-02-26' });
    await put(q, 'hive_feeds', { apiary_id: A1, hive_id: H1, visit_id: V1, feed: 'Syrup', amount: 2.5, unit: 'L', hives_fed: 1, fed_on: '2026-01-01' });
    await put(q, 'hive_photos', { apiary_id: A1, hive_id: H1, visit_id: V1, taken_at: T0, bytes: 200000 });
  });
});
test('the same list entry cannot be added twice, unless the first is archived', async () => {
  const db = await filled();
  await db.as('manager', async (q) => {
    await put(q, 'hive_lists', FIELD.hive_lists.row); await assert.rejects(put(q, 'hive_lists', { kind: 'feed', name: ' syrup ' }), /hive_lists_live/); await put(q, 'hive_lists', { kind: 'treatment', name: 'Syrup' });
    await q(`update public.hive_lists set archived_at = now(), changed_at = now() where kind = 'feed'`); await assert.doesNotReject(put(q, 'hive_lists', FIELD.hive_lists.row));
  });
});
test('photo files: private, members only, right names only, never replaced or deleted, other stores untouched', async () => {
  const db = await filled(); const name = `${V1}.jpg`;
  const [b] = await db.owner(`select * from storage.buckets where id = 'hive-photos'`); assert.deepEqual([b.public, Number(b.file_size_limit), b.allowed_mime_types], [false, 1048576, ['image/jpeg']]);
  const add = (q, n = name, bucket = 'hive-photos') => q(`insert into storage.objects (bucket_id, name) values ($1, $2)`, [bucket, n]);
  const seen = async (q) => (await q(`select count(*)::int n from storage.objects`))[0].n;
  for (const who of ['viewer', 'outsider']) await db.as(who, (q) => assert.rejects(add(q), /row-level security/, who));
  await db.asVisitor((q) => assert.rejects(add(q), /row-level security/));
  await db.as('beekeeper', async (q) => { await add(q); for (const n of ['x.jpg', `a/${name}`, `${V1}.png`, `${V1}.jpg.exe`]) await assert.rejects(add(q, n), /row-level security/, n); await assert.rejects(add(q, uid(502) + '.jpg', 'someone-elses'), /row-level security/); });
  for (const who of ['manager', 'beekeeper2', 'viewer']) await db.as(who, async (q) => { assert.equal(await seen(q), 1, who); assert.equal((await q(`update storage.objects set name = 'z' returning id`)).length, 0); assert.equal((await q('delete from storage.objects returning id')).length, 0); });
  await db.as('outsider', async (q) => assert.equal(await seen(q), 0)); await db.asVisitor(async (q) => assert.equal(await seen(q), 0));
  await db.owner(`insert into storage.objects (bucket_id, name) values ('someone-elses', 'secret')`); await db.as('manager', async (q) => assert.equal(await seen(q), 1));
  await db.owner('update public.hive_members set active = false where user_id = $1', [USERS.viewer]); await db.as('viewer', async (q) => assert.equal(await seen(q), 0));
});

/* ---- Harvests and the files made from them ---- */

const HARVEST = FIELD.hive_harvests.row;
const FILE = { file_name: 'Test.xlsx', lines: JSON.stringify([{ id: V1, boxes: 5 }]) };
test('impossible harvests are refused', async () => {
  const db = await filled(); const REASON = /check constraint|foreign key|out of range|not-null|invalid input/;
  const bad = [{ boxes: 0 }, { boxes: -1 }, { boxes: 2001 }, { boxes: '2.5' }, { box_type: '1/2' }, { box_type: null }, { harvested_on: '2099-01-01' }, { harvested_on: null }, { honey_type: ' ' }, { honey_type: null }, { blend: '' }, { hives: -1 }, { hives: 2001 },
    { pallet: '' }, { pallet: 'n1' }, { pallet: ' N1' }, { pallet: 'N'.repeat(51) }, { rmp_id: ' ' }, { rmp_id: null }, { quarantine: null }, { note: 'x'.repeat(2001) }, { apiary_id: uid(999) }];
  await db.as('manager', async (q) => { for (const x of bad) await assert.rejects(put(q, 'hive_harvests', { ...HARVEST, ...x }), REASON, JSON.stringify(x)); });
});
test('a harvest with everything is accepted, and with no pallet yet it starts as not quarantined, MNZ01', async () => {
  const db = await filled();
  await db.as('beekeeper', async (q) => {
    await put(q, 'hive_harvests', { ...HARVEST, box_type: '3/4', blend: 'Test Blend', hives: 12, pallet: 'N1', quarantine: true, rmp_id: 'ABC02', note: 'n' }); await put(q, 'hive_harvests', { ...HARVEST, id: V1 });
    const [h] = await q('select * from public.hive_harvests where id = $1', [V1]); assert.deepEqual([h.pallet, h.quarantine, h.rmp_id, h.hives], [null, false, 'MNZ01', null]);
  });
});
test('files made for Harvest Decs: managers only', async () => {
  const db = await filled(); await db.as('manager', (q) => put(q, 'hive_exports', FILE));
  for (const who of ['beekeeper', 'viewer', 'outsider']) await db.as(who, async (q) => { assert.equal(await rowsIn(q, 'hive_exports'), 0, who); await assert.rejects(put(q, 'hive_exports', FILE), REFUSED, who); });
  await db.as('manager', async (q) => { const [f] = await q('select * from public.hive_exports'); assert.equal(f.created_by, USERS.manager); assert.deepEqual(f.lines, [{ id: V1, boxes: 5 }]); });
});
test('a file, once made, stays as it was; sending it twice is not an error', async () => {
  const db = await filled(); await db.as('manager', (q) => put(q, 'hive_exports', { ...FILE, id: V1 }));
  const again = (q, x = {}) => q(`insert into public.hive_exports (id, created_at, changed_at, file_name, lines) values ($1, $2, $2, $3, $4) on conflict (id) do update set changed_at = excluded.changed_at, file_name = excluded.file_name, lines = excluded.lines`, [V1, T0, x.file_name || FILE.file_name, x.lines || FILE.lines]);
  await db.as('manager', async (q) => {
    await again(q); await assert.rejects(again(q, { file_name: 'Other.xlsx' }), /can't be changed/); await assert.rejects(again(q, { lines: '[{"id":"x"}]' }), /can't be changed/); await assert.rejects(q('update public.hive_exports set archived_at = now()'), /can't be changed/);
    assert.equal((await q('select file_name from public.hive_exports'))[0].file_name, 'Test.xlsx');
  });
  assert.equal((await db.owner(`select 1 from public.hive_changes where table_name = 'hive_exports'`)).length, 0);
});
test('impossible files are refused', async () => {
  const db = await filled(); await db.as('manager', async (q) => { for (const x of [{ file_name: ' ' }, { file_name: 'x'.repeat(201) }, { lines: '[]' }, { lines: '{}' }, { lines: '"x"' }, { lines: null }, { lines: JSON.stringify(Array(2001).fill(1)) }]) await assert.rejects(put(q, 'hive_exports', { ...FILE, ...x }), /check constraint|not-null|array length/, String(x.lines ?? x.file_name).slice(0, 20)); });
});
test('honey types and blends are list kinds; a beekeeper still cannot add one', async () => {
  const db = await filled(); for (const kind of ['honey_type', 'blend']) { await db.as('manager', (q) => put(q, 'hive_lists', { kind, name: 'Test Honey' })); await db.as('beekeeper', (q) => assert.rejects(put(q, 'hive_lists', { kind, name: 'Other' }), REFUSED)); }
});
test('undoing 004 keeps the other lists', async () => {
  const db = await filled(); await db.as('manager', async (q) => { await put(q, 'hive_lists', { kind: 'feed', name: 'Syrup' }); await put(q, 'hive_lists', { kind: 'honey_type', name: 'Test Honey' }); });
  await db.pg.exec(MIGRATIONS.find((m) => m.name.startsWith('004')).undo); assert.deepEqual((await db.owner('select name from public.hive_lists')).map((r) => r.name), ['Syrup']);
});

/* ---- AFB finds, tasks and settings ---- */

const AFB = { apiary_id: A1, stage: 'suspected', suspected_on: '2026-01-01' };
const CONFIRMED = { ...AFB, stage: 'confirmed', known_on: '2026-01-02', hives: 1 };
const TASK = { what: 'Fix the gate', due_on: '2026-02-01' };
const SETTINGS = '5f0a1c00-0000-4000-8000-0000000009e7';
const alter = (db, who, table, id, set, args = []) => db.as(who, async (q) => (await q(`update public.${table} set changed_at = now(), ${set} where id = $1 returning *`, [id, ...args])));
const again = (q, table, row) => { const k = Object.keys(row); return q(`insert into public.${table} (${k}) values (${k.map((_, i) => `$${i + 1}`)}) on conflict (id) do update set ${k.filter((c) => c !== 'id').map((c) => `${c} = excluded.${c}`)} returning *`, Object.values(row)); };

test('AFB finds: the whole team reads them, managers and beekeepers start them, outsiders neither', async () => {
  const db = await filled(); await db.as('beekeeper', (q) => put(q, 'hive_afb', AFB)); await db.as('manager', (q) => put(q, 'hive_afb', CONFIRMED));
  for (const who of ['manager', 'beekeeper2', 'viewer']) await db.as(who, async (q) => assert.equal(await rowsIn(q, 'hive_afb'), 2, who)); await db.as('outsider', async (q) => assert.equal(await rowsIn(q, 'hive_afb'), 0));
  for (const who of ['viewer', 'outsider']) await db.as(who, (q) => assert.rejects(put(q, 'hive_afb', AFB), REFUSED, who));
});
test('only managers confirm, rule out, or record destroying and reporting', async () => {
  const db = await filled(); const MANAGER = /Only a manager/;
  await db.as('beekeeper', async (q) => { for (const x of [CONFIRMED, { ...AFB, stage: 'ruled_out' }, { ...AFB, destroyed_on: '2026-01-02' }, { ...AFB, known_on: '2026-01-02' }]) await assert.rejects(put(q, 'hive_afb', x), MANAGER); await put(q, 'hive_afb', { ...AFB, id: V1 }); });
  for (const set of [`stage = 'confirmed', known_on = '2026-01-02', hives = 1`, `stage = 'ruled_out'`, `destroyed_on = '2026-01-03'`]) await assert.rejects(alter(db, 'beekeeper', 'hive_afb', V1, set), MANAGER, set);
  assert.equal((await alter(db, 'beekeeper', 'hive_afb', V1, `notes = 'mine'`)).length, 1); assert.equal((await alter(db, 'beekeeper2', 'hive_afb', V1, `notes = 'x'`)).length, 0); assert.equal((await alter(db, 'viewer', 'hive_afb', V1, `notes = 'x'`)).length, 0);
  const [r] = await alter(db, 'manager', 'hive_afb', V1, `stage = 'confirmed', known_on = '2026-01-02', hives = 2, destroyed_on = '2026-01-03', reported_on = '2026-01-04', reported_by = 'M'`); assert.equal(r.stage, 'confirmed');
  await assert.rejects(alter(db, 'beekeeper', 'hive_afb', V1, `notes = 'late'`), MANAGER);
});
test('a beekeeper cannot reopen a find a manager has ruled out', async () => {
  const db = await filled(); await db.as('beekeeper', (q) => put(q, 'hive_afb', { ...AFB, id: V1 })); await alter(db, 'manager', 'hive_afb', V1, `stage = 'ruled_out'`);
  await assert.rejects(alter(db, 'beekeeper', 'hive_afb', V1, `stage = 'suspected'`), /Only a manager/); assert.equal((await alter(db, 'manager', 'hive_afb', V1, `stage = 'suspected'`))[0].stage, 'suspected');
});
test('a find sent twice, after a manager has confirmed it in between, is not an error and undoes nothing', async () => {
  const db = await filled(); const row = { id: V1, created_at: T0, changed_at: T0, ...AFB }; await db.as('beekeeper', (q) => again(q, 'hive_afb', row)); await alter(db, 'manager', 'hive_afb', V1, `stage = 'confirmed', known_on = '2026-01-02', hives = 1`);
  await db.as('beekeeper', async (q) => assert.equal((await again(q, 'hive_afb', row))[0].stage, 'confirmed'));
});
test('impossible finds, tasks and settings are refused', async () => {
  const db = await filled(); const REASON = /check constraint|foreign key|not-null|out of range|invalid input/;
  const bad = [...[{ stage: 'maybe' }, { suspected_on: '2099-01-01' }, { suspected_on: null }, { known_on: null }, { known_on: '2025-12-31' }, { known_on: '2099-01-01' }, { hives: null }, { hives: 0 }, { hives: 2001 }, { destroyed_on: '2025-12-31' }, { destroyed_on: '2099-01-01' }, { reported_on: '2026-01-01', reported_by: 'M' }, { reported_on: '2026-01-03' }, { reported_by: 'M' }, { severity: 'x' }, { apiary_id: null }, { apiary_id: uid(999) }, { hive_id: uid(999) }].map((x) => ['hive_afb', { ...CONFIRMED, ...x }]),
    ['hive_afb', { ...AFB, known_on: null, reported_on: '2026-01-03', reported_by: 'M' }],
    ...[{ what: ' ' }, { what: 'x'.repeat(501) }, { due_on: null }, { for_user: uid(999) }, { apiary_id: uid(999) }, { done_on: '2099-01-01', done_by: USERS.manager }].map((x) => ['hive_tasks', { ...TASK, ...x }]),
    ...[{ id: V1 }, { dates: '[]' }, { done: '"x"' }, { dates: JSON.stringify({ a: 'x'.repeat(5001) }) }, { registration_number: 'x'.repeat(51) }, { dates_checked: '2099-01-01' }].map((x) => ['hive_settings', { id: SETTINGS, ...x }])];
  await db.as('manager', async (q) => { for (const [t, x] of bad) await assert.rejects(put(q, t, x), REASON, `${t} ${JSON.stringify(x).slice(0, 150)}`); });
});
test('tasks: anyone but a viewer adds one and marks any done; only its maker or a manager changes the rest', async () => {
  const db = await filled(); await db.as('beekeeper', (q) => put(q, 'hive_tasks', { ...TASK, id: V1, apiary_id: A1, for_user: USERS.beekeeper2 })); await db.as('viewer', async (q) => { assert.equal(await rowsIn(q, 'hive_tasks'), 1); await assert.rejects(put(q, 'hive_tasks', TASK), REFUSED); }); await db.as('outsider', async (q) => assert.equal(await rowsIn(q, 'hive_tasks'), 0));
  const [d] = await alter(db, 'beekeeper2', 'hive_tasks', V1, `done_on = '2026-01-20'`); assert.equal(d.done_by, USERS.beekeeper2, 'who did it comes from the login'); const [u] = await alter(db, 'beekeeper2', 'hive_tasks', V1, 'done_on = null'); assert.equal(u.done_by, null);
  await assert.rejects(alter(db, 'beekeeper2', 'hive_tasks', V1, `what = 'x'`), /Only the person who added/); await assert.rejects(alter(db, 'beekeeper2', 'hive_tasks', V1, `done_on = '2026-01-20', due_on = '2026-03-01'`), /Only the person who added/); assert.equal((await alter(db, 'viewer', 'hive_tasks', V1, `done_on = '2026-01-20'`)).length, 0);
  assert.equal((await alter(db, 'beekeeper', 'hive_tasks', V1, `what = 'Fix both gates'`))[0].what, 'Fix both gates'); assert.equal((await alter(db, 'manager', 'hive_tasks', V1, `due_on = '2026-03-01'`)).length, 1);
  await assert.rejects(alter(db, 'beekeeper', 'hive_tasks', V1, 'archived_at = now()'), /Only a manager can archive/);
});
test('who marked a task done is kept when someone else edits it later', async () => { const db = await filled(); await db.as('beekeeper', (q) => put(q, 'hive_tasks', { ...TASK, id: V1 })); await alter(db, 'beekeeper2', 'hive_tasks', V1, `done_on = '2026-01-20'`); const [r] = await alter(db, 'manager', 'hive_tasks', V1, `notes = 'n'`); assert.equal(r.done_by, USERS.beekeeper2); });
test('settings: one row, managers only', async () => {
  const db = await filled(); const row = { id: SETTINGS, created_at: T0, changed_at: T0, registration_number: 'T1', deca: true, dates: '{"adr":{"due":"06-01"}}', done: '{"adr":2026}' }; await db.as('manager', async (q) => { await again(q, 'hive_settings', row); await again(q, 'hive_settings', { ...row, changed_at: T1, deca: false }); assert.equal(await rowsIn(q, 'hive_settings'), 1); assert.equal((await q('select deca from public.hive_settings'))[0].deca, false); });
  for (const who of ['beekeeper', 'viewer', 'outsider']) { await db.as(who, async (q) => { assert.equal(await rowsIn(q, 'hive_settings'), 0, who); await assert.rejects(again(q, 'hive_settings', row), REFUSED, who); }); assert.equal((await alter(db, who, 'hive_settings', SETTINGS, 'deca = true')).length, 0); }
});
test('the rule functions cannot be called from the app', async () => { const db = await filled(); assert.deepEqual(await db.owner(`select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'hive_private' and p.proname in ('afb_rules', 'task_rules', 'keep_as_made') and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute'))`), []); });
