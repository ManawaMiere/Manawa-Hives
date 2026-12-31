// Single hives. Most sites are recorded as a whole, and a hive gets a record
// of its own only when it needs watching. It is always one of the hives in
// the site's count, so nothing here changes that number.
import { byDay, isoDay, matches, same, sayDay, sayHives, sortSites } from './sites.js';

const HIVES = 'hive_hives';
const REASONS = ['Weak', 'Queen problem', 'Sick', 'Aggressive', 'Swarming'];
export const ENDINGS = { dead: 'Dead', merged: 'Merged', sold: 'Sold' };

// "Hive 14", or where it sits if it has no label.
export const hiveName = (h) => (h.label_number ? `Hive ${h.label_number}` : h.description);

// app: { store, me, home(message), site(id, message), records(site, hive, back) } where site()
// opens a site's page and records() makes the parts of a hive's page about its
// visits, treatments, feeds and tasks. afb warns about moving hives.
export function hiveScreens(ui, app) {
  const { h, button, field, form, submit, screen, working } = ui;
  const canChange = () => app.me().role !== 'viewer';
  const blank = (text) => text.trim() || null;
  const list = (table) => app.store().list(table);
  const row = (x, tag) => h('li', {}, h('button', { type: 'button', class: 'person', 'aria-label': hiveName(x), onclick: () => hive(x.id) },
    h('span', { class: 'name' }, hiveName(x)), tag && h('span', { class: 'why-watch' }, tag)));

  // The part of a site's page about single hives.
  async function section(site) {
    const here = (await list(HIVES)).filter((x) => x.apiary_id === site.id && !x.archived_at)
      .sort((a, b) => hiveName(a).localeCompare(hiveName(b), 'mi', { numeric: true }));
    const watched = here.filter((x) => x.watching && x.status === 'alive');
    const others = here.filter((x) => !watched.includes(x));
    if (!here.length && !canChange()) return null;
    return h('div', { class: 'card' },
      h('h2', {}, watched.length ? `${sayHives(watched.length)} to watch` : 'No hives to watch'),
      watched.length > 0 && h('ul', { class: 'people' }, watched.map((x) => row(x, x.watch_reason))),
      others.length > 0 && h('details', {}, h('summary', {}, `Other hives with records (${others.length})`),
        h('ul', { class: 'people' }, others.map((x) => row(x, ENDINGS[x.status] || 'Not being watched')))),
      canChange() && !site.archived_at && button('Watch a hive', () => edit(site, null)));
  }

  async function hive(id, message) {
    const x = await app.store().get(HIVES, id);
    const sites = new Map((await list('hive_apiaries')).map((s) => [s.id, s]));
    const site = sites.get(x.apiary_id);
    const moves = (await list('hive_moves')).filter((m) => m.hive_id === id && !m.archived_at).sort(byDay('moved_on'));
    const save = (change) => app.store().save(HIVES, { id, ...change });
    const alive = x.status === 'alive';
    const fact = (label, value) => value && [h('dt', {}, label), h('dd', {}, value)];
    const facts = [fact('Where it sits', x.label_number && x.description), fact('Queen', [x.queen_year, x.queen_colour].filter(Boolean).join(', ')), fact('Type', x.hive_type), fact('Notes', x.notes),
      fact('Moves', moves.map((m) => `${sayDay(m.moved_on)}: ${sites.get(m.from_apiary_id)?.site_name || '?'} to ${sites.get(m.to_apiary_id)?.site_name || '?'}`).join('\n'))].filter(Boolean).flat();

    // Said after anything that might make the site's count out of date.
    const count = async () => (await app.countAt(site.id));
    const actions = h('div', { class: 'stack' });
    const ask = (question, ...buttons) => {
      actions.replaceChildren(h('div', { class: 'card ask' }, h('p', {}, question), buttons, button('Cancel', show, 'plain')));
      buttons[0].focus();
    };
    const show = () => actions.replaceChildren(...[
      alive && button('Change hive', () => edit(site, x)),
      alive && (x.watching
        ? button('Stop watching', async () => { await save({ watching: false }); hive(id, { text: 'Saved.', good: true }); })
        : button('Watch again', async () => { await save({ watching: true }); hive(id, { text: 'Saved.', good: true }); })),
      alive && button('Move to another site', () => move(x, site)),
      alive && button('No longer here', () => ask(`What happened to ${hiveName(x)}?`, ...Object.entries(ENDINGS).map(([status, label]) => button(label, async () => {
        await save({ status, watching: false });
        const n = await count();
        hive(id, { text: `Marked as ${label.toLowerCase()}.${n === null ? '' : ` ${site.site_name} is still counted as ${sayHives(n)}. Add a new count if that has changed.`}`, good: true });
      })))),
      !alive && x.label_number && button(`Free label ${x.label_number}`, async () => {
        await save({ label_number: null, description: [x.description, `Was ${hiveName(x)}`].filter(Boolean).join('. ').slice(0, 500) });
        hive(id, { text: `Label ${x.label_number} can go on another hive.`, good: true });
      }),
      !alive && button('Put back as alive', async () => { await save({ status: 'alive' }); hive(id, { text: 'Saved.', good: true }); }),
      app.me().role === 'manager' && button('Remove hive', () => ask(`Only for a hive added by mistake. ${hiveName(x)} will be hidden from everyone.`, button('Yes, remove it', async () => {
        await save({ archived_at: new Date().toISOString() });
        app.site(site.id, { text: `${hiveName(x)} is removed.`, good: true });
      }, 'danger')), 'danger'),
    ].filter(Boolean));

    const records = await app.records(site, x, (said) => hive(id, said));
    screen(hiveName(x), h('div', {}, h('p', { class: 'under' }, site.site_name),
      h('div', { class: 'card' }, h('p', { class: 'big' }, alive ? (x.watching ? x.watch_reason : 'Not being watched') : ENDINGS[x.status]),
        h('p', { class: 'hint' }, x.watching ? 'Being watched' : x.watch_reason && `Was watched for: ${x.watch_reason}`)),
      records, facts.length > 0 && h('dl', { class: 'card' }, facts), canChange() && actions), { message, back: () => app.site(site.id), narrow: true });
    show();
  }

  // "done" says where to go afterwards, if not to the site or hive page.
  // "scanned" fills in the label of a new hive.
  async function edit(site, x, done, scanned) {
    const box = (label, key, props) => { const f = field(label, { autocomplete: 'off', ...props }); f.input.value = x?.[key] ?? ''; return f; };
    const label = box('Label', 'label_number', { maxlength: '50' });
    if (scanned) label.input.value = scanned;
    const where = box('Where it sits', 'description', { maxlength: '500', placeholder: 'Second from the gate' });
    const why = box('Why watch it?', 'watch_reason', { maxlength: '500' });
    const year = box('Queen year', 'queen_year', { inputmode: 'numeric', maxlength: '4' });
    const colour = box('Queen colour', 'queen_colour', { maxlength: '50' });
    const type = box('Hive type', 'hive_type', { maxlength: '100' });
    const notes = field('Notes', { maxlength: '5000', rows: '3' }, 'textarea');
    notes.input.value = x?.notes || '';
    const quick = h('div', { class: 'chips' }, REASONS.map((r) => button(r, () => { why.input.value = r; why.input.dispatchEvent(new why.input.ownerDocument.defaultView.Event('input', { bubbles: true })); }, 'chip')));
    const go = submit('Save hive');
    const watched = !x || x.watching;
    const say = screen(x ? 'Change hive' : 'Watch a hive', form(() => working(go, say, async () => {
      const named = blank(label.input.value);
      if (!named && !blank(where.input.value)) { say('Enter its label, or say where it sits.'); return; }
      if (watched && !blank(why.input.value)) { say('Say why it needs watching.'); return; }
      const y = year.input.value.trim();
      if (y && !/^20\d\d$/.test(y)) { say('Enter the queen year as four digits, like 2026.'); return; }
      const twin = named && (await list(HIVES)).find((o) => o.id !== x?.id && !o.archived_at && same(o.label_number, named));
      if (twin) { say(`Label ${named} is already on a hive at ${(await app.store().get('hive_apiaries', twin.apiary_id)).site_name}.`); return; }
      const saved = await app.store().save(HIVES, { ...(x ? { id: x.id } : { apiary_id: site.id, watching: true, status: 'alive' }),
        label_number: named, description: blank(where.input.value), watch_reason: blank(why.input.value), queen_year: y ? Number(y) : null,
        queen_colour: blank(colour.input.value), hive_type: blank(type.input.value), notes: blank(notes.input.value) });
      const watching = { text: `Watching ${hiveName(saved)}.`, good: true };
      if (done) await done(watching); else if (x) await hive(saved.id, { text: 'Saved.', good: true }); else await app.site(site.id, watching);
    }), h('p', { class: 'hint' }, `${site.site_name}. No label? Just say where it sits.`), label.el, where.el, why.el, quick, notes.el, year.el, colour.el, type.el, go),
    { back: () => (done ? done() : x ? hive(x.id) : app.site(site.id)), narrow: true, typing: true });
  }

  // A list of sites to tap, with a search box. Sites not in use show only
  // when searched for.
  function pickSite(sites, picked) {
    const search = field('Search', { type: 'search', autocomplete: 'off', placeholder: 'Name, number or source' });
    const choices = h('ul', { class: 'people' });
    const fill = () => {
      const words = search.input.value.trim();
      choices.replaceChildren(...sortSites(sites.filter((s) => (words ? matches(s, words) : s.active))).map((s) => h('li', {}, h('button', { type: 'button', class: 'person site', 'aria-label': s.site_name, onclick: () => picked(s) },
        h('span', {}, h('span', { class: 'name' }, s.site_name), h('small', {}, `${s.apiary_number} · ${s.source}`))))));
      if (!choices.children.length) choices.append(h('li', { class: 'hint' }, 'No sites match.'));
    };
    search.input.addEventListener('input', fill);
    fill();
    return h('div', { class: 'card' }, search.el, choices);
  }

  // After a label is scanned or typed: its hive, or the start of a new one.
  async function openLabel(label) {
    const x = (await list(HIVES)).find((o) => !o.archived_at && same(o.label_number, label));
    if (x) { await hive(x.id); return; }
    if (!canChange()) { app.home({ text: `No hive has label ${label}.` }); return; }
    const sites = (await list('hive_apiaries')).filter((s) => !s.archived_at);
    screen(`Label ${label}`, h('div', {}, h('p', { class: 'hint' }, 'No hive has this label yet. To start watching the hive it is on, choose its site.'),
      pickSite(sites, (s) => edit(s, null, (saved) => (saved ? app.site(s.id, saved) : openLabel(label)), label))), { back: () => app.home(), narrow: true });
  }

  async function move(x, from) {
    const sites = (await list('hive_apiaries')).filter((s) => s.id !== from.id && !s.archived_at);
    const day = field('Date moved', { type: 'date', max: isoDay() });
    day.input.value = isoDay();
    const leaving = await app.afb.warning(from);
    const place = h('div', {}, leaving, pickSite(sites, (s) => confirm(s)));
    const confirm = async (to) => {
      const arriving = await app.afb.warning(to);
      const go = button('Move here', () => working(go, say, async () => {
        if (!day.input.value || day.input.value > isoDay()) { say("Enter the date moved. It can't be in the future."); return; }
        await app.store().saveAll([[HIVES, { id: x.id, apiary_id: to.id }], ['hive_moves', { hive_id: x.id, from_apiary_id: from.id, to_apiary_id: to.id, moved_on: day.input.value }]]);
        await hive(x.id, { text: `Moved from ${from.site_name}. The counts at both sites haven't changed, so add new ones if needed.`, good: true });
      }), 'gold');
      place.replaceChildren(...[leaving, arriving].filter(Boolean), h('div', { class: 'card' }, h('p', {}, `${hiveName(x)} moves from `, h('b', {}, from.site_name), ' to ', h('b', {}, to.site_name), '.'), day.el, go, button('Choose another site', () => move(x, from), 'plain')));
      go.focus();
    };
    const say = screen('Move to which site?', place, { back: () => hive(x.id), narrow: true });
  }

  return { section, openLabel, watch: (site, done) => edit(site, null, done) };
}
