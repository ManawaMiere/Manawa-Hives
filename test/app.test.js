// What people see on each screen. Runs the real screen code with a stand-in
// for the server. People here are invented.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { JSDOM } = require('jsdom');

const settleMs = 60; // storage takes a moment
const person = (user_id, display_name, role, extra) => ({ user_id, display_name, role, active: true, must_change_password: false, ...extra });
const MIA = person('u1', 'Mia', 'manager');
const BEN = person('u2', 'Ben', 'beekeeper');

function standIn(opts = {}) {
  const calls = [];
  const api = {
    calls, me: opts.me === undefined ? MIA : opts.me, signedIn: !!opts.signedIn, offline: false, reply: opts.reply || (() => ({ ok: true })),
    members: opts.members || [MIA, BEN],
    async savedUser() { return api.signedIn ? 'u1' : null; },
    async savedEmail() { return api.signedIn ? 'mia@example.com' : ''; },
    async send(table, row) {
      calls.push(['send', table, row]);
      if (api.offline) throw Object.assign(new Error(), { kind: 'offline' });
      if (opts.refuse) throw Object.assign(new Error(opts.refuse), { kind: 'refused' });
      return row;
    },
    async fetchPage() { if (api.offline) throw Object.assign(new Error(), { kind: 'offline' }); return []; },
    async signIn(email, password) {
      calls.push(['signIn', email, password]);
      if (api.offline) throw Object.assign(new Error(), { kind: 'offline' });
      if (opts.badPassword) throw Object.assign(new Error(), { kind: 'wrong-password' });
      api.signedIn = true; api.expired = false; return 'u1';
    },
    async signOut() { calls.push(['signOut']); api.signedIn = false; },
    async getMe() { if (api.expired) throw Object.assign(new Error(), { kind: 'signed-out' }); if (api.offline) throw Object.assign(new Error(), { kind: 'offline' }); return api.me; },
    async getEmail() { return 'mia@example.com'; },
    async listMembers() { return api.members; },
    async users(body) {
      calls.push(['users', body]);
      const r = api.reply(body);
      if (r.error) throw Object.assign(new Error(r.error), { kind: r.kind || 'refused' });
      return r;
    },
  };
  return api;
}
async function open(api, { factory, updates, device } = {}) {
  const { startApp } = await import('../src/app.js');
  const { openStore } = await import('../src/store.js');
  const { IDBFactory } = await import('fake-indexeddb');
  const indexedDB = factory || new IDBFactory();
  const dom = new JSDOM('<!doctype html><body><div id="app"></div></body>', { url: 'https://example.com/' });
  const doc = dom.window.document;
  const app = await startApp({ root: doc.getElementById('app'), api, version: 'v9.9 · 1 Jan 2026', updates, device, openStore: (id) => openStore(id, { indexedDB }) });
  const settle = () => new Promise((r) => setTimeout(r, settleMs));
  await settle();
  const text = () => doc.body.textContent;
  const button = (name) => [...doc.querySelectorAll('button')].find((b) => b.textContent.trim() === name || b.getAttribute('aria-label') === name);
  const field = (label) => {
    const l = [...doc.querySelectorAll('label')].find((x) => x.textContent.trim() === label);
    assert.ok(l, `no field "${label}"`); return doc.getElementById(l.htmlFor);
  };
  const press = async (name) => { const b = button(name); assert.ok(b, `no button "${name}" in: ${text()}`); b.click(); await settle(); };
  const type = (label, v) => { const f = field(label); f.value = v; f.dispatchEvent(new dom.window.Event('input', { bubbles: true })); };
  // Closes the page, leaving the phone's storage as it was.
  const close = () => { app.close(); dom.window.close(); };
  const store = () => openStore('u1', { indexedDB });
  return { doc, app, text, button, field, press, type, settle, close, store, factory: indexedDB };
}
async function signIn(s) { s.type('Email', 'mia@example.com'); s.type('Password', 'secret pass 1'); await s.press('Sign in'); }

/* ---- Signing in ---- */

test('starts at sign in, with the version showing', async () => {
  const s = await open(standIn());
  assert.ok(s.button('Sign in'));
  assert.match(s.text(), /Manawa Hives · v9\.9 · 1 Jan 2026/);
  assert.equal(s.field('Password').type, 'password');
});
test('signing in shows the name and role', async () => {
  const s = await open(standIn()); await signIn(s);
  assert.match(s.text(), /Mia/); assert.match(s.text(), /Manager/);
});
test('a wrong password says so and keeps the email', async () => {
  const s = await open(standIn({ badPassword: true })); await signIn(s);
  assert.match(s.text(), /Email or password is wrong/);
  assert.equal(s.field('Email').value, 'mia@example.com');
});
test('empty fields are caught before asking the server', async () => {
  const api = standIn(); const s = await open(api); await s.press('Sign in');
  assert.match(s.text(), /Enter your email and password/);
  assert.equal(api.calls.length, 0);
});
test('no internet is not mistaken for a wrong password', async () => {
  const api = standIn(); api.offline = true;
  const s = await open(api); await signIn(s);
  assert.match(s.text(), /No internet/); assert.doesNotMatch(s.text(), /wrong/);
});
test('opening with a saved login goes straight to Home', async () => {
  const s = await open(standIn({ signedIn: true }));
  assert.match(s.text(), /Mia/); assert.equal(s.button('Sign in'), undefined);
  s.close();
});
test('a login saved but never fetched, with no signal, offers Try again and stays signed in', async () => {
  const api = standIn({ signedIn: true }); api.offline = true;
  const s = await open(api);
  assert.match(s.text(), /No internet/);
  assert.ok(!api.calls.some(([c]) => c === 'signOut'));
  api.offline = false; await s.press('Try again');
  assert.match(s.text(), /Mia/);
});
for (const [what, me] of [['not on the team', null], ['switched off', person('u1', 'Mia', 'manager', { active: false })]]) {
  test(`a login that is ${what} gets no further`, async () => {
    const s = await open(standIn({ me })); await signIn(s);
    assert.match(s.text(), /isn't on the hive team/);
    assert.equal(s.button('Users'), undefined);
    await s.press('Sign out'); assert.ok(s.button('Sign in'));
  });
}
test('signing out returns to sign in and clears the password', async () => {
  const s = await open(standIn()); await signIn(s); await s.press('Sign out');
  assert.equal(s.field('Password').value, '');
});
test('someone switched off while the app is open is stopped when they come back to it', async () => {
  const api = standIn(); const s = await open(api); await signIn(s);
  api.me = null; await s.app.syncNow(); await s.settle();
  assert.match(s.text(), /isn't on the hive team/);
});

/* ---- Choosing a password ---- */

test('a temporary password must be changed before anything else', async () => {
  const api = standIn({ me: person('u1', 'Mia', 'manager', { must_change_password: true }) });
  const s = await open(api); await signIn(s);
  assert.match(s.text(), /Choose your own password/);
  assert.equal(s.button('Users'), undefined); assert.equal(s.button('Cancel'), undefined);
  s.type('New password', 'my new pass 9'); s.type('New password again', 'my new pass 9');
  api.reply = () => { api.me = MIA; return { ok: true }; };
  await s.press('Save password');
  assert.deepEqual(api.calls.slice(-2), [['users', { action: 'set_password', new_password: 'my new pass 9' }], ['signIn', 'mia@example.com', 'my new pass 9']]);
  assert.match(s.text(), /Password changed/); assert.ok(s.button('Users'));
});
test('new passwords must match and be long enough', async () => {
  const api = standIn(); const s = await open(api); await signIn(s); await s.press('Change password');
  s.type('New password', 'my new pass 9'); s.type('New password again', 'different one'); await s.press('Save password');
  assert.match(s.text(), /don't match/);
  s.type('New password', 'short'); s.type('New password again', 'short'); await s.press('Save password');
  assert.match(s.text(), /at least 10/);
  assert.ok(!api.calls.some(([c]) => c === 'users'));
});

/* ---- Users ---- */

test('only managers see Users', async () => {
  for (const role of ['beekeeper', 'viewer']) {
    const s = await open(standIn({ me: person('u1', 'Mia', role) })); await signIn(s);
    assert.equal(s.button('Users'), undefined, role);
  }
  const s = await open(standIn()); await signIn(s); assert.ok(s.button('Users'));
});
async function users(api) { const s = await open(api); await signIn(s); await s.press('Users'); return s; }

test('the list shows everyone with their role and whether they are switched off', async () => {
  const s = await users(standIn({ members: [MIA, BEN, person('u3', 'Ana', 'viewer', { active: false })] }));
  assert.match(s.text(), /Ben/); assert.match(s.text(), /Beekeeper/);
  assert.match(s.button('Edit Ana').textContent, /Switched off/);
});
test('names are shown as text, never run as code', async () => {
  const s = await users(standIn({ members: [MIA, person('u9', '<img src=x onerror=alert(1)>', 'viewer')] }));
  assert.equal(s.doc.querySelector('img'), null);
});
test('adding a person shows the temporary password once', async () => {
  const api = standIn(); const s = await users(api);
  api.reply = () => ({ user_id: 'u4', temp_password: 'abcd-efgh-jkmn' });
  await s.press('Add person');
  s.type('Name', 'Tui'); s.type('Email', 'tui@example.com'); s.doc.querySelector('input[value=viewer]').click();
  await s.press('Create login');
  assert.deepEqual(api.calls.at(-1), ['users', { action: 'create', display_name: 'Tui', email: 'tui@example.com', role: 'viewer' }]);
  assert.match(s.text(), /abcd-efgh-jkmn/); assert.match(s.text(), /tui@example\.com/);
  await s.press('Done'); assert.doesNotMatch(s.doc.documentElement.outerHTML, /abcd-efgh/);
});
test('a refused person keeps what was typed and shows why', async () => {
  const api = standIn({ reply: () => ({ error: 'That email already has a login.' }) }); const s = await users(api);
  await s.press('Add person'); s.type('Name', 'Tui'); s.type('Email', 'tui@example.com'); await s.press('Create login');
  assert.match(s.text(), /already has a login/); assert.equal(s.field('Name').value, 'Tui');
});
test('pressing Create login twice quickly creates one login', async () => {
  const api = standIn({ reply: () => ({ user_id: 'u4', temp_password: 'abcd-efgh-jkmn' }) }); const s = await users(api);
  await s.press('Add person'); s.type('Name', 'Tui'); s.type('Email', 'tui@example.com');
  s.button('Create login').click(); s.button('Create login')?.click(); await s.settle();
  assert.equal(api.calls.filter(([c]) => c === 'users').length, 1);
});
test('changing a person sends only what changed', async () => {
  const api = standIn(); const s = await users(api); await s.press('Edit Ben');
  s.doc.querySelector('input[value=viewer]').click(); await s.press('Save changes');
  assert.deepEqual(api.calls.at(-1), ['users', { action: 'update', user_id: 'u2', role: 'viewer' }]);
});
test('switching someone off asks first', async () => {
  const api = standIn(); const s = await users(api); await s.press('Edit Ben'); await s.press('Switch off');
  assert.ok(!api.calls.some(([c]) => c === 'users')); assert.match(s.text(), /Ben won't be able to use the app/);
  await s.press('Yes, switch off');
  assert.deepEqual(api.calls.at(-1), ['users', { action: 'update', user_id: 'u2', active: false }]);
});
test('switching someone back on', async () => {
  const api = standIn({ members: [MIA, { ...BEN, active: false }] }); const s = await users(api);
  await s.press('Edit Ben'); await s.press('Switch on');
  assert.deepEqual(api.calls.at(-1), ['users', { action: 'update', user_id: 'u2', active: true }]);
});
test('resetting a password asks first, then shows the new one', async () => {
  const api = standIn({ reply: () => ({ temp_password: 'wxyz-2345-abcd' }) }); const s = await users(api);
  await s.press('Edit Ben'); await s.press('Reset password'); await s.press('Yes, reset it');
  assert.deepEqual(api.calls.at(-1), ['users', { action: 'reset_password', user_id: 'u2' }]);
  assert.match(s.text(), /wxyz-2345-abcd/);
});
test('managers can rename themselves but not switch off, demote or reset themselves', async () => {
  const api = standIn(); const s = await users(api); await s.press('Edit Mia');
  for (const b of ['Switch off', 'Reset password']) assert.equal(s.button(b), undefined);
  assert.equal(s.doc.querySelector('input[type=radio]'), null);
  s.type('Name', 'Mia T'); await s.press('Save changes');
  assert.deepEqual(api.calls.at(-1), ['users', { action: 'update', user_id: 'u1', display_name: 'Mia T' }]);
});
test('an expired login goes back to sign in with a reason', async () => {
  const api = standIn({ reply: () => ({ error: 'Please sign in again.', kind: 'signed-out' }) }); const s = await users(api);
  await s.press('Edit Ben'); await s.press('Switch off'); await s.press('Yes, switch off');
  assert.ok(s.button('Sign in')); assert.match(s.text(), /sign in again/i);
});

/* ---- Without signal ---- */

const UNSENT = ['hive_apiaries', { source: 'S', apiary_number: 'X1', site_name: 'Test Site' }];
// Someone who has used the app before, now opening it again.
async function returning(opts = {}, extra) {
  const api = standIn(opts); const first = await open(api); await signIn(first); await first.settle();
  if (opts.unsent) { api.offline = true; await (await first.store()).save(...UNSENT); await first.app.syncNow(); }
  first.close();
  return { api, open: () => open(api, { factory: first.factory, ...extra }) };
}
test('opens straight to Home with no signal, and says so', async () => {
  const { api, open: again } = await returning(); api.offline = true;
  const s = await again();
  assert.match(s.text(), /Kia ora, Mia/); assert.ok(s.button('No signal. All saved on this device.'), s.text());
});
test('opens and keeps working when the login has expired, and offers to sign in', async () => {
  const { api, open: again } = await returning(); api.expired = true;
  const s = await again();
  assert.match(s.text(), /Kia ora, Mia/);
  await s.press('Sign in again to send');
  await s.press('Sign in');
  assert.equal(s.field('Email').value, 'mia@example.com');
  s.type('Password', 'secret pass 1'); await s.press('Sign in');
  assert.ok(s.button('All saved'));
});
test('shows how many are waiting, what they are, and sends when signal returns', async () => {
  const { api, open: again } = await returning({ unsent: true });
  const s = await again();
  await s.press('No signal. 1 waiting to send');
  assert.match(s.text(), /Test Site/);
  api.offline = false; await s.press('Send now');
  assert.ok(s.button('All saved')); assert.match(s.text(), /Everything is sent/);
});
test('a refused record shows its reason and is only removed after asking', async () => {
  const { api, open: again } = await returning({ unsent: true, refuse: 'This site is already in the list.' });
  api.offline = false; const s = await again();
  await s.press('1 needs attention');
  assert.match(s.text(), /already in the list/);
  await s.press('Remove Test Site'); assert.equal((await (await s.store()).unsent()).length, 1);
  await s.press('Yes, remove it'); assert.equal((await (await s.store()).unsent()).length, 0);
});
test('signing out with unsent records warns, keeps them, and sends them next time', async () => {
  const { api, open: again } = await returning({ unsent: true });
  const s = await again(); await s.press('Sign out');
  assert.match(s.text(), /1 record hasn't been sent/); assert.ok(api.signedIn);
  await s.press('Sign out anyway'); assert.ok(s.button('Sign in'));
  assert.equal((await (await s.store()).unsent()).length, 1);
  api.offline = false; await signIn(s); await s.settle();
  assert.ok(api.calls.some(([c]) => c === 'send')); assert.ok(s.button('All saved'));
});
test('signing out with no signal warns that signing in needs signal', async () => {
  const { api, open: again } = await returning(); api.offline = true;
  const s = await again(); await s.press('Sign out');
  assert.match(s.text(), /need signal to sign in again/); assert.ok(api.signedIn);
  await s.press('Cancel'); assert.match(s.text(), /Kia ora/);
});
test('signing out clears downloaded records from the device', async () => {
  const s = await open(standIn()); await signIn(s);
  await (await s.store()).received('hive_apiaries', [{ id: 'a', site_name: 'Secret Spot', received_at: '2026-01-01T00:00:00Z' }]);
  await s.press('Sign out');
  assert.equal((await (await s.store()).list('hive_apiaries')).length, 0);
});
test('switched off with unsent records: told they are kept', async () => {
  const { api, open: again } = await returning({ unsent: true }); api.offline = false; api.me = null;
  const s = await again();
  assert.match(s.text(), /isn't on the hive team/); assert.match(s.text(), /1 record hasn't been sent/);
  assert.ok(!api.calls.some(([c]) => c === 'send'));
});
test('a password reset by a manager is asked for at the next sync', async () => {
  const s = await open(standIn({ members: [MIA] })); await signIn(s); s.close();
  const api = standIn({ signedIn: true, me: { ...MIA, must_change_password: true } });
  const t = await open(api, { factory: s.factory });
  assert.match(t.text(), /Choose your own password/);
});

/* ---- New versions and installing ---- */

test('a new version waits for Update, and does not disturb a form', async () => {
  let ready; let applied = 0;
  const s = await open(standIn(), { updates: { onReady: (fn) => { ready = fn; }, apply: () => { applied += 1; } } });
  s.type('Email', 'half typed'); ready();
  assert.equal(s.field('Email').value, 'half typed'); assert.equal(applied, 0);
  await s.press('Update'); assert.equal(applied, 1);
});
test('iPhone people are told to add it to the Home Screen before signing in; not once installed', async () => {
  const s = await open(standIn(), { device: { ios: true, installed: false } });
  assert.match(s.text(), /Add to Home Screen/);
  const t = await open(standIn(), { device: { ios: true, installed: true } });
  assert.doesNotMatch(t.text(), /Add to Home Screen/);
});
test('Android people get an Install button when the phone offers it', async () => {
  let offer; let asked = 0;
  const s = await open(standIn(), { device: { ios: false, installed: false, onOffer: (fn) => { offer = fn; }, install: async () => { asked += 1; } } });
  await signIn(s); assert.equal(s.button('Install app'), undefined);
  offer(); await s.settle(); await s.press('Install app'); assert.equal(asked, 1);
});
