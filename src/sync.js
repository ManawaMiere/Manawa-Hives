// Sends unsent changes and fetches what's new. Safe to run at any time, as
// often as you like: sending the same record twice changes nothing.
//
// Nothing leaves the queue until the server has answered for it. If the
// answer never comes, it is sent again next time.
import { TABLES } from './store.js';

// Fetching looks back this far, in case the server was still finishing a save
// when we last looked. Rows seen before are simply stored again.
const OVERLAP_MS = 2 * 60 * 1000;
const FIRST_ID = '00000000-0000-0000-0000-000000000000';

export function makeSync({ store, api }) {
  const listeners = new Set();
  let running = null;
  let again = false;
  const sync = {
    // saved | waiting | sending | offline | signed-out | no-access | attention
    status: { state: 'waiting', unsent: 0, attention: 0 },
    onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    run,
    start,
    // Resolves when nothing is being sent or fetched.
    idle: () => running || Promise.resolve(),
  };

  async function report(state) {
    const unsent = await store.unsent();
    const attention = unsent.filter((e) => e.reason).length;
    sync.status = { state: state || (attention ? 'attention' : unsent.length ? 'waiting' : 'saved'), unsent: unsent.length, attention };
    listeners.forEach((fn) => fn(sync.status));
  }

  // A picture goes first and its record second, so nobody sees a record
  // whose picture isn't there.
  const isPicture = (e) => e.table === 'hive_photos' && e.isNew;
  async function sendPicture(id) {
    const file = await store.file(id);
    if (!file) throw Object.assign(new Error('This photo is no longer on this device.'), { kind: 'refused' });
    if (!file.sentAt) { await api.sendPhoto(id, file.bytes); await store.fileSent(id); }
  }

  async function sendAll(which, stop = () => false) {
    for (const entry of (await store.unsent()).filter(which)) {
      const { table, id, rev, row, lost } = entry;
      if (stop()) return;
      try {
        if (isPicture(entry)) await sendPicture(id);
        if (lost) await api.send(table, lost);
        await store.sent(table, id, rev, await api.send(table, row));
      } catch (e) {
        if (e.kind === 'refused') await store.refused(table, id, rev, e.message);
        // No signal or no login stops everything. Any other fault is this
        // record's own: leave it queued and carry on with the rest.
        else if (e.kind) throw e;
        else console.error('Could not send', table, id, e);
      }
    }
  }

  async function fetchAll() {
    for (const table of TABLES) {
      const cursor = await store.meta(`cursor:${table}`);
      let after = { at: cursor ? new Date(Date.parse(cursor) - OVERLAP_MS).toISOString() : '1970-01-01T00:00:00Z', id: FIRST_ID };
      for (;;) {
        const rows = await api.fetchPage(table, after);
        if (!rows.length) break;
        const last = rows.at(-1);
        after = { at: last.received_at, id: last.id };
        // Never move backwards while re-reading the overlap.
        await store.received(table, rows, cursor && Date.parse(cursor) > Date.parse(last.received_at) ? cursor : last.received_at);
      }
    }
  }

  async function once() {
    await report('sending');
    try {
      const me = await api.getMe();
      if (!me || !me.active) { await store.clearDownloaded(); return await report('no-access'); }
      await store.setMeta('me', me);
      // New records first, in case the signal is about to go. Changes to
      // records others can also change wait until we know what they did.
      await sendAll((e) => e.isNew && !isPicture(e));
      await fetchAll();
      await sendAll((e) => !isPicture(e));
      await store.setMeta('members', await api.listMembers());
      // Pictures are slow, so they go last, and make way when something else
      // is saved: the run that follows sends that, then carries on.
      await sendAll(isPicture, () => again);
      return await report();
    } catch (e) {
      if (!e.kind) console.error('Sync failed', e);
      return report(e.kind === 'signed-out' ? 'signed-out' : e.kind === 'offline' ? 'offline' : 'waiting');
    }
  }

  // One run at a time. A call during a run causes one more run after it, so a
  // record saved midway still goes.
  function run() {
    if (running) { again = true; return running; }
    running = (async () => {
      do { again = false; await once(); } while (again && !['offline', 'signed-out', 'no-access'].includes(sync.status.state));
    })().finally(() => { running = null; });
    return running;
  }

  // Runs now, and whenever there is a good reason to. Returns a stop function.
  function start(win = globalThis.window) {
    const go = () => { run(); };
    const seen = () => { if (!win.document.hidden) go(); };
    store.onSave = go;
    win.addEventListener('online', go);
    win.document.addEventListener('visibilitychange', seen);
    const timer = win.setInterval(seen, 5 * 60 * 1000);
    go();
    return () => {
      store.onSave = null; win.clearInterval(timer);
      win.removeEventListener('online', go); win.document.removeEventListener('visibilitychange', seen);
    };
  }
  return sync;
}
