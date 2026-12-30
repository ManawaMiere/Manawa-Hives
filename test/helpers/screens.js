// Opens the app on a pretend phone: real screens and device storage, with a
// stand-in for the server.
'use strict';
const assert = require('node:assert/strict');
const { JSDOM } = require('jsdom');

const base = { archived_at: null, created_at: '2026-01-01T00:00:00Z', changed_at: '2026-01-01T00:00:00Z', received_at: '2026-01-01T00:00:00Z' };

// rows: { table: [records already on the phone] }
async function openApp({ role = 'beekeeper', rows = {}, device = {}, server = {}, hash = '' } = {}) {
  const { startApp } = await import('../../src/app.js'); const { openStore } = await import('../../src/store.js');
  const { IDBFactory } = await import('fake-indexeddb'); const indexedDB = new IDBFactory();
  const me = { user_id: 'u1', display_name: 'Mia', role, active: true };
  const store = await openStore('u1', { indexedDB });
  await store.setMeta('me', me);
  for (const [table, list] of Object.entries(rows)) await store.received(table, list.map((r) => ({ ...base, ...r })));
  const sent = [];
  const api = { savedUser: async () => 'u1', savedEmail: async () => '', getMe: async () => me, listMembers: async () => [me, { user_id: 'u2', display_name: 'Ben' }],
    fetchPage: async () => [], send: async (t, r) => { sent.push([t, r]); return r; },
    sendPhoto: async (id, bytes) => { sent.push(['file', { id, size: bytes.byteLength }]); }, getPhoto: async () => { throw Object.assign(new Error('offline'), { kind: 'offline' }); }, ...server };
  const dom = new JSDOM('<!doctype html><body><div id="app"></div></body>', { url: `https://example.com/${hash}` }); const doc = dom.window.document;
  // jsdom has no pictures: an address stands for one.
  let made = 0; dom.window.URL.createObjectURL = () => `blob:${made += 1}`; dom.window.URL.revokeObjectURL = () => {};
  await startApp({ root: doc.getElementById('app'), api, version: 'v', device, openStore: (id) => openStore(id, { indexedDB }) });
  const settle = (ms = 80) => new Promise((r) => setTimeout(r, ms)); await settle();
  const named = (sel, n) => [...doc.querySelectorAll(sel)].find((b) => b.textContent.trim() === n || b.getAttribute('aria-label') === n);
  const s = { doc, dom, api, sent, store, settle, text: () => doc.querySelector('main').textContent, title: () => doc.querySelector('h1').textContent,
    button: (n) => named('button', n), link: (n) => named('a', n),
    press: async (n) => { const b = s.button(n); assert.ok(b, `no "${n}" in: ${s.text()}`); b.click(); await settle(); },
    field: (label) => { const l = [...doc.querySelectorAll('label')].find((x) => x.textContent.trim() === label); assert.ok(l, `no field "${label}" in: ${s.text()}`); return doc.getElementById(l.htmlFor); },
    type: (label, v) => { const f = s.field(label); f.value = v; f.dispatchEvent(new dom.window.Event('input', { bubbles: true })); },
    // The buttons of one question, so "Good" under Brood isn't "Good" under Stores.
    choice: (question, n) => { const g = [...doc.querySelectorAll('fieldset')].find((x) => x.querySelector('legend').textContent === question); assert.ok(g, `no question "${question}"`); return [...g.querySelectorAll('button')].find((b) => b.textContent === n); },
    pick: (question, n) => { const b = s.choice(question, n); assert.ok(b, `no "${n}" under ${question}`); b.click(); },
    last: (t) => sent.filter(([x]) => x === t).at(-1)?.[1] };
  return s;
}
module.exports = { openApp, base };
