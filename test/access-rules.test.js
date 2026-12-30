// Who can see and change what, checked against the database itself.
// All names here are invented.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { freshDb, bareDb, USERS, uid, MIGRATIONS } = require('./helpers/db');

const TABLES = ['hive_members', 'hive_apiaries', 'hive_hives', 'hive_moves', 'hive_changes', 'hive_counts'];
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
    for (const o of now.filter((x) => !before.includes(x))) assert.match(o, /hive_/);
    states.push(now);
  }
  for (const m of [...MIGRATIONS].reverse()) {
    states.pop();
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
