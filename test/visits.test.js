// Site and single-hive visits.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { openApp } = require('./helpers/screens');
const V = 'hive_visits', H = 'hive_hives';
const SITES = [['1', 'Bee Hill'], ['2', 'Creek']].map(([id, site_name]) => ({ id, site_name, active: true, source: 'V', apiary_number: `X${id}` }));
const HIVES = [{ id: 'h1', apiary_id: '1', label_number: '14', watching: true, watch_reason: 'Weak', status: 'alive' }];
const visit = (id, visited_on, x) => ({ id, apiary_id: '1', hive_id: null, visited_on, hives_checked: null, problems: [], notes: null, created_by: 'u1', ...x });
const rows = (visits = []) => ({ hive_apiaries: SITES, [H]: HIVES, [V]: visits, hive_counts: [{ id: 'c1', apiary_id: '1', hive_count: 40, counted_on: '2026-01-01' }] });
async function at(role, visits) { const s = await openApp({ role, rows: rows(visits) }); await s.press('Apiaries'); await s.press('Bee Hill'); return s; }

test('a visit needs nothing but the date', async () => {
  const { isoDay } = await import('../src/sites.js');
  const s = await at(); assert.match(s.text(), /No visits yet/); await s.press('Record visit'); assert.equal(s.field('Date').value, isoDay()); await s.press('Save visit');
  const v = s.last(V); assert.deepEqual([v.apiary_id, v.hive_id, v.visited_on, v.hives_checked, v.problems, v.notes], ['1', null, isoDay(), null, [], null]);
  assert.equal(s.title(), 'Bee Hill'); assert.match(s.text(), /Saved/); assert.doesNotMatch(s.text(), /No visits yet/); assert.match(s.text(), /40 hives/);
});
test('a visit with everything', async () => {
  const s = await at(); await s.press('Record visit'); s.type('Date', '2026-02-03'); s.type('Hives checked', '12');
  s.pick('Problems', 'Mites'); s.pick('Problems', 'Wasps'); s.pick('Problems', 'Weak'); s.pick('Problems', 'Weak'); s.type('Notes', ' Windy '); await s.press('Save visit');
  const v = s.last(V); assert.deepEqual([v.visited_on, v.hives_checked, v.problems, v.notes], ['2026-02-03', 12, ['Mites', 'Wasps'], 'Windy']);
  assert.match(s.text(), /3 Feb 2026/); assert.match(s.text(), /12 hives checked/); assert.match(s.text(), /Mites, Wasps/);
});
test('wrong numbers and dates are refused, and nothing typed is lost', async () => {
  const s = await at(); await s.press('Record visit'); s.type('Notes', 'keep me'); s.pick('Problems', 'Mites');
  s.type('Hives checked', '2001'); await s.press('Save visit'); assert.match(s.text(), /0 to 2000/);
  s.type('Hives checked', ''); s.type('Date', '2999-01-01'); await s.press('Save visit'); assert.match(s.text(), /future/);
  s.type('Date', ''); await s.press('Save visit'); assert.match(s.text(), /Enter the date/);
  assert.equal(s.sent.length, 0); assert.equal(s.field('Notes').value, 'keep me'); assert.equal(s.choice('Problems', 'Mites').getAttribute('aria-pressed'), 'true');
});
test('a single-hive visit adds the tap questions; one answer each, and a second tap clears it', async () => {
  const s = await at(); await s.press('Hive 14'); await s.press('Record visit');
  s.pick('Queen', 'Not seen'); s.pick('Queen', 'Seen'); s.pick('Eggs', 'Yes'); s.pick('Brood', 'Patchy'); s.pick('Strength', '4'); s.pick('Temperament', 'Calm'); s.pick('Temperament', 'Calm'); s.pick('Stores', 'Low'); await s.press('Save visit');
  const v = s.last(V); assert.deepEqual([v.apiary_id, v.hive_id, v.queen, v.eggs, v.brood, v.strength, v.temper, v.stores, v.hives_checked], ['1', 'h1', 'seen', 'yes', 'patchy', 4, null, 'low', null]);
  assert.equal(s.title(), 'Hive 14'); assert.match(s.text(), /Queen seen/); assert.match(s.text(), /Strength 4 of 5/);
  await s.press('Back'); assert.match(s.text(), /Hive 14.*Queen seen/, 'also on the site page, with the hive named');
});
test('every answer a visit can hold is one the database accepts', async () => {
  const { field } = require('./helpers/field'); const { QUESTIONS } = await import('../src/visits.js');
  const f = await field(); const a = await f.phone('beekeeper'); const m = await f.phone('manager');
  const site = await m.store.save('hive_apiaries', f.site('One')); await m.sync.run(); await a.sync.run();
  for (const [key, , answers] of QUESTIONS) for (const [value] of answers) await a.store.save(V, { apiary_id: site.id, hive_id: null, visited_on: '2026-01-01', problems: ['Weak'], [key]: value });
  await a.sync.run(); assert.deepEqual([a.sync.status.state, a.sync.status.unsent], ['saved', 0]);
});
test('a hive added and visited with no signal is sent in the right order', async () => {
  const { field } = require('./helpers/field'); const f = await field(); const m = await f.phone('manager');
  m.net.up = false; const site = await m.store.save('hive_apiaries', f.site('One')); const hive = await m.store.save(H, { apiary_id: site.id, description: 'gate' });
  await m.store.save(V, { apiary_id: site.id, hive_id: hive.id, visited_on: '2026-01-01', problems: [] }); m.net.up = true; await m.sync.run();
  assert.equal(m.sync.status.state, 'saved'); assert.equal((await f.db.owner('select * from public.hive_visits')).length, 1);
});
test('newest first, five at a time, archived ones hidden', async () => {
  const many = Array.from({ length: 7 }, (_, i) => visit(`v${i}`, `2026-01-0${i + 1}`)); const s = await at('viewer', [...many, visit('gone', '2026-05-05', { archived_at: 'x' })]);
  const days = () => [...s.doc.querySelectorAll('.visits .name')].map((x) => x.textContent); assert.deepEqual(days(), ['7 Jan 2026', '6 Jan 2026', '5 Jan 2026', '4 Jan 2026', '3 Jan 2026']);
  await s.press('Show all 7 visits'); assert.equal(days().length, 7); assert.equal(s.button('Record visit'), undefined, 'viewers only look');
});
test('opening a visit shows all of it and who made it', async () => {
  const s = await at('viewer', [visit('v1', '2026-01-05', { problems: ['Old problem name'], notes: 'Long note', created_by: 'u2' })]); await s.press('Visit 5 Jan 2026');
  for (const w of [/Old problem name/, /Long note/, /Ben/, /Bee Hill/]) assert.match(s.text(), w); assert.equal(s.button('Correct visit'), undefined);
});
test('people correct their own visits, managers any; a name no longer in the list is kept', async () => {
  const list = [visit('mine', '2026-01-05', { problems: ['Old problem name'], hives_checked: 0, notes: 'n' }), visit('ben', '2026-01-04', { created_by: 'u2' })];
  const s = await at('beekeeper', list); await s.press('Visit 4 Jan 2026'); assert.equal(s.button('Correct visit'), undefined); await s.press('Back');
  await s.press('Visit 5 Jan 2026'); assert.equal(s.button('Remove visit'), undefined); await s.press('Correct visit'); assert.equal(s.field('Hives checked').value, '0');
  s.pick('Problems', 'Mites'); await s.press('Save visit'); const v = s.last(V); assert.deepEqual([v.id, v.problems, v.hives_checked, v.notes], ['mine', ['Mites', 'Old problem name'], 0, 'n']);
  const m = await at('manager', list); await m.press('Visit 4 Jan 2026'); assert.ok(m.button('Correct visit')); await m.press('Remove visit'); assert.equal(m.sent.length, 0);
  await m.press('Yes, remove it'); assert.ok(m.last(V).archived_at); assert.equal(m.title(), 'Bee Hill'); assert.equal(m.button('Visit 4 Jan 2026'), undefined);
});
test('AFB suspected shows the seven-day rule and HiveHub, until it is unticked', async () => {
  const s = await at(); await s.press('Record visit'); assert.doesNotMatch(s.text(), /7 days/); s.pick('Problems', 'AFB suspected'); assert.match(s.text(), /within 7 days/); assert.match(s.text(), /NZ Bee Health & Biosecurity \(NZBB\)/); assert.match(s.text(), /destroyed/); assert.doesNotMatch(s.text(), /Management Agency/); assert.ok(s.link('Open HiveHub'));
  await s.press('Save visit'); const b = s.doc.querySelector('.visits button'); b.click(); await s.settle(); assert.match(s.text(), /within 7 days/, 'and on the saved visit'); await s.press('Correct visit');
  assert.match(s.text(), /within 7 days/); s.pick('Problems', 'AFB suspected'); assert.doesNotMatch(s.text(), /7 days/);
});
test('adding a hive to watch during a visit keeps what was typed', async () => {
  const s = await at(); await s.press('Record visit'); s.type('Notes', 'keep me'); s.type('Hives checked', '9'); s.pick('Problems', 'Weak');
  await s.press('Watch a hive'); s.type('Label', '77'); await s.press('Weak'); await s.press('Save hive');
  assert.equal(s.title(), 'Record visit'); assert.match(s.text(), /Watching Hive 77/); assert.equal(s.field('Notes').value, 'keep me'); assert.equal(s.field('Hives checked').value, '9'); assert.equal(s.choice('Problems', 'Weak').getAttribute('aria-pressed'), 'true');
  await s.press('Back'); assert.match(s.text(), /haven't saved/, 'still counts as unsaved'); await s.press('Keep editing');
  await s.press('Watch a hive'); await s.press('Back'); assert.equal(s.field('Notes').value, 'keep me'); await s.press('Save visit'); assert.equal(s.last(V).notes, 'keep me'); assert.equal(s.last(H).label_number, '77');
});
test('tapping an answer counts as unsaved', async () => {
  const s = await at(); await s.press('Record visit'); s.pick('Problems', 'Weak'); await s.press('Back'); assert.match(s.text(), /haven't saved/);
});
test('crew see the manager\'s names, in order, without ones out of use', async () => {
  const s = await openApp({ rows: { ...rows(), hive_lists: [{ id: 'a', kind: 'problem', name: 'Bears', place: -5, active: true }, { id: 'b', kind: 'problem', name: 'Old one', place: 1, active: false }] } });
  await s.press('Apiaries'); await s.press('Bee Hill'); await s.press('Record visit'); const g = [...s.doc.querySelectorAll('fieldset')][0]; assert.equal(g.querySelector('button').textContent, 'Bears'); assert.doesNotMatch(g.textContent, /Old one/);
});
test('the waiting list names a visit', async () => {
  const s = await at(); s.store.close(); const { openApp: again } = require('./helpers/screens'); const t = await again({ rows: rows() });
  await t.store.save(V, { apiary_id: '1', visited_on: '2026-01-05', problems: [] }); t.doc.querySelector('.status').click(); await t.settle(); assert.match(t.text(), /Visit, 5 Jan 2026/);
});
