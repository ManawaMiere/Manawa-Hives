// The screens. Knows nothing about Supabase: main.js passes in "api", and the
// tests pass in a stand-in. Once signed in, screens read from this device, so
// they open the same with or without signal.
//
// All text goes in as text (never innerHTML), so a name typed by one person
// can't run as code on someone else's phone.

import { apiaryScreens } from './apiaries.js';
import { labelInHash, labelScreens } from './labels.js';
import { listScreens } from './lists.js';
import { sayDay } from './sites.js';
import { makeSync } from './sync.js';

const ROLES = {
  manager: ['Manager', 'Everything, including people, apiaries and exports'],
  beekeeper: ['Beekeeper', 'Adds inspections, treatments and harvests'],
  viewer: ['Viewer', 'Looks, but changes nothing'],
};
const OFFLINE = 'No internet. Check your signal and try again.';
const NOT_ON_TEAM = "This login isn't on the hive team, or has been switched off. Ask a manager.";

const KINDS = { hive_apiaries: 'Site', hive_hives: 'Hive', hive_counts: 'Hive count', hive_moves: 'Hive move', hive_visits: 'Visit', hive_treatments: 'Treatment', hive_feeds: 'Feed', hive_photos: 'Photo', hive_harvests: 'Harvest', hive_exports: 'File for Harvest Decs', hive_afb: 'AFB find', hive_tasks: 'Task', hive_settings: 'Our details and dates', hive_lists: 'List name' };
const describe = ({ table, row }) => row?.site_name || row?.label_number || row?.description
  || (table === 'hive_counts' && row ? `${row.hive_count} hives` : '') || (table === 'hive_visits' && row ? `Visit, ${sayDay(row.visited_on)}` : '')
  || row?.product || row?.feed || row?.what || (table === 'hive_harvests' && row ? `${row.boxes} × ${row.honey_type}` : '') || (table === 'hive_lists' && row?.name) || KINDS[table];
const records = (n) => (n === 1 ? '1 record' : `${n} records`);
const haven = (n) => `${records(n)} ${n === 1 ? "hasn't" : "haven't"} been sent.`;

// updates: { onReady(fn), apply() }   a new version is waiting
// device:  { ios, installed, onOffer(fn), install() }   adding to the phone
export async function startApp({ root, api, version, openStore, updates, device = {} }) {
  const doc = root.ownerDocument;
  let me = null;
  let store = null;   // this person's records on this device
  let sync = null;
  let stopSync = () => {};
  let updateReady = false;
  let installOffered = false;
  let showing = {};   // the current screen: { name, back, refresh, say, unsaved }
  let serial = 0; // unique ids for labels

  /* ---- Building blocks ---- */

  function h(tag, props = {}, ...children) {
    const el = ['svg', 'path', 'text'].includes(tag) ? doc.createElementNS('http://www.w3.org/2000/svg', tag) : doc.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (v === undefined || v === false) continue;
      if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v === true ? '' : v);
    }
    el.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
    return el;
  }
  const button = (label, onclick, kind = '', extra = {}) => h('button', { type: 'button', class: `btn ${kind}`, onclick, ...extra }, label);
  function field(label, props = {}, tag = 'input') {
    const id = `f${++serial}`;
    const input = h(tag, { id, ...props });
    return { input, el: h('div', { class: `field ${props.type || ''}` }, h('label', { for: id }, label), input) };
  }
  // Password box with a Show button: gloves and small keys make typing blind hard.
  function passwordField(label, autocomplete) {
    const f = field(label, { type: 'password', autocomplete });
    const show = button('Show', () => {
      const hidden = f.input.type === 'password';
      f.input.type = hidden ? 'text' : 'password';
      show.textContent = hidden ? 'Hide' : 'Show';
    }, 'show', { 'aria-label': `Show ${label.toLowerCase()}` });
    f.el.append(show); f.el.classList.add('has-show');
    return f;
  }
  function rolePicker(current) {
    const name = `r${++serial}`;
    return h('fieldset', { class: 'roles' }, h('legend', {}, 'Role'),
      Object.entries(ROLES).map(([value, [title, about]]) => h('label', { class: 'role' },
        h('input', { type: 'radio', name, value, checked: value === current }),
        h('span', {}, h('b', {}, title), h('small', {}, about)))));
  }
  const pickedRole = (picker) => picker.querySelector('input:checked')?.value;

  const mark = () => h('svg', { viewBox: '0 0 48 48', class: 'mark', 'aria-hidden': 'true' },
    h('path', { d: 'M24 3 42 13.5v21L24 45 6 34.5v-21z' }), h('path', { d: 'M24 14 33 19.2v10.4L24 34.8 15 29.6V19.2z', class: 'cell' }));

  // Replaces the whole screen. "message" is shown at the top and read out by
  // screen readers. "back" is where Back goes, "typing" asks before leaving a
  // changed form ("touched" if it is changed already), and "refresh" runs when
  // sync brings something new.
  function screen(title, content, { message, back, narrow, name = '', typing, touched = false, refresh } = {}) {
    if (typing) content.addEventListener('input', () => { touched = true; });
    const leaveBar = h('div', {});
    const goBack = back && (() => {
      if (!touched) { back(); return; }
      const stay = button('Keep editing', () => leaveBar.replaceChildren());
      leaveBar.replaceChildren(h('div', { class: 'card ask' }, h('p', {}, "You haven't saved this."), stay, button('Leave without saving', () => back(), 'danger')));
      stay.focus();
    });
    const note = h('div', { class: 'note', role: 'status' });
    const say = (text, good) => { note.textContent = text || ''; note.className = `note${text ? ' on' : ''}${good ? ' good' : ''}`; if (text) note.scrollIntoView?.({ block: 'center' }); };
    showing = { name, back: goBack, refresh, say, unsaved: () => touched };
    if (back) holdBack();
    const heading = h('h1', { tabindex: '-1' }, title);
    root.replaceChildren(
      h('header', {}, mark(), h('div', { class: 'brand' }, h('b', {}, 'MANAWA'), h('span', {}, 'Hives')), me && statusButton()),
      updateBar(),
      h('main', { class: narrow ? 'narrow' : '' }, back && button('Back', goBack, 'back'), leaveBar, heading, note, content),
      h('footer', {}, `Manawa Hives · ${version}`));
    heading.focus();
    doc.scrollingElement && (doc.scrollingElement.scrollTop = 0);
    if (message) say(message.text, message.good);
    return say;
  }

  /* ---- Status and new versions ---- */

  function statusText() {
    const { state, unsent, attention } = sync.status;
    const waiting = `${unsent} waiting to send`;
    if (state === 'offline') return `No signal. ${unsent ? waiting : 'All saved on this device.'}`;
    if (state === 'signed-out') return 'Sign in again to send';
    if (attention) return `${attention} ${attention === 1 ? 'needs' : 'need'} attention`;
    if (state === 'sending') return unsent ? 'Sending…' : 'Checking…';
    return unsent ? waiting : 'All saved';
  }
  const statusButton = () => h('button', { type: 'button', class: `status ${sync.status.state}`, onclick: () => sendingScreen() }, statusText());

  function updateBar() {
    return h('div', { class: 'update', role: 'status' }, updateReady && [h('span', {}, 'A new version is ready.'),
      button('Update', () => updates.apply())]);
  }
  updates?.onReady(() => { updateReady = true; root.querySelector('.update')?.replaceWith(updateBar()); });
  device.onOffer?.(() => { installOffered = true; if (showing.name === 'home') home(); });

  // iPhone keeps an installed app's records apart from Safari's, so this has
  // to happen before anyone starts recording.
  const installHelp = () => {
    if (device.installed) return null;
    if (device.ios) {
      return h('div', { class: 'card tip' }, h('p', {}, h('b', {}, 'On iPhone, add this app first')),
        h('p', {}, 'In Safari, tap Share, then Add to Home Screen. Open it from there and sign in. Records kept in Safari itself can be cleared by the phone.'));
    }
    return installOffered && button('Install app', () => device.install());
  };

  // Everything unsent, with the reason for anything the server refused.
  async function sendingScreen(message) {
    const list = await store.unsent();
    const { state } = sync.status;
    const content = h('div', {},
      state === 'signed-out'
        ? h('div', { class: 'card' }, h('p', {}, 'Your login has run out. Your records are safe on this device. Sign in to send them.'), button('Sign in', () => signInScreen(), 'gold'))
        : button('Send now', async (e) => { e.target.disabled = true; await sync.run(); sendingScreen(); }, 'gold'),
      list.length ? null : h('p', { class: 'done' }, 'Everything is sent.'),
      h('ul', { class: 'people' }, list.map((entry) => {
        const what = describe(entry);
        const item = h('li', { class: 'card' }, h('b', {}, what), what !== KINDS[entry.table] && h('div', { class: 'hint' }, KINDS[entry.table]),
          h('p', { class: entry.reason ? 'why' : 'hint' }, entry.reason || 'Waiting to send'));
        if (entry.reason) {
          const remove = button('Remove', () => {
            const yes = button('Yes, remove it', async () => { await store.discard(entry.table, entry.id); await sync.run(); sendingScreen(); }, 'danger');
            remove.replaceWith(h('div', { class: 'ask' }, h('p', {}, 'This change will be gone for good.'), yes, button('Cancel', () => sendingScreen(), 'plain')));
            yes.focus();
          }, '', { 'aria-label': `Remove ${what}` });
          item.append(remove);
        }
        return item;
      })));
    screen('Sending', content, { message, back: () => home(), narrow: true, name: 'sending' });
  }

  // The phone's own back button closes a web app unless there is something in
  // the page history to go back to. Keep one spare entry while a screen has
  // somewhere to go back to, and use it up when the button is pressed.
  const { history } = doc.defaultView;
  let held = false;
  function holdBack() { if (!held) { history.pushState({ hives: true }, ''); held = true; } }
  // Scanning a label with the phone's own camera opens the app at #hive=14.
  // It waits here until someone is signed in, then home() opens it.
  let linked = null;
  function takeLink() {
    const { location } = doc.defaultView;
    if (!location.hash.startsWith('#hive=')) return false;
    linked = labelInHash(location.hash);
    history.replaceState(history.state, '', location.pathname + location.search);
    if (linked && me && showing.unsaved?.()) { linked = null; showing.say('Save this first, then scan the label again.'); } else if (linked && me && !me.must_change_password) home();
    return true;
  }
  doc.defaultView.addEventListener('hashchange', takeLink);
  const onBack = () => { if (takeLink()) return; held = false; showing.back?.(); if (showing.back) holdBack(); };
  doc.defaultView.addEventListener('popstate', onBack);

  // Runs a server call for a button: stops double presses, and turns a
  // failure into a message instead of a stuck screen.
  async function working(btn, say, fn) {
    if (btn.disabled) return;
    btn.disabled = true; btn.classList.add('busy'); say('');
    try { await fn(); } catch (e) {
      if (e.kind === 'signed-out') return signInScreen({ text: 'Please sign in again.' });
      if (e.kind === 'offline') say(OFFLINE);
      else if (e.kind === 'wrong-password') say('Email or password is wrong.');
      else if (e.kind === 'refused') say(e.message);
      else if (e.name === 'QuotaExceededError') say('There is no room left on this device. Free some space, then save again. What you typed is still here.');
      else { console.error(e); say('Something went wrong. Please try again.'); }
    } finally { btn.disabled = false; btn.classList.remove('busy'); }
  }
  const form = (onsubmit, ...children) => h('form', { class: 'card', novalidate: true, onsubmit: (e) => { e.preventDefault(); onsubmit(); } }, children);
  const submit = (label) => h('button', { type: 'submit', class: 'btn gold' }, label);

  /* ---- Getting in ---- */

  // Opens this person's records and starts syncing.
  async function begin(userId) {
    stopSync();
    store = await openStore(userId);
    sync = makeSync({ store, api });
    const off = sync.onChange(() => changed());
    const stop = sync.start(doc.defaultView);
    stopSync = () => { off(); stop(); stopSync = () => {}; };
  }

  // Sync moved on: refresh the status, and act if the server says this
  // person's access has changed.
  async function changed() {
    const using = store;
    root.querySelector('.status')?.replaceWith(statusButton());
    if (sync.status.state === 'sending') return;
    if (sync.status.state === 'no-access') { notOnTeam(sync.status.unsent); return; }
    const now = await using.meta('me');
    if (!now || !me || using !== store) return;
    const before = me; me = now;
    if (now.must_change_password && !before.must_change_password) passwordScreen(true);
    else if (now.role !== before.role) home();
    else showing.refresh?.();
  }

  // Signs out. Unsent records stay on the device for next time. Everything
  // else is cleared, as the next person to pick it up may be someone else.
  async function leave(message) {
    const using = store; const was = sync;
    stopSync(); me = null; store = null; sync = null;
    await api.signOut();
    if (using) {
      // A fetch still under way would put records back after clearing.
      await Promise.race([was.idle(), new Promise((r) => setTimeout(r, 3000))]);
      await using.clearDownloaded();
    }
    signInScreen(message && { text: message });
  }
  function askToLeave() {
    const { unsent, state } = sync.status;
    if (!unsent && state !== 'offline') { leave(); return; }
    screen('Sign out?', h('div', { class: 'card ask' },
      unsent > 0 && h('p', {}, `${haven(unsent)} ${unsent === 1 ? 'It stays' : 'They stay'} on this device, and will send when you sign in here again.`),
      state === 'offline' && h('p', {}, 'There is no signal. You will need signal to sign in again.'),
      button('Sign out anyway', () => leave(), 'danger'), button('Cancel', () => home(), 'plain')), { narrow: true });
  }

  // First screen after signing in, or after opening with a saved login that
  // has never fetched anything.
  async function enter(userId, message) {
    const found = await api.getMe();
    if (!found || !found.active) { notOnTeam(0); return; }
    store = await openStore(userId);
    await store.setMeta('me', found);
    me = found;
    await begin(userId);
    if (me.must_change_password) passwordScreen(true); else home(message);
  }

  async function signInScreen(message) {
    const last = await api.savedEmail();
    const email = field('Email', { type: 'email', autocomplete: 'username', inputmode: 'email', autocapitalize: 'none', spellcheck: 'false' });
    email.input.value = last;
    const pass = passwordField('Password', 'current-password');
    const go = submit('Sign in');
    const say = screen('Sign in', h('div', {}, device.ios && installHelp(), form(() => {
      if (!email.input.value.trim() || !pass.input.value) return say('Enter your email and password.');
      return working(go, say, async () => { 
        const userId = await api.signIn(email.input.value.trim(), pass.input.value);
        await enter(userId);
      });
    }, email.el, pass.el, go, h('p', { class: 'hint' }, 'No login, or forgot your password? Ask a manager.'))), { message, narrow: true });
  }

  function notOnTeam(unsent) {
    me = null;
    screen('No access', h('div', { class: 'card' }, h('p', {}, NOT_ON_TEAM),
      unsent > 0 && h('p', {}, `${haven(unsent)} Nothing is lost: ${unsent === 1 ? 'it stays' : 'they stay'} on this device.`), button('Sign out', () => leave(), 'gold')), { narrow: true });
  }

  function noInternet(userId) {
    const again = button('Try again', () => working(again, say, () => enter(userId)), 'gold');
    const say = screen('No internet', h('div', { class: 'card' }, h('p', {}, 'The first time on a new device needs signal. You are still signed in.'), again), { narrow: true });
  }

  function passwordScreen(forced) {
    const p1 = passwordField('New password', 'new-password');
    const p2 = passwordField('New password again', 'new-password');
    const go = submit('Save password');
    const say = screen(forced ? 'Choose your own password' : 'Change password', form(() => {
      const next = p1.input.value;
      if (next.length < 10) return say('Use at least 10 characters.');
      if (next !== p2.input.value) return say("The two passwords don't match.");
      return working(go, say, async () => {
        const email = await api.getEmail();
        await api.users({ action: 'set_password', new_password: next });
        // Changing a password ends every login for this person, this one too.
        await enter(await api.signIn(email, next), { text: 'Password changed.', good: true });
      });
    },
    forced && h('p', {}, 'Your temporary password only works until you choose your own.'),
    p1.el, p2.el, h('p', { class: 'hint' }, 'At least 10 characters. Three or four words is easy to remember.'), go,
    forced ? button('Sign out', () => askToLeave(), 'plain') : button('Cancel', () => home(), 'plain')), { narrow: true });
  }

  /* ---- Home ---- */

  function home(message) {
    if (linked) { const label = linked; linked = null; apiaries.openLabel(label); return; }
    const due = h('div', {});
    const using = store;
    const fill = async () => {
      const cards = await apiaries.due((said) => home(said));
      if (using === store && cards.map((c) => c.textContent).join('') !== due.textContent) due.replaceChildren(...cards);
    };
    screen(`Kia ora, ${me.display_name}`, h('div', {},
      h('div', { class: 'card' }, h('p', { class: 'you' }, 'Signed in as ', h('b', {}, ROLES[me.role][0]))),
      due,
      h('div', { class: 'stack' },
        button('Apiaries', () => apiaries.list(), 'gold'),
        button('Scan hive', () => labels.scan()),
        button('Harvests', () => apiaries.harvests()),
        button('Tasks', () => apiaries.tasks()),
        me.role === 'manager' && button('HiveHub', () => apiaries.hiveHub()),
        me.role === 'manager' && button('Lists', () => lists.lists()),
        me.role === 'manager' && button('Print labels', () => labels.print()),
        me.role === 'manager' && button('Users', () => usersScreen()),
        button('Change password', () => passwordScreen(false)),
        !device.ios && installHelp(),
        button('Sign out', () => askToLeave(), 'plain'))), { message, narrow: true, name: 'home', refresh: fill });
    fill();
  }

  const ui = { h, button, field, form, submit, screen, working, Parser: doc.defaultView.DOMParser };
  const ours = { store: () => store, me: () => me, home: (message) => home(message) };
  const lists = listScreens(ui, ours);
  const apiaries = apiaryScreens(ui, { ...ours, locate: () => device.locate(), lists, device, getPhoto: (id) => api.getPhoto(id), window: doc.defaultView, syncState: () => sync.status.state });
  const labels = labelScreens(ui, { ...ours, device, window: doc.defaultView, openLabel: (label) => apiaries.openLabel(label) });

  /* ---- Users (managers) ---- */

  async function usersScreen(message) {
    const list = h('ul', { class: 'people' }, h('li', { class: 'hint' }, 'Loading…'));
    const say = screen('Users', h('div', {}, button('Add person', () => addPerson(), 'gold'), list), { message, back: () => home() });
    try {
      const members = await api.listMembers();
      members.sort((a, b) => b.active - a.active || a.display_name.localeCompare(b.display_name));
      list.replaceChildren(...members.map((m) => h('li', {}, h('button', {
        type: 'button', class: `person${m.active ? '' : ' off'}`, 'aria-label': `Edit ${m.display_name}`, onclick: () => editPerson(m),
      }, h('span', { class: 'name' }, m.display_name, m.user_id === me.user_id && ' (you)'),
      h('span', { class: `tag ${m.active ? m.role : ''}` }, m.active ? ROLES[m.role][0] : 'Switched off')))));
    } catch (e) {
      list.replaceChildren();
      say(e.kind === 'offline' ? OFFLINE : 'Could not load the list. Go back and try again.');
    }
  }

  function addPerson() {
    const name = field('Name', { autocomplete: 'off', maxlength: '100' });
    const email = field('Email', { type: 'email', autocomplete: 'off', inputmode: 'email', autocapitalize: 'none', spellcheck: 'false' });
    const role = rolePicker('beekeeper');
    const go = submit('Create login');
    const say = screen('Add person', form(() => working(go, say, async () => {
      const typed = { display_name: name.input.value.trim(), email: email.input.value.trim(), role: pickedRole(role) };
      const r = await api.users({ action: 'create', ...typed });
      showPassword(typed.display_name, r.temp_password, typed.email);
    }), name.el, email.el, role, go), { back: () => usersScreen(), narrow: true });
  }

  function showPassword(name, password, email) {
    const copy = button('Copy', async () => {
      try { await doc.defaultView.navigator.clipboard.writeText(password); copy.textContent = 'Copied'; } catch { copy.textContent = 'Copy it by hand'; }
    });
    screen(`Temporary password for ${name}`, h('div', { class: 'card' },
      email && h('p', {}, 'Email: ', h('b', {}, email)),
      h('p', { class: 'secret' }, password), copy,
      h('p', {}, `Give this to ${name} now. It won't be shown again. They choose their own password when they first sign in.`),
      button('Done', () => usersScreen(), 'gold')), { narrow: true });
  }

  function editPerson(m) {
    const self = m.user_id === me.user_id;
    const name = field('Name', { autocomplete: 'off', maxlength: '100' });
    name.input.value = m.display_name;
    const role = self ? null : rolePicker(m.role);
    const go = submit('Save changes');
    const send = (change) => api.users({ action: 'update', user_id: m.user_id, ...change });
    const actions = h('div', { class: 'stack' });

    const ask = (question, yes, fn) => {
      const confirm = button(yes, () => working(confirm, say, fn), 'danger');
      actions.replaceChildren(h('div', { class: 'card ask' }, h('p', {}, question), confirm, button('Cancel', showActions, 'plain')));
      confirm.focus();
    };
    const showActions = () => {
      const on = button('Switch on', () => working(on, say, async () => {
        await send({ active: true }); await usersScreen({ text: `${m.display_name} is switched on.`, good: true });
      }));
      actions.replaceChildren(
        button('Reset password', () => ask(`${m.display_name} will be signed out everywhere and need a new temporary password.`, 'Yes, reset it', async () => {
          const r = await api.users({ action: 'reset_password', user_id: m.user_id });
          showPassword(m.display_name, r.temp_password);
        })),
        m.active
          ? button('Switch off', () => ask(`${m.display_name} won't be able to use the app. Their past records stay.`, 'Yes, switch off', async () => {
            await send({ active: false }); await usersScreen({ text: `${m.display_name} is switched off.`, good: true });
          }), 'danger')
          : on);
    };

    const say = screen(m.display_name, h('div', {}, form(() => {
      const change = {};
      if (name.input.value.trim() !== m.display_name) change.display_name = name.input.value.trim();
      if (role && pickedRole(role) !== m.role) change.role = pickedRole(role);
      if (!Object.keys(change).length) return say('Nothing has changed.');
      return working(go, say, async () => {
        await send(change);
        if (self) me = { ...me, ...change };
        await usersScreen({ text: 'Saved.', good: true });
      });
    }, name.el, role, self && h('p', { class: 'hint' }, 'Another manager has to change your role or switch you off.'), go), !self && actions),
    { back: () => usersScreen(), narrow: true });
    if (!self) showActions();
  }

  /* ---- Start ---- */

  takeLink();
  const saved = await api.savedUser();
  if (saved) {
    store = await openStore(saved);
    me = await store.meta('me');
    if (me?.active) {
      await begin(saved);
      if (me.must_change_password) passwordScreen(true); else home();
    } else {
      me = null;
      try { await enter(saved); } catch (e) { if (e.kind === 'signed-out') signInScreen({ text: 'Please sign in again.' }); else noInternet(saved); }
    }
  } else await signInScreen();
  return { syncNow: () => sync?.run(), close: () => { stopSync(); doc.defaultView.removeEventListener('popstate', onBack); doc.defaultView.removeEventListener('hashchange', takeLink); } };
}
