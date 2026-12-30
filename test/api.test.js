// Turning Supabase's failures into messages people can act on.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const load = () => import('../src/api.js');
const SESSION = { data: { session: { user: { id: 'u1', email: 'mia@example.com' } } } };
const kindOf = async (p) => { try { await p; return 'ok'; } catch (e) { return e.kind || 'other'; } };

test('sign in failures', async () => {
  const { makeApi } = await load();
  const signIn = (error) => makeApi({ auth: { signInWithPassword: async () => ({ error }) } }).signIn('a', 'b');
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
