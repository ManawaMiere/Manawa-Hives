// Saving on the phone. No server involved.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { USERS } = require('./helpers/field');

async function open(who = 'manager', factory) {
  const { IDBFactory } = await import('fake-indexeddb');
  const { openStore } = await import('../src/store.js');
  const f = factory || new IDBFactory();
  return { store: await openStore(USERS[who], { indexedDB: f }), factory: f };
}
const T = 'hive_apiaries';

test('a saved record is there, and queued, after closing and reopening', async () => {
  const { store, factory } = await open();
  const saved = await store.save(T, { site_name: 'One' });
  assert.match(saved.id, /^[0-9a-f-]{36}$/); assert.ok(saved.created_at && saved.changed_at);
  store.close();
  const again = (await open('manager', factory)).store;
  assert.equal((await again.get(T, saved.id)).site_name, 'One');
  assert.equal((await again.unsent()).length, 1);
});
test('saving again keeps other fields, id and created_at, and queues once', async () => {
  const { store } = await open();
  const a = await store.save(T, { site_name: 'One', address: 'Road' });
  const b = await store.save(T, { id: a.id, site_name: 'Two', created_at: 'x' });
  assert.deepEqual([b.site_name, b.address, b.created_at], ['Two', 'Road', a.created_at]);
  assert.ok(b.changed_at > a.changed_at);
  assert.equal((await store.unsent()).length, 1);
});
test('people sharing a phone cannot see each other\'s records', async () => {
  const { store, factory } = await open('manager');
  await store.save(T, { site_name: 'Mine' });
  const other = (await open('beekeeper', factory)).store;
  assert.equal((await other.list(T)).length, 0); assert.equal((await other.unsent()).length, 0);
});
test('unknown tables are refused, so a typing mistake cannot hide records', async () => {
  const { store } = await open();
  await assert.rejects(store.save('hive_apiarys', {}), /Unknown table/);
});
test('an edit counts as newer than the version it was made from, even on a slow clock', async () => {
  const { store } = await open();
  const ahead = new Date(Date.now() + 600000).toISOString();
  await store.received(T, [{ id: USERS.viewer, site_name: 'Server', changed_at: ahead, received_at: ahead }]);
  const s = await store.save(T, { id: USERS.viewer, site_name: 'Edit' });
  assert.ok(Date.parse(s.changed_at) > Date.parse(ahead));
});
test('discarding a new record removes it; discarding an edit restores the server version', async () => {
  const { store } = await open();
  const mine = await store.save(T, { site_name: 'New' });
  await store.discard(T, mine.id);
  assert.equal(await store.get(T, mine.id), undefined);
  await store.received(T, [{ id: USERS.viewer, site_name: 'Server', changed_at: '2026-01-01T00:00:00Z', received_at: '2026-01-01T00:00:00Z' }]);
  await store.save(T, { id: USERS.viewer, site_name: 'Edit 1' }); await store.save(T, { id: USERS.viewer, site_name: 'Edit 2' });
  await store.discard(T, USERS.viewer);
  assert.equal((await store.get(T, USERS.viewer)).site_name, 'Server');
  assert.equal((await store.unsent()).length, 0);
});
test('clearing downloads keeps unsent records', async () => {
  const { store } = await open();
  await store.received(T, [{ id: USERS.viewer, site_name: 'Server', received_at: '2026-01-01T00:00:00Z' }]);
  const mine = await store.save(T, { site_name: 'Mine' });
  await store.clearDownloaded();
  assert.deepEqual((await store.list(T)).map((r) => r.id), [mine.id]);
  assert.equal((await store.unsent()).length, 1);
});
test('several records saved together are all saved, or none are', async () => {
  const { store } = await open();
  const [a, b] = await store.saveAll([['hive_hives', { label_number: '1' }], ['hive_moves', { moved_on: '2026-01-01' }]]);
  assert.equal((await store.unsent()).length, 2); assert.ok(a.id !== b.id);
  await assert.rejects(store.saveAll([['hive_hives', { id: a.id, label_number: '2' }], ['hive_moves', { bad: () => {} }]]));
  assert.equal((await store.get('hive_hives', a.id)).label_number, '1');
});
