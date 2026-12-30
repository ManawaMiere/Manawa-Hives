// Talks to Supabase for the screens, and turns its many kinds of failure into
// four the screens understand: offline, wrong-password, signed-out, refused.

const problem = (kind, message = kind) => Object.assign(new Error(message), { kind });

// supabase-js reports "couldn't reach the server" differently for each part.
const isOffline = (e) => e?.name === 'AuthRetryableFetchError' || e?.name === 'FunctionsFetchError'
  || /failed to fetch|networkerror|load failed|fetch failed/i.test(e?.message || '');

// What the database said, in words for the person who saved the record.
export function explain(error) {
  if (error.kind) return error;
  if (isOffline(error)) return problem('offline');
  const { code = '', message = '' } = error;
  if (error.status === 401 || /^PGRST30[0-3]$/.test(code)) return problem('signed-out');
  if (code === '42501') return problem('refused', /^Only a manager/.test(message) ? message : "You don't have permission to change this.");
  if (code === '23505') {
    if (message.includes('hive_hives_label_live')) return problem('refused', 'Another hive already has this label.');
    if (message.includes('hive_apiaries_site_live')) return problem('refused', 'This site is already in the list.');
    if (message.includes('hive_lists_live')) return problem('refused', 'This name is already in the list.');
    return problem('refused', 'This is already recorded.');
  }
  if (code === '23503') return problem('refused', "It belongs to a site or hive that hasn't been accepted yet.");
  if (/^2[23]/.test(code)) return problem('refused', "Something in this record isn't allowed. Check it and save again.");
  return error;
}

// Weak signal can leave a request hanging for minutes. Give up and treat it
// as no signal: everything here is safe to send again.
// Pictures take longer: 200 KB on one bar can be over a minute.
export const patience = (url) => (/\/storage\/v1\//.test(String(url?.url || url)) ? 120000 : 20000);
export function fetchWithin(ms, fetcher = (...a) => globalThis.fetch(...a)) {
  return async (url, options = {}) => {
    const stop = new AbortController();
    let late = false;
    const timer = setTimeout(() => { late = true; stop.abort(); }, typeof ms === 'function' ? ms(url) : ms);
    options.signal?.addEventListener('abort', () => stop.abort());
    try { return await fetcher(url, { ...options, signal: stop.signal }); } catch (e) {
      throw late ? new TypeError('Failed to fetch') : e;
    } finally { clearTimeout(timer); }
  };
}

const USER = 'manawa-hives-user';

// "saved" remembers who uses this device, apart from their login. A login can
// expire while out of range, and their records must still open.
export function makeApi(client, saved = globalThis.localStorage) {
  const session = async () => (await client.auth.getSession()).data.session;
  // For anything that needs a login. Without this check a request would go
  // out as a visitor, and "refused" would look like the record's fault.
  async function login() {
    const { data, error } = await client.auth.getSession();
    if (data.session) return data.session;
    throw problem(error && isOffline(error) ? 'offline' : 'signed-out');
  }
  function check(error) {
    if (!error) return;
    if (isOffline(error)) throw problem('offline');
    if (error.status === 401 || error.code === 'PGRST301' || error.code === 'PGRST303') throw problem('signed-out');
    throw error;
  }
  function checkPhoto(error) {
    const { message = '' } = error;
    const code = String(error.statusCode || error.status || '');
    if (code === '409' || /AlreadyExists/.test(error.code) || /already exists/i.test(message)) return;
    if (isOffline(error) || isOffline(error.originalError)) throw problem('offline');
    if (code === '401' || /jwt/i.test(message)) throw problem('signed-out');
    if (code === '403') throw problem('refused', "You don't have permission to add photos.");
    if (code === '413' || code === '415') throw problem('refused', "This photo can't be stored. Take it again.");
    throw error;
  }
  return {
    async savedUser() { return JSON.parse(saved.getItem(USER) || 'null')?.id ?? null; },
    async savedEmail() { return JSON.parse(saved.getItem(USER) || 'null')?.email ?? ''; },
    async signIn(email, password) {
      const { data, error } = await client.auth.signInWithPassword({ email, password });
      // Any 400 here is a bad email or password. The code isn't always readable.
      if (error?.status === 400) throw problem('wrong-password');
      if (error?.status === 429) throw problem('refused', 'Too many tries. Wait a few minutes, then try again.');
      check(error);
      saved?.setItem(USER, JSON.stringify({ id: data.user.id, email: data.user.email }));
      return data.user.id;
    },
    // This device only. Works without signal.
    async signOut() { saved.removeItem(USER); await client.auth.signOut({ scope: 'local' }); },
    async getEmail() { return (await session())?.user.email; },
    async getMe() {
      const s = await login();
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
    // Adds or updates one record. Answers with the server's version, which is
    // someone else's if theirs was newer.
    async send(table, record) {
      await login();
      const { received_at, created_by, changed_by, ...row } = record; // the server decides these
      const { data, error } = await client.from(table).upsert(row, { onConflict: 'id' }).select().single();
      if (error) throw explain(error);
      return data;
    },
    // The next rows after a point in time, oldest first. Empty means no more.
    async fetchPage(table, after) {
      await login();
      const { data, error } = await client.from(table).select()
        .or(`received_at.gt."${after.at}",and(received_at.eq."${after.at}",id.gt.${after.id})`)
        .order('received_at').order('id').limit(1000);
      if (error) throw explain(error);
      return data;
    },
    // Pictures are named after their record. Answers normally if this one got
    // there on an earlier try and only the reply was lost.
    async sendPhoto(id, bytes) {
      await login();
      const { error } = await client.storage.from('hive-photos').upload(`${id}.jpg`, bytes, { contentType: 'image/jpeg' });
      if (error) checkPhoto(error);
    },
    async getPhoto(id) {
      await login();
      const { data, error } = await client.storage.from('hive-photos').download(`${id}.jpg`);
      if (error) checkPhoto(error);
      return data.arrayBuffer();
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
