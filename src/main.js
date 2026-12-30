import { createClient } from '@supabase/supabase-js';
import { makeApi } from './api.js';
import { startApp } from './app.js';

// The publishable key is meant to be public. What each person can reach is
// decided by the database (supabase/migrations), not by this key.
const client = createClient('https://hczvczvlmrihqwogcezr.supabase.co', 'sb_publishable_SDYr-tejfKtUSaY7IoPhgg_vI_dsvRp', {
  // Own name for the saved login: other apps on the same web address use the
  // same Supabase project, and would otherwise share or overwrite it.
  auth: { storageKey: 'manawa-hives-login', detectSessionInUrl: false },
});

startApp({ root: document.getElementById('app'), api: makeApi(client), version: __VERSION__ }).then((app) => {
  document.addEventListener('visibilitychange', () => { if (!document.hidden) app.recheck(); });
});
