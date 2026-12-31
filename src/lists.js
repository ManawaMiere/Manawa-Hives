// The names crew choose from: problems, feeds, treatments and honey. Crew see them
// as tap buttons; managers change them on the Lists screen.
import { same } from './sites.js';

const LISTS = 'hive_lists';
export const KINDS = {
  problem: { title: 'Problems', add: 'Add problem' },
  feed: { title: 'Feeds', add: 'Add feed' },
  treatment: { title: 'Treatments', add: 'Add treatment', hint: 'Type each name as it is on the packet.' },
  honey_type: { title: 'Honey types', add: 'Add honey type', hint: 'Spell each name as in Harvest Decs. It takes a different spelling as a new honey type.' },
  blend: { title: 'Blends', add: 'Add blend', hint: 'Spell each name as in Harvest Decs.' },
};

// What every team starts with. The ids are fixed and never reused, so a
// starting name isn't saved until someone changes it, and two managers
// changing the same one change one record.
const starter = (n, kind, place, name) => ({ id: `5f0a1c00-0000-4000-8000-${String(n).padStart(12, '0')}`, kind, name, place, active: true });
const HONEY = ['Rewarewa', 'Rewarewa Blend', 'Manuka', 'Manuka Blend', 'FD Manuka 3/4 Tawari', 'Tawari', 'Tawari Blend', 'Clover', 'Clover Blend', 'Kanuka', 'Kanuka Blend', 'Hinai Blend', 'Bush Blend', 'Blend'];
const NOT_BLENDS = ['FD Manuka 3/4 Tawari', 'Bush Blend'];
export const STARTERS = [
  starter(1, 'feed', 10, 'Sugar syrup'),
  ...['Weak', 'Queen problem', 'Swarming', 'Mites', 'Sick brood', 'AFB suspected', 'Dead hive', 'Robbing', 'Wasps', 'Low stores']
    .map((name, i) => starter(101 + i, 'problem', (i + 1) * 10, name)),
  ...HONEY.map((name, i) => starter(201 + i, 'honey_type', (i + 1) * 10, name)),
  ...HONEY.filter((n) => !NOT_BLENDS.includes(n)).map((name, i) => starter(301 + i, 'blend', (i + 1) * 10, name)),
];

// One kind's names in order, given the saved rows.
export function entries(saved, kind) {
  const changed = new Set(saved.map((r) => r.id));
  return [...STARTERS.filter((s) => !changed.has(s.id)), ...saved].filter((r) => r.kind === kind && !r.archived_at)
    .sort((a, b) => a.place - b.place || String(a.created_at || '').localeCompare(String(b.created_at || '')) || a.id.localeCompare(b.id));
}

export function listScreens(ui, app) {
  const { h, button, field, form, submit, screen, working } = ui;
  const all = async (kind) => entries(await app.store().list(LISTS), kind);
  // Everything about the row, as a starting name has no saved record yet.
  const save = (r, change) => [LISTS, { id: r.id, kind: r.kind, name: r.name, place: r.place, active: r.active, ...change }];

  async function lists(message) {
    const parts = await Promise.all(Object.entries(KINDS).map(async ([kind, { title, add, hint }]) => {
      const rows = await all(kind);
      const used = rows.filter((r) => r.active);
      const off = rows.filter((r) => !r.active);
      const name = (r) => h('button', { type: 'button', class: `person${r.active ? '' : ' off'}`, 'aria-label': `Change ${r.name}`, onclick: () => edit(kind, r) }, h('span', { class: 'name' }, r.name));
      return h('div', { class: 'card', 'data-kind': kind }, h('h2', {}, title), hint && h('p', { class: 'hint' }, hint),
        used.length > 0 && h('ul', { class: 'people ordered' }, used.map((r, i) => h('li', {}, name(r), i > 0 && button('↑', () => up(used, i), 'up', { 'aria-label': `Move up ${r.name}` })))),
        off.length > 0 && h('details', {}, h('summary', {}, `Not in use (${off.length})`), h('ul', { class: 'people' }, off.map((r) => h('li', {}, name(r))))),
        button(add, () => edit(kind, null)));
    }));
    screen('Lists', h('div', {}, h('p', { class: 'hint' }, 'These are the names crew choose from. Changing one here leaves past records as they were.'), parts), { message, back: () => app.home(), narrow: true });
  }

  async function up(rows, i) {
    const next = [...rows];
    next.splice(i - 1, 2, rows[i], rows[i - 1]);
    const moved = next.map((r, n) => [r, (n + 1) * 10]).filter(([r, place]) => r.place !== place);
    await app.store().saveAll(moved.map(([r, place]) => save(r, { place })));
    await lists();
  }

  async function edit(kind, r) {
    const rows = await all(kind);
    const name = field('Name', { autocomplete: 'off', maxlength: '100' });
    name.input.value = r?.name || '';
    const go = submit('Save');
    const use = r && button(r.active ? 'Take out of use' : 'Use again', () => working(use, say, async () => {
      await app.store().saveAll([save(r, { active: !r.active })]);
      await lists({ text: r.active ? `${r.name} is out of use.` : `${r.name} is in use.`, good: true });
    }));
    const say = screen(r ? `Change ${r.name}` : KINDS[kind].add, h('div', {}, form(() => working(go, say, async () => {
      const typed = name.input.value.trim();
      if (!typed) { say('Enter a name.'); return; }
      const twin = rows.find((o) => o.id !== r?.id && same(o.name, typed));
      if (twin) { say(`${twin.name} is already in the list${twin.active ? '' : ', but not in use'}.`); return; }
      if (r) await app.store().saveAll([save(r, { name: typed })]); else await addName(kind, typed);
      await lists({ text: 'Saved.', good: true });
    }), KINDS[kind].hint && h('p', { class: 'hint' }, KINDS[kind].hint), name.el, go), use), { back: () => lists(), narrow: true, typing: true });
  }

  // The names to offer crew.
  const names = async (kind) => (await all(kind)).filter((r) => r.active).map((r) => r.name);
  const has = async (kind, name) => (await all(kind)).some((r) => same(r.name, name));
  async function addName(kind, name) {
    const last = Math.max(0, ...(await all(kind)).map((o) => o.place));
    await app.store().save(LISTS, { kind, name, place: Math.min(last + 10, 32000), active: true });
  }
  return { lists, names, has, addName };
}
