// Sending and fetching, with everything that goes wrong out in the field.
// Uses the practice database and its real access rules.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { field, USERS } = require('./helpers/field');
const S = 'hive_apiaries', H = 'hive_hives', C = 'hive_counts', M = 'hive_moves';
const names = async (p) => (await p.store.list(S)).map((r) => r.site_name).sort();

test('what one person saves reaches everyone', async () => {
  const f = await field(); const a = await f.phone('manager'), b = await f.phone('beekeeper');
  const site = await a.store.save(S, f.site('One'));
  await a.sync.run(); await b.sync.run();
  assert.deepEqual(await names(b), ['One']);
  const count = await b.store.save(C, { apiary_id: site.id, hive_count: 40, counted_on: '2026-01-01' });
  await b.sync.run(); await a.sync.run();
  assert.equal((await a.store.get(C, count.id)).hive_count, 40);
  assert.equal((await a.store.get(C, count.id)).created_by, USERS.beekeeper);
  assert.equal(a.sync.status.state, 'saved'); assert.equal(b.sync.status.unsent, 0);
});
test('saving with no signal waits, then sends when signal returns', async () => {
  const f = await field(); const a = await f.phone('manager');
  a.net.up = false;
  await a.store.save(S, f.site('One')); await a.sync.run();
  assert.deepEqual([a.sync.status.state, a.sync.status.unsent], ['offline', 1]);
  a.net.up = true; await a.sync.run();
  assert.deepEqual([a.sync.status.state, a.sync.status.unsent], ['saved', 0]);
  assert.equal((await f.db.owner('select count(*)::int n from public.hive_apiaries'))[0].n, 1);
});
test('signal drops halfway through: nothing lost, nothing doubled', async () => {
  const f = await field(); const a = await f.phone('manager');
  for (const n of ['One', 'Two', 'Three']) await a.store.save(S, f.site(n));
  a.net.dropReplies = 1; await a.sync.run();
  assert.equal(a.sync.status.unsent, 3, 'not marked sent without an answer');
  await a.sync.run();
  assert.equal(a.sync.status.unsent, 0);
  assert.equal((await f.db.owner('select count(*)::int n from public.hive_apiaries'))[0].n, 3);
  assert.equal((await f.db.owner('select count(*)::int n from public.hive_changes'))[0].n, 0);
});
test('an expired login keeps everything, and sends after signing in again', async () => {
  const f = await field(); const a = await f.phone('manager');
  await a.store.save(S, f.site('One'));
  a.net.loginOk = false; await a.sync.run();
  assert.deepEqual([a.sync.status.state, a.sync.status.unsent, a.sync.status.attention], ['signed-out', 1, 0]);
  a.net.loginOk = true; await a.sync.run();
  assert.equal(a.sync.status.unsent, 0);
});
test('sites go before hives, and hives before counts and moves, whatever order they were edited in', async () => {
  const f = await field(); const a = await f.phone('manager');
  const s1 = await a.store.save(S, f.site('One'));
  const hive = await a.store.save(H, { apiary_id: s1.id, description: 'by the gate' });
  const s2 = await a.store.save(S, f.site('Two'));
  await a.store.save(M, { hive_id: hive.id, from_apiary_id: s1.id, to_apiary_id: s2.id, moved_on: '2026-01-01' });
  await a.store.save(H, { id: hive.id, apiary_id: s2.id });
  await a.sync.run();
  assert.deepEqual(a.net.sent.map((x) => x.split('/')[0]), [S, S, H, M]);
  assert.deepEqual([a.sync.status.unsent, a.sync.status.attention], [0, 0]);
});
test('many edits to one record are sent once', async () => {
  const f = await field(); const a = await f.phone('manager');
  const s = await a.store.save(S, f.site('One'));
  for (const n of ['Two', 'Three', 'Four']) await a.store.save(S, { id: s.id, site_name: n });
  await a.sync.run();
  assert.equal(a.net.sent.length, 1);
  assert.equal((await f.db.owner('select site_name from public.hive_apiaries'))[0].site_name, 'Four');
});
test('an edit made while the same record is being sent is not lost', async () => {
  const f = await field(); const a = await f.phone('manager');
  const s = await a.store.save(S, f.site('One'));
  const send = a.api.send; let once = true;
  a.api.send = async (t, r) => { const row = await send(t, r); if (once) { once = false; await a.store.save(S, { id: s.id, site_name: 'Two' }); } return row; };
  await a.sync.run();
  assert.equal((await a.store.get(S, s.id)).site_name, 'Two');
  await a.sync.run();
  assert.equal((await f.db.owner('select site_name from public.hive_apiaries'))[0].site_name, 'Two');
  assert.equal(a.sync.status.unsent, 0);
});
test('two people edit one site out of range: the later edit wins on both, the other is kept', async () => {
  const f = await field(); const a = await f.phone('manager'), b = await f.phone('beekeeper');
  const s = await a.store.save(S, f.site('One')); const h = await a.store.save(H, { apiary_id: s.id, label_number: '1' });
  await a.sync.run(); await b.sync.run();
  await b.store.save(H, { id: h.id, notes: 'earlier' });
  await new Promise((r) => setTimeout(r, 10));
  await a.store.save(H, { id: h.id, notes: 'later' });
  await a.sync.run(); await b.sync.run(); await a.sync.run();
  assert.equal((await a.store.get(H, h.id)).notes, 'later'); assert.equal((await b.store.get(H, h.id)).notes, 'later');
  assert.equal((await f.db.owner(`select count(*)::int n from public.hive_changes where rejected_row->>'notes' = 'earlier'`))[0].n, 1);
});
test('fetching does not overwrite an edit that has not been sent', async () => {
  const f = await field(); const a = await f.phone('manager'), b = await f.phone('beekeeper');
  const s = await a.store.save(S, f.site('One')); const h = await a.store.save(H, { apiary_id: s.id, label_number: '1' });
  await a.sync.run(); await b.sync.run();
  await a.store.save(H, { id: h.id, notes: 'from a' }); await a.sync.run();
  await b.store.save(H, { id: h.id, notes: 'from b' }); b.net.brokenIds.add(h.id); await b.sync.run();
  assert.equal((await b.store.get(H, h.id)).notes, 'from b');
  await b.store.discard(H, h.id);
  assert.equal((await b.store.get(H, h.id)).notes, 'from a', 'discard goes back to the newest server version');
});
test('a refused record waits with a plain reason and does not block the rest', async () => {
  const f = await field(); const a = await f.phone('manager'), b = await f.phone('manager');
  await a.store.save(S, f.site('One')); await a.sync.run();
  const dup = await b.store.save(S, f.site('one')); await b.store.save(S, f.site('Two'));
  await b.sync.run();
  assert.deepEqual([b.sync.status.state, b.sync.status.unsent, b.sync.status.attention], ['attention', 1, 1]);
  const [item] = await b.store.attention();
  assert.equal(item.id, dup.id); assert.match(item.reason, /already in the list/);
  assert.equal((await b.store.get(S, dup.id)).site_name, 'one', 'still on the phone');
  await b.store.save(S, { id: dup.id, site_name: 'Three' }); await b.sync.run();
  assert.equal(b.sync.status.state, 'saved');
});
test('something a person is not allowed to do is refused, kept and explained', async () => {
  const f = await field(); const v = await f.phone('viewer');
  await v.store.save(S, f.site('One')); await v.sync.run();
  assert.match((await v.store.attention())[0].reason, /permission/); assert.equal((await v.store.unsent()).length, 1);
});
test('one record the server chokes on does not hold up the others', async () => {
  const f = await field(); const a = await f.phone('manager');
  const bad = await a.store.save(S, f.site('One')); await a.store.save(S, f.site('Two'));
  a.net.brokenIds.add(bad.id); await a.sync.run();
  assert.deepEqual([a.sync.status.state, a.sync.status.unsent, a.sync.status.attention], ['waiting', 1, 0]);
  a.net.brokenIds.clear(); await a.sync.run(); assert.equal(a.sync.status.state, 'saved');
});
test('someone switched off loses downloaded records, keeps unsent ones, and sends nothing', async () => {
  const f = await field(); const a = await f.phone('manager'), b = await f.phone('beekeeper');
  const s = await a.store.save(S, f.site('One')); await a.sync.run(); await b.sync.run();
  const mine = await b.store.save(C, { apiary_id: s.id, hive_count: 9, counted_on: '2026-01-01' });
  await f.db.owner('update public.hive_members set active = false where user_id = $1', [USERS.beekeeper]);
  await b.sync.run();
  assert.deepEqual([b.sync.status.state, b.sync.status.unsent], ['no-access', 1]);
  assert.equal((await b.store.list(S)).length, 0); assert.equal((await b.store.get(C, mine.id)).hive_count, 9);
  assert.equal(b.net.sent.length, 0);
  await f.db.owner('update public.hive_members set active = true where user_id = $1', [USERS.beekeeper]);
  await b.sync.run();
  assert.deepEqual([await names(b), b.sync.status.unsent], [['One'], 0], 'switched back on: everything returns and sends');
});
test('long lists arrive whole, even when saved in the same instant', async () => {
  const f = await field({ pageSize: 50 }); const a = await f.phone('manager');
  await f.db.owner(`insert into public.hive_apiaries (id, created_by, changed_by, source, apiary_number, site_name)
    select gen_random_uuid(), $1, $1, 'S', n::text, 'Site ' || n from generate_series(1, 170) n`, [USERS.manager]);
  await a.sync.run();
  assert.equal((await a.store.list(S)).length, 170);
});
test('signal lost partway through a long list: the rest arrives next time', async () => {
  const f = await field({ pageSize: 50 }); const a = await f.phone('manager');
  await f.db.owner(`insert into public.hive_apiaries (id, created_by, changed_by, source, apiary_number, site_name)
    select gen_random_uuid(), $1, $1, 'S', n::text, 'Site ' || n from generate_series(1, 170) n`, [USERS.manager]);
  a.net.before = async () => { if (a.net.pages === 2) a.net.up = false; };
  a.net.before = async () => { if (a.net.pages >= 2) throw Object.assign(new Error('offline'), { kind: 'offline' }); };
  await a.sync.run(); assert.equal(a.sync.status.state, 'offline');
  a.net.before = null; await a.sync.run();
  assert.equal((await a.store.list(S)).length, 170);
});
test('a record the server finished saving slightly late is still fetched', async () => {
  const f = await field(); const a = await f.phone('manager'), b = await f.phone('beekeeper');
  await a.store.save(S, f.site('One')); await a.sync.run(); await b.sync.run();
  const late = await a.store.save(S, f.site('Late')); await a.sync.run();
  await f.db.owner(`alter table public.hive_apiaries disable trigger all`);
  await f.db.owner(`update public.hive_apiaries set received_at = now() - interval '1 minute' where id = $1`, [late.id]);
  await f.db.owner(`alter table public.hive_apiaries enable trigger all`);
  await b.sync.run();
  assert.deepEqual(await names(b), ['Late', 'One']);
});
test('archiving on one phone shows on the others', async () => {
  const f = await field(); const a = await f.phone('manager'), b = await f.phone('viewer');
  const s = await a.store.save(S, f.site('One')); await a.sync.run(); await b.sync.run();
  await a.store.save(S, { id: s.id, archived_at: new Date().toISOString() }); await a.sync.run(); await b.sync.run();
  assert.ok((await b.store.get(S, s.id)).archived_at);
});
test('syncing twice at once does the work once, and a save during it still goes', async () => {
  const f = await field(); const a = await f.phone('manager');
  await a.store.save(S, f.site('One'));
  const runs = [a.sync.run(), a.sync.run(), a.store.save(S, f.site('Two')).then(() => a.sync.run())];
  await Promise.all(runs);
  assert.equal(a.sync.status.unsent, 0);
  assert.equal(new Set(a.net.sent).size, a.net.sent.length);
});
test('the person and team list are kept for opening without signal', async () => {
  const f = await field(); const a = await f.phone('manager'); await a.sync.run();
  assert.equal((await a.store.meta('me')).role, 'manager'); assert.equal((await a.store.meta('members')).length, 4);
});

// Random days in the field. The seed is in the test name, so a failure can be
// run again exactly.
function dice(seed) { let s = seed; return () => { s = (s * 1103515245 + 12345) % 2147483648; return s / 2147483648; }; }
for (const seed of [1, 2, 3, 4, 5, 6]) {
  test(`random day ${seed}: three phones, bad signal, nothing lost and all agree`, async () => {
    const f = await field({ pageSize: 7 }); const roll = dice(seed);
    const phones = [await f.phone('manager'), await f.phone('beekeeper'), await f.phone('beekeeper2')];
    const s = await phones[0].store.save(S, f.site('One')); await phones[0].sync.run();
    for (const p of phones) await p.sync.run();
    const made = new Set(); const edits = new Map();
    for (let step = 0; step < 90; step += 1) {
      const p = phones[Math.floor(roll() * 3)]; const what = roll();
      if (what < 0.3) made.add((await p.store.save(H, { apiary_id: s.id, description: `hive ${step}`, notes: `new ${step}` })).id);
      else if (what < 0.6) {
        const hives = await p.store.list(H);
        if (hives.length) { const h = hives[Math.floor(roll() * hives.length)]; await p.store.save(H, { id: h.id, notes: `edit ${step}` }); edits.set(`edit ${step}`, h.id); }
      } else {
        p.net.up = roll() > 0.3; p.net.dropReplies = roll() < 0.4 ? 1 : 0;
        const going = p.sync.run();
        if (roll() < 0.5) made.add((await p.store.save(H, { apiary_id: s.id, description: `mid ${step}` })).id);
        await going;
      }
    }
    for (let round = 0; round < 2; round += 1) for (const p of phones) { p.net.up = true; p.net.dropReplies = 0; await p.sync.run(); }
    const server = await f.db.owner('select id, notes from public.hive_hives order by id');
    assert.deepEqual(new Set(server.map((r) => r.id)), made, 'every hive made is on the server, once');
    for (const p of phones) {
      assert.deepEqual([p.sync.status.state, p.sync.status.unsent], ['saved', 0]);
      const mine = (await p.store.list(H)).map(({ id, notes }) => ({ id, notes: notes ?? null })).sort((a, b) => (a.id < b.id ? -1 : 1));
      assert.deepEqual(mine, server.map(({ id, notes }) => ({ id, notes })));
    }
  });
}
test('a hive moved without signal arrives with its move, and everyone sees its new site', async () => {
  const f = await field(); const a = await f.phone('manager'), b = await f.phone('beekeeper'), v = await f.phone('viewer');
  const s1 = await a.store.save(S, f.site('One')); const s2 = await a.store.save(S, f.site('Two')); await a.sync.run(); await b.sync.run();
  b.net.up = false; const h = await b.store.save(H, { apiary_id: s1.id, label_number: null, description: 'by the gate', watching: true, watch_reason: 'Weak' });
  await b.store.saveAll([[H, { id: h.id, apiary_id: s2.id }], [M, { hive_id: h.id, from_apiary_id: s1.id, to_apiary_id: s2.id, moved_on: '2026-01-01' }]]);
  b.net.up = true; await b.sync.run(); await v.sync.run();
  assert.equal((await v.store.get(H, h.id)).apiary_id, s2.id); assert.equal((await v.store.list(M)).length, 1); assert.equal(b.sync.status.state, 'saved');
});

/* ---- Two people change different details of one record ---- */

const TR = 'hive_treatments';
async function treated() {
  const f = await field(); const m = await f.phone('manager'); const a = await f.phone('beekeeper'); const b = await f.phone('beekeeper2');
  const s = await m.store.save(S, f.site('One')); await m.sync.run(); await a.sync.run();
  const t = await a.store.save(TR, { apiary_id: s.id, hive_id: null, product: 'Test strips', date_in: '2026-01-01', due_out: '2026-02-01', date_out: null, note: null });
  await a.sync.run(); await b.sync.run(); await m.sync.run();
  const later = () => new Promise((r) => setTimeout(r, 5));
  const all = async () => { for (let i = 0; i < 2; i += 1) for (const p of [a, b, m]) await p.sync.run(); return Promise.all([a, b, m].map((p) => p.store.get(TR, t.id))); };
  const kept = async () => JSON.stringify(await f.db.owner('select old_row, rejected_row from public.hive_changes where record_id = $1', [t.id]));
  return { f, m, a, b, t, later, all, kept };
}
for (const [name, first] of [['taken out first', 'out'], ['noted first', 'note']]) {
  for (const sends of ['a', 'b']) {
    test(`strips taken out by one person and a note added by another both stay (${name}, ${sends} sends first)`, async () => {
      const x = await treated(); const out = () => x.a.store.save(TR, { id: x.t.id, date_out: '2026-01-20' }); const note = () => x.b.store.save(TR, { id: x.t.id, note: 'Gate end' });
      if (first === 'out') { await out(); await x.later(); await note(); } else { await note(); await x.later(); await out(); }
      await x[sends].sync.run();
      for (const r of await x.all()) assert.deepEqual([r.date_out, r.note, r.product], ['2026-01-20', 'Gate end', 'Test strips']);
      for (const p of [x.a, x.b]) assert.equal(p.sync.status.state, 'saved');
    });
  }
}
test('the same detail changed by two people: the later one shows, the other is kept, and their other changes still count', async () => {
  const x = await treated(); await x.a.store.save(TR, { id: x.t.id, note: 'early', date_out: '2026-01-20' }); await x.later(); await x.b.store.save(TR, { id: x.t.id, note: 'late' });
  await x.b.sync.run(); for (const r of await x.all()) assert.deepEqual([r.note, r.date_out], ['late', '2026-01-20']);
  assert.match(await x.kept(), /"early"/);
});
test('saving a record without changing it does not undo someone else\'s change', async () => {
  const x = await treated(); await x.a.store.save(TR, { id: x.t.id, date_out: '2026-01-20' }); await x.later(); await x.b.store.save(TR, { id: x.t.id, note: null });
  await x.a.sync.run(); for (const r of await x.all()) assert.equal(r.date_out, '2026-01-20');
});
test('new records still go when fetching fails partway', async () => {
  const x = await treated(); const t = await x.a.store.save(TR, { apiary_id: x.t.apiary_id, product: 'New one', date_in: '2026-01-02' });
  const pages = x.a.api.fetchPage; x.a.api.fetchPage = async () => { throw Object.assign(new Error('offline'), { kind: 'offline' }); }; await x.a.sync.run(); x.a.api.fetchPage = pages;
  assert.equal((await x.f.db.owner('select 1 from public.hive_treatments where id = $1', [t.id])).length, 1);
});
