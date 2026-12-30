// hive-users: the only place that can create or change hive logins.
// The rules are in logic.mjs. This file connects them to Supabase.
import { createClient } from 'npm:@supabase/supabase-js@2.121.0';
import { handle } from './logic.mjs';

// The secret key comes from Supabase's own settings and never leaves here.
// service_role is the older name for it, used only if the new one is missing.
const secretKeys = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') ?? '{}');
const db = createClient(
  Deno.env.get('SUPABASE_URL')!,
  secretKeys.default ?? Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  { auth: { persistSession: false, autoRefreshToken: false } },
);

const admin = {
  async getUser(token: string) {
    const { data, error } = await db.auth.getUser(token);
    return error ? null : { id: data.user.id };
  },
  async getMember(id: string) {
    const { data, error } = await db.from('hive_members').select('user_id, role, active').eq('user_id', id).maybeSingle();
    if (error?.code === '22P02') return null; // not a valid id
    if (error) throw new Error(`read member: ${error.message}`);
    return data;
  },
  async createLogin(email: string, password: string) {
    const { data, error } = await db.auth.admin.createUser({ email, password, email_confirm: true });
    if (error?.code === 'email_exists' || error?.code === 'user_already_exists') return { duplicate: true };
    if (error) throw new Error(`create login: ${error.message}`);
    return { id: data.user.id };
  },
  async deleteLogin(id: string) {
    const { error } = await db.auth.admin.deleteUser(id);
    if (error) throw new Error(`remove login: ${error.message}`);
  },
  async setPassword(id: string, password: string) {
    const { error } = await db.auth.admin.updateUserById(id, { password });
    if (error) throw new Error(`set password: ${error.message}`);
  },
  async insertMember(member: Record<string, unknown>) {
    const { error } = await db.from('hive_members').insert(member);
    if (error) throw new Error(`add member: ${error.message}`);
  },
  async updateMember(id: string, patch: Record<string, unknown>) {
    const { error } = await db.from('hive_members').update({ ...patch, changed_at: new Date().toISOString() }).eq('user_id', id);
    // Raised by keep_a_manager() in 001_hive_core.sql.
    if (error?.message.includes('at least one active manager')) return { lastManager: true };
    if (error) throw new Error(`change member: ${error.message}`);
    return {};
  },
};

// Any website may call this: access depends on the caller's login token, which
// browsers never send by themselves.
const headers = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Content-Type': 'application/json',
  'Cache-Control': 'no-store',
};

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers });
  if (req.method !== 'POST') return new Response('{"error":"Use POST."}', { status: 405, headers });
  const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
  const body = await req.json().catch(() => null);
  const result = await handle({ token, body, admin });
  return new Response(JSON.stringify(result.body), { status: result.status, headers });
});
