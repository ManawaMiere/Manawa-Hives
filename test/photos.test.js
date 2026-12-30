// Photos on a visit: kept on the device, then sent file first, record second.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { openApp } = require('./helpers/screens');
const { field, USERS } = require('./helpers/field');
const P = 'hive_photos', V = 'hive_visits';
const bytes = (n) => new Uint8Array(n).fill(7).buffer;
const rows = (photos = [], visit = {}) => ({ hive_apiaries: [{ id: '1', site_name: 'Bee Hill', active: true, source: 'V', apiary_number: 'X1' }], [V]: [{ id: 'v', apiary_id: '1', hive_id: null, visited_on: '2026-01-05', problems: [], created_by: 'u1', ...visit }], [P]: photos });
const photo = (id, x) => ({ id, apiary_id: '1', hive_id: null, visit_id: 'v', taken_at: '2026-01-05T00:00:00Z', bytes: 10, created_by: 'u2', ...x });
const device = { touch: true, shrink: async (file) => { if (file.name === 'bad') throw new Error('not a picture'); return bytes(200); } };
async function onVisit({ role, photos, ...more } = {}) { const s = await openApp({ role, rows: rows(photos), device, ...more }); await s.press('Apiaries'); await s.press('Bee Hill'); await s.press('Visit 5 Jan 2026'); return s; }
async function choose(s, names, which = 'multiple') {
  const input = [...s.doc.querySelectorAll('input[type=file]')].find((i) => i.hasAttribute(which)); assert.ok(input, which);
  Object.defineProperty(input, 'files', { configurable: true, value: names.map((name) => ({ name, lastModified: Date.parse('2026-01-05T01:00:00Z') })) });
  input.dispatchEvent(new s.dom.window.Event('change', { bubbles: true })); await s.settle(150);
}
const pictures = (s) => s.doc.querySelectorAll('.photos img').length;

/* ---- Screens ---- */

test('a new visit is saved before the camera opens', async () => {
  const s = await openApp({ rows: rows(), device }); await s.press('Apiaries'); await s.press('Bee Hill'); await s.press('Record visit'); s.type('Notes', 'typed'); await s.press('Save and add photos');
  assert.equal(s.last(V).notes, 'typed'); assert.match(s.title(), /^Visit,/); assert.ok(s.button('Take photo')); assert.ok(s.button('Choose photos'));
});
test('a photo is shrunk, saved with its visit, shown, and sent file first', async () => {
  const s = await onVisit(); await choose(s, ['a'], 'capture'); await s.settle(150);
  assert.deepEqual(s.sent.map(([t]) => t), ['file', P]); const p = s.last(P); assert.deepEqual([p.apiary_id, p.visit_id, p.hive_id, p.bytes, p.taken_at], ['1', 'v', null, 200, '2026-01-05T01:00:00.000Z']); assert.equal(s.last('file').id, p.id); assert.equal(pictures(s), 1);
  await s.press('Back'); assert.match(s.button('Visit 5 Jan 2026').textContent, /1 photo/);
});
test('ten at most, and the rest are said to be left out', async () => {
  const s = await onVisit({ photos: Array.from({ length: 8 }, (_, i) => photo(`p${i}`)) }); await choose(s, ['a', 'b', 'c']); assert.equal((await s.store.list(P)).length, 10); assert.match(s.text(), /holds 10 photos, so 1 was left out/); assert.equal(s.button('Choose photos'), undefined); assert.equal(s.button('Take photo'), undefined);
});
test('a file that is not a picture is refused; the others are kept', async () => { const s = await onVisit(); await choose(s, ['a', 'bad', 'b']); assert.equal((await s.store.list(P)).length, 2); assert.match(s.text(), /1 file couldn't be opened as a photo/); });
test('no room on the phone is said plainly, and the visit is untouched', async () => {
  const s = await onVisit({ device: { ...device, shrink: async () => { throw Object.assign(new Error('full'), { name: 'QuotaExceededError' }); } } }); await choose(s, ['a']); assert.match(s.text(), /no room left on this device/i); assert.equal((await s.store.list(P)).length, 0); assert.equal((await s.store.list(V)).length, 1);
});
test('someone else\'s photo needs signal, says so, and can be tried again', async () => {
  let up = false; const s = await onVisit({ role: 'viewer', photos: [photo('p')], server: { getPhoto: async () => { if (!up) throw Object.assign(new Error('x'), { kind: 'offline' }); return bytes(10); } } }); assert.match(s.text(), /Needs signal/); assert.equal(s.button('Choose photos'), undefined, 'viewers only look');
  up = true; await s.press('Photo 1 of 1'); assert.equal(pictures(s), 1); assert.ok(await s.store.file('p'), 'kept for next time');
});
test('opening a photo; only managers remove one', async () => {
  const b = await onVisit({ photos: [photo('p')], server: { getPhoto: async () => bytes(10) } }); await b.press('Photo 1 of 1'); assert.match(b.text(), /Ben/); assert.equal(b.button('Remove photo'), undefined); await b.press('Back'); assert.match(b.title(), /^Visit/);
  const m = await onVisit({ role: 'manager', photos: [photo('p')], server: { getPhoto: async () => bytes(10) } }); await m.press('Photo 1 of 1'); await m.press('Remove photo'); await m.press('Yes, remove it'); assert.ok(m.last(P).archived_at); assert.match(m.title(), /^Visit/); assert.equal(pictures(m), 0);
});
test('a visit found while a hive was still there: photos belong to the hive too', async () => {
  const s = await openApp({ rows: { ...rows([], { hive_id: 'h1' }), hive_hives: [{ id: 'h1', apiary_id: '1', label_number: '14', watching: true, status: 'alive' }] }, device }); await s.press('Apiaries'); await s.press('Bee Hill'); await s.press('Visit 5 Jan 2026, Hive 14'); await choose(s, ['a']); await s.settle(); assert.equal(s.last(P).hive_id, 'h1');
});

/* ---- Keeping and sending ---- */

async function phones() {
  const f = await field(); const a = await f.phone('beekeeper'); const m = await f.phone('manager'); const s = await m.store.save('hive_apiaries', f.site('One')); await m.sync.run(); await a.sync.run();
  const visit = await a.store.save(V, { apiary_id: s.id, hive_id: null, visited_on: '2026-01-01', problems: [] }); const id = crypto.randomUUID();
  const snap = (p = a, x = crypto.randomUUID()) => p.store.saveAll([[P, { id: x, apiary_id: s.id, visit_id: visit.id, taken_at: '2026-01-01T00:00:00Z', bytes: 200 }]], [[x, bytes(200)]]);
  const server = async () => [(await f.db.owner(`select name from storage.objects where bucket_id = 'hive-photos'`)).length, (await f.db.owner('select 1 from public.hive_photos')).length];
  return { f, a, m, id, snap, server };
}
test('the app closing before sending: photo and record are both still there, and go once', async () => {
  const x = await phones(); x.a.net.up = false; await x.snap(x.a, x.id); await x.a.sync.run(); x.a.store.close();
  const again = await x.f.phone('beekeeper', x.a.factory); assert.equal((await again.store.file(x.id)).bytes.byteLength, 200); await again.sync.run(); await again.sync.run(); assert.deepEqual(await x.server(), [1, 1]); assert.equal(again.net.sent.filter((n) => n.startsWith('file/')).length, 1);
});
test('the file arrives but the reply is lost: sent again without doubling', async () => {
  const x = await phones(); x.a.net.dropFileReplies = 1; await x.snap(); await x.a.sync.run(); assert.equal(x.a.sync.status.unsent, 1); assert.deepEqual(await x.server(), [1, 0]); await x.a.sync.run(); assert.deepEqual(await x.server(), [1, 1]); assert.equal(x.a.sync.status.state, 'saved');
});
test('the file is sent but its record is not: next time only the record goes', async () => {
  const x = await phones(); await x.snap(x.a, x.id); const send = x.a.api.send; x.a.api.send = async (t, r) => { if (t === P) throw Object.assign(new Error('x'), { kind: 'offline' }); return send(t, r); }; await x.a.sync.run(); x.a.api.send = send; await x.a.sync.run();
  assert.equal(x.a.net.sent.filter((n) => n.startsWith('file/')).length, 1); assert.deepEqual(await x.server(), [1, 1]);
});
test('photos never hold up other records', async () => {
  const x = await phones(); await x.snap(); x.a.api.sendPhoto = async () => { throw Object.assign(new Error('slow'), { kind: 'offline' }); }; await x.a.sync.run(); assert.equal((await x.f.db.owner('select 1 from public.hive_visits')).length, 1); assert.equal(x.a.sync.status.unsent, 1);
});
test('a record saved while photos are going is sent before the rest of them', async () => {
  const x = await phones(); for (let i = 0; i < 3; i += 1) await x.snap(); const real = x.a.api.sendPhoto; let done = false; x.a.api.sendPhoto = async (...p) => { await real(...p); if (!done) { done = true; await x.a.store.save(V, { apiary_id: (await x.a.store.list('hive_apiaries'))[0].id, hive_id: null, visited_on: '2026-01-02', problems: [] }); x.a.sync.run(); } };
  await x.a.sync.run(); const order = x.a.net.sent.map((n) => n.split('/')[0]); const files = order.map((n, i) => [n, i]).filter(([n]) => n === 'file').map(([, i]) => i); assert.ok(order.lastIndexOf(V) < files[1], order.join(' ')); assert.deepEqual(await x.server(), [3, 3]);
});
test('the photo and its record are saved together or not at all', async () => {
  const x = await phones(); await assert.rejects(x.a.store.saveAll([[P, { id: x.id, bad: () => {} }]], [[x.id, bytes(5)]])); assert.equal(await x.a.store.file(x.id), undefined);
});
test('signing out clears sent photos and keeps unsent ones', async () => {
  const x = await phones(); await x.snap(x.a, x.id); await x.a.sync.run(); const later = crypto.randomUUID(); x.a.net.up = false; await x.snap(x.a, later); await x.a.store.clearDownloaded(); assert.equal(await x.a.store.file(x.id), undefined); assert.ok(await x.a.store.file(later));
});
test('giving up a photo that was refused removes its file too', async () => { const x = await phones(); await x.snap(x.a, x.id); await x.a.store.discard(P, x.id); assert.equal(await x.a.store.file(x.id), undefined); });
test('only the newest hundred sent photos stay on the phone; unsent ones always do', async () => {
  const x = await phones(); await x.snap(x.a, x.id); for (let i = 0; i < 103; i += 1) await x.a.store.keepFile(`k${String(i).padStart(3, '0')}`, bytes(1)); assert.ok(await x.a.store.file(x.id)); assert.equal(await x.a.store.file('k002'), undefined); assert.ok(await x.a.store.file('k003')); assert.ok(await x.a.store.file('k102'));
});
test('records already on a phone survive the change to its storage', async () => {
  const { IDBFactory } = await import('fake-indexeddb'); const { openStore } = await import('../src/store.js'); const factory = new IDBFactory();
  await new Promise((ok) => { const r = factory.open(`manawa-hives-${USERS.manager}`, 1); r.onupgradeneeded = () => { r.result.createObjectStore('records', { keyPath: ['table', 'id'] }).createIndex('table', 'table'); r.result.createObjectStore('queue', { keyPath: ['table', 'id'] }); r.result.createObjectStore('meta'); }; r.onsuccess = () => { const t = r.result.transaction(['records', 'queue'], 'readwrite'); t.objectStore('records').put({ table: V, id: 'a', row: { id: 'a', notes: 'old' } }); t.objectStore('queue').put({ table: V, id: 'a', seq: 1, rev: 1, base: null, reason: null }); t.oncomplete = () => { r.result.close(); ok(); }; }; });
  const s = await openStore(USERS.manager, { indexedDB: factory }); assert.equal((await s.unsent())[0].row.notes, 'old'); await s.keepFile('x', bytes(1)); assert.ok(await s.file('x'));
});

/* ---- Talking to the photo store ---- */

test('what the photo store says, in our words', async () => {
  const { makeApi } = await import('../src/api.js'); const kind = async (error) => { const api = makeApi({ auth: { getSession: async () => ({ data: { session: {} } }) }, storage: { from: () => ({ upload: async () => ({ error }) }) } }); try { await api.sendPhoto('x', bytes(1)); return 'ok'; } catch (e) { return e.kind || 'other'; } };
  assert.equal(await kind(null), 'ok'); assert.equal(await kind({ status: 400, statusCode: '409', message: 'The resource already exists' }), 'ok', 'it got there last time'); assert.equal(await kind({ status: 409, code: 'ResourceAlreadyExists' }), 'ok');
  assert.equal(await kind({ message: 'Failed to fetch' }), 'offline'); assert.equal(await kind({ status: 400, statusCode: '403', message: 'jwt expired' }), 'signed-out'); assert.equal(await kind({ status: 400, statusCode: '403', message: 'new row violates row-level security policy' }), 'refused'); assert.equal(await kind({ status: 400, statusCode: '413', message: 'too large' }), 'refused'); assert.equal(await kind({ status: 500, message: 'x' }), 'other');
});
test('photos get longer than records before giving up', async () => {
  const { patience } = await import('../src/api.js'); assert.equal(patience('https://x.supabase.co/rest/v1/hive_visits'), 20000); assert.equal(patience('https://x.supabase.co/storage/v1/object/hive-photos/a.jpg'), 120000);
});
