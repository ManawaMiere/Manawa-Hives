// The apiary screens: the list, one site, counting hives, and changing sites.
// Managers can also bring in a list of sites from Excel.
// Everything is read from and saved to this device; sync does the sending.
import { readSheet } from './excel.js';
import { afbScreens } from './afb.js';
import { decsScreens } from './decsfile.js';
import { feedScreens } from './feeds.js';
import { hiveName, hiveScreens } from './hives.js';
import { hiveHubScreens } from './hivehub.js';
import { planImport } from './import.js';
import { harvestScreens } from './harvests.js';
import { photoScreens } from './photos.js';
import { byNewest, currentCounts, distanceKm, isoDay, matches, placed, readGps, same, sayDay, sayDistance, sayHives, sortSites } from './sites.js';
import { taskScreens } from './tasks.js';
import { treatmentScreens } from './treatments.js';
import { visitScreens } from './visits.js';

const SITES = 'hive_apiaries';
const COUNTS = 'hive_counts';
const HIVEHUB = 'https://hivehub.afb.org.nz/s/';

// ui: the shared building blocks from app.js. app: { store, me, home, locate, lists, device, getPhoto, window }.
export function apiaryScreens(ui, app) {
  const { h, button, field, form, submit, screen, working } = ui;
  // Kept while moving between the list and a site.
  const view = { search: '', all: false, from: null };

  const canCount = () => app.me().role !== 'viewer';
  const isManager = () => app.me().role === 'manager';
  const link = (label, href, extra = {}) => h('a', { class: 'btn', href, target: '_blank', rel: 'noopener noreferrer', ...extra }, label);
  const blank = (text) => text.trim() || null;

  // The site's current number, or null if it was never counted.
  const countAt = async (id) => currentCounts(await app.store().list(COUNTS)).get(id)?.hive_count ?? null;
  const treatments = treatmentScreens(ui, { ...app, hiveName });
  const feeds = feedScreens(ui, { ...app, hiveName });
  const photos = photoScreens(ui, { ...app, hiveName });
  const hiveHub = () => link('Open HiveHub', HIVEHUB);
  const afb = afbScreens(ui, { ...app, hiveName, hiveHub, report: (f, back) => hub.report(f, back) });
  const hub = hiveHubScreens(ui, { ...app, hiveHub, afbList: (keep, back) => afb.list(keep, back) });
  const tasks = taskScreens(ui, { ...app, hiveName });
  const visits = visitScreens(ui, { ...app, hiveName, treatments, feeds, photos, afb, hiveHub, watch: (s, done) => hives.watch(s, done) });
  const decs = decsScreens(ui, { ...app, hiveName, openHarvest: (x, back) => harvests.open(x, back) });
  const harvests = harvestScreens(ui, { ...app, hiveName, afb, decsFile: (back) => decs.main(back) });
  // The parts of a site's or hive's page about what was done there.
  const records = (s, x, back) => Promise.all([x && afb.banner(s, x, back), ...[visits, treatments, feeds, harvests, tasks].map((r) => r.section(s, x, back)), !x && afb.section(s, back)]);
  const hives = hiveScreens(ui, { ...app, countAt, records, afb, site: (id, message) => site(id, message) });

  /* ---- The list ---- */

  async function list(message) {
    const rows = h('ul', { class: 'people' });
    const search = field('Search', { type: 'search', autocomplete: 'off', placeholder: 'Name, number or source' });
    search.input.value = view.search;
    search.input.addEventListener('input', () => { view.search = search.input.value; fill(); });

    const near = button(view.from ? 'Sort by name' : 'Nearest first', () => working(near, say, async () => {
      if (view.from) view.from = null;
      else {
        try { view.from = await app.locate(); } catch { say("Could not get your location. Check that location is turned on for this app."); return; }
      }
      near.textContent = view.from ? 'Sort by name' : 'Nearest first';
      await fill();
    }));
    const all = button('', () => { view.all = !view.all; fill(); });

    async function fill() {
      const [sites, counts] = await Promise.all([app.store().list(SITES), app.store().list(COUNTS)]);
      const now = currentCounts(counts);
      const known = sites.filter((s) => isManager() || !s.archived_at);
      const wide = view.all || view.search.trim();
      const shown = sortSites(known.filter((s) => (wide || (s.active && !s.archived_at)) && matches(s, view.search)), view.from);
      all.textContent = view.all ? 'Show sites in use' : 'Show all sites';
      rows.replaceChildren(...shown.map((s) => {
        const count = now.get(s.id);
        const off = s.archived_at ? 'Archived' : !s.active && 'Not in use';
        return h('li', {}, h('button', { type: 'button', class: `person site${off ? ' off' : ''}`, 'aria-label': s.site_name, onclick: () => site(s.id) },
          h('span', {}, h('span', { class: 'name' }, s.site_name), h('small', {}, `${s.apiary_number} · ${s.source}`)),
          h('span', { class: 'facts' }, off ? h('span', { class: 'tag' }, off) : h('b', {}, count ? sayHives(count.hive_count) : 'Not counted yet'),
            h('small', {}, [view.from && placed(s) && sayDistance(distanceKm(view.from, s)), count && sayDay(count.counted_on)].filter(Boolean).join(' · ')))));
      }));
      if (!shown.length) {
        rows.append(h('li', { class: 'hint' }, known.length
          ? (view.search.trim() ? 'No sites match.' : 'No sites in use. Press Show all sites.')
          : `No sites yet.${isManager() ? ' Add your first one.' : ' A manager adds them.'}`));
      }
    }
    const say = screen('Apiaries', h('div', {}, isManager() && button('Add site', () => edit(null), 'gold'),
      h('div', { class: 'tools' }, search.el, near), rows, h('div', { class: 'stack' }, all, isManager() && button('Bring in sites from Excel', () => bringIn()))), { message, back: () => app.home(), name: 'apiaries', refresh: fill });
    await fill();
  }

  /* ---- One site ---- */

  async function site(id, message) {
    const s = await app.store().get(SITES, id);
    const counts = (await app.store().list(COUNTS)).filter((c) => c.apiary_id === id && !c.archived_at).sort(byNewest);
    const team = new Map(((await app.store().meta('members')) || []).map((m) => [m.user_id, m.display_name]));
    const by = (c) => (c.created_by ? team.get(c.created_by) : app.me().display_name);
    const [latest] = counts;
    const fact = (label, value) => value && [h('dt', {}, label), h('dd', {}, value)];
    const tel = s.landowner_phone && h('a', { href: `tel:${s.landowner_phone.replace(/[^\d+]/g, '')}` }, s.landowner_phone);

    // A count can be corrected by whoever made it, or a manager.
    const countRow = (c) => {
      const what = `${sayHives(c.hive_count)}, ${sayDay(c.counted_on)}`;
      const mine = isManager() || (canCount() && (!c.created_by || c.created_by === app.me().user_id));
      return h('li', {}, h('span', {}, h('b', {}, sayHives(c.hive_count)), h('small', {}, [sayDay(c.counted_on), by(c), c.note].filter(Boolean).join(' · '))),
        mine && button('Correct', () => count(s, c), 'small', { 'aria-label': `Correct ${what}` }));
    };
    const older = counts.slice(1, 6);
    const watching = await hives.section(s);
    const again = (said) => site(id, said);
    const alarm = await afb.banner(s, null, again);
    const done = await records(s, null, again);

    const actions = h('div', { class: 'stack' });
    const showActions = () => actions.replaceChildren(...[
      button('Change site', () => edit(s)),
      s.archived_at
        ? button('Restore site', async () => { await app.store().save(SITES, { id, archived_at: null }); site(id, { text: 'Site restored.', good: true }); })
        : button('Archive site', () => {
          const yes = button('Yes, archive it', async () => {
            await app.store().save(SITES, { id, archived_at: new Date().toISOString() });
            list({ text: `${s.site_name} is archived.`, good: true });
          }, 'danger');
          actions.replaceChildren(h('div', { class: 'card ask' }, h('p', {}, `${s.site_name} will be hidden from everyone but managers. Its records are kept, and you can restore it.`),
            yes, button('Cancel', showActions, 'plain')));
          yes.focus();
        }, 'danger')]);

    screen(s.site_name, h('div', {},
      h('p', { class: 'under' }, `${s.apiary_number} · ${s.source}`, s.archived_at ? h('span', { class: 'tag' }, 'Archived') : !s.active && h('span', { class: 'tag' }, 'Not in use')),
      alarm, h('div', { class: 'card' }, h('p', { class: 'big' }, latest ? sayHives(latest.hive_count) : 'Not counted yet'),
        latest && h('ul', { class: 'counts' }, countRow(latest)),
        canCount() && !s.archived_at && button('Add count', () => count(s, null))),
      done, watching,
      h('div', { class: 'pair' },
        placed(s) && link('Directions', `https://www.google.com/maps/dir/?api=1&destination=${s.lat},${s.lng}`), hiveHub()),
      isManager() && button('HiveHub sheet', () => hub.siteSheet(s, () => site(id))),
      h('dl', { class: 'card' }, [fact('Access', s.access_notes), fact('Landowner', s.landowner_name), fact('Phone', tel), fact('Address', s.address),
        fact('GPS', placed(s) ? `${s.lat}, ${s.lng}` : 'Not set'), fact('HiveHub', s.hivehub_ref)].filter(Boolean).flat()),
      older.length > 0 && h('div', { class: 'card' }, h('h2', {}, 'Earlier counts'), h('ul', { class: 'counts' }, older.map(countRow))),
      isManager() && actions), { message, back: () => list(), narrow: true });
    if (isManager()) showActions();
  }

  function count(s, existing) {
    const number = field('Number of hives', { type: 'text', inputmode: 'numeric', autocomplete: 'off', maxlength: '5' });
    const day = field('Date counted', { type: 'date', max: isoDay() });
    const note = field('Note', { autocomplete: 'off', maxlength: '2000' });
    number.input.value = existing ? existing.hive_count : '';
    day.input.value = existing ? existing.counted_on : isoDay();
    note.input.value = existing?.note || '';
    const go = submit('Save count');
    // Hidden, not deleted: the server keeps it, like every archived record.
    const removing = h('div', { class: 'stack' });
    const showRemove = () => removing.replaceChildren(button('Remove count', () => {
      const yes = button('Yes, remove it', () => working(yes, say, async () => {
        await app.store().save(COUNTS, { id: existing.id, archived_at: new Date().toISOString() });
        await site(s.id, { text: 'Count removed.', good: true });
      }), 'danger');
      removing.replaceChildren(h('div', { class: 'card ask' }, h('p', {}, `Only for a count entered by mistake: ${sayHives(existing.hive_count)}, ${sayDay(existing.counted_on)}.`), yes, button('Cancel', showRemove, 'plain')));
      yes.focus();
    }, 'danger'));
    if (existing && isManager()) showRemove();

    const say = screen(existing ? 'Correct count' : 'Add count', h('div', {}, form(() => {
      const typed = number.input.value.trim();
      if (!/^\d+$/.test(typed) || Number(typed) > 2000) return say('Enter a whole number from 0 to 2000.');
      if (!day.input.value) return say('Enter the date counted.');
      if (day.input.value > isoDay()) return say("The date can't be in the future.");
      return working(go, say, async () => {
        await app.store().save(COUNTS, { ...(existing && { id: existing.id }), apiary_id: s.id, hive_count: Number(typed), counted_on: day.input.value, note: blank(note.input.value) });
        await site(s.id, { text: 'Saved.', good: true });
      });
    }, h('p', { class: 'hint' }, s.site_name), number.el, day.el, note.el, go), removing), { back: () => site(s.id), narrow: true, typing: true });
  }

  /* ---- Managers: adding and changing sites ---- */

  async function edit(s) {
    const others = (await app.store().list(SITES)).filter((o) => o.id !== s?.id && !o.archived_at);
    const box = (label, key, props) => { const f = field(label, { autocomplete: 'off', ...props }); f.input.value = s?.[key] ?? ''; return f; };
    const source = box('Source', 'source', { maxlength: '200', list: 'sources' });
    const number = box('Apiary number', 'apiary_number', { maxlength: '50' });
    const name = box('Site name', 'site_name', { maxlength: '200' });
    const gps = field('GPS', { autocomplete: 'off', placeholder: '-38.5012, 177.1034' });
    if (s && placed(s)) gps.input.value = `${s.lat}, ${s.lng}`;
    const gpsNote = h('p', { class: 'hint', role: 'status' });
    const notes = field('Access notes', { maxlength: '5000', rows: '3' }, 'textarea');
    notes.input.value = s?.access_notes || '';
    const owner = box('Landowner', 'landowner_name', { maxlength: '200' });
    const phone = box('Landowner phone', 'landowner_phone', { type: 'tel', maxlength: '50' });
    const address = box('Address', 'address', { maxlength: '500' });
    const ref = box('HiveHub reference', 'hivehub_ref', { maxlength: '100' });
    const inUse = field('In use', { type: 'checkbox', checked: s ? s.active : true });
    const here = button('Use my location', () => working(here, say, async () => {
      gpsNote.textContent = '';
      try {
        const at = await app.locate();
        gps.input.value = `${at.lat.toFixed(5)}, ${at.lng.toFixed(5)}`; // five places is about a metre
        gpsNote.textContent = `Accurate to within ${Math.round(at.accuracy)} m. Stand at the hives when you press it.`;
      } catch { say("Could not get your location. Check that location is turned on for this app."); }
    }));
    const go = submit('Save site');
    const say = screen(s ? 'Change site' : 'Add site', form(() => {
      const row = { source: source.input.value.trim(), apiary_number: number.input.value.trim(), site_name: name.input.value.trim() };
      if (Object.values(row).some((v) => !v)) return say('Enter the source, apiary number and site name.');
      if (others.some((o) => Object.keys(row).every((k) => same(o[k], row[k])))) return say('This site is already in the list.');
      const at = readGps(gps.input.value);
      if (at.error) return say(at.error);
      return working(go, say, async () => {
        const saved = await app.store().save(SITES, { ...(s && { id: s.id }), ...row, ...at, access_notes: blank(notes.input.value), landowner_name: blank(owner.input.value),
          landowner_phone: blank(phone.input.value), address: blank(address.input.value), hivehub_ref: blank(ref.input.value), active: inUse.input.checked });
        await site(saved.id, { text: 'Saved.', good: true });
      });
    }, h('p', { class: 'hint' }, 'Use the same source, number and name as Harvest Decs, so harvests match up.'),
    source.el, h('datalist', { id: 'sources' }, [...new Set(others.map((o) => o.source))].sort().map((v) => h('option', { value: v }))), number.el, name.el,
    gps.el, here, gpsNote, notes.el, owner.el, phone.el, address.el, ref.el, inUse.el, go),
    { back: () => (s ? site(s.id) : list()), narrow: true, typing: true });
  }

  /* ---- Managers: bringing in a list ---- */

  function bringIn() {
    const pick = field('Excel file', { type: 'file', accept: '.xlsx' });
    const result = h('div', {});
    const sites = (n) => (n === 1 ? '1 site' : `${n} sites`);
    const say = screen('Bring in sites', h('div', {}, h('div', { class: 'card' },
      h('p', {}, 'Choose the site list from your computer. You will see what will be added before anything is saved.'), pick.el), result), { back: () => list(), narrow: true });

    pick.input.addEventListener('change', async () => {
      const [file] = pick.input.files;
      result.replaceChildren(); say('');
      if (!file) return;
      let plan;
      try { plan = planImport(readSheet(new Uint8Array(await file.arrayBuffer()), ui.Parser), await app.store().list(SITES)); } catch (e) { say(e.message); return; }
      const { add, here, skip } = plan;
      const inUse = add.filter((s) => s.active).length;
      const go = add.length > 0 && button(`Add ${sites(add.length)}`, () => working(go, say, async () => {
        for (const s of add) await app.store().save(SITES, s);
        await list({ text: `${sites(add.length)} added.`, good: true });
      }), 'gold');
      result.replaceChildren(...[
        h('div', { class: 'card' }, h('p', { class: 'big' }, add.length ? `${sites(add.length)} to add` : 'Nothing new to add'),
          add.length > 0 && h('p', {}, `${inUse} in use, ${add.length - inUse} not in use.`),
          here > 0 && h('p', {}, `${here} ${here === 1 ? 'is' : 'are'} already in the app and won't be changed.`), go),
        skip.length > 0 && h('div', { class: 'card' }, h('h2', {}, `${skip.length} ${skip.length === 1 ? 'row' : 'rows'} can't be added`),
          h('ul', { class: 'counts' }, skip.map((s) => h('li', {}, h('span', {}, h('b', {}, `Row ${s.row}${s.name && `: ${s.name}`}`), h('small', {}, s.why)))))),
      ].filter(Boolean));
    });
  }

  return { list, tasks: () => tasks.main(), hiveHub: () => hub.main(),
    // What Home shows first, most serious on top.
    due: async (back) => (await Promise.all([afb, hub, treatments, tasks].map((x) => x.due(back)))).filter(Boolean), openLabel: hives.openLabel, harvests: () => harvests.overview() };
}
