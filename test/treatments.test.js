// Treatments put in and taken out, and feeding.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { openApp } = require('./helpers/screens');
const T = 'hive_treatments', F = 'hive_feeds', V = 'hive_visits', H = 'hive_hives', L = 'hive_lists';
const SITES = [['1', 'Bee Hill'], ['2', 'Creek']].map(([id, site_name]) => ({ id, site_name, active: true, source: 'V', apiary_number: `X${id}` }));
const HIVES = [{ id: 'h1', apiary_id: '1', label_number: '14', watching: true, watch_reason: 'Weak', status: 'alive' }];
const day = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const treat = (id, product, due, x) => ({ id, apiary_id: '1', hive_id: null, visit_id: null, product, batch: null, hives_treated: null, date_in: day(-60), due_out: due, date_out: null, note: null, created_by: 'u2', ...x });
const open = (role, more = {}) => openApp({ role, rows: { hive_apiaries: SITES, [H]: HIVES, ...more } });
const site = async (role, more) => { const s = await open(role, more); await s.press('Apiaries'); await s.press('Bee Hill'); return s; };

/* ---- Putting in ---- */

test('a treatment needs a name, and a due-out date or a tick that nothing comes out', async () => {
  const s = await site(); await s.press('Record treatment'); await s.press('Save treatment'); assert.match(s.text(), /name, as it is on the packet/);
  s.type('Treatment', ' Test strips '); await s.press('Save treatment'); assert.match(s.text(), /due-out date from the packet, or tick/); assert.equal(s.field('Due out').value, '', 'never worked out for them');
  s.type('Date in', '2026-02-01'); s.type('Due out', '2026-01-31'); await s.press('Save treatment'); assert.match(s.text(), /before the date in/);
  s.type('Due out', '2027-03-01'); await s.press('Save treatment'); assert.match(s.text(), /more than a year/); s.type('Date in', '2999-01-01'); await s.press('Save treatment'); assert.match(s.text(), /future/);
  s.type('Date in', '2026-02-01'); s.type('Due out', '2026-03-29'); s.type('Hives treated', 'x'); await s.press('Save treatment'); assert.match(s.text(), /Hives treated must be/); assert.equal(s.sent.length, 0);
  s.type('Hives treated', '38'); s.type('Batch number', ' B7 '); s.type('Note', ' two each '); await s.press('Save treatment');
  const t = s.last(T); assert.deepEqual([t.apiary_id, t.hive_id, t.visit_id, t.product, t.batch, t.hives_treated, t.date_in, t.due_out, t.date_out, t.note], ['1', null, null, 'Test strips', 'B7', 38, '2026-02-01', '2026-03-29', null, 'two each']);
  assert.equal(s.title(), 'Bee Hill'); assert.match(s.text(), /Test strips/); assert.ok(s.button('Take out Test strips'));
});
test('nothing to take out: saved without a due-out date and never listed as due', async () => {
  const s = await site(); await s.press('Record treatment'); s.type('Treatment', 'Test dribble'); s.type('Due out', '2026-01-01'); s.field('Nothing to take out').click(); await s.press('Save treatment');
  assert.equal(s.last(T).due_out, null); assert.equal(s.button('Take out Test dribble'), undefined); await s.press('Back'); await s.press('Back'); assert.doesNotMatch(s.text(), /due out/i);
});
test('names from the list fill in with a tap', async () => {
  const s = await site('beekeeper', { [L]: [{ id: 'a', kind: 'treatment', name: 'Listed strips', place: 1, active: true }] }); await s.press('Record treatment'); await s.press('Listed strips'); assert.equal(s.field('Treatment').value, 'Listed strips');
});
test('a manager can add a typed name to the list with one press', async () => {
  const s = await site('manager'); await s.press('Record treatment'); s.type('Treatment', 'New strips'); s.type('Due out', day(30)); await s.press('Save treatment'); await s.press('Treatment New strips');
  await s.press('Add to the treatments list'); assert.deepEqual([s.last(L).kind, s.last(L).name], ['treatment', 'New strips']); assert.equal(s.button('Add to the treatments list'), undefined);
  const b = await site('beekeeper', { [T]: [treat('t', 'Other', day(3))] }); await b.press('Treatment Other'); assert.equal(b.button('Add to the treatments list'), undefined);
});

/* ---- What is due ---- */

const DUE = [treat('late', 'Late', day(-2)), treat('today', 'Today', day(0)), treat('soon', 'Soon', day(7)), treat('far', 'Far', day(8)), treat('out', 'Out', day(-9), { date_out: day(-9) }), treat('gone', 'Gone', day(-9), { archived_at: 'x' })];
test('Home lists what is overdue or due within 7 days, most urgent first', async () => {
  const s = await open('viewer', { [T]: DUE }); await s.settle(); const rows = [...s.doc.querySelectorAll('.due .name')].map((x) => x.textContent); assert.deepEqual(rows, ['Late', 'Today', 'Soon']);
  assert.match(s.text(), /Overdue by 2 days/); assert.match(s.text(), /Due out today/); assert.match(s.text(), /Due out in 7 days/); assert.match(s.text(), /Bee Hill/); assert.equal(s.button('Take out Late'), undefined, 'viewers only look');
});
test('nothing due: Home says nothing about it', async () => { const s = await open('beekeeper', { [T]: [DUE[3]] }); await s.settle(); assert.doesNotMatch(s.text(), /due out/i); });
test('the site shows everything still in, and past ones apart', async () => {
  const s = await site('viewer', { [T]: DUE }); const rows = [...s.doc.querySelectorAll('.still-in .name')].map((x) => x.textContent); assert.deepEqual(rows, ['Late', 'Today', 'Soon', 'Far']);
  assert.match([...s.doc.querySelectorAll('details')].map((d) => d.textContent).join(), /Past treatments \(1\)Out/); assert.doesNotMatch(s.text(), /Gone/); assert.equal(s.button('Record treatment'), undefined);
});
test('a treated hive that moves takes its treatment with it', async () => {
  const s = await open('beekeeper', { [H]: [{ ...HIVES[0], apiary_id: '2' }], [T]: [treat('t', 'Strips', day(1), { hive_id: 'h1' })] }); await s.settle(); assert.match(s.doc.querySelector('.due').textContent, /Creek/); assert.doesNotMatch(s.doc.querySelector('.due').textContent, /Bee Hill/);
  await s.press('Apiaries'); await s.press('Creek'); assert.match(s.text(), /Hive 14/); assert.ok(s.button('Take out Strips, Hive 14')); await s.press('Back'); await s.press('Bee Hill'); assert.doesNotMatch(s.text(), /Strips/);
});

/* ---- Taking out ---- */

test('take out from Home with one press, by any beekeeper, then put back if that was a mistake', async () => {
  const s = await open('beekeeper', { [T]: DUE }); await s.settle(); await s.press('Take out Late'); const t = s.last(T); assert.deepEqual([t.id, t.date_out, t.product, t.due_out], ['late', day(0), 'Late', day(-2)]);
  assert.match(s.text(), /Late is taken out/); assert.deepEqual([...s.doc.querySelectorAll('.due .name')].map((x) => x.textContent), ['Today', 'Soon']);
  await s.press('Apiaries'); await s.press('Bee Hill'); await s.press('Treatment Late'); await s.press('Put back in'); assert.equal(s.last(T).date_out, null); assert.match(s.text(), /Overdue by 2 days/);
});
test('correcting can set the day it really came out, within limits', async () => {
  const s = await site('beekeeper', { [T]: [DUE[4]] }); await s.press('Treatment Out'); await s.press('Correct treatment'); s.type('Date taken out', day(-61)); await s.press('Save treatment'); assert.match(s.text(), /taken out is before the date in/);
  s.type('Date taken out', day(1)); await s.press('Save treatment'); assert.match(s.text(), /future/); s.type('Date taken out', day(-10)); await s.press('Save treatment'); assert.equal(s.last(T).date_out, day(-10));
});
test('only managers remove a treatment', async () => {
  const b = await site('beekeeper', { [T]: DUE }); await b.press('Treatment Late'); assert.equal(b.button('Remove treatment'), undefined); for (const w of [/Ben/, /Bee Hill/]) assert.match(b.text(), w);
  const m = await site('manager', { [T]: DUE }); await m.press('Treatment Late'); await m.press('Remove treatment'); assert.equal(m.sent.length, 0); await m.press('Yes, remove it'); assert.ok(m.last(T).archived_at); assert.equal(m.button('Treatment Late'), undefined);
});

/* ---- Feeding ---- */

test('feeding: amount per hive with its unit, and the total', async () => {
  const s = await site(); await s.press('Record feed'); assert.equal(s.field('Feed').value, 'Sugar syrup', 'the only one there is'); s.type('Amount per hive', '1.555'); await s.press('Save feed'); assert.match(s.text(), /Amount must be/);
  s.type('Amount per hive', '1.5'); await s.press('Save feed'); assert.match(s.text(), /Choose L, kg, g or items/); s.pick('Unit', 'L'); s.type('Hives fed', '40'); assert.equal(s.sent.length, 0); await s.press('Save feed');
  const f = s.last(F); assert.deepEqual([f.apiary_id, f.hive_id, f.feed, f.amount, f.unit, f.hives_fed, f.fed_on], ['1', null, 'Sugar syrup', 1.5, 'L', 40, day(0)]); assert.match(s.text(), /1\.5 L per hive · 40 hives · 60 L in all/);
});
test('feeding with no amount drops the unit; zero is refused; a blank name too', async () => {
  const s = await site(); await s.press('Record feed'); s.pick('Unit', 'kg'); s.type('Amount per hive', '0'); await s.press('Save feed'); assert.match(s.text(), /Amount must be/); s.type('Amount per hive', ''); s.type('Feed', ''); await s.press('Save feed'); assert.match(s.text(), /Enter what was fed/);
  s.type('Feed', 'X'); await s.press('Save feed'); assert.deepEqual([s.last(F).amount, s.last(F).unit], [null, null]);
});
test('one hive: feed and treatment belong to it and do not ask how many hives', async () => {
  const s = await site(); await s.press('Hive 14'); await s.press('Record feed'); assert.doesNotMatch(s.text(), /Hives fed/); s.type('Amount', '2'); s.pick('Unit', 'L'); await s.press('Save feed'); assert.deepEqual([s.last(F).hive_id, s.last(F).hives_fed], ['h1', null]); assert.equal(s.title(), 'Hive 14'); assert.doesNotMatch(s.text(), /per hive/);
  await s.press('Record treatment'); assert.doesNotMatch(s.text(), /Hives treated/); s.type('Treatment', 'Strips'); s.type('Due out', day(20)); await s.press('Save treatment'); assert.equal(s.last(T).hive_id, 'h1');
});
test('people correct their own feeds, managers any', async () => {
  const feeds = { [F]: [{ id: 'f', apiary_id: '1', hive_id: null, feed: 'Syrup', amount: 2, unit: 'L', hives_fed: 3, fed_on: '2026-01-05', note: null, created_by: 'u2' }] };
  const b = await site('beekeeper', feeds); await b.press('Feed Syrup, 5 Jan 2026'); assert.equal(b.button('Correct feed'), undefined);
  const m = await site('manager', feeds); await m.press('Feed Syrup, 5 Jan 2026'); await m.press('Correct feed'); assert.equal(m.field('Amount per hive').value, '2'); m.type('Hives fed', '4'); await m.press('Save feed'); assert.deepEqual([m.last(F).hives_fed, m.last(F).amount, m.last(F).unit], [4, 2, 'L']);
  await m.press('Remove feed'); await m.press('Yes, remove it'); assert.ok(m.last(F).archived_at);
});

/* ---- As part of a visit ---- */

test('one save records the visit, its treatment and its feed, all with the visit\'s date', async () => {
  const s = await site(); await s.press('Record visit'); s.type('Date', '2026-02-03'); await s.press('Add treatment'); s.type('Treatment', 'Strips'); s.type('Due out', '2026-04-01'); await s.press('Add feed'); s.type('Feed', 'Syrup'); s.type('Amount per hive', '2'); s.pick('Unit', 'L'); await s.press('Save visit');
  const v = s.last(V); assert.deepEqual([s.last(T).visit_id, s.last(T).date_in, s.last(F).visit_id, s.last(F).fed_on], [v.id, '2026-02-03', v.id, '2026-02-03']); assert.deepEqual(s.sent.map(([t]) => t), [V, T, F]);
  assert.match(s.button('Visit 3 Feb 2026').textContent, /Treated · Fed/); assert.doesNotMatch(s.text(), /Nothing noted/);
  await s.press('Visit 3 Feb 2026'); assert.ok(s.button('Treatment Strips')); await s.press('Feed Syrup, 3 Feb 2026'); assert.equal(s.title(), 'Syrup'); await s.press('Back'); assert.equal(s.title(), 'Visit, 3 Feb 2026');
});
test('a mistake in the treatment stops the whole visit; leaving it out lets it save', async () => {
  const s = await site(); await s.press('Record visit'); s.type('Notes', 'keep'); await s.press('Add treatment'); s.type('Treatment', 'Strips'); await s.press('Save visit'); assert.match(s.text(), /due-out date/); assert.equal((await s.store.list(V)).length, 0); assert.equal(s.field('Notes').value, 'keep');
  await s.press('Leave out treatment'); await s.press('Save visit'); assert.ok(s.last(V)); assert.equal(s.last(T), undefined);
});
test('correcting a visit\'s date says its treatment and feed keep theirs', async () => {
  const s = await site('manager', { [V]: [{ id: 'v', apiary_id: '1', hive_id: null, visited_on: '2026-01-05', problems: [], created_by: 'u1' }], [T]: [treat('t', 'Strips', day(3), { visit_id: 'v' })] }); await s.press('Visit 5 Jan 2026'); await s.press('Correct visit'); s.type('Date', '2026-01-04'); await s.press('Save visit'); assert.match(s.text(), /treatment.*keep.*own date/i); assert.equal(s.last(T), undefined);
  await s.press('Remove visit'); assert.match(s.text(), /stay/);
});
test('everything the forms can save is accepted by the database, with no signal at the time', async () => {
  const { field } = require('./helpers/field'); const { UNITS } = await import('../src/feeds.js'); const f = await field(); const a = await f.phone('manager'); a.net.up = false;
  const s = await a.store.save('hive_apiaries', f.site('One')); const h = await a.store.save(H, { apiary_id: s.id, description: 'gate' }); const v = await a.store.save(V, { apiary_id: s.id, hive_id: h.id, visited_on: '2026-01-01', problems: [] });
  for (const [unit] of UNITS) await a.store.save(F, { apiary_id: s.id, hive_id: h.id, visit_id: v.id, feed: 'X', amount: 1.5, unit, hives_fed: null, fed_on: '2026-01-01', note: null });
  await a.store.save(T, { apiary_id: s.id, hive_id: h.id, visit_id: v.id, product: 'X', batch: null, hives_treated: null, date_in: '2026-01-01', due_out: '2027-01-02', date_out: null, note: null }); a.net.up = true; await a.sync.run(); assert.deepEqual([a.sync.status.state, a.sync.status.unsent], ['saved', 0]);
});
