// Tasks for crew.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { openApp } = require('./helpers/screens');
const T = 'hive_tasks';
const SITES = [{ id: '1', site_name: 'Bee Hill', active: true, source: 'V', apiary_number: 'X1' }, { id: '2', site_name: 'Old Yard', active: false, source: 'V', apiary_number: 'X2' }];
const HIVES = [{ id: 'h1', apiary_id: '1', label_number: '14', watching: true, watch_reason: 'Weak', status: 'alive' }];
const day = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const task = (id, what, due, x) => ({ id, what, due_on: day(due), apiary_id: null, hive_id: null, for_user: null, done_on: null, done_by: null, notes: null, created_by: 'u1', ...x });
const open = async (role, tasks = [], more = {}) => { const s = await openApp({ role, rows: { hive_apiaries: SITES, hive_hives: HIVES, [T]: tasks }, ...more }); await s.settle(); return s; };
const names = (s, c) => [...s.doc.querySelectorAll(`.${c} .name`)].map((x) => x.textContent);

test('Home shows overdue, then yours and anyone\'s for the next two weeks; not other people\'s', async () => {
  const s = await open('beekeeper', [task('a', 'Soon', 3), task('b', 'Late', -2), task('c', 'Mine', 1, { for_user: 'u1' }), task('d', 'Bens', 0, { for_user: 'u2' }), task('e', 'Far', 15), task('f', 'Done', -1, { done_on: day(-1), done_by: 'u1' }), task('g', 'Gone', 0, { archived_at: 'x' })]);
  assert.deepEqual(names(s, 'tasks-due'), ['Late', 'Mine', 'Soon']); assert.match(s.text(), /Overdue by 2 days/); assert.match(s.text(), /Due in 1 day/);
});
test('adding from Home: what and a due date are needed; the rest can wait', async () => {
  const s = await open('beekeeper'); await s.press('Tasks'); assert.match(s.text(), /Nothing to do/); await s.press('Add task'); await s.press('Save task'); assert.match(s.text(), /Say what needs doing/); s.type('What needs doing', ' Fix the gate '); await s.press('Save task'); assert.match(s.text(), /Enter a due date/); assert.equal(s.sent.length, 0);
  s.type('Due', day(2)); await s.press('Save task'); const t = s.last(T); assert.deepEqual([t.what, t.due_on, t.apiary_id, t.hive_id, t.for_user, t.done_on, t.notes], ['Fix the gate', day(2), null, null, null, null, null]); assert.match(s.text(), /Fix the gate/);
});
test('adding with a person and a site; only sites in use are offered', async () => {
  const s = await open('manager'); await s.press('Tasks'); await s.press('Add task'); s.type('What needs doing', 'x'); s.type('Due', day(2)); assert.deepEqual([...s.field('Site').options].map((o) => o.textContent), ['No site', 'Bee Hill']); s.type('For', 'u2'); s.type('Site', '1'); await s.press('Save task'); assert.deepEqual([s.last(T).for_user, s.last(T).apiary_id], ['u2', '1']); assert.match(s.text(), /Bee Hill.*For Ben/);
});
test('a site or hive page adds its own, and shows them', async () => {
  const s = await open('beekeeper'); await s.press('Apiaries'); await s.press('Bee Hill'); await s.press('Add task'); s.type('What needs doing', 'Site job'); s.type('Due', day(1)); await s.press('Save task'); assert.deepEqual([s.last(T).apiary_id, s.last(T).hive_id], ['1', null]); assert.equal(s.title(), 'Bee Hill'); assert.match(s.text(), /Site job/);
  await s.press('Hive 14'); assert.doesNotMatch(s.text(), /Site job/); await s.press('Add task'); s.type('What needs doing', 'Hive job'); s.type('Due', day(1)); await s.press('Save task'); assert.deepEqual([s.last(T).apiary_id, s.last(T).hive_id], ['1', 'h1']); await s.press('Back'); assert.match(s.text(), /Hive job.*Hive 14/);
});
test('one press marks it done, by anyone but a viewer, and it can be undone', async () => {
  const s = await open('beekeeper', [task('b', 'Late', -2, { created_by: 'u2' })]); await s.press('Done Late'); assert.deepEqual([s.last(T).id, s.last(T).done_on, s.last(T).done_by, s.last(T).what], ['b', day(0), 'u1', 'Late']); assert.match(s.text(), /Late is done/); assert.equal(s.doc.querySelector('.tasks-due'), null);
  await s.press('Tasks'); assert.match(s.text(), /Done \(1\)/); await s.press('Task Late'); assert.match(s.text(), /Mia/); assert.equal(s.button('Change task'), undefined, 'not their task'); await s.press('Not done after all'); assert.deepEqual([s.last(T).done_on, s.last(T).done_by], [null, null]);
  const v = await open('viewer', [task('b', 'Late', -2)]); assert.equal(v.button('Done Late'), undefined); await v.press('Tasks'); assert.equal(v.button('Add task'), undefined);
});
test('mine or everyone\'s', async () => { const s = await open('beekeeper', [task('a', 'Mine', 1, { for_user: 'u1' }), task('d', 'Bens', 0, { for_user: 'u2' })]); await s.press('Tasks'); assert.deepEqual(names(s, 'todo'), ['Mine']); await s.press("Show everyone's"); assert.deepEqual(names(s, 'todo'), ['Bens', 'Mine']); });
test('its maker or a manager changes it; only managers remove it', async () => {
  const s = await open('beekeeper', [task('a', 'Job', 1, { for_user: 'u1', notes: 'n' })]); await s.press('Task Job'); assert.equal(s.button('Remove task'), undefined); await s.press('Change task'); assert.equal(s.field('For').value, 'u1'); s.type('What needs doing', 'New job'); await s.press('Save task'); assert.deepEqual([s.last(T).id, s.last(T).what, s.last(T).for_user, s.last(T).notes], ['a', 'New job', 'u1', 'n']);
  const m = await open('manager', [task('a', 'Job', 1, { created_by: 'u2' })]); await m.press('Task Job'); await m.press('Remove task'); await m.press('Yes, remove it'); assert.ok(m.last(T).archived_at);
});
test('a task for someone who has been switched off goes back to everyone, and says so', async () => {
  const s = await open('beekeeper', [task('a', 'Orphan', 1, { for_user: 'u2' })], { server: { listMembers: async () => [{ user_id: 'u1', display_name: 'Mia', active: true, role: 'beekeeper' }, { user_id: 'u2', display_name: 'Ben', active: false, role: 'beekeeper' }] } }); await s.settle(200); await s.press('Apiaries'); await s.press('Back'); await s.settle(); assert.deepEqual(names(s, 'tasks-due'), ['Orphan']); assert.match(s.text(), /Ben, switched off/); await s.press('Task Orphan'); await s.press('Change task'); assert.equal(s.field('For').value, 'u2'); await s.press('Back'); await s.press('Back'); await s.press('Tasks'); await s.press('Add task'); assert.ok(![...s.field('For').options].some((o) => o.value === 'u2'));
});
test('a task on an archived site can still be opened and done', async () => { const s = await open('beekeeper', [task('a', 'Job', 0, { apiary_id: '9', hive_id: 'gone' })]); await s.press('Task Job'); await s.press('Mark as done'); assert.equal(s.last(T).done_on, day(0)); });
test('done with no signal by one, changed by another: both stay, and the login says who did it', async () => {
  const { USERS } = require('./helpers/db');
  const { field } = require('./helpers/field'); const f = await field(); const m = await f.phone('manager'); const a = await f.phone('beekeeper'); const t = await m.store.save(T, { what: 'Job', due_on: day(1) }); await m.sync.run(); await a.sync.run(); a.net.up = false; await a.store.save(T, { id: t.id, done_on: day(0), done_by: USERS.manager }); await new Promise((r) => setTimeout(r, 5)); await m.store.save(T, { id: t.id, notes: 'late note' }); await m.sync.run(); a.net.up = true; await a.sync.run(); await m.sync.run();
  for (const p of [a, m]) { const r = await p.store.get(T, t.id); assert.deepEqual([r.done_on, r.notes, r.done_by], [day(0), 'late note', USERS.beekeeper]); }
});
