// Feeding: what was fed, how much to each hive, and to how many.
import { blank, known, makeParts } from './parts.js';
import { byDay, isoDay, sayDay, sayHives } from './sites.js';

const FEEDS = 'hive_feeds';
const FEW = 3;
export const UNITS = [['L', 'L'], ['kg', 'kg'], ['g', 'g'], ['each', 'Items']];
const sayAmount = (n, unit) => `${n} ${unit === 'each' ? (n === 1 ? 'item' : 'items') : unit}`;

// app: { store, me, hiveName(hive), lists }
export function feedScreens(ui, app) {
  const { h, button, form, submit, screen, working } = ui;
  const parts = makeParts(ui, app);
  const all = async () => (await app.store().list(FEEDS)).filter((f) => !f.archived_at);

  const words = (f) => {
    const each = known(f.amount) && Number(f.amount);
    return [each && `${sayAmount(each, f.unit)}${f.hive_id ? '' : ' per hive'}`, known(f.hives_fed) && sayHives(f.hives_fed),
      each && f.hives_fed > 1 && `${sayAmount(Math.round(each * f.hives_fed * 100) / 100, f.unit)} in all`];
  };
  const row = (f, back, hive) => {
    const day = sayDay(f.fed_on);
    return parts.line(f.feed, [day, hive && app.hiveName(hive), ...words(f)].filter(Boolean).join(' · '), `Feed ${f.feed}, ${day}${hive ? `, ${app.hiveName(hive)}` : ''}`, () => open(f, back));
  };

  // The feeding part of a site's page, or of one hive's.
  async function section(site, hive, back) {
    const hives = new Map((await app.store().list('hive_hives')).map((x) => [x.id, x]));
    const list = (await all()).filter((f) => (hive ? f.hive_id === hive.id : f.apiary_id === site.id)).sort(byDay('fed_on'));
    if (!list.length && !parts.canRecord(site, hive)) return null;
    const rows = (some) => some.map((f) => row(f, back, !hive && hives.get(f.hive_id)));
    return h('div', { class: 'card' }, h('h2', {}, list.length ? 'Feeding' : 'Not fed yet'),
      list.length > 0 && h('ul', { class: 'people' }, rows(list.slice(0, FEW))),
      list.length > FEW && h('details', {}, h('summary', {}, `Earlier feeds (${list.length - FEW})`), h('ul', { class: 'people' }, rows(list.slice(FEW)))),
      parts.canRecord(site, hive) && button('Record feed', () => edit(site, hive, null, back)));
  }

  // The questions, for this screen or inside a visit. read(day) gives
  // { row } or { error }.
  async function questions(hive, f) {
    const names = await app.lists.names('feed');
    const name = parts.nameField('Feed', names, f ? f.feed : names.length === 1 && names[0]);
    const amount = parts.box(hive ? 'Amount' : 'Amount per hive', known(f?.amount) ? String(Number(f.amount)) : '', { inputmode: 'decimal', maxlength: '9' });
    const unit = parts.choices('Unit', UNITS, f?.unit ? [f.unit] : []);
    const number = !hive && parts.box('Hives fed', f?.hives_fed, { inputmode: 'numeric', maxlength: '5' });
    const note = parts.box('Note', f?.note, { maxlength: '2000' });
    return {
      els: [...name.els, amount.el, unit.el, number && number.el, note.el],
      read(day) {
        const feed = name.input.value.trim();
        const typed = amount.input.value.trim();
        const [u] = unit.value();
        const n = number ? parts.hiveCount(number.input) : null;
        const error = !feed ? 'Enter what was fed.'
          : typed && (!/^\d{1,6}(\.\d{1,2})?$/.test(typed) || !Number(typed)) ? 'Amount must be a number above 0, like 2 or 1.5.'
          : typed && !u ? 'Choose L, kg, g or items.'
          : Number.isNaN(n) ? 'Hives fed must be a whole number from 0 to 2000.' : null;
        return error ? { error } : { row: { feed, amount: typed ? Number(typed) : null, unit: typed ? u : null, hives_fed: n, fed_on: day, note: blank(note.input.value) } };
      },
    };
  }

  async function edit(site, hive, f, back) {
    const day = parts.box('Date', f?.fed_on || isoDay(), { type: 'date', max: isoDay() });
    const q = await questions(hive, f);
    const go = submit('Save feed');
    const say = screen(f ? 'Correct feed' : 'Record feed', form(() => working(go, say, async () => {
      if (!day.input.value) { say('Enter the date fed.'); return; }
      if (day.input.value > isoDay()) { say("The date can't be in the future."); return; }
      const { error, row: fields } = q.read(day.input.value);
      if (error) { say(error); return; }
      const saved = await app.store().save(FEEDS, { ...(f ? { id: f.id } : { apiary_id: site.id, hive_id: hive?.id || null, visit_id: null }), ...fields });
      const done = { text: 'Saved.', good: true };
      if (f) await open(saved, back, done); else await back(done);
    }), h('p', { class: 'hint' }, [hive && app.hiveName(hive), site.site_name].filter(Boolean).join(', ')), day.el, ...q.els, go),
    { back: () => (f ? open(f, back) : back()), narrow: true, typing: true });
  }

  async function open(old, back, message) {
    const f = await app.store().get(FEEDS, old.id);
    const at = await parts.place(f);
    let say;
    const actions = parts.actions(f, FEEDS, 'feed', [parts.mine(f) && button('Correct feed', () => edit(at.site, at.hive, f, back))], { say: () => say, back });
    const [each, , total] = words(f);
    say = screen(f.feed, h('div', {}, h('p', { class: 'under' }, at.words),
      parts.facts([['Date', sayDay(f.fed_on)], ['Amount', each], ['Hives fed', known(f.hives_fed) && String(f.hives_fed)], ['Total', total && total.replace(' in all', '')], ['Note', f.note], ['Recorded by', await parts.by(f)]]), actions),
    { message, back: () => back(), narrow: true });
  }

  // Rows for the visit they were recorded in.
  const during = async (visit, back) => (await all()).filter((f) => f.visit_id === visit.id).map((f) => row(f, back));
  return { section, questions, during };
}
