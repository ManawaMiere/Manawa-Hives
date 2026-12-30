// Turning Supabase's failures into messages people can act on.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const load = () => import('../src/api.js');
const SESSION = { data: { session: { user: { id: 'u1', email: 'mia@example.com' } } } };
const kindOf = async (p) => { try { await p; return 'ok'; } catch (e) { return e.kind || 'other'; } };

test('sign in failures', async () => {
  const { makeApi } = await load();
  const signIn = (error) => makeApi({ auth: { signInWithPassword: async () => ({ data: { user: { id: 'u1', email: 'a' } }, error }) } }).signIn('a', 'b');
  assert.equal(await kindOf(signIn(null)), 'ok');
  assert.equal(await kindOf(signIn({ status: 400, code: 'invalid_credentials' })), 'wrong-password');
  assert.equal(await kindOf(signIn({ status: 400, message: 'Invalid login credentials' })), 'wrong-password');
  assert.equal(await kindOf(signIn({ status: 429 })), 'refused');
  assert.equal(await kindOf(signIn({ name: 'AuthRetryableFetchError', status: 0 })), 'offline');
  assert.equal(await kindOf(signIn({ status: 500, message: 'x' })), 'other');
});
test('reading my own record', async () => {
  const { makeApi } = await load();
  const me = (result, session = SESSION) => {
    const q = { select: () => q, eq: () => q, maybeSingle: async () => result };
    return makeApi({ auth: { getSession: async () => session }, from: () => q }).getMe();
  };
  assert.deepEqual(await me({ data: { role: 'viewer' } }), { role: 'viewer' });
  assert.equal(await me({ data: null }), null);
  assert.equal(await kindOf(me({ error: { message: 'TypeError: Failed to fetch' } })), 'offline');
  assert.equal(await kindOf(me({ error: { code: 'PGRST303', message: 'JWT expired' } })), 'signed-out');
  assert.equal(await kindOf(me({}, { data: { session: null } })), 'signed-out');
});
test('hive-users replies', async () => {
  const { makeApi } = await load();
  const call = (r) => makeApi({ functions: { invoke: async () => r } }).users({});
  const http = (status, body) => ({ error: { name: 'FunctionsHttpError', context: { status, json: async () => body } } });
  assert.deepEqual(await call({ data: { ok: true } }), { ok: true });
  assert.equal(await kindOf(call(http(401, {}))), 'signed-out');
  assert.equal(await kindOf(call({ error: { name: 'FunctionsFetchError' } })), 'offline');
  await assert.rejects(call(http(409, { error: 'That email already has a login.' })), /already has a login/);
  assert.equal(await kindOf(call(http(500, null))), 'other');
});
test('server refusals become plain reasons', async () => {
  const { explain } = await load();
  const is = (e, kind, words) => { const r = explain(e); assert.equal(r.kind, kind, JSON.stringify(e)); if (words) assert.match(r.message, words); };
  is({ code: '23505', message: 'duplicate key value violates unique constraint "hive_hives_label_live"' }, 'refused', /label/);
  is({ code: '23503', message: 'x' }, 'refused', /site or hive/);
  is({ code: '42501', message: 'Only a manager can archive records.' }, 'refused', /Only a manager can archive/);
  is({ code: '42501', message: 'new row violates row-level security policy for table "x"' }, 'refused', /permission/);
  is({ code: 'PGRST303', message: 'JWT expired' }, 'signed-out');
  is({ message: 'TypeError: Load failed' }, 'offline');
  assert.equal(explain({ code: '57014', message: 'timeout' }).kind, undefined);
});
test('sending leaves out what the server decides, and never sends without a login', async () => {
  const { makeApi } = await load();
  let sent; const q = { select: () => q, single: async () => ({ data: { id: '1' } }) };
  const make = (session) => makeApi({ auth: { getSession: async () => session }, from: (t) => ({ upsert: (r, o) => { sent = [t, r, o]; return q; } }) });
  await make(SESSION).send('hive_hives', { id: '1', notes: 'n', created_by: 'x', changed_by: 'y', received_at: 'z' });
  assert.deepEqual(sent, ['hive_hives', { id: '1', notes: 'n' }, { onConflict: 'id' }]);
  sent = null;
  assert.equal(await kindOf(make({ data: { session: null } }).send('hive_hives', { id: '1' })), 'signed-out');
  assert.equal(sent, null);
});
test('with the real Supabase library, an expired login and no signal means offline, not signed out', async () => {
  const { makeApi } = await load();
  const { createClient } = require('@supabase/supabase-js');
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const old = Math.floor(Date.now() / 1000) - 7200;
  const kept = { login: JSON.stringify({ access_token: `${b64({ alg: 'HS256' })}.${b64({ sub: 'u1', exp: old })}.x`, refresh_token: 'r', expires_at: old, expires_in: 3600, token_type: 'bearer', user: { id: 'u1', email: 'mia@example.com' } }) };
  const client = createClient('https://example.supabase.co', 'key', {
    auth: { storageKey: 'login', autoRefreshToken: false, storage: { getItem: (k) => kept[k] ?? null, setItem: (k, v) => { kept[k] = v; }, removeItem: (k) => { delete kept[k]; } } },
    global: { fetch: async () => { throw new TypeError('Failed to fetch'); } },
  });
  assert.equal(await kindOf(makeApi(client).getMe()), 'offline');
  assert.equal(await kindOf(makeApi(client).send('hive_hives', { id: '1' })), 'offline');
  assert.ok(kept.login, 'the saved login is still there');
});

test('who is signed in is remembered without needing the server, and forgotten on sign out', async () => {
  const { makeApi } = await load();
  const box = {}; const saved = { getItem: (k) => box[k] ?? null, setItem: (k, v) => { box[k] = v; }, removeItem: (k) => { delete box[k]; } };
  const api = makeApi({ auth: { signInWithPassword: async () => ({ data: { user: { id: 'u1', email: 'mia@example.com' } }, error: null }), signOut: async () => ({}) } }, saved);
  assert.equal(await api.savedUser(), null);
  assert.equal(await api.signIn('mia@example.com', 'p'), 'u1');
  assert.deepEqual([await api.savedUser(), await api.savedEmail()], ['u1', 'mia@example.com']);
  await api.signOut(); assert.equal(await api.savedUser(), null);
});
test('a request that hangs on weak signal gives up as offline', async () => {
  const { fetchWithin } = await load();
  const never = (url, { signal }) => new Promise((ok, no) => { signal.addEventListener('abort', () => no(new Error('AbortError'))); });
  await assert.rejects(fetchWithin(20, never)('https://example.com'), /Failed to fetch/);
  assert.equal(await fetchWithin(1000, async () => 'answer')('x'), 'answer');
});
