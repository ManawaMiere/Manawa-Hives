// Treatments: what went in, when it is due out, and when it came out.
// The due-out date always comes from the packet, typed in by a person. The
// app never works it out.
import { blank, known, makeParts } from './parts.js';
import { byDay, daysBetween, isoDay, sayDay, sayHives } from './sites.js';

const TREATMENTS = 'hive_treatments';
const SOON = 7;
const stillIn = (t) => !t.archived_at && t.due_out && !t.date_out;

export function sayDue(t, today = isoDay()) {
  if (t.date_out) return `Taken out ${sayDay(t.date_out)}`;
  if (!t.due_out) return 'Nothing to take out';
  const left = daysBetween(today, t.due_out);
  const days = Math.abs(left) === 1 ? '1 day' : `${Math.abs(left)} days`;
  if (left < 0) return `Overdue by ${days}`;
  if (left === 0) return 'Due out today';
  return left <= SOON ? `Due out in ${days}` : `Due out ${sayDay(t.due_out)}`;
}

// app: { store, me, hiveName(hive), lists }
export function treatmentScreens(ui, app) {
  const { h, button, field, form, submit, screen, working } = ui;
  const parts = makeParts(ui, app);
  const all = async () => (await app.store().list(TREATMENTS)).filter((t) => !t.archived_at);
  const hivesById = async () => new Map((await app.store().list('hive_hives')).map((x) => [x.id, x]));
  // While it is still in, a hive's treatment is wherever the hive is now.
  const siteOf = (t, hives) => (stillIn(t) && hives.get(t.hive_id)?.apiary_id) || t.apiary_id;

  const late = (t) => stillIn(t) && t.due_out < isoDay();
  const row = (t, hives, back, { site, one } = {}) => {
    const hive = !one && hives.has(t.hive_id) && app.hiveName(hives.get(t.hive_id));
    const named = [t.product, hive].filter(Boolean).join(', ');
    const words = [site, hive, known(t.hives_treated) && sayHives(t.hives_treated)].filter(Boolean).map((x) => `${x} · `).join('');
    return parts.line(t.product, [words, h('span', { class: late(t) ? 'late' : '' }, sayDue(t))], `Treatment ${named}`, () => open(t, back),
      stillIn(t) && parts.canAdd() && button('Take out', () => takeOut(t, back), 'out', { 'aria-label': `Take out ${named}` }));
  };
  async function takeOut(t, back) {
    await app.store().save(TREATMENTS, { id: t.id, date_out: isoDay() });
    await back({ text: `${t.product} is taken out.`, good: true });
  }

  // The treatments part of a site's page, or of one hive's.
  async function section(site, hive, back) {
    const hives = await hivesById();
    const here = (await all()).filter((t) => (hive ? t.hive_id === hive.id : siteOf(t, hives) === site.id));
    const now = here.filter(stillIn).sort((a, b) => a.due_out.localeCompare(b.due_out));
    const past = here.filter((t) => !stillIn(t)).sort(byDay('date_in'));
    if (!here.length && !parts.canRecord(site, hive)) return null;
    const rows = (list) => list.map((t) => row(t, hives, back, { one: hive }));
    return h('div', { class: 'card' }, h('h2', {}, now.length ? 'Treatments in' : hive ? 'No treatment of its own in' : 'No treatments in'),
      now.length > 0 && h('ul', { class: 'people ordered still-in' }, rows(now)),
      past.length > 0 && h('details', {}, h('summary', {}, `Past treatments (${past.length})`), h('ul', { class: 'people' }, rows(past))),
      parts.canRecord(site, hive) && button('Record treatment', () => edit(site, hive, null, back)));
  }

  // For Home: overdue, or due out within a week. Null when there are none.
  async function due(back) {
    const hives = await hivesById();
    const list = (await all()).filter((t) => stillIn(t) && daysBetween(isoDay(), t.due_out) <= SOON).sort((a, b) => a.due_out.localeCompare(b.due_out));
    if (!list.length) return null;
    const sites = new Map((await app.store().list('hive_apiaries')).map((s) => [s.id, s.site_name]));
    return h('div', { class: 'card due' }, h('h2', {}, 'Treatments due out'), h('ul', { class: 'people ordered' }, list.map((t) => row(t, hives, back, { site: sites.get(siteOf(t, hives)) }))));
  }

  // The questions, for this screen or inside a visit. read(day) gives
  // { row } or { error }.
  async function questions(hive, t) {
    const name = parts.nameField('Treatment', await app.lists.names('treatment'), t?.product);
    const batch = parts.box('Batch number', t?.batch, { maxlength: '100' });
    const number = !hive && parts.box('Hives treated', t?.hives_treated, { inputmode: 'numeric', maxlength: '5' });
    const due = parts.box('Due out', t?.due_out, { type: 'date' });
    const none = field('Nothing to take out', { type: 'checkbox', checked: Boolean(t && !t.due_out) });
    const out = t?.date_out && parts.box('Date taken out', t.date_out, { type: 'date', max: isoDay() });
    const note = parts.box('Note', t?.note, { maxlength: '2000' });
    const lock = () => { due.input.disabled = none.input.checked; };
    none.input.addEventListener('change', lock); lock();
    return {
      els: [...name.els, batch.el, number && number.el, due.el, h('p', { class: 'hint tight' }, "Go by the time on the packet. The app doesn't work it out for you."), none.el, out && out.el, note.el],
      read(day) {
        const product = name.input.value.trim();
        const n = number ? parts.hiveCount(number.input) : null;
        const dueOut = none.input.checked ? null : due.input.value || null;
        const cameOut = dueOut && out ? out.input.value || null : null;
        const error = !product ? 'Enter the treatment name, as it is on the packet.'
          : Number.isNaN(n) ? 'Hives treated must be a whole number from 0 to 2000.'
          : !dueOut && !none.input.checked ? 'Enter the due-out date from the packet, or tick Nothing to take out.'
          : dueOut && dueOut < day ? 'The due-out date is before the date in.'
          : dueOut && daysBetween(day, dueOut) > 366 ? 'The due-out date is more than a year after the date in. Check it.'
          : cameOut && cameOut > isoDay() ? "The date taken out can't be in the future."
          : cameOut && cameOut < day ? 'The date taken out is before the date in.' : null;
        return error ? { error } : { row: { product, batch: blank(batch.input.value), hives_treated: n, date_in: day, due_out: dueOut, date_out: cameOut, note: blank(note.input.value) } };
      },
    };
  }

  async function edit(site, hive, t, back) {
    const day = parts.box('Date in', t?.date_in || isoDay(), { type: 'date', max: isoDay() });
    const q = await questions(hive, t);
    const go = submit('Save treatment');
    const say = screen(t ? 'Correct treatment' : 'Record treatment', form(() => working(go, say, async () => {
      if (!day.input.value) { say('Enter the date it went in.'); return; }
      if (day.input.value > isoDay()) { say("The date in can't be in the future."); return; }
      const { error, row: fields } = q.read(day.input.value);
      if (error) { say(error); return; }
      const saved = await app.store().save(TREATMENTS, { ...(t ? { id: t.id } : { apiary_id: site.id, hive_id: hive?.id || null, visit_id: null }), ...fields });
      const done = { text: 'Saved.', good: true };
      if (t) await open(saved, back, done); else await back(done);
    }), h('p', { class: 'hint' }, [hive && app.hiveName(hive), site.site_name].filter(Boolean).join(', ')), day.el, ...q.els, go),
    { back: () => (t ? open(t, back) : back()), narrow: true, typing: true });
  }

  async function open(old, back, message) {
    const t = await app.store().get(TREATMENTS, old.id);
    const at = await parts.place({ ...t, apiary_id: siteOf(t, await hivesById()) });
    const change = async (fields, text) => { await app.store().save(TREATMENTS, { id: t.id, ...fields }); await open(t, back, { text, good: true }); };
    let say;
    const unlisted = parts.manager() && !(await app.lists.has('treatment', t.product));
    const actions = parts.actions(t, TREATMENTS, 'treatment', [
      stillIn(t) && parts.canAdd() && button('Take out', () => change({ date_out: isoDay() }, 'Taken out.'), 'gold'),
      t.date_out && parts.canAdd() && button('Put back in', () => change({ date_out: null }, 'Marked as still in.')),
      parts.canAdd() && button('Correct treatment', () => edit(at.site, at.hive, t, back)),
      unlisted && button('Add to the treatments list', async () => { await app.lists.addName('treatment', t.product); await open(t, back, { text: `${t.product} is in the list.`, good: true }); }),
    ], { say: () => say, back });
    say = screen(t.product, h('div', {}, h('p', { class: 'under' }, at.words), h('div', { class: 'card' }, h('p', { class: `big${late(t) ? ' late' : ''}` }, sayDue(t))),
      parts.facts([['Batch number', t.batch], ['Hives treated', known(t.hives_treated) && String(t.hives_treated)], ['Date in', sayDay(t.date_in)], ['Due out', t.due_out && sayDay(t.due_out)], ['Taken out', t.date_out && sayDay(t.date_out)], ['Note', t.note], ['Recorded by', await parts.by(t)]]),
      actions), { message, back: () => back(), narrow: true });
  }

  // Rows for the visit they were recorded in.
  async function during(visit, back) {
    const hives = await hivesById();
    return (await all()).filter((t) => t.visit_id === visit.id).map((t) => row(t, hives, back, { one: true }));
  }
  return { section, due, questions, during };
}
