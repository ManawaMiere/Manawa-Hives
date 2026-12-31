// Getting details into HiveHub, which has no way in for other apps: sheets to
// copy from, one line at a time. Also the yearly dates NZBB sets. Managers
// only. Nothing here sends anything, or says that anything was sent.
import { blank, known, makeParts } from './parts.js';
import { byDay, currentCounts, daysBetween, isoDay, placed, sayDay, sayHives, sortSites } from './sites.js';

const SETTINGS = 'hive_settings';
const ID = '5f0a1c00-0000-4000-8000-0000000009e7'; // the only row there can be
const FIRST_YEAR = 2027; // dates from before the app was in use are not its business
const SOURCE_DAY = '2026-12-31'; // when the dates below were read from nzbb.org.nz
const YEARLY = [
  { key: 'adr', name: 'Annual Disease Return', open: '04-01', due: '06-01', about: 'Needed every year, even with no bees.' },
  { key: 'levy', name: 'Levy and Colony Return', open: '04-01', due: '06-01', about: 'Worked out from your colonies at 31 March.' },
  { key: 'coi', name: 'Certificate of Inspection', open: '08-01', due: '11-30', about: 'Every hive inspected by someone with a DECA. The form is due within 15 days of the inspection, and by 15 December at the latest.' },
];
const LEVELS = { light: 'Light', moderate: 'Moderate', heavy: 'Heavy' };
const dayMonth = (md) => sayDay(`2028-${md}`).replace(' 2028', '').replace(/ (\w+)$/, (_, m) => ` ${{ Jan: 'January', Feb: 'February', Mar: 'March', Apr: 'April', Jun: 'June', Jul: 'July', Aug: 'August', Sep: 'September', Oct: 'October', Nov: 'November', Dec: 'December' }[m] || m}`);

// app: { store, me, home(message), device, hiveHub(), afbList(keep, back) }
export function hiveHubScreens(ui, app) {
  const { h, button, field, form, submit, screen, working } = ui;
  const parts = makeParts(ui, app);
  const today = () => (app.device.today || isoDay)();
  const ours = async () => (await app.store().get(SETTINGS, ID)) || {};
  const save = async (change) => app.store().save(SETTINGS, { id: ID, ...change });

  /* ---- Sheets ---- */

  // lines: [[label, value, note]]. A blank one says so, as HiveHub may need it.
  function sheet(title, about, lines, { back, more } = {}) {
    const has = (v) => known(v) && v !== '' && v !== false;
    const copy = (text, what) => async () => {
      try { await app.device.copy(text); say(`Copied ${what}.`, true); } catch (e) { console.error('Could not copy', e); say("That couldn't be copied. Press and hold the text to copy it instead."); }
    };
    const blanks = lines.filter(([, v]) => !has(v)).length;
    const say = screen(title, h('div', {}, h('div', { class: 'card tip' }, h('p', {}, about, ' Nothing has been sent.'), app.hiveHub()),
      h('div', { class: 'card' }, blanks > 0 && h('p', { class: 'late' }, blanks === 1 ? '1 blank' : `${blanks} blanks`),
        h('ul', { class: 'sheet-lines' }, lines.map(([label, v, note]) => h('li', { class: 'sheet-line' }, h('span', {}, h('small', { class: 'label' }, label), h('span', { class: `value${has(v) ? '' : ' late'}` }, has(v) ? String(v) : 'Blank'), note && h('small', {}, note)),
          has(v) && button('Copy', copy(String(v), label), 'small', { 'aria-label': `Copy ${label}` })))),
        button('Copy everything', copy(lines.map(([label, v]) => `${label}: ${has(v) ? v : ''}\n`).join(''), 'everything'))), more), { back, narrow: true });
  }

  async function siteSheet(site, back) {
    const us = await ours();
    const count = currentCounts(await app.store().list('hive_counts')).get(site.id);
    sheet(`HiveHub sheet: ${site.site_name}`, 'For checking or changing this apiary in HiveHub.', [
      ['Beekeeper registration number', us.registration_number], ['Apiary number', site.apiary_number], ['Site name', site.site_name], ['Address', site.address], ['Latitude', placed(site) && site.lat], ['Longitude', placed(site) && site.lng],
      ['Owner or occupier', site.landowner_name], ['Owner phone', site.landowner_phone], ['Colonies', count?.hive_count, count && `counted ${sayDay(count.counted_on)}`], ['HiveHub reference', site.hivehub_ref]], { back });
  }

  // In the order of NZBB's AFB Reporting and Destruction Form.
  async function report(f, back) {
    const us = await ours();
    const site = await app.store().get('hive_apiaries', f.apiary_id);
    sheet('AFB report', 'For reporting this find to NZBB. When it is in, come back and press Record reported.', [
      ['Beekeeper name', us.beekeeper_name], ['Beekeeper registration number', us.registration_number], ['Company name', us.company], ['Address', us.address], ['Contact phone number', us.phone], ['Email address', us.email],
      ['Date found', f.known_on && sayDay(f.known_on)], ['Date destroyed', f.destroyed_on && sayDay(f.destroyed_on)], ['Apiary number', site.apiary_number], ['Number of hives found with AFB', f.hives], ['Robbed out hive', known(f.robbed_out) && (f.robbed_out ? 'Yes' : 'No')],
      ['Owner or occupier', site.landowner_name], ['Property name', null, 'Only if it has one'], ['Address of property', site.address], ['Latitude', placed(site) && site.lat], ['Longitude', placed(site) && site.lng],
      ['Level of infection', LEVELS[f.severity]], ['Possible source of infection', f.source_note]], { back });
  }

  async function yearlyReturn() {
    const now = today();
    const year = Number(now.slice(0, 4));
    const at = `${year}-03-31`;
    const [since, until] = [`${year - 1}-06-01`, `${year}-06-01`];
    const sites = sortSites((await app.store().list('hive_apiaries')).filter((s) => !s.archived_at));
    const counts = currentCounts((await app.store().list('hive_counts')).filter((c) => c.counted_on <= at));
    const names = new Map(sites.map((s) => [s.id, s]));
    const used = sites.filter((s) => s.active);
    const idle = sites.filter((s) => !s.active);
    const missing = used.filter((s) => !counts.has(s.id)).length;
    const total = sites.reduce((n, s) => n + (counts.get(s.id)?.hive_count || 0), 0);
    const line = (s) => { const c = counts.get(s.id); return h('li', {}, h('span', {}, h('b', {}, `${s.apiary_number} · ${s.site_name}`), h('small', {}, [s.source, c && `counted ${sayDay(c.counted_on)}`].filter(Boolean).join(' · '))), h('b', { class: c ? '' : 'late' }, c ? sayHives(c.hive_count) : 'Not counted')); };
    const finds = (await app.store().list('hive_afb')).filter((f) => !f.archived_at);
    const sure = finds.filter((f) => f.stage === 'confirmed' && f.known_on >= since && f.known_on <= until).sort(byDay('known_on'));
    const unsure = finds.filter((f) => f.stage === 'suspected').length;
    const place = (f) => { const s = names.get(f.apiary_id); return s ? `${s.apiary_number} · ${s.site_name}` : 'A site that is archived'; };
    screen(`Yearly return ${year}`, h('div', {}, h('div', { class: 'card tip' }, h('p', {}, 'To check against what HiveHub shows. Nothing has been sent.'), now < at && h('p', {}, h('b', {}, `31 March ${year} hasn't come yet, so these are only the latest counts so far.`)), app.hiveHub()),
      h('div', { class: 'card' }, h('h2', {}, `Colonies at 31 March ${year}`), h('p', { class: 'big' }, `${total} in all`), missing > 0 && h('p', { class: 'late' }, missing === 1 ? '1 site has no count, so it is not in the total.' : `${missing} sites have no count, so they are not in the total.`),
        h('ul', { class: 'counts' }, used.map(line)),
        idle.length > 0 && h('details', {}, h('summary', {}, `Not in use (${idle.length})`), h('p', { class: 'hint' }, 'Check whether any of these are still registered.'), h('ul', { class: 'counts' }, idle.map(line)))),
      h('div', { class: 'card finds' }, h('h2', {}, 'AFB found'), h('p', { class: 'hint' }, `${sayDay(since)} to ${sayDay(until)}`), unsure > 0 && h('p', { class: 'late' }, unsure === 1 ? '1 find is still only suspected. Confirm it or rule it out.' : `${unsure} finds are still only suspected. Confirm them or rule them out.`),
        sure.length ? h('ul', { class: 'counts' }, sure.map((f) => h('li', {}, h('span', {}, h('b', {}, sayDay(f.known_on)), h('small', {}, place(f))), h('b', {}, sayHives(f.hives))))) : h('p', {}, 'None recorded.')),
      h('div', { class: 'card' }, h('h2', {}, 'Not in this app'), h('p', {}, 'Hives bought, sold or given away. HiveHub asks about these too.'))), { back: () => main(), narrow: true });
  }

  /* ---- Our details ---- */

  async function details() {
    const us = await ours();
    const box = (label, key, max, props) => [key, parts.box(label, us[key], { maxlength: String(max), ...props })];
    const boxes = [box('Beekeeper name', 'beekeeper_name', 200), box('Registration number', 'registration_number', 50), box('Company', 'company', 200), box('Address', 'address', 500), box('Phone', 'phone', 50, { type: 'tel' }), box('Email', 'email', 200, { type: 'email' })];
    const deca = parts.choices('Do you have a DECA?', [[true, 'Yes'], [false, 'No']], known(us.deca) ? [us.deca] : []);
    const go = submit('Save details');
    const say = screen('Our details', form(() => working(go, say, async () => {
      await save({ ...Object.fromEntries(boxes.map(([key, b]) => [key, blank(b.input.value)])), deca: deca.value()[0] ?? null });
      await main({ text: 'Saved.', good: true });
    }), h('p', { class: 'hint' }, 'Used on the HiveHub sheets. Only managers can see this.'), ...boxes.map(([, b]) => b.el), deca.el, h('p', { class: 'hint tight' }, 'A Disease Elimination Conformity Agreement. Without one, you need a Certificate of Inspection every year.'), go), { back: () => main(), narrow: true, typing: true });
  }

  /* ---- Yearly dates ---- */

  const datesOf = (d, us) => ({ ...d, ...us.dates?.[d.key] });
  // The latest time it opened, unless that was before the app was in use.
  function round(d, now) {
    const year = Number(now.slice(0, 4)) - (now.slice(5) < d.open ? 1 : 0);
    return year >= FIRST_YEAR ? { year, due: `${year}-${d.due}` } : null;
  }
  const applies = (d, us) => d.key !== 'coi' || us.deca !== true;

  function sayDue(due, now) {
    const n = daysBetween(now, due);
    const days = Math.abs(n) === 1 ? '1 day' : `${Math.abs(n)} days`;
    return n < 0 ? `Overdue by ${days}` : n === 0 ? 'Due today' : `Due in ${days}`;
  }

  // For managers' Home: what is open and not yet marked as done.
  async function due(back) {
    if (!parts.manager()) return null;
    const us = await ours();
    const now = today();
    const list = YEARLY.filter((d) => applies(d, us)).map((d) => datesOf(d, us)).map((d) => ({ ...d, now: round(d, now) })).filter((d) => d.now && (us.done?.[d.key] || 0) < d.now.year);
    if (!list.length) return null;
    const card = h('div', { class: 'card yearly' });
    const show = () => card.replaceChildren(h('h2', {}, 'Yearly dates'), h('ul', { class: 'people ordered' }, list.map((d) => parts.line(d.name, [h('span', { class: d.now.due < now ? 'late' : '' }, sayDue(d.now.due, now)), ` · ${d.about}`, d.key === 'coi' && !known(us.deca) ? ' Not needed if you have a DECA: say so in Our details.' : ''],
      `Yearly ${d.name}`, () => dates(), button('Done', () => ask(d), 'out', { 'aria-label': `Done ${d.name}` })))));
    const ask = (d) => {
      const yes = button('Yes, it is done', async () => { await save({ done: { ...(await ours()).done, [d.key]: d.now.year } }); await back({ text: `${d.name} is marked as done for ${d.now.year}.`, good: true }); }, 'gold');
      card.replaceChildren(h('p', {}, h('b', {}, `${d.name} ${d.now.year}`)), h('p', {}, 'Only press Yes if it is in HiveHub. This app has not sent anything.'), yes, button('Cancel', show, 'plain'));
      yes.focus();
    };
    show();
    return card;
  }

  async function dates(message) {
    const us = await ours();
    const now = today();
    screen('Yearly dates', h('div', {}, h('div', { class: 'card tip' }, h('p', {}, us.dates_checked ? `A manager checked these with NZBB on ${sayDay(us.dates_checked)}.` : `These came from nzbb.org.nz on ${sayDay(SOURCE_DAY)}.`), h('p', {}, 'The rules are being updated, so check them each year. NZBB: 0800 232 767.'),
      button('I have checked these with NZBB', async () => { await save({ dates_checked: now }); await dates({ text: 'Saved.', good: true }); })),
    YEARLY.map((base) => {
      const d = datesOf(base, us);
      const last = us.done?.[d.key];
      return h('div', { class: 'card' }, h('h2', {}, d.name), h('p', {}, applies(d, us) ? `${dayMonth(d.open)} to ${dayMonth(d.due)}` : 'Not needed, as you have a DECA.'), h('p', { class: 'hint' }, d.about), last && h('p', {}, `Marked as done for ${last}.`),
        h('div', { class: 'stack' }, button('Change dates', () => change(d), '', { 'aria-label': `Change ${d.name}` }),
          last && button('Not done after all', async () => { const { [d.key]: _, ...rest } = us.done; await save({ done: rest }); await dates({ text: 'Back on the list.', good: true }); }, 'plain')));
    })), { message, back: () => main(), narrow: true });
  }

  async function change(d) {
    const year = today().slice(0, 4);
    const [open, last] = [['Opens', d.open], ['Due', d.due]].map(([label, md]) => parts.box(label, `${year}-${md}`, { type: 'date' }));
    const go = submit('Save dates');
    const say = screen(d.name, form(() => working(go, say, async () => {
      const [from, to] = [open, last].map((b) => b.input.value.slice(5));
      if (!from || !to) { say('Enter both dates.'); return; }
      if ([from, to].includes('02-29')) { say("29 February doesn't come every year. Use the day before."); return; }
      if (to <= from) { say('It must be due after it opens, in the same year.'); return; }
      await save({ dates: { ...(await ours()).dates, [d.key]: { open: from, due: to } } });
      await dates({ text: 'Saved.', good: true });
    }), h('p', { class: 'hint' }, 'The same day and month is used every year.'), open.el, last.el, go), { back: () => dates(), narrow: true, typing: true });
  }

  async function main(message) {
    const finds = await app.afbList((f) => f.stage === 'confirmed', () => main());
    screen('HiveHub', h('div', {}, h('p', { class: 'hint' }, 'HiveHub has no link for other apps, so these are sheets to copy from.'), h('div', { class: 'stack' }, app.hiveHub(), button('Yearly return', () => yearlyReturn()), button('Yearly dates', () => dates()), button('Our details', () => details())),
      finds.length > 0 && h('div', { class: 'card' }, h('h2', {}, 'AFB finds to report'), h('ul', { class: 'people' }, finds)),
      h('p', { class: 'hint' }, "For one site's sheet, open the site and press HiveHub sheet.")), { message, back: () => app.home(), narrow: true });
  }

  return { main, due, siteSheet, report };
}
