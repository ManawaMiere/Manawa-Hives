// The screens. Knows nothing about Supabase: main.js passes in "api", and the
// tests pass in a stand-in.
//
// All text goes in as text (never innerHTML), so a name typed by one person
// can't run as code on someone else's phone.

const ROLES = {
  manager: ['Manager', 'Everything, including people, apiaries and exports'],
  beekeeper: ['Beekeeper', 'Adds inspections, treatments and harvests'],
  viewer: ['Viewer', 'Looks, but changes nothing'],
};
const OFFLINE = 'No internet. Check your signal and try again.';
const NOT_ON_TEAM = "This login isn't on the hive team, or has been switched off. Ask a manager.";

export async function startApp({ root, api, version }) {
  const doc = root.ownerDocument;
  let me = null;
  let serial = 0; // unique ids for labels

  /* ---- Building blocks ---- */

  function h(tag, props = {}, ...children) {
    const el = tag === 'svg' || tag === 'path' ? doc.createElementNS('http://www.w3.org/2000/svg', tag) : doc.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (v === undefined || v === false) continue;
      if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v === true ? '' : v);
    }
    el.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
    return el;
  }
  const button = (label, onclick, kind = '', extra = {}) => h('button', { type: 'button', class: `btn ${kind}`, onclick, ...extra }, label);
  function field(label, props = {}) {
    const id = `f${++serial}`;
    const input = h('input', { id, ...props });
    return { input, el: h('div', { class: 'field' }, h('label', { for: id }, label), input) };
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
  // screen readers.
  function screen(title, content, { message, back, narrow } = {}) {
    const note = h('div', { class: 'note', role: 'status' });
    const say = (text, good) => { note.textContent = text || ''; note.className = `note${text ? ' on' : ''}${good ? ' good' : ''}`; if (text) note.scrollIntoView?.({ block: 'center' }); };
    const heading = h('h1', { tabindex: '-1' }, title);
    root.replaceChildren(
      h('header', {}, mark(), h('div', { class: 'brand' }, h('b', {}, 'MANAWA'), h('span', {}, 'Hives'))),
      h('main', { class: narrow ? 'narrow' : '' }, back && button('Back', back, 'back'), heading, note, content),
      h('footer', {}, `Manawa Hives · ${version}`));
    heading.focus();
    doc.scrollingElement && (doc.scrollingElement.scrollTop = 0);
    if (message) say(message.text, message.good);
    return say;
  }

  // Runs a server call for a button: stops double presses, and turns a
  // failure into a message instead of a stuck screen.
  async function working(btn, say, fn) {
    if (btn.disabled) return;
    btn.disabled = true; btn.classList.add('busy'); say('');
    try { await fn(); } catch (e) {
      if (e.kind === 'signed-out') return leave('Please sign in again.');
      if (e.kind === 'offline') say(OFFLINE);
      else if (e.kind === 'wrong-password') say('Email or password is wrong.');
      else if (e.kind === 'refused') say(e.message);
      else { console.error(e); say('Something went wrong. Please try again.'); }
    } finally { btn.disabled = false; btn.classList.remove('busy'); }
  }
  const form = (onsubmit, ...children) => h('form', { class: 'card', novalidate: true, onsubmit: (e) => { e.preventDefault(); onsubmit(); } }, children);
  const submit = (label) => h('button', { type: 'submit', class: 'btn gold' }, label);

  /* ---- Getting in ---- */

  async function leave(text) {
    me = null;
    await api.signOut();
    signInScreen(text && { text });
  }

  // Decides the first screen after signing in or opening the app.
  async function enter(message) {
    me = await api.getMe();
    if (!me || !me.active) { me = null; return notOnTeam(); }
    if (me.must_change_password) return passwordScreen(true);
    return home(message);
  }

  function signInScreen(message) {
    const email = field('Email', { type: 'email', autocomplete: 'username', inputmode: 'email', autocapitalize: 'none', spellcheck: 'false' });
    const pass = passwordField('Password', 'current-password');
    const go = submit('Sign in');
    const say = screen('Sign in', form(() => {
      if (!email.input.value.trim() || !pass.input.value) return say('Enter your email and password.');
      return working(go, say, async () => { await api.signIn(email.input.value.trim(), pass.input.value); await enter(); });
    }, email.el, pass.el, go, h('p', { class: 'hint' }, 'No login, or forgot your password? Ask a manager.')), { message, narrow: true });
  }

  function notOnTeam() {
    screen('No access', h('div', { class: 'card' }, h('p', {}, NOT_ON_TEAM), button('Sign out', () => leave(), 'gold')), { narrow: true });
  }

  function noInternet() {
    const again = button('Try again', () => working(again, say, () => enter()), 'gold');
    const say = screen('No internet', h('div', { class: 'card' }, h('p', {}, 'This version needs internet to open. You are still signed in.'), again), { narrow: true });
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
        await api.signIn(email, next);
        await enter({ text: 'Password changed.', good: true });
      });
    },
    forced && h('p', {}, 'Your temporary password only works until you choose your own.'),
    p1.el, p2.el, h('p', { class: 'hint' }, 'At least 10 characters. Three or four words is easy to remember.'), go,
    forced ? button('Sign out', () => leave(), 'plain') : button('Cancel', () => home(), 'plain')), { narrow: true });
  }

  /* ---- Home ---- */

  function home(message) {
    screen(`Kia ora, ${me.display_name}`, h('div', {},
      h('div', { class: 'card' }, h('p', { class: 'you' }, 'Signed in as ', h('b', {}, ROLES[me.role][0])),
        h('p', { class: 'hint' }, 'Apiaries and hives are coming in the next version.')),
      h('div', { class: 'stack' },
        me.role === 'manager' && button('Users', () => usersScreen(), 'gold'),
        button('Change password', () => passwordScreen(false)),
        button('Sign out', () => leave(), 'plain'))), { message, narrow: true });
  }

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

  // Called when the app comes back into view, so someone switched off or
  // demoted doesn't carry on with old screens.
  async function recheck() {
    if (!me) return;
    try {
      const now = await api.getMe();
      if (!now || !now.active) { me = null; notOnTeam(); } else if (now.role !== me.role) { me = now; home(); }
    } catch { /* No signal: the server still refuses anything not allowed. */ }
  }

  if (await api.hasSession()) {
    try { await enter(); } catch (e) { if (e.kind === 'signed-out') await leave('Please sign in again.'); else noInternet(); }
  } else signInScreen();
  return { recheck };
}
