// The apiary screens, run with real device storage and a stand-in server.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { JSDOM } = require('jsdom');

const T = 'hive_apiaries', C = 'hive_counts';
const site = (id, site_name, extra) => ({ id, source: 'Valley', apiary_number: `X${id}`, site_name, active: true, archived_at: null, created_at: '2026-01-01T00:00:00Z', changed_at: '2026-01-01T00:00:00Z', received_at: '2026-01-01T00:00:00Z', ...extra });
const SITES = [
  site('1', 'Bee Hill', { lat: -38.5, lng: 177, address: '1 Hill Road', landowner_name: 'Pat', landowner_phone: '021 000 000', access_notes: 'Shut the gate', hivehub_ref: 'HH-7' }),
  site('2', 'Creek', { lat: -38.1, lng: 177 }), site('3', 'Old Yard', { active: false }), site('4', 'Gone', { archived_at: '2026-02-01T00:00:00Z' }),
];
const COUNTS = [
  { id: 'c1', apiary_id: '1', hive_count: 40, counted_on: '2026-01-10', note: null, created_by: 'u1', created_at: '1', received_at: '2026-01-01T00:00:00Z', archived_at: null },
  { id: 'c2', apiary_id: '1', hive_count: 38, counted_on: '2026-02-10', note: '2 dead', created_by: 'u2', created_at: '2', received_at: '2026-01-01T00:00:00Z', archived_at: null },
];
async function open(role = 'manager', { where, sites = SITES } = {}) {
  const { startApp } = await import('../src/app.js'); const { openStore } = await import('../src/store.js');
  const { IDBFactory } = await import('fake-indexeddb'); const indexedDB = new IDBFactory();
  const me = { user_id: 'u1', display_name: 'Mia', role, active: true, must_change_password: false };
  const setup = await openStore('u1', { indexedDB });
  await setup.setMeta('me', me); await setup.received(T, sites); await setup.received(C, COUNTS);
  const api = { sent: [], savedUser: async () => 'u1', savedEmail: async () => '', getMe: async () => me, listMembers: async () => [me, { user_id: 'u2', display_name: 'Ben' }], fetchPage: async () => [], send: async (t, r) => { api.sent.push([t, r]); return r; }, signOut: async () => {} };
  const dom = new JSDOM('<!doctype html><body><div id="app"></div></body>', { url: 'https://example.com/' }); const doc = dom.window.document;
  const device = { asked: 0, async locate() { device.asked += 1; if (!where) throw new Error('denied'); return where; } };
  const app = await startApp({ root: doc.getElementById('app'), api, version: 'v', device, openStore: (id) => openStore(id, { indexedDB }) });
  const settle = () => new Promise((r) => setTimeout(r, 60)); await settle();
  const named = (sel, name) => [...doc.querySelectorAll(sel)].find((b) => b.textContent.trim() === name || b.getAttribute('aria-label') === name);
  const s = {
    doc, app, api, device, settle, dom, store: setup, text: () => doc.querySelector('main').textContent, button: (n) => named('button', n), link: (n) => named('a', n),
    field: (label) => { const l = [...doc.querySelectorAll('label')].find((x) => x.textContent.trim() === label); assert.ok(l, `no field "${label}" in ${s.text()}`); return doc.getElementById(l.htmlFor); },
    press: async (n) => { const b = s.button(n); assert.ok(b, `no button "${n}" in: ${s.text()}`); b.click(); await settle(); },
    type: async (label, v) => { const f = s.field(label); f.value = v; f.dispatchEvent(new dom.window.Event('input', { bubbles: true })); await settle(); },
    rows: () => [...doc.querySelectorAll('.site .name')].map((x) => x.textContent),
  };
  await s.press('Apiaries'); return s;
}

/* ---- The list ---- */

test('lists only sites in use, with hives and the date counted', async () => {
  const s = await open(); assert.deepEqual(s.rows(), ['Bee Hill', 'Creek']);
  assert.match(s.text(), /38 hives/); assert.match(s.text(), /10 Feb 2026/); assert.match(s.text(), /Not counted yet/);
});
test('Show all sites adds the ones not in use; archived ones only for managers', async () => {
  const s = await open(); await s.press('Show all sites'); assert.deepEqual(s.rows(), ['Bee Hill', 'Creek', 'Gone', 'Old Yard']);
  assert.match(s.text(), /Not in use/); assert.match(s.text(), /Archived/);
  await s.press('Show sites in use'); assert.deepEqual(s.rows(), ['Bee Hill', 'Creek']);
  const b = await open('beekeeper'); await b.press('Show all sites'); assert.deepEqual(b.rows(), ['Bee Hill', 'Creek', 'Old Yard']);
});
test('search also finds sites not in use', async () => {
  const s = await open('viewer'); await s.type('Search', 'yard'); assert.deepEqual(s.rows(), ['Old Yard']);
  await s.type('Search', 'zzz'); assert.match(s.text(), /No sites match/);
});
test('location is only asked for when someone presses Nearest first', async () => {
  const s = await open('viewer', { where: { lat: -38.11, lng: 177, accuracy: 10 } }); assert.equal(s.device.asked, 0);
  await s.press('Nearest first'); assert.deepEqual(s.rows(), ['Creek', 'Bee Hill']); assert.match(s.text(), /1\.1 km/);
  const no = await open('viewer'); await no.press('Nearest first'); assert.match(no.text(), /Could not get your location/); assert.deepEqual(no.rows(), ['Bee Hill', 'Creek']);
});
test('no sites yet: managers are told what to do', async () => {
  const s = await open('manager', { sites: [] }); assert.match(s.text(), /No sites yet/); assert.ok(s.button('Add site'));
  const v = await open('viewer', { sites: [] }); assert.match(v.text(), /No sites yet/); assert.equal(v.button('Add site'), undefined);
});
test('a site arriving from the server appears without losing the search', async () => {
  const s = await open(); await s.type('Search', 'bee');
  await s.store.received(T, [site('9', 'Bee Two')]); await s.app.syncNow(); await s.settle();
  assert.deepEqual(s.rows(), ['Bee Hill', 'Bee Two']); assert.equal(s.field('Search').value, 'bee');
});

/* ---- One site ---- */

test('the site page shows count, history, access, landowner and links', async () => {
  const s = await open('viewer'); await s.press('Bee Hill');
  for (const w of [/38 hives/, /2 dead/, /Ben/, /40/, /Shut the gate/, /Pat/, /1 Hill Road/, /HH-7/, /X1/, /Valley/]) assert.match(s.text(), w);
  assert.equal(s.link('021 000 000').getAttribute('href'), 'tel:021000000');
  assert.match(s.link('Directions').href, /destination=-38\.5(,|%2C)177/); assert.equal(s.link('Directions').rel, 'noopener noreferrer');
  assert.equal(s.link('Open HiveHub').href, 'https://hivehub.afb.org.nz/s/');
  for (const b of ['Add count', 'Change site', 'Archive site']) assert.equal(s.button(b), undefined, b);
});
test('beekeepers can count but not change the site', async () => {
  const s = await open('beekeeper'); await s.press('Bee Hill'); assert.ok(s.button('Add count')); assert.equal(s.button('Change site'), undefined); assert.equal(s.button('Archive site'), undefined);
});
test('adding a count saves it, shows it, and sends it', async () => {
  const s = await open('beekeeper'); await s.press('Bee Hill'); await s.press('Add count');
  assert.equal(s.field('Date counted').value.length, 10);
  await s.type('Number of hives', '36'); await s.type('Note', 'windy'); await s.press('Save count');
  assert.match(s.text(), /36 hives/); assert.match(s.text(), /Saved/);
  const [table, row] = s.api.sent.at(-1); assert.equal(table, C); assert.deepEqual([row.apiary_id, row.hive_count, row.note], ['1', 36, 'windy']);
});
test('bad counts are caught on the phone', async () => {
  const s = await open(); await s.press('Bee Hill'); await s.press('Add count');
  for (const v of ['', '-1', '2001', '3.5', 'ten']) { await s.type('Number of hives', v); await s.press('Save count'); assert.match(s.text(), /whole number from 0 to 2000/, v); }
  await s.type('Number of hives', '3'); await s.type('Date counted', '2099-01-01'); await s.press('Save count'); assert.match(s.text(), /in the future/);
  assert.equal(s.api.sent.length, 0);
});
test('a beekeeper can correct their own count but not someone else\'s', async () => {
  const s = await open('beekeeper'); await s.press('Bee Hill');
  assert.ok(s.button('Correct 40 hives, 10 Jan 2026')); assert.equal(s.button('Correct 38 hives, 10 Feb 2026'), undefined);
  await s.press('Correct 40 hives, 10 Jan 2026'); assert.equal(s.field('Number of hives').value, '40');
  await s.type('Number of hives', '41'); await s.press('Save count');
  assert.deepEqual([s.api.sent.at(-1)[1].id, s.api.sent.at(-1)[1].hive_count], ['c1', 41]);
});

/* ---- Managers changing sites ---- */

test('adding a site, with GPS from the phone', async () => {
  const s = await open('manager', { where: { lat: -38.123456789, lng: 177.2, accuracy: 8 } }); await s.press('Add site');
  await s.type('Source', 'Valley'); await s.type('Apiary number', ' X50 '); await s.type('Site name', 'New Spot');
  await s.press('Use my location'); assert.equal(s.field('GPS').value, '-38.12346, 177.20000'); assert.match(s.text(), /within 8 m/);
  await s.press('Save site');
  const row = s.api.sent.at(-1)[1]; assert.deepEqual([row.apiary_number, row.lat, row.active, row.address], ['X50', -38.12346, true, null]);
  assert.match(s.text(), /New Spot/);
});
test('missing details, wrong GPS and repeats are caught on the phone', async () => {
  const s = await open(); await s.press('Add site'); await s.press('Save site'); assert.match(s.text(), /Enter the source, apiary number and site name/);
  await s.type('Source', 'valley'); await s.type('Apiary number', 'x1'); await s.type('Site name', 'bee hill'); await s.press('Save site'); assert.match(s.text(), /already in the list/);
  await s.type('Site name', 'Other'); await s.type('GPS', '38.5, 177'); await s.press('Save site'); assert.match(s.text(), /minus/); assert.equal(s.api.sent.length, 0);
});
test('changing a site keeps what was not touched, and can switch it out of use', async () => {
  const s = await open(); await s.press('Bee Hill'); await s.press('Change site');
  assert.equal(s.field('GPS').value, '-38.5, 177'); await s.type('Access notes', ''); s.field('In use').click(); await s.press('Save site');
  const row = s.api.sent.at(-1)[1]; assert.deepEqual([row.id, row.access_notes, row.active, row.landowner_name, row.lat], ['1', null, false, 'Pat', -38.5]);
});
test('archiving asks first, and can be undone', async () => {
  const s = await open(); await s.press('Creek'); await s.press('Archive site'); assert.equal(s.api.sent.length, 0);
  await s.press('Yes, archive it'); assert.ok(s.api.sent.at(-1)[1].archived_at); assert.deepEqual(s.rows(), ['Bee Hill']);
  await s.press('Show all sites'); await s.press('Creek'); await s.press('Restore site'); assert.equal(s.api.sent.at(-1)[1].archived_at, null);
});

/* ---- Going back ---- */

test('Back with something typed asks first, and keeps it if you stay', async () => {
  const s = await open(); await s.press('Bee Hill'); await s.press('Add count'); await s.type('Number of hives', '12');
  await s.press('Back'); assert.match(s.text(), /haven't saved/); await s.press('Keep editing'); assert.equal(s.field('Number of hives').value, '12');
  await s.press('Back'); await s.press('Leave without saving'); assert.ok(s.button('Add count')); assert.equal(s.api.sent.length, 0);
});
test('the phone\'s own back button goes back one screen instead of closing the app', async () => {
  const s = await open(); await s.press('Bee Hill');
  s.dom.window.history.back(); await s.settle(); assert.deepEqual(s.rows(), ['Bee Hill', 'Creek']);
  s.dom.window.history.back(); await s.settle(); assert.match(s.text(), /Kia ora/);
});

/* ---- Removing a count ---- */

test('a manager can remove a count, after being asked; the one before becomes current', async () => {
  const s = await open(); await s.press('Bee Hill'); await s.press('Correct 38 hives, 10 Feb 2026');
  await s.press('Remove count'); assert.equal(s.api.sent.length, 0); assert.match(s.text(), /38 hives, 10 Feb 2026/);
  await s.press('Yes, remove it');
  const [table, row] = s.api.sent.at(-1); assert.equal(table, C); assert.equal(row.id, 'c2'); assert.ok(row.archived_at); assert.equal(row.hive_count, 38);
  assert.match(s.doc.querySelector('.big').textContent, /40 hives/); assert.match(s.text(), /Count removed/); assert.doesNotMatch(s.text(), /2 dead/);
});
test('removing the only count leaves the site not counted', async () => {
  const s = await open(); await s.press('Bee Hill');
  for (const c of ['38 hives, 10 Feb 2026', '40 hives, 10 Jan 2026']) { await s.press(`Correct ${c}`); await s.press('Remove count'); await s.press('Yes, remove it'); }
  assert.match(s.doc.querySelector('.big').textContent, /Not counted yet/);
});
test('Cancel keeps the count, and beekeepers have no Remove', async () => {
  const s = await open(); await s.press('Bee Hill'); await s.press('Correct 38 hives, 10 Feb 2026'); await s.press('Remove count'); await s.press('Cancel'); assert.ok(s.button('Remove count')); assert.equal(s.api.sent.length, 0);
  const b = await open('beekeeper'); await b.press('Bee Hill'); await b.press('Correct 40 hives, 10 Jan 2026'); assert.equal(b.button('Remove count'), undefined);
  await s.press('Back'); await s.press('Add count'); assert.equal(s.button('Remove count'), undefined);
});
