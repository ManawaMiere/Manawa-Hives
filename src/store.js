// Records on this device. Screens read and write here, never the server
// directly, so the app works the same with or without signal.
//
// Each person has their own database, so people sharing a device never see or
// send each other's records.
//
//   records  every record known here, newest version, including unsent edits
//   queue    one entry per record with unsent changes. "base" is the server's
//            version, to go back to if the change is discarded. "rev" goes up
//            with each save, so a change made during sending isn't lost.
//            "lost" is an earlier edit of mine that a later one replaced, to
//            send once so the server keeps a copy.
//   files    the pictures themselves: { id, bytes, sentAt }. No sentAt means the
//            server doesn't have it yet.
//   meta     small things: who I am, the team list, how far fetching has got

// Parents before children: also the order they are sent in, because the
// server refuses a hive whose site it hasn't seen.
export const TABLES = ['hive_apiaries', 'hive_hives', 'hive_counts', 'hive_moves', 'hive_visits', 'hive_treatments', 'hive_feeds', 'hive_lists', 'hive_harvests', 'hive_exports', 'hive_afb', 'hive_tasks', 'hive_settings', 'hive_photos'];
const PHOTOS = 'hive_photos';
const KEEP_FILES = 100; // sent pictures, about 20 MB
const ALL = ['records', 'queue', 'meta', 'files'];

const known = (table) => { if (!TABLES.includes(table)) throw new Error(`Unknown table: ${table}`); };
const wait = (request) => new Promise((ok, no) => { request.onsuccess = () => ok(request.result); request.onerror = () => no(request.error); });

// Someone else changed a record I have an unsent edit of. Keep every detail
// that only one of us changed. Where we both changed the same one, the later
// edit wins. Otherwise a note added by one person could quietly undo the
// other's "taken out".
const SERVERS = ['changed_at', 'changed_by', 'received_at', 'created_at', 'created_by'];
const alike = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
export function merge(base, mine, theirs) {
  const changed = Object.keys(mine).filter((k) => !SERVERS.includes(k) && !alike(mine[k], base[k]));
  const later = Date.parse(mine.changed_at) > Date.parse(theirs.changed_at);
  const clash = changed.filter((k) => !alike(theirs[k], base[k]) && !alike(theirs[k], mine[k]));
  const keep = later ? changed : changed.filter((k) => !clash.includes(k));
  // Nothing of mine survives: send it as it is. The server sees it is the
  // older one, files it, and answers with theirs.
  if (changed.length && !keep.length) return { row: mine };
  const at = Math.max(Date.parse(mine.changed_at), Date.parse(theirs.changed_at) + 1);
  return { row: { ...theirs, ...Object.fromEntries(keep.map((k) => [k, mine[k]])), changed_at: new Date(at).toISOString() }, lost: !later && clash.length ? mine : undefined };
}

export async function openStore(userId, { indexedDB = globalThis.indexedDB } = {}) {
  const opening = indexedDB.open(`manawa-hives-${userId}`, 2);
  opening.onupgradeneeded = ({ oldVersion }) => {
    const db = opening.result;
    if (oldVersion < 1) {
      db.createObjectStore('records', { keyPath: ['table', 'id'] }).createIndex('table', 'table');
      db.createObjectStore('queue', { keyPath: ['table', 'id'] });
      db.createObjectStore('meta');
    }
    // Only sent pictures have a sentAt, so only they are in its index.
    if (oldVersion < 2) db.createObjectStore('files', { keyPath: 'id' }).createIndex('sentAt', 'sentAt');
  };
  const db = await wait(opening);
  // Another tab has a newer version of the app and needs to upgrade storage.
  db.onversionchange = () => db.close();

  // Runs fn in one all-or-nothing transaction. Resolves only once the device
  // has really stored it.
  function change(fn) {
    return new Promise((ok, no) => {
      const tx = db.transaction(ALL, 'readwrite', { durability: 'strict' });
      let result;
      tx.oncomplete = () => ok(result);
      tx.onabort = () => no(tx.error || new Error('Not saved'));
      const stores = Object.fromEntries(ALL.map((name) => [name, tx.objectStore(name)]));
      Promise.resolve(fn(stores)).then((r) => { result = r; }, (e) => { try { tx.abort(); } catch { /* already over */ } no(e); });
    });
  }
  // Older sent pictures go, to save room. They can be fetched again.
  const prune = async (files) => (await wait(files.index('sentAt').getAllKeys())).slice(0, -KEEP_FILES).forEach((id) => files.delete(id));
  const read = (store) => db.transaction(store).objectStore(store);
  const queued = async () => (await wait(read('queue').getAll()))
    .sort((a, b) => TABLES.indexOf(a.table) - TABLES.indexOf(b.table) || a.seq - b.seq);

  return {
    onSave: null, // set by sync, to send soon after a save

    async list(table) { known(table); return (await wait(read('records').index('table').getAll(table))).map((r) => r.row); },
    async get(table, id) { known(table); return (await wait(read('records').get([table, id])))?.row; },
    async meta(key) { return wait(read('meta').get(key)); },
    async setMeta(key, value) { return change(({ meta }) => { meta.put(value, key); }); },

    // Adds a record, or changes the given fields of one that exists.
    async save(table, fields) { return (await this.saveAll([[table, fields]]))[0]; },

    // The same for several at once: [[table, fields], ...]. All are saved or
    // none are, along with any pictures: [[id, bytes], ...].
    async saveAll(list, pictures = []) {
      list.forEach(([table]) => known(table));
      const saveOne = async ({ records, queue, meta }, table, fields) => {
        const id = fields.id || crypto.randomUUID();
        const old = (await wait(records.get([table, id])))?.row;
        const entry = await wait(queue.get([table, id]));
        const seq = ((await wait(meta.get('seq'))) || 0) + 1;
        // At least a moment after the version being edited: a device with a
        // slow clock would otherwise lose to the very version it changed.
        const at = Math.max(Date.now(), old?.changed_at ? Date.parse(old.changed_at) + 1 : 0);
        const row = { ...old, ...fields, id, changed_at: new Date(at).toISOString() };
        row.created_at = old?.created_at || row.changed_at;
        records.put({ table, id, row });
        queue.put({ table, id, seq, rev: (entry?.rev || 0) + 1, base: entry ? entry.base : old || null, reason: null, lost: entry?.lost });
        meta.put(seq, 'seq');
        return row;
      };
      const saved = await change(async (stores) => {
        const rows = [];
        for (const [id, bytes] of pictures) stores.files.put({ id, bytes });
        for (const [table, fields] of list) rows.push(await saveOne(stores, table, fields));
        return rows;
      });
      this.onSave?.();
      return saved;
    },

    async file(id) { return wait(read('files').get(id)); },
    // A picture fetched from the server, kept for when there's no signal.
    async keepFile(id, bytes) { return change(async ({ files }) => { files.put({ id, bytes, sentAt: `${new Date().toISOString()} ${id}` }); await prune(files); }); },
    async fileSent(id) {
      return change(async ({ files }) => { files.put({ ...await wait(files.get(id)), sentAt: `${new Date().toISOString()} ${id}` }); await prune(files); });
    },

    // Unsent entries in sending order: {table, id, rev, reason, row, lost,
    // isNew}, where isNew means the server hasn't answered for it yet.
    async unsent() {
      const entries = await queued();
      return Promise.all(entries.map(async ({ table, id, rev, reason, base, lost }) => ({ table, id, rev, reason, lost, isNew: !base, row: await this.get(table, id) })));
    },
    async attention() { return (await this.unsent()).filter((e) => e.reason); },

    // The server accepted revision "rev" and answered with its version.
    async sent(table, id, rev, row) {
      return change(async ({ records, queue }) => {
        const entry = await wait(queue.get([table, id]));
        if (!entry) return;
        if (entry.rev !== rev) { queue.put({ ...entry, base: row, reason: null, lost: undefined }); return; }
        queue.delete([table, id]);
        records.put({ table, id, row });
      });
    },
    async refused(table, id, rev, reason) {
      return change(async ({ queue }) => {
        const entry = await wait(queue.get([table, id]));
        if (entry?.rev === rev) queue.put({ ...entry, reason });
      });
    },

    // Rows fetched from the server. An unsent edit stays, joined with what
    // other people changed.
    async received(table, rows, cursor) {
      known(table);
      return change(async ({ records, queue, meta }) => {
        for (const row of rows) {
          const entry = await wait(queue.get([table, row.id]));
          if (!entry) records.put({ table, id: row.id, row });
          else if (!entry.base || alike(entry.base.changed_at, row.changed_at)) queue.put({ ...entry, base: row });
          else {
            const joined = merge(entry.base, (await wait(records.get([table, row.id]))).row, row);
            records.put({ table, id: row.id, row: joined.row });
            queue.put({ ...entry, base: row, rev: entry.rev + 1, lost: joined.lost || entry.lost });
          }
        }
        if (cursor) meta.put(cursor, `cursor:${table}`);
      });
    },

    // Gives up an unsent change. Only ever called because a person asked.
    async discard(table, id) {
      return change(async ({ records, queue, files }) => {
        const entry = await wait(queue.get([table, id]));
        if (!entry) return;
        if (!entry.base && table === PHOTOS) files.delete(id);
        if (entry.base) records.put({ table, id, row: entry.base }); else records.delete([table, id]);
        queue.delete([table, id]);
      });
    },

    // For someone no longer on the team: removes everything that came from
    // the server and keeps what they haven't sent.
    async clearDownloaded() {
      return change(async ({ records, queue, meta, files }) => {
        const entries = await wait(queue.getAll());
        const keep = new Set(entries.map((e) => `${e.table}/${e.id}`));
        for (const [table, id] of await wait(records.getAllKeys())) if (!keep.has(`${table}/${id}`)) records.delete([table, id]);
        for (const id of await wait(files.getAllKeys())) if (!keep.has(`${PHOTOS}/${id}`)) files.delete(id);
        for (const e of entries) queue.put({ ...e, base: null });
        for (const key of await wait(meta.getAllKeys())) if (key !== 'seq') meta.delete(key);
      });
    },
    close() { db.close(); },
  };
}
