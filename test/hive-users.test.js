// The server function that creates and manages crew logins. Runs its real
// decision code against a stand-in for Supabase. People here are invented.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');

const load = () => import('../supabase/functions/hive-users/logic.mjs');

// Remembers what was asked of it, so tests can check nothing extra happened.
function standIn() {
  const members = {
    mgr: { user_id: 'mgr', role: 'manager', active: true, must_change_password: false },
    bee: { user_id: 'bee', role: 'beekeeper', active: true, must_change_password: true },
    view: { user_id: 'view', role: 'viewer', active: true, must_change_password: false },
    off: { user_id: 'off', role: 'manager', active: false, must_change_password: false },
  };
  const calls = [];
  const note = (name, ...args) => calls.push([name, ...args]);
  return {
    members, calls, failInsert: false, failPassword: false,
    async getUser(token) { const id = token.replace('token-', ''); return token.startsWith('token-') ? { id } : null; },
    async getMember(id) { return members[id] || null; },
    async createLogin(email, password) {
      note('createLogin', email, password);
      return email === 'taken@example.com' ? { duplicate: true } : { id: 'new' };
    },
    async deleteLogin(id) { note('deleteLogin', id); },
    async setPassword(id, password) { note('setPassword', id, password); if (this.failPassword) throw new Error('auth down'); },
    async insertMember(m) { note('insertMember', m); if (this.failInsert) throw new Error('db down'); members[m.user_id] = { ...m, active: true }; },
    async updateMember(id, patch) {
      note('updateMember', id, patch);
      const next = { ...members[id], ...patch };
      const others = Object.values(members).some((m) => m.user_id !== id && m.role === 'manager' && m.active);
      if (!others && !(next.role === 'manager' && next.active)) return { lastManager: true };
      members[id] = next; return {};
    },
  };
}
async function call(admin, who, body) {
  const { handle } = await load();
  return handle({ token: who && `token-${who}`, body, admin });
}
const CREATE = { action: 'create', email: 'new@example.com', display_name: 'New Person', role: 'beekeeper' };
const wrote = (admin) => admin.calls.length;

/* ---- Who may use it ---- */

for (const [who, status] of [[null, 401], ['ghost', 403], ['bee', 403], ['view', 403], ['off', 403]]) {
  test(`${who || 'signed-out visitor'} is refused every manager action`, async () => {
    for (const body of [CREATE, { action: 'reset_password', user_id: 'bee' }, { action: 'update', user_id: 'bee', role: 'manager' }]) {
      const admin = standIn();
      const r = await call(admin, who, body);
      assert.equal(r.status, status, body.action);
      assert.equal(wrote(admin), 0, 'nothing may be changed');
    }
  });
}
test('an invalid token is refused', async () => {
  const { handle } = await load(); const admin = standIn();
  assert.equal((await handle({ token: 'forged', body: CREATE, admin })).status, 401);
  assert.equal(wrote(admin), 0);
});

/* ---- Adding a person ---- */

test('a manager adds a person and gets a temporary password once', async () => {
  const admin = standIn();
  const r = await call(admin, 'mgr', { ...CREATE, email: ' New@Example.com ', display_name: ' New Person ' });
  assert.equal(r.status, 200);
  assert.equal(r.body.user_id, 'new');
  assert.deepEqual(admin.calls[0], ['createLogin', 'new@example.com', r.body.temp_password]);
  assert.deepEqual(admin.calls[1], ['insertMember', { user_id: 'new', display_name: 'New Person', role: 'beekeeper', must_change_password: true }]);
});
test('an email that already has a login is refused', async () => {
  const admin = standIn();
  const r = await call(admin, 'mgr', { ...CREATE, email: 'taken@example.com' });
  assert.equal(r.status, 409);
  assert.equal(wrote(admin), 1);
});
test('if the person cannot be added, their login is removed again', async () => {
  const admin = standIn(); admin.failInsert = true;
  const r = await call(admin, 'mgr', CREATE);
  assert.equal(r.status, 500);
  assert.equal(r.body.temp_password, undefined);
  assert.deepEqual(admin.calls.at(-1), ['deleteLogin', 'new']);
});
test('bad details are refused before anything is created', async () => {
  for (const bad of [{ role: 'boss' }, { role: undefined }, { email: 'nope' }, { email: 5 }, { display_name: ' ' }, { display_name: 'x'.repeat(101) }]) {
    const admin = standIn();
    assert.equal((await call(admin, 'mgr', { ...CREATE, ...bad })).status, 400, JSON.stringify(bad));
    assert.equal(wrote(admin), 0);
  }
});

/* ---- Resetting a password ---- */

test('a manager resets a password, and the person must choose a new one', async () => {
  const admin = standIn(); admin.members.view.must_change_password = false;
  const r = await call(admin, 'mgr', { action: 'reset_password', user_id: 'view' });
  assert.equal(r.status, 200);
  assert.deepEqual(admin.calls, [['updateMember', 'view', { must_change_password: true }], ['setPassword', 'view', r.body.temp_password]]);
});
test('a login outside the hive team cannot be reset', async () => {
  const admin = standIn();
  assert.equal((await call(admin, 'mgr', { action: 'reset_password', user_id: 'ghost' })).status, 404);
  assert.equal(wrote(admin), 0);
});

/* ---- Changing a person ---- */

test('a manager changes a role, name or active state, and nothing else', async () => {
  const admin = standIn();
  const r = await call(admin, 'mgr', { action: 'update', user_id: 'bee', role: 'viewer', active: false, display_name: 'Bee', must_change_password: false, user: 'x' });
  assert.equal(r.status, 200);
  assert.deepEqual(admin.calls, [['updateMember', 'bee', { role: 'viewer', active: false, display_name: 'Bee' }]]);
});
test('bad or empty changes are refused', async () => {
  for (const bad of [{}, { role: 'boss' }, { active: 'no' }, { display_name: '' }]) {
    const admin = standIn();
    assert.equal((await call(admin, 'mgr', { action: 'update', user_id: 'bee', ...bad })).status, 400, JSON.stringify(bad));
    assert.equal(wrote(admin), 0);
  }
});
test('the only manager cannot switch themselves off', async () => {
  const r = await call(standIn(), 'mgr', { action: 'update', user_id: 'mgr', active: false });
  assert.equal(r.status, 409);
  assert.match(r.body.error, /at least one active manager/);
});

/* ---- Choosing your own password ---- */

test('anyone on the team can set their own password, and only their own', async () => {
  const admin = standIn();
  const r = await call(admin, 'bee', { action: 'set_password', new_password: 'long enough 1', user_id: 'mgr' });
  assert.equal(r.status, 200);
  assert.deepEqual(admin.calls, [['setPassword', 'bee', 'long enough 1'], ['updateMember', 'bee', { must_change_password: false }]]);
});
test('a failed password change leaves the "must change" mark on', async () => {
  const admin = standIn(); admin.failPassword = true;
  assert.equal((await call(admin, 'bee', { action: 'set_password', new_password: 'long enough 1' })).status, 500);
  assert.equal(admin.members.bee.must_change_password, true);
});
test('short, missing or over-long passwords are refused', async () => {
  for (const p of ['short', undefined, 12345678901, 'x'.repeat(73)]) {
    const admin = standIn();
    assert.equal((await call(admin, 'bee', { action: 'set_password', new_password: p })).status, 400);
    assert.equal(wrote(admin), 0);
  }
});
test('someone switched off or outside the team cannot set a password here', async () => {
  for (const who of ['off', 'ghost']) {
    const admin = standIn();
    assert.equal((await call(admin, who, { action: 'set_password', new_password: 'long enough 1' })).status, 403);
    assert.equal(wrote(admin), 0);
  }
});

/* ---- Other ---- */

test('unknown actions and empty requests are refused', async () => {
  for (const body of [null, 'x', [], {}, { action: 'constructor' }, { action: 'delete' }]) {
    assert.equal((await call(standIn(), 'mgr', body)).status, 400, JSON.stringify(body));
  }
});
test('error replies never include internal details', async () => {
  const admin = standIn(); admin.failInsert = true;
  assert.doesNotMatch(JSON.stringify((await call(admin, 'mgr', CREATE)).body), /db down/);
});
test('temporary passwords are long, different each time, and easy to read out', async () => {
  const { tempPassword } = await load();
  const many = new Set(Array.from({ length: 2000 }, tempPassword));
  assert.equal(many.size, 2000);
  for (const p of many) assert.match(p, /^[a-hjkmnp-z2-9]{4}-[a-hjkmnp-z2-9]{4}-[a-hjkmnp-z2-9]{4}$/);
});
