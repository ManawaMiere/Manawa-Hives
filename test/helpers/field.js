// Phones in the field, for sync tests. Each phone has its own storage and its
// own signal, and all of them talk to one practice database through the real
// access rules.
'use strict';
const { freshDb, USERS } = require('./db');

async function field({ pageSize = 1000 } = {}) {
  const { IDBFactory } = await import('fake-indexeddb');
  const { openStore } = await import('../../src/store.js');
  const { makeSync } = await import('../../src/sync.js');
  const { explain } = await import('../../src/api.js');
  const db = await freshDb();
  // PGlite is one connection, so requests from different phones take turns.
  let turn = Promise.resolve();
  const inTurn = (fn) => { const p = turn.then(fn); turn = p.catch(() => {}); return p; };
  const plain = (row) => JSON.parse(JSON.stringify(row));

  async function phone(who, factory = new IDBFactory()) {
    const store = await openStore(USERS[who], { indexedDB: factory });
    const net = { up: true, loginOk: true, dropReplies: 0, brokenIds: new Set(), sent: [], pages: 0, before: null };
    async function request(fn) {
      if (!net.up) throw Object.assign(new Error('offline'), { kind: 'offline' });
      if (!net.loginOk) throw Object.assign(new Error('login'), { kind: 'signed-out' });
      if (net.before) await net.before();
      try { return await inTurn(() => db.as(who, fn)); } catch (e) { throw explain(e); }
    }
    const files = db.files ||= new Map();
    const api = {
      async sendPhoto(id, bytes) {
        net.sent.push(`file/${id}`);
        try { await request((q) => q('insert into storage.objects (bucket_id, name) values ($1, $2)', ['hive-photos', `${id}.jpg`])); } catch (e) {
          if (e.message === 'This is already recorded.') return; // what api.js does with the store's "already exists"
          throw e;
        }
        files.set(id, bytes);
        if (net.dropFileReplies > 0) { net.dropFileReplies -= 1; throw Object.assign(new Error('dropped'), { kind: 'offline' }); }
      },
      getMe: () => request(async (q) => plain((await q('select * from public.hive_members where user_id = $1', [USERS[who]]))[0] ?? null)),
      listMembers: () => request(async (q) => plain(await q('select user_id, display_name, role, active from public.hive_members'))),
      async send(table, record) {
        net.sent.push(`${table}/${record.id}`);
        if (net.brokenIds.has(record.id)) throw new Error('server fault');
        const { received_at, created_by, changed_by, ...r } = record;
        const cols = Object.keys(r);
        const row = await request(async (q) => plain((await q(
          `insert into public.${table} (${cols}) values (${cols.map((_, i) => `$${i + 1}`)})
           on conflict (id) do update set ${cols.map((c) => `${c} = excluded.${c}`)} returning *`, cols.map((c) => r[c])))[0]));
        // The server has saved it, but the phone never hears back.
        if (net.dropReplies > 0) { net.dropReplies -= 1; throw Object.assign(new Error('dropped'), { kind: 'offline' }); }
        return row;
      },
      fetchPage: (table, after) => request(async (q) => {
        net.pages += 1;
        return plain(await q(`select * from public.${table} where (received_at, id) > ($1, $2) order by received_at, id limit ${pageSize}`, [after.at, after.id]));
      }),
    };
    const sync = makeSync({ store, api });
    return { store, sync, net, api, factory };
  }
  const site = (name, extra) => ({ source: 'Test Source', apiary_number: 'X1', site_name: name, ...extra });
  return { db, phone, site };
}
module.exports = { field, USERS };
