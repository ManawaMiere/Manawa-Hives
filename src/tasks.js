// Tasks: what needs doing, by when, and by whom if that matters. Anyone but a
// viewer can mark any task done.
import { blank, makeParts } from './parts.js';
import { byDay, daysBetween, isoDay, sayDay, sortSites } from './sites.js';

const TASKS = 'hive_tasks';
const AHEAD = 14; // days shown on Home
const FEW = 5;
const RECENT = 30; // done tasks listed

function sayDue(day) {
  const n = daysBetween(isoDay(), day);
  const days = Math.abs(n) === 1 ? '1 day' : `${Math.abs(n)} days`;
  return n < 0 ? `Overdue by ${days}` : n === 0 ? 'Due today' : n <= AHEAD ? `Due in ${days}` : `Due ${sayDay(day)}`;
}

// app: { store, me, home(message), hiveName(hive) }
export function taskScreens(ui, app) {
  const { h, button, field, form, submit, screen, working } = ui;
  const parts = makeParts(ui, app);
  let everyone = false; // kept while moving between screens
  const all = async () => (await app.store().list(TASKS)).filter((t) => !t.archived_at);
  const todo = (list) => list.filter((t) => !t.done_on).sort((a, b) => a.due_on.localeCompare(b.due_on) || a.what.localeCompare(b.what, 'mi'));
  const team = async () => new Map(((await app.store().meta('members')) || []).map((m) => [m.user_id, m]));
  // Nobody else will do a task left with someone who has been switched off.
  const isOff = (t, people) => people.get(t.for_user)?.active === false;
  const forMe = (t, people) => !t.for_user || t.for_user === app.me().user_id || isOff(t, people);

  async function where(t) {
    const get = (table, id) => (id ? app.store().get(table, id) : null);
    const [site, hive] = await Promise.all([get('hive_apiaries', t.apiary_id), get('hive_hives', t.hive_id)]);
    return { site: site || null, hive: hive || null, words: [hive && app.hiveName(hive), site?.site_name].filter(Boolean).join(' · ') };
  }
  const person = (t, people) => t.for_user && `For ${people.get(t.for_user)?.display_name || 'someone else'}${isOff(t, people) ? ', switched off' : ''}`;

  async function rows(list, back) {
    const people = await team();
    return Promise.all(list.map(async (t) => {
      const { words } = await where(t);
      const late = !t.done_on && t.due_on < isoDay();
      return parts.line(t.what, [h('span', { class: late ? 'late' : '' }, t.done_on ? `Done ${sayDay(t.done_on)}` : sayDue(t.due_on)), [words, person(t, people)].filter(Boolean).map((x) => ` · ${x}`).join('')],
        `Task ${t.what}`, () => open(t, back), !t.done_on && parts.canAdd() && button('Done', () => done(t, back), 'out', { 'aria-label': `Done ${t.what}` }));
    }));
  }
  async function done(t, back) {
    await app.store().save(TASKS, { id: t.id, done_on: isoDay(), done_by: app.me().user_id });
    await back({ text: `${t.what} is done.`, good: true });
  }

  // For Home: overdue, and the next two weeks, for this person or for anyone.
  async function due(back) {
    const people = await team();
    const list = todo(await all()).filter((t) => forMe(t, people) && daysBetween(isoDay(), t.due_on) <= AHEAD);
    if (!list.length) return null;
    return h('div', { class: 'card tasks-due' }, h('h2', {}, 'To do'), h('ul', { class: 'people ordered' }, await rows(list.slice(0, FEW), back)), list.length > FEW && button(`See all ${list.length}`, () => main()));
  }

  // The tasks part of a site's page, or of one hive's.
  async function section(site, hive, back) {
    const list = todo(await all()).filter((t) => (hive ? t.hive_id === hive.id : t.apiary_id === site.id));
    const add = parts.canRecord(site, hive) && button('Add task', () => edit(null, back, site, hive));
    if (!list.length && !add) return null;
    return h('div', { class: 'card' }, h('h2', {}, list.length ? 'Tasks' : 'No tasks'), list.length > 0 && h('ul', { class: 'people ordered' }, await rows(list, back)), add);
  }

  async function main(message) {
    const people = await team();
    const list = await all();
    const open = todo(list).filter((t) => everyone || forMe(t, people));
    const past = list.filter((t) => t.done_on).sort(byDay('done_on'));
    screen('Tasks', h('div', {}, parts.canAdd() && button('Add task', () => edit(null, main), 'gold'),
      h('div', { class: 'card todo' }, h('h2', {}, open.length ? (everyone ? "Everyone's" : 'Yours, and for anyone') : 'Nothing to do'), open.length > 0 && h('ul', { class: 'people ordered' }, await rows(open, main)),
        button(everyone ? 'Show only mine' : "Show everyone's", () => { everyone = !everyone; main(); }, 'plain')),
      past.length > 0 && h('div', { class: 'card' }, h('details', {}, h('summary', {}, `Done (${past.length})`), h('ul', { class: 'people ordered' }, await rows(past.slice(0, RECENT), main))))),
    { message, back: () => app.home(), narrow: true });
  }

  async function edit(t, back, site, hive) {
    const people = await team();
    const what = parts.box('What needs doing', t?.what, { maxlength: '500' });
    const due_ = parts.box('Due', t?.due_on, { type: 'date' });
    const pick = (label, options, value) => { const f = field(label, {}, 'select'); f.input.append(...options.map(([v, words]) => h('option', { value: v }, words))); f.input.value = value || ''; return f; };
    const who = pick('For', [['', 'Anyone'], ...[...people.values()].filter((m) => (m.active !== false && m.role !== 'viewer') || m.user_id === t?.for_user).map((m) => [m.user_id, m.active === false ? `${m.display_name} (switched off)` : m.display_name])], t?.for_user);
    const now = t ? await where(t) : { site, hive };
    // A task about one hive stays with it. Otherwise the site can be chosen.
    const fixed = site || now.hive;
    const sites = !fixed && sortSites((await app.store().list('hive_apiaries')).filter((s) => (s.active && !s.archived_at) || s.id === t?.apiary_id));
    const place = sites && pick('Site', [['', 'No site'], ...sites.map((s) => [s.id, s.site_name])], t?.apiary_id);
    const notes = field('Notes', { maxlength: '5000', rows: '3' }, 'textarea');
    notes.input.value = t?.notes || '';
    const go = submit('Save task');
    const say = screen(t ? 'Change task' : 'Add task', form(() => working(go, say, async () => {
      if (!what.input.value.trim()) { say('Say what needs doing.'); return; }
      if (!due_.input.value) { say('Enter a due date.'); return; }
      const saved = await app.store().save(TASKS, { ...(t ? { id: t.id } : { apiary_id: site?.id || null, hive_id: hive?.id || null, done_on: null, done_by: null }), ...(place && { apiary_id: place.input.value || null }),
        what: what.input.value.trim(), due_on: due_.input.value, for_user: who.input.value || null, notes: blank(notes.input.value) });
      // Otherwise a task given to someone else would seem to vanish.
      if (place && !forMe(saved, people)) everyone = true;
      const said = { text: 'Saved.', good: true };
      if (t) await open(saved, back, said); else await back(said);
    }), fixed && h('p', { class: 'hint' }, [now.hive && app.hiveName(now.hive), now.site?.site_name].filter(Boolean).join(', ')), what.el, due_.el, who.el, place && place.el, notes.el, go),
    { back: () => (t ? open(t, back) : back()), narrow: true, typing: true });
  }

  async function open(old, back, message) {
    const t = await app.store().get(TASKS, old.id);
    const people = await team();
    const { words } = await where(t);
    let say;
    const actions = parts.actions(t, TASKS, 'task', [
      parts.canAdd() && !t.done_on && button('Mark as done', () => done(t, back), 'gold'),
      parts.canAdd() && t.done_on && button('Not done after all', async () => { await app.store().save(TASKS, { id: t.id, done_on: null, done_by: null }); await open(t, back, { text: 'Back on the list.', good: true }); }),
      parts.mine(t) && button('Change task', () => edit(t, back)),
    ], { say: () => say, back });
    const name = (id) => (id === app.me().user_id ? app.me().display_name : people.get(id)?.display_name);
    say = screen(t.what, h('div', {}, words && h('p', { class: 'under' }, words), h('div', { class: 'card' }, h('p', { class: `big${!t.done_on && t.due_on < isoDay() ? ' late' : ''}` }, t.done_on ? 'Done' : sayDue(t.due_on))),
      parts.facts([['Due', sayDay(t.due_on)], ['For', t.for_user ? `${name(t.for_user) || 'Someone else'}${isOff(t, people) ? ', switched off' : ''}` : 'Anyone'], ['Done', t.done_on && [sayDay(t.done_on), name(t.done_by)].filter(Boolean).join(', by ')], ['Notes', t.notes], ['Added by', await parts.by(t)]]), actions),
    { message, back: () => back(), narrow: true });
  }

  return { due, section, main };
}
