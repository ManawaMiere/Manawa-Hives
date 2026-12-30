// Single hives that need watching. Real device storage, stand-in server.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { JSDOM } = require('jsdom');
const H = 'hive_hives', M = 'hive_moves';
const base = { archived_at: null, created_at: '2026-01-01T00:00:00Z', changed_at: '2026-01-01T00:00:00Z', received_at: '2026-01-01T00:00:00Z' };
const SITES = [['1', 'Bee Hill', true], ['2', 'Creek', true], ['3', 'Old Yard', false]].map(([id, site_name, active]) => ({ ...base, id, site_name, active, source: 'V', apiary_number: `X${id}` }));
const HIVES = [
  { ...base, id: 'h1', apiary_id: '1', label_number: '14', description: null, watching: true, watch_reason: 'Queen problem', status: 'alive', queen_year: 2025, queen_colour: 'Blue', hive_type: null, notes: 'Marked' },
  { ...base, id: 'h2', apiary_id: '1', label_number: null, description: 'second from the gate', watching: true, watch_reason: 'Weak', status: 'alive' },
  { ...base, id: 'h3', apiary_id: '1', label_number: '9', watching: false, watch_reason: null, status: 'dead' },
  { ...base, id: 'h4', apiary_id: '2', label_number: '20', watching: true, watch_reason: 'Weak', status: 'alive' },
  { ...base, id: 'h5', apiary_id: '1', label_number: '99', watching: true, watch_reason: 'x', status: 'alive', archived_at: 'x' }];
async function open(role = 'beekeeper') {
  const { startApp } = await import('../src/app.js'); const { openStore } = await import('../src/store.js'); const { IDBFactory } = await import('fake-indexeddb'); const indexedDB = new IDBFactory();
  const me = { user_id: 'u1', display_name: 'Mia', role, active: true }; const store = await openStore('u1', { indexedDB });
  await store.setMeta('me', me); await store.received('hive_apiaries', SITES); await store.received(H, HIVES);
  await store.received('hive_counts', [{ ...base, id: 'c1', apiary_id: '1', hive_count: 40, counted_on: '2026-01-01' }]);
  const sent = []; const api = { savedUser: async () => 'u1', savedEmail: async () => '', getMe: async () => me, listMembers: async () => [me], fetchPage: async () => [], send: async (t, r) => { sent.push([t, r]); return r; } };
  const dom = new JSDOM('<!doctype html><body><div id="app"></div></body>', { url: 'https://example.com/' }); const doc = dom.window.document;
  await startApp({ root: doc.getElementById('app'), api, version: 'v', openStore: (id) => openStore(id, { indexedDB }) });
  const settle = (ms = 80) => new Promise((r) => setTimeout(r, ms)); await settle();
  const s = { doc, sent, store, settle, text: () => doc.querySelector('main').textContent,
    button: (n) => [...doc.querySelectorAll('button')].find((b) => b.textContent.trim() === n || b.getAttribute('aria-label') === n),
    press: async (n) => { const b = s.button(n); assert.ok(b, `no "${n}" in: ${s.text()}`); b.click(); await settle(); },
    type: (label, v) => { const l = [...doc.querySelectorAll('label')].find((x) => x.textContent.trim() === label); assert.ok(l, `no field ${label}`); const f = doc.getElementById(l.htmlFor); f.value = v; f.dispatchEvent(new dom.window.Event('input', { bubbles: true })); },
    last: (t) => sent.filter(([x]) => x === t).at(-1)[1] };
  await s.press('Apiaries'); return s;
}
const at = async (role) => { const s = await open(role); await s.press('Bee Hill'); return s; };

test('a site shows the hives to watch and why; ended ones are kept apart; the count is untouched', async () => {
  const s = await at('viewer');
  assert.match(s.text(), /2 hives to watch/); assert.match(s.text(), /Hive 14.*Queen problem/); assert.match(s.text(), /second from the gate.*Weak/); assert.match(s.text(), /40 hives/);
  assert.match(s.doc.querySelector('details').textContent, /Hive 9.*Dead/); assert.doesNotMatch(s.text(), /Hive 99|Hive 20/); assert.equal(s.button('Watch a hive'), undefined);
});
test('watching an unlabelled hive needs where it sits and why', async () => {
  const s = await at(); await s.press('Watch a hive'); await s.press('Save hive'); assert.match(s.text(), /label, or say where it sits/);
  s.type('Where it sits', 'by the fence'); await s.press('Save hive'); assert.match(s.text(), /Say why/); assert.equal(s.sent.length, 0);
  await s.press('Weak'); await s.press('Save hive');
  const h = s.last(H); assert.deepEqual([h.apiary_id, h.label_number, h.description, h.watching, h.watch_reason, h.status], ['1', null, 'by the fence', true, 'Weak', 'alive']);
  assert.match(s.text(), /3 hives to watch/); assert.match(s.text(), /40 hives/);
});
test('a label already used says where that hive is', async () => {
  const s = await at(); await s.press('Watch a hive'); s.type('Label', ' 20 '); await s.press('Weak'); await s.press('Save hive'); assert.match(s.text(), /already on a hive at Creek/); assert.equal(s.sent.length, 0);
});
test('the hive page shows its details, and changes keep the rest', async () => {
  const s = await at(); await s.press('Hive 14'); for (const w of [/Queen problem/, /2025/, /Blue/, /Marked/, /Bee Hill/]) assert.match(s.text(), w);
  await s.press('Change hive'); s.type('Queen year', '26'); await s.press('Save hive'); assert.match(s.text(), /four digits/);
  s.type('Queen year', '2026'); await s.press('Save hive'); const h = s.last(H); assert.deepEqual([h.id, h.queen_year, h.notes, h.label_number, h.watching], ['h1', 2026, 'Marked', '14', true]);
});
test('stop watching, then watch again', async () => {
  const s = await at(); await s.press('Hive 14'); await s.press('Stop watching'); assert.equal(s.last(H).watching, false); assert.match(s.text(), /Not being watched/);
  await s.press('Watch again'); assert.equal(s.last(H).watching, true);
});
test('marking dead, merged or sold ends watching and points to the count', async () => {
  const s = await at(); await s.press('Hive 14'); await s.press('No longer here'); assert.equal(s.sent.length, 0);
  await s.press('Dead'); assert.deepEqual([s.last(H).status, s.last(H).watching], ['dead', false]); assert.match(s.text(), /Bee Hill is still counted as 40 hives/);
  await s.press('Put back as alive'); assert.equal(s.last(H).status, 'alive');
});
test('moving changes the hive and records the move together', async () => {
  const s = await at(); await s.press('Hive 14'); await s.press('Move to another site');
  assert.equal(s.button('Bee Hill'), undefined); assert.equal(s.button('Old Yard'), undefined, 'only sites in use'); await s.press('Creek'); await s.press('Move here');
  assert.equal(s.last(H).apiary_id, '2'); const m = s.last(M); assert.deepEqual([m.hive_id, m.from_apiary_id, m.to_apiary_id, m.moved_on.length], ['h1', '1', '2', 10]);
  assert.match(s.text(), /Moved from Bee Hill/); assert.match(s.text(), /counts.*haven't changed/);
});
test('moving can search every site not archived', async () => {
  const s = await at(); await s.press('Hive 14'); await s.press('Move to another site'); s.type('Search', 'yard'); await s.settle(); assert.ok(s.button('Old Yard'));
});
test('viewers only look; only managers can remove a hive added by mistake', async () => {
  const v = await at('viewer'); await v.press('Hive 14'); for (const b of ['Change hive', 'Stop watching', 'Move to another site', 'No longer here', 'Remove hive']) assert.equal(v.button(b), undefined, b);
  const b = await at('beekeeper'); await b.press('Hive 14'); assert.equal(b.button('Remove hive'), undefined);
  const m = await at('manager'); await m.press('Hive 14'); await m.press('Remove hive'); await m.press('Yes, remove it'); assert.ok(m.last(H).archived_at); assert.match(m.text(), /1 hive to watch/);
});
