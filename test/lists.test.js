// The names crew choose from: treatments, feeds and problems.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { openApp } = require('./helpers/screens');
const L = 'hive_lists';
const open = async (rows) => { const s = await openApp({ role: 'manager', rows }); await s.press('Lists'); return s; };
const order = (s, kind) => [...s.doc.querySelectorAll(`[data-kind=${kind}] > ul .name`)].map((x) => x.textContent);

test('only managers get the Lists button', async () => {
  for (const role of ['beekeeper', 'viewer']) assert.equal((await openApp({ role })).button('Lists'), undefined, role);
});
test('feeds start with Sugar syrup, treatments start empty, problems include AFB suspected; nothing is saved by looking', async () => {
  const s = await open(); assert.deepEqual(order(s, 'feed'), ['Sugar syrup']); assert.deepEqual(order(s, 'treatment'), []);
  assert.ok(order(s, 'problem').includes('AFB suspected')); assert.match(s.text(), /as it is on the packet/); assert.equal(s.sent.length, 0);
});
test('adding a name, blank and repeated names refused', async () => {
  const s = await open(); await s.press('Add feed'); await s.press('Save'); assert.match(s.text(), /Enter a name/);
  s.type('Name', ' sugar SYRUP '); await s.press('Save'); assert.match(s.text(), /already in the list/); assert.equal(s.sent.length, 0);
  s.type('Name', ' Test Patties '); await s.press('Save');
  const r = s.last(L); assert.deepEqual([r.kind, r.name, r.active], ['feed', 'Test Patties', true]); assert.deepEqual(order(s, 'feed'), ['Sugar syrup', 'Test Patties']);
});
test('the same name can be in two different lists', async () => {
  const s = await open(); await s.press('Add treatment'); s.type('Name', 'Sugar syrup'); await s.press('Save'); assert.equal(s.last(L).kind, 'treatment');
});
test('renaming a starting name saves it whole, once, and in the same place', async () => {
  const s = await open(); await s.press('Change Sugar syrup'); s.type('Name', 'Raw sugar syrup'); await s.press('Save');
  assert.equal(s.sent.length, 1); const r = s.last(L); assert.deepEqual([r.kind, r.name, r.active, typeof r.place], ['feed', 'Raw sugar syrup', true, 'number']);
  assert.match(r.id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/); assert.deepEqual(order(s, 'feed'), ['Raw sugar syrup']);
});
test('two managers changing the same starting name change one record, not two', async () => {
  const ids = []; for (const name of ['A', 'B']) { const s = await open(); await s.press('Change Sugar syrup'); s.type('Name', name); await s.press('Save'); ids.push(s.last(L).id); }
  assert.equal(ids[0], ids[1]);
});
test('moving up changes the order; the first one has no Move up', async () => {
  const s = await open({ [L]: [{ id: 'a', kind: 'treatment', name: 'One', place: 5, active: true }, { id: 'b', kind: 'treatment', name: 'Two', place: 5, active: true }, { id: 'c', kind: 'treatment', name: 'Three', place: 6, active: true }] });
  assert.deepEqual(order(s, 'treatment'), ['One', 'Two', 'Three']); assert.equal(s.button('Move up One'), undefined);
  await s.press('Move up Three'); assert.deepEqual(order(s, 'treatment'), ['One', 'Three', 'Two']);
  await s.press('Move up Three'); assert.deepEqual(order(s, 'treatment'), ['Three', 'One', 'Two']);
});
test('taking out of use hides it from crew and can be undone', async () => {
  const s = await open(); await s.press('Change Sugar syrup'); await s.press('Take out of use'); assert.equal(s.last(L).active, false);
  assert.deepEqual(order(s, 'feed'), []); assert.match(s.doc.querySelector('[data-kind=feed] details').textContent, /Sugar syrup/);
  await s.press('Change Sugar syrup'); await s.press('Use again'); assert.deepEqual(order(s, 'feed'), ['Sugar syrup']);
});
test('two phones starting from the same starting list agree after sending', async () => {
  const { field } = require('./helpers/field'); const { entries, STARTERS } = await import('../src/lists.js');
  const f = await field(); const a = await f.phone('manager'); const b = await f.phone('beekeeper');
  const syrup = STARTERS.find((x) => x.name === 'Sugar syrup');
  await a.store.save(L, { ...syrup, name: 'Syrup' }); await a.sync.run(); await b.sync.run();
  assert.equal(a.sync.status.state, 'saved'); assert.deepEqual(entries(await b.store.list(L), 'feed').map((x) => x.name), ['Syrup']);
});
