import { createClient } from '@supabase/supabase-js';
import { fetchWithin, makeApi, patience } from './api.js';
import { startApp } from './app.js';
import { appUpdates, keepStorage, thisDevice } from './device.js';
import { openStore } from './store.js';

// The publishable key is meant to be public. What each person can reach is
// decided by the database (supabase/migrations), not by this key.
const client = createClient('https://hczvczvlmrihqwogcezr.supabase.co', 'sb_publishable_SDYr-tejfKtUSaY7IoPhgg_vI_dsvRp', {
  // Own name for the saved login: other apps on the same web address use the
  // same Supabase project, and would otherwise share or overwrite it.
  auth: { storageKey: 'manawa-hives-login', detectSessionInUrl: false },
  global: { fetch: fetchWithin(patience) },
});

keepStorage();
startApp({
  root: document.getElementById('app'), api: makeApi(client), version: __VERSION__, openStore, updates: appUpdates(), device: thisDevice(),
});
