// Recording harvests at a site.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { openApp } = require('./helpers/screens');
const X = 'hive_harvests', V = 'hive_visits';
const SITES = [{ id: '1', site_name: 'Bee Hill', active: true, source: 'V', apiary_number: 'X1' }];
const day = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const line = (id, x) => ({ id, apiary_id: '1', harvested_on: '2026-01-05', honey_type: 'Manuka', blend: null, box_type: 'FD', boxes: 5, hives: null, pallet: null, quarantine: false, rmp_id: 'MNZ01', note: null, created_by: 'u1', ...x });
const afb = (n, x) => ({ id: `v${n}`, apiary_id: '1', hive_id: null, visited_on: day(n), problems: ['AFB suspected'], created_by: 'u1', ...x });
async function at(role, rows = {}) { const s = await openApp({ role, rows: { hive_apiaries: SITES, ...rows } }); await s.press('Apiaries'); await s.press('Bee Hill'); return s; }
// The fields of one line, as labels repeat when there are several.
const inLine = (s, n) => { const box = [...s.doc.querySelectorAll('.line')][n - 1]; assert.ok(box, `no line ${n}`); return {
  field: (label) => { const l = [...box.querySelectorAll('label')].find((e) => e.textContent === label); assert.ok(l, label); return s.doc.getElementById(l.htmlFor); },
  type(label, v) { const f = this.field(label); f.value = v; f.dispatchEvent(new s.dom.window.Event('input', { bubbles: true })); },
  box(t) { [...box.querySelectorAll('.chip')].find((b) => b.textContent === t).click(); } }; };
const fill = (l, x = {}) => { l.type('Honey type', x.honey || 'Manuka'); l.box(x.box || 'FD'); l.type('Boxes', x.boxes || '12'); };

test('the lists start with the names Harvest Decs uses, spelled the same', async () => {
  const s = await openApp({ role: 'manager' }); await s.press('Lists'); const names = (k) => [...s.doc.querySelectorAll(`[data-kind=${k}] > ul .name`)].map((e) => e.textContent);
  const honey = ['Rewarewa', 'Rewarewa Blend', 'Manuka', 'Manuka Blend', 'FD Manuka 3/4 Tawari', 'Tawari', 'Tawari Blend', 'Clover', 'Clover Blend', 'Kanuka', 'Kanuka Blend', 'Hinai Blend', 'Bush Blend', 'Blend'];
  assert.deepEqual(names('honey_type'), honey); assert.deepEqual(names('blend'), honey.filter((n) => !['Bush Blend', 'FD Manuka 3/4 Tawari'].includes(n))); assert.match(s.text(), /spell.*as in Harvest Decs/i); assert.equal(s.sent.length, 0);
  const { STARTERS } = await import('../src/lists.js'); assert.equal(new Set(STARTERS.map((x) => x.id)).size, STARTERS.length);
});
test('one line with only what is needed', async () => {
  const s = await at(); assert.match(s.text(), /No harvests yet/); await s.press('Record harvest'); fill(inLine(s, 1)); await s.press('Save harvest');
  const r = s.last(X); assert.deepEqual([r.apiary_id, r.harvested_on, r.honey_type, r.blend, r.box_type, r.boxes, r.hives, r.pallet, r.quarantine, r.rmp_id, r.note], ['1', day(0), 'Manuka', null, 'FD', 12, null, null, false, 'MNZ01', null]);
  assert.equal(s.title(), 'Bee Hill'); assert.match(s.text(), /12 boxes Manuka/); assert.match(s.text(), /No pallet yet/);
});
test('one line with everything; the pallet is tidied', async () => {
  const s = await at(); await s.press('Record harvest'); s.type('Date', '2026-02-03'); const l = inLine(s, 1); fill(l, { box: '3/4' }); l.type('Blend', 'Tawari'); l.type('Hives', '30'); l.type('Pallet ID', ' n12a '); l.type('Note', ' wet '); s.pick('Quarantine', 'Yes'); await s.press('Save harvest');
  const r = s.last(X); assert.deepEqual([r.harvested_on, r.box_type, r.blend, r.hives, r.pallet, r.quarantine, r.note], ['2026-02-03', '3/4', 'Tawari', 30, 'N12A', true, 'wet']); assert.match(s.text(), /Pallet N12A/); assert.match(s.text(), /Quarantine/);
});
test('several lines in one save; a new line starts like the last', async () => {
  const s = await at(); await s.press('Record harvest'); fill(inLine(s, 1), { honey: 'Tawari' }); await s.press('Add another line'); const l = inLine(s, 2); assert.equal(l.field('Honey type').value, 'Tawari'); assert.equal(l.field('Boxes').value, ''); assert.equal(l.field('Pallet ID').value, '');
  l.type('Honey type', 'Kanuka'); l.type('Boxes', '3'); await s.press('Add another line'); await s.press('Remove line 3'); await s.press('Save harvest');
  assert.deepEqual(s.sent.filter(([t]) => t === X).map(([, r]) => [r.honey_type, r.boxes, r.box_type]).sort(), [['Kanuka', 3, 'FD'], ['Tawari', 12, 'FD']]);
});
test('mistakes name their line, save nothing and lose nothing', async () => {
  const s = await at(); await s.press('Record harvest'); await s.press('Save harvest'); assert.match(s.text(), /Choose the honey type/); fill(inLine(s, 1)); await s.press('Add another line'); const l = inLine(s, 2);
  for (const bad of ['', '0', '2.5', 'x', '2001']) { l.type('Boxes', bad); await s.press('Save harvest'); assert.match(s.doc.querySelector('.note').textContent, /Line 2: Boxes must be a whole number/, bad); }
  l.type('Boxes', '4'); l.type('Hives', '-1'); await s.press('Save harvest'); assert.match(s.text(), /Line 2: Hives must be/); l.type('Hives', ''); s.type('Date', '2999-01-01'); await s.press('Save harvest'); assert.match(s.text(), /future/); s.type('Date', ''); await s.press('Save harvest'); assert.match(s.text(), /Enter the date/);
  assert.equal(s.sent.length, 0); assert.equal(inLine(s, 1).field('Boxes').value, '12'); s.type('Date', '2026-01-01'); await s.press('Save harvest'); assert.equal((await s.store.list(X)).length, 2);
});
test('a box type must be chosen', async () => { const s = await at(); await s.press('Record harvest'); const l = inLine(s, 1); l.type('Honey type', 'Manuka'); l.type('Boxes', '1'); await s.press('Save harvest'); assert.match(s.text(), /Choose the box type/); });
test('AFB suspected in the last 12 months: quarantine has to be answered', async () => {
  const s = await at('beekeeper', { [V]: [afb(-360)] }); await s.press('Record harvest'); assert.match(s.text(), /AFB was suspected here/); fill(inLine(s, 1)); await s.press('Save harvest'); assert.match(s.text(), /Say whether .* quarantine/); assert.equal(s.sent.length, 0); s.pick('Quarantine', 'No'); await s.press('Save harvest'); assert.equal(s.last(X).quarantine, false);
  for (const v of [afb(-370), afb(-5, { archived_at: 'x' }), afb(-5, { apiary_id: '2' }), afb(-5, { problems: ['Mites'] })]) { const t = await at('beekeeper', { [V]: [v] }); await t.press('Record harvest'); assert.doesNotMatch(t.text(), /AFB was suspected/); }
});
test('newest first, three at a time, viewers only look', async () => {
  const s = await at('viewer', { [X]: [1, 2, 3, 4].map((n) => line(`h${n}`, { harvested_on: `2026-01-0${n}`, boxes: n })) }); assert.equal(s.button('Record harvest'), undefined);
  assert.deepEqual([...s.doc.querySelectorAll('.harvests > ul .name')].map((e) => e.textContent), ['4 boxes Manuka', '3 boxes Manuka', '2 boxes Manuka']); assert.match(s.doc.querySelector('.harvests details').textContent, /Earlier harvests \(1\)1 box Manuka/);
});
test('people correct their own, managers any and the RMP ID; a name no longer listed is kept', async () => {
  const rows = { [X]: [line('mine', { honey_type: 'Old name', pallet: 'N1', hives: 3 }), line('ben', { created_by: 'u2', boxes: 9 })] };
  const s = await at('beekeeper', rows); await s.press('Harvest 9 boxes Manuka, 5 Jan 2026'); assert.equal(s.button('Correct harvest'), undefined); assert.match(s.text(), /Ben/); await s.press('Back');
  await s.press('Harvest 5 boxes Old name, 5 Jan 2026'); assert.equal(s.button('Remove harvest'), undefined); await s.press('Correct harvest'); assert.equal(s.button('Add another line'), undefined); const l = inLine(s, 1); assert.equal(l.field('Honey type').value, 'Old name'); l.type('Pallet ID', ''); l.type('Boxes', '6'); assert.doesNotMatch(s.text(), /RMP ID/); await s.press('Save harvest');
  const r = s.last(X); assert.deepEqual([r.id, r.honey_type, r.boxes, r.pallet, r.hives, r.rmp_id], ['mine', 'Old name', 6, null, 3, 'MNZ01']);
  const m = await at('manager', rows); await m.press('Harvest 9 boxes Manuka, 5 Jan 2026'); await m.press('Correct harvest'); m.type('RMP ID', ' '); await m.press('Save harvest'); assert.match(m.text(), /Enter the RMP ID/); m.type('RMP ID', ' ABC02 '); await m.press('Save harvest'); assert.equal(m.last(X).rmp_id, 'ABC02');
  await m.press('Remove harvest'); await m.press('Yes, remove it'); assert.ok(m.last(X).archived_at); assert.equal(m.title(), 'Bee Hill');
});
test('a single hive\'s page has no harvests part', async () => { const s = await at('beekeeper', { hive_hives: [{ id: 'h1', apiary_id: '1', label_number: '14', watching: true, watch_reason: 'Weak', status: 'alive' }] }); await s.press('Hive 14'); assert.equal(s.button('Record harvest'), undefined); });
test('saved with no signal, accepted by the database later, and seen by the manager', async () => {
  const { field } = require('./helpers/field'); const f = await field(); const m = await f.phone('manager'); const a = await f.phone('beekeeper'); const site = await m.store.save('hive_apiaries', f.site('One')); await m.sync.run(); await a.sync.run(); a.net.up = false;
  const { id, created_by, apiary_id, ...rest } = line('x'); await a.store.saveAll([[X, { ...rest, apiary_id: site.id }], [X, { ...rest, apiary_id: site.id, box_type: '3/4', pallet: 'N1', quarantine: true }]]); a.net.up = true; await a.sync.run(); await m.sync.run(); assert.equal(a.sync.status.state, 'saved'); assert.equal((await m.store.list(X)).length, 2);
});
