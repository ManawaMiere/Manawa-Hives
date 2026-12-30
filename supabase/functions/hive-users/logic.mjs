// Decides what a request to hive-users may do. Knows nothing about Supabase:
// index.ts passes in an "admin" object that does the real work, and the tests
// pass in a stand-in.
//
// Every action except set_password needs an active manager. The caller's role
// is looked up in hive_members on each request, never read from the token.

const ROLES = ['manager', 'beekeeper', 'viewer'];
// No 0/o, 1/l/i: these get read out over the phone or copied from paper.
const LETTERS = 'abcdefghjkmnpqrstuvwxyz23456789';

const ok = (body = { ok: true }) => ({ status: 200, body });
const fail = (status, error) => ({ status, body: { error } });

export function tempPassword() {
  const out = [];
  while (out.length < 12) {
    for (const b of crypto.getRandomValues(new Uint8Array(24))) {
      // Skip the uneven top end, or some letters would turn up more often.
      if (b < 256 - (256 % LETTERS.length) && out.length < 12) out.push(LETTERS[b % LETTERS.length]);
    }
  }
  return [0, 4, 8].map((i) => out.slice(i, i + 4).join('')).join('-');
}

const cleanName = (v) => {
  const name = typeof v === 'string' ? v.trim() : '';
  return name && name.length <= 100 ? name : null;
};
const cleanEmail = (v) => {
  const email = typeof v === 'string' ? v.trim().toLowerCase() : '';
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 254 ? email : null;
};

async function create(admin, body) {
  const email = cleanEmail(body.email);
  const display_name = cleanName(body.display_name);
  if (!email) return fail(400, 'Enter a valid email address.');
  if (!display_name) return fail(400, 'Enter a name, up to 100 letters.');
  if (!ROLES.includes(body.role)) return fail(400, 'Choose manager, beekeeper or viewer.');

  const temp_password = tempPassword();
  const login = await admin.createLogin(email, temp_password);
  if (login.duplicate) return fail(409, 'That email already has a login.');
  try {
    await admin.insertMember({ user_id: login.id, display_name, role: body.role, must_change_password: true });
  } catch (e) {
    // Otherwise the email would be stuck: a login exists, but not on the team.
    await admin.deleteLogin(login.id);
    throw e;
  }
  return ok({ user_id: login.id, temp_password });
}

async function resetPassword(admin, body) {
  const member = typeof body.user_id === 'string' && await admin.getMember(body.user_id);
  if (!member) return fail(404, 'That person is not on the hive team.');
  const temp_password = tempPassword();
  // Mark first: if the second step fails, they are asked to change a password
  // that still works, instead of keeping one a manager has seen.
  await admin.updateMember(member.user_id, { must_change_password: true });
  await admin.setPassword(member.user_id, temp_password);
  return ok({ temp_password });
}

async function update(admin, body) {
  const patch = {};
  if (body.role !== undefined) {
    if (!ROLES.includes(body.role)) return fail(400, 'Choose manager, beekeeper or viewer.');
    patch.role = body.role;
  }
  if (body.active !== undefined) {
    if (typeof body.active !== 'boolean') return fail(400, 'Active must be on or off.');
    patch.active = body.active;
  }
  if (body.display_name !== undefined) {
    patch.display_name = cleanName(body.display_name);
    if (!patch.display_name) return fail(400, 'Enter a name, up to 100 letters.');
  }
  if (Object.keys(patch).length === 0) return fail(400, 'Nothing to change.');
  const member = typeof body.user_id === 'string' && await admin.getMember(body.user_id);
  if (!member) return fail(404, 'That person is not on the hive team.');
  const result = await admin.updateMember(member.user_id, patch);
  if (result.lastManager) return fail(409, 'There must be at least one active manager.');
  return ok();
}

async function setOwnPassword(admin, body, caller) {
  const p = body.new_password;
  // 72 is the most Supabase Auth will use.
  if (typeof p !== 'string' || p.length < 10 || new TextEncoder().encode(p).length > 72) {
    return fail(400, 'Use a password of 10 to 72 characters.');
  }
  await admin.setPassword(caller.user_id, p);
  await admin.updateMember(caller.user_id, { must_change_password: false });
  return ok();
}

export async function handle({ token, body, admin }) {
  try {
    const user = token ? await admin.getUser(token) : null;
    if (!user) return fail(401, 'Please sign in again.');
    const caller = await admin.getMember(user.id);
    if (!caller || !caller.active) return fail(403, 'You are not on the hive team.');

    const action = body && typeof body === 'object' ? body.action : undefined;
    if (action === 'set_password') return await setOwnPassword(admin, body, caller);

    if (caller.role !== 'manager') return fail(403, 'Only a manager can do that.');
    if (action === 'create') return await create(admin, body);
    if (action === 'reset_password') return await resetPassword(admin, body);
    if (action === 'update') return await update(admin, body);
    return fail(400, 'Unknown request.');
  } catch (e) {
    // Message only. Never log the request: it can hold a password.
    console.error('hive-users failed:', e instanceof Error ? e.message : 'unknown error');
    return fail(500, 'Something went wrong. Please try again.');
  }
}
