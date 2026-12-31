// Harvests. One line is one honey type, one box type and one pallet, as in
// Harvest Decs, so a day at a site is often saved as several lines.
import { blank, known, makeParts } from './parts.js';
import { byDay, daysBetween, isoDay, sayDay, sayHives } from './sites.js';
import { isAfb } from './visits.js';

const HARVESTS = 'hive_harvests';
const FEW = 3;
const YEAR = 365;
const RMP = 'MNZ01';
export const BOXES = [['FD', 'FD'], ['3/4', '3/4']];
// Honey seasons run from 1 July to 30 June.
export function seasonOf(day) {
  const [year, month] = day.split('-').map(Number);
  const start = month >= 7 ? year : year - 1;
  return `${start}/${String(start + 1).slice(2)}`;
}
export const sayBoxes = (n) => (n === 1 ? '1 box' : `${n} boxes`);

// app: { store, me, home(message), hiveName(hive), lists, afb, decsFile(back) }
export function harvestScreens(ui, app) {
  const { h, button, field, form, submit, screen, working } = ui;
  const parts = makeParts(ui, app);
  const name = (x) => `${sayBoxes(x.boxes)} ${x.honey_type}`;
  const row = (x, back) => parts.line(name(x), [sayDay(x.harvested_on), x.box_type, x.blend && `blend ${x.blend}`, x.pallet ? `Pallet ${x.pallet}` : 'No pallet yet', x.quarantine && 'Quarantine'].filter(Boolean).join(' · '),
    `Harvest ${name(x)}, ${sayDay(x.harvested_on)}`, () => open(x, back));

  // The harvests part of a site's page. A single hive has none of its own.
  async function section(site, hive, back) {
    if (hive) return null;
    const list = (await app.store().list(HARVESTS)).filter((x) => !x.archived_at && x.apiary_id === site.id).sort(byDay('harvested_on'));
    if (!list.length && !parts.canRecord(site)) return null;
    const rows = (some) => some.map((x) => row(x, back));
    return h('div', { class: 'card harvests' }, h('h2', {}, list.length ? 'Harvests' : 'No harvests yet'),
      list.length > 0 && h('ul', { class: 'people' }, rows(list.slice(0, FEW))),
      list.length > FEW && h('details', {}, h('summary', {}, `Earlier harvests (${list.length - FEW})`), h('ul', { class: 'people' }, rows(list.slice(FEW)))),
      parts.canRecord(site) && button('Record harvest', () => edit(site, null, back)));
  }

  // A name from a list, never typed: Harvest Decs would take a misspelt one
  // as a new honey type. One that has left the list stays where it was used.
  function pick(label, names, value, none) {
    const f = field(label, {}, 'select');
    f.input.append(...[['', none], ...(value && !names.includes(value) ? [value, ...names] : names).map((n) => [n, n])].map(([v, words]) => h('option', { value: v }, words)));
    f.input.value = value || '';
    return f;
  }

  // The questions for one line. read() gives { row } or { error }.
  function questions(names, x, like) {
    const honey = pick('Honey type', names.honey, (x || like)?.honey_type, 'Choose…');
    const blend = pick('Blend', names.blend, (x || like)?.blend, 'None');
    const type = parts.choices('Box type', BOXES, (x || like)?.box_type ? [(x || like).box_type] : []);
    const boxes = parts.box('Boxes', x?.boxes, { inputmode: 'numeric', maxlength: '5' });
    const hives = parts.box('Hives', x?.hives, { inputmode: 'numeric', maxlength: '5' });
    const pallet = parts.box('Pallet ID', x?.pallet, { maxlength: '50', autocapitalize: 'characters', placeholder: 'Leave blank if not known yet' });
    const note = parts.box('Note', x?.note, { maxlength: '2000' });
    return {
      els: [honey.el, blend.el, type.el, h('div', { class: 'pair' }, boxes.el, hives.el), pallet.el, note.el],
      start: () => ({ honey_type: honey.input.value, blend: blend.input.value, box_type: type.value()[0] }),
      read() {
        const n = parts.hiveCount(boxes.input);
        const from = parts.hiveCount(hives.input);
        const error = !honey.input.value ? 'Choose the honey type.'
          : !type.value().length ? 'Choose the box type.'
          : !n ? 'Boxes must be a whole number from 1 to 2000.'
          : Number.isNaN(from) ? 'Hives must be a whole number from 0 to 2000.' : null;
        // One way to write each pallet, as Harvest Decs sees "n1" and "N1" as two.
        return error ? { error } : { row: { honey_type: honey.input.value, blend: blend.input.value || null, box_type: type.value()[0], boxes: n, hives: from, pallet: blank(pallet.input.value.toUpperCase()), note: blank(note.input.value) } };
      },
    };
  }

  async function edit(site, x, back) {
    const names = { honey: await app.lists.names('honey_type'), blend: await app.lists.names('blend') };
    const suspect = (await app.store().list('hive_visits')).some((v) => !v.archived_at && v.apiary_id === site.id && v.problems?.some(isAfb) && daysBetween(v.visited_on, isoDay()) <= YEAR);
    const warning = await app.afb.warning(site);
    const flagged = suspect || await app.afb.recent(site);
    const day = parts.box('Date', x?.harvested_on || isoDay(), { type: 'date', max: isoDay() });
    const quarantine = parts.choices('Quarantine', [[false, 'No'], [true, 'Yes']], x ? [x.quarantine] : flagged ? [] : [false]);
    const rmp = x && parts.manager() && parts.box('RMP ID', x.rmp_id, { maxlength: '50' });

    const lines = [];
    const holder = h('div', {});
    const several = () => lines.length > 1;
    function add(like) {
      const q = questions(names, x, like);
      const legend = h('legend', {});
      const remove = button('', () => { lines.splice(lines.indexOf(l), 1); l.el.remove(); number(); more.focus(); }, 'plain');
      const l = { q, legend, remove, el: h('fieldset', { class: 'part line' }, legend, ...q.els, remove) };
      lines.push(l);
      holder.append(l.el);
      number();
      return l;
    }
    const number = () => lines.forEach((l, i) => {
      l.legend.textContent = several() ? `Line ${i + 1}` : 'What was taken off';
      l.remove.textContent = `Remove line ${i + 1}`;
      l.remove.hidden = !several();
    });
    const more = button('Add another line', () => add(lines.at(-1).q.start()).el.querySelector('select').focus());
    add();

    const go = submit('Save harvest');
    const say = screen(x ? 'Correct harvest' : 'Record harvest', form(() => working(go, say, async () => {
      if (!day.input.value) { say('Enter the date of the harvest.'); return; }
      if (day.input.value > isoDay()) { say("The date can't be in the future."); return; }
      const read = lines.map((l) => l.q.read());
      const wrong = read.findIndex((r) => r.error);
      if (wrong >= 0) { say(`${several() ? `Line ${wrong + 1}: ` : ''}${read[wrong].error}`); return; }
      const [held] = quarantine.value();
      if (held === undefined) { say('Say whether this honey is in quarantine.'); return; }
      const rmpId = rmp ? rmp.input.value.trim() : x?.rmp_id || RMP;
      if (!rmpId) { say('Enter the RMP ID.'); return; }
      const shared = { harvested_on: day.input.value, quarantine: held, rmp_id: rmpId };
      const [saved] = await app.store().saveAll(read.map((r) => [HARVESTS, { ...(x ? { id: x.id } : { apiary_id: site.id }), ...shared, ...r.row }]));
      const done = { text: 'Saved.', good: true };
      if (x) await open(saved, back, done); else await back(done);
    }), h('p', { class: 'hint' }, site.site_name), day.el, holder, !x && more,
    warning || (flagged && h('div', { class: 'card tip' }, h('p', {}, h('b', {}, 'AFB was suspected here in the last 12 months')), h('p', {}, 'Ask a manager if you are not sure whether this honey is in quarantine.'))),
    quarantine.el, rmp && rmp.el, go), { back: () => (x ? open(x, back) : back()), narrow: true, typing: true });
  }

  async function open(old, back, message) {
    const x = await app.store().get(HARVESTS, old.id);
    const { site, words } = await parts.place({ ...x, hive_id: null });
    let say;
    const actions = parts.actions(x, HARVESTS, 'harvest', [parts.mine(x) && button('Correct harvest', () => edit(site, x, back))], { say: () => say, back });
    say = screen(name(x), h('div', {}, h('p', { class: 'under' }, words),
      parts.facts([['Date', sayDay(x.harvested_on)], ['Blend', x.blend], ['Box type', x.box_type], ['Taken from', known(x.hives) && sayHives(x.hives)], ['Pallet ID', x.pallet || 'Not known yet'],
        ['Quarantine', x.quarantine ? 'Yes' : 'No'], ['RMP ID', x.rmp_id], ['Note', x.note], ['Recorded by', await parts.by(x)]]), actions), { message, back: () => back(), narrow: true });
  }

  /* ---- Everything, by season ---- */

  async function overview(message, chosen) {
    const sites = new Map((await app.store().list('hive_apiaries')).map((s) => [s.id, s.site_name]));
    const all = (await app.store().list(HARVESTS)).filter((x) => !x.archived_at).sort(byDay('harvested_on'));
    const now = seasonOf(isoDay());
    const seasons = [...new Set([now, ...all.map((x) => seasonOf(x.harvested_on))])].sort().reverse();
    const season = pick('Season', seasons.filter((s) => s !== now), '', `${now} (this season)`);
    season.input.options[0].value = now;
    season.input.value = chosen || now;
    const back = (said) => overview(said, season.input.value);
    const waiting = all.filter((x) => !x.pallet);

    // Full-depth and three-quarter boxes hold different amounts.
    const total = (list) => {
      const of = (type) => list.filter((x) => x.box_type === type).reduce((n, x) => n + x.boxes, 0);
      const [fd, small] = [of('FD'), of('3/4')];
      return [sayBoxes(fd + small), fd && small ? `${fd} FD, ${small} 3/4` : fd ? 'FD' : '3/4'];
    };
    const totals = (title, list, key, kind) => {
      const groups = new Map();
      for (const x of list) groups.set(key(x), [...(groups.get(key(x)) || []), x]);
      const lines = [...groups].map(([label, some]) => [label, ...total(some), some.reduce((n, x) => n + x.boxes, 0)]).sort((a, b) => b[3] - a[3]);
      return h('div', { class: `card ${kind}` }, h('h2', {}, title), h('ul', { class: 'counts' }, lines.map(([label, boxes, split]) => h('li', {}, h('span', {}, label), h('span', { class: 'facts' }, h('b', {}, boxes), h('small', {}, split))))));
    };
    const palletRow = (x) => {
      const label = `Pallet for ${name(x)}, ${sites.get(x.apiary_id)}`;
      const f = parts.mine(x) && parts.box(label, '', { maxlength: '50', autocapitalize: 'characters' });
      const go = f && h('button', { type: 'submit', class: 'btn add-pallet' }, 'Save pallet');
      return h('li', {}, row(x, back).firstChild, f && h('form', { novalidate: true, onsubmit: (e) => { e.preventDefault(); working(go, say, async () => {
        const pallet = blank(f.input.value.toUpperCase());
        if (!pallet) { say('Enter the pallet ID.'); return; }
        await app.store().save(HARVESTS, { id: x.id, pallet });
        await back({ text: `Pallet ${pallet} saved.`, good: true });
      }); } }, f.el, go));
    };
    const body = h('div', {});
    const fill = () => {
      const list = all.filter((x) => seasonOf(x.harvested_on) === season.input.value);
      const rows = (some) => some.map((x) => { const l = row(x, back); l.querySelector('small').prepend(`${sites.get(x.apiary_id)} · `); return l; });
      body.replaceChildren(...(list.length ? [
        h('div', { class: 'card totals' }, h('p', { class: 'big' }, total(list)[0]), h('p', { class: 'hint' }, total(list)[1])),
        totals('By honey type', list, (x) => x.honey_type, 'by-honey'), totals('By site', list, (x) => sites.get(x.apiary_id), 'by-site'),
        h('div', { class: 'card' }, h('details', {}, h('summary', {}, `Every line (${list.length})`), h('ul', { class: 'people' }, rows(list))))]
        : [h('p', { class: 'hint' }, 'No harvests recorded in this season.')]));
    };
    season.input.addEventListener('change', fill);
    const say = screen('Harvests', h('div', {},
      parts.manager() && h('div', { class: 'stack' }, button('File for Harvest Decs', () => app.decsFile(back), 'gold')),
      waiting.length > 0 && h('div', { class: 'card no-pallet' }, h('h2', {}, `No pallet yet (${waiting.length})`), h('ul', { class: 'people' }, waiting.map(palletRow))),
      season.el, body), { message, back: () => app.home(), narrow: true });
    fill();
  }

  return { section, open, overview };
}
