// Talks to Supabase for the screens, and turns its many kinds of failure into
// four the screens understand: offline, wrong-password, signed-out, refused.

const problem = (kind, message = kind) => Object.assign(new Error(message), { kind });

// supabase-js reports "couldn't reach the server" differently for each part.
const isOffline = (e) => e?.name === 'AuthRetryableFetchError' || e?.name === 'FunctionsFetchError'
  || /failed to fetch|networkerror|load failed|fetch failed/i.test(e?.message || '');

export function makeApi(client) {
  const session = async () => (await client.auth.getSession()).data.session;
  function check(error) {
    if (!error) return;
    if (isOffline(error)) throw problem('offline');
    if (error.status === 401 || error.code === 'PGRST301' || error.code === 'PGRST303') throw problem('signed-out');
    throw error;
  }
  return {
    async hasSession() { return !!(await session()); },
    async signIn(email, password) {
      const { error } = await client.auth.signInWithPassword({ email, password });
      // Any 400 here is a bad email or password. The code isn't always readable.
      if (error?.status === 400) throw problem('wrong-password');
      if (error?.status === 429) throw problem('refused', 'Too many tries. Wait a few minutes, then try again.');
      check(error);
    },
    // This phone only. Works without signal.
    async signOut() { await client.auth.signOut({ scope: 'local' }); },
    async getEmail() { return (await session())?.user.email; },
    async getMe() {
      const s = await session();
      if (!s) throw problem(globalThis.navigator?.onLine === false ? 'offline' : 'signed-out');
      const { data, error } = await client.from('hive_members')
        .select('user_id, display_name, role, active, must_change_password').eq('user_id', s.user.id).maybeSingle();
      check(error);
      return data;
    },
    async listMembers() {
      const { data, error } = await client.from('hive_members').select('user_id, display_name, role, active');
      check(error);
      return data;
    },
    async users(body) {
      const { data, error } = await client.functions.invoke('hive-users', { body });
      if (!error) return data;
      if (isOffline(error)) throw problem('offline');
      const reply = error.context;
      if (reply?.status === 401) throw problem('signed-out');
      const said = await reply?.json?.().catch(() => null);
      if (said?.error) throw problem('refused', said.error);
      throw error;
    },
  };
}
