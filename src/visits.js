// Visits: what was found at a site, or in one hive. Only the date is needed,
// so a quick look can be recorded in a few seconds.
import { blank, known, makeParts } from './parts.js';
import { byDay, isoDay, sayDay } from './sites.js';

const VISITS = 'hive_visits';
const FEW = 5;

// Asked about a single hive only: [column, question, answers, how it reads later].
export const QUESTIONS = [
  ['queen', 'Queen', [['seen', 'Seen'], ['not_seen', 'Not seen']], (a) => `Queen ${a.toLowerCase()}`],
  ['eggs', 'Eggs', [['yes', 'Yes'], ['no', 'No']], (a) => (a === 'Yes' ? 'Eggs seen' : 'No eggs')],
  ['brood', 'Brood', [['good', 'Good'], ['patchy', 'Patchy'], ['none', 'None']], (a) => (a === 'None' ? 'No brood' : `Brood ${a.toLowerCase()}`)],
  ['strength', 'Strength', [1, 2, 3, 4, 5].map((n) => [n, String(n)]), (a) => `Strength ${a} of 5`],
  ['temper', 'Temperament', [['calm', 'Calm'], ['nervous', 'Nervous'], ['aggressive', 'Aggressive']], (a) => a],
  ['stores', 'Stores', [['good', 'Good'], ['low', 'Low'], ['none', 'None']], (a) => (a === 'None' ? 'No stores' : `Stores ${a.toLowerCase()}`)],
];
export const isAfb = (name) => /\bafb\b|foul ?brood/i.test(name);
const sayChecked = (n) => (n === 1 ? '1 hive checked' : `${n} hives checked`);

// app: { store, me, hiveHub(), lists, treatments, feeds, photos, afb, hiveName(hive), watch(site, done) }
export function visitScreens(ui, app) {
  const { h, button, field, form, submit, screen, working } = ui;
  const { choices, ...parts } = makeParts(ui, app);
  const found = (v) => QUESTIONS.filter(([key]) => known(v[key])).map(([key, , answers, say]) => say(answers.find(([value]) => value === v[key])?.[1] ?? String(v[key])));
  const summary = (v) => [known(v.hives_checked) && sayChecked(v.hives_checked), v.problems?.join(', '), ...found(v)].filter(Boolean).join(' · ');

  const afbNote = (find) => h('div', { class: 'card tip' }, h('p', {}, h('b', {}, 'Tell a manager today')),
    h('p', {}, 'If it is AFB, it must be reported to NZ Bee Health & Biosecurity (NZBB) in HiveHub within 7 days of knowing. The infected hives must be destroyed within 7 days too.'), find, app.hiveHub());

  // The visits part of a site's page, or of one hive's page. "back" returns
  // to that page, with a message to show.
  async function section(site, hive, back) {
    const hives = new Map((await app.store().list('hive_hives')).map((x) => [x.id, x]));
    const all = (await app.store().list(VISITS)).filter((v) => !v.archived_at && (hive ? v.hive_id === hive.id : v.apiary_id === site.id)).sort(byDay('visited_on'));
    const [treated, fed] = await Promise.all(['hive_treatments', 'hive_feeds'].map(async (t) => new Set((await app.store().list(t)).filter((r) => !r.archived_at).map((r) => r.visit_id))));
    const photos = await app.photos.counts();
    const list = h('ul', { class: 'people visits' });
    const fill = (some) => list.replaceChildren(...some.map((v) => {
      const day = sayDay(v.visited_on);
      const one = !hive && v.hive_id && hives.has(v.hive_id) && app.hiveName(hives.get(v.hive_id));
      return parts.line(day, [one, [summary(v), treated.has(v.id) && 'Treated', fed.has(v.id) && 'Fed', photos.has(v.id) && (photos.get(v.id) === 1 ? '1 photo' : `${photos.get(v.id)} photos`)].filter(Boolean).join(' · ') || (v.notes ? 'Notes only' : 'Nothing noted')].filter(Boolean).join(' · '), `Visit ${day}${one ? `, ${one}` : ''}`, () => open(v, back));
    }));
    fill(all.slice(0, FEW));
    const more = all.length > FEW && button(`Show all ${all.length} visits`, () => { fill(all); more.remove(); list.children[FEW].firstChild.focus(); }, 'plain');
    return h('div', { class: 'card' }, h('h2', {}, all.length ? 'Visits' : 'No visits yet'), parts.canRecord(site, hive) && button('Record visit', () => edit(site, hive, null, back), 'gold'), all.length > 0 && list, more);
  }

  // One visit in full.
  async function open(v, back, message) {
    const { site, hive, words } = await parts.place(v);
    const again = (said) => open(v, back, said);
    const also = [...await app.treatments.during(v, again), ...await app.feeds.during(v, again)];
    let say;
    const actions = parts.actions(v, VISITS, 'visit', [parts.mine(v) && button('Correct visit', () => edit(site, hive, v, back, also.length > 0))],
      { say: () => say, back, warning: also.length ? ' The treatment or feed recorded with it will stay.' : '' });
    say = screen(`Visit, ${sayDay(v.visited_on)}`, h('div', {}, h('p', { class: 'under' }, words), v.problems?.some(isAfb) && afbNote(await app.afb.offer(site, hive, v, again)),
      parts.facts([['Hives checked', known(v.hives_checked) && String(v.hives_checked)], ['Problems', v.problems?.join(', ')],
        ...QUESTIONS.map(([key, question, answers]) => [question, known(v[key]) && `${answers.find(([value]) => value === v[key])?.[1] ?? v[key]}${key === 'strength' ? ' of 5' : ''}`]),
        ['Notes', v.notes], ['Recorded by', await parts.by(v)]]),
      also.length > 0 && h('div', { class: 'card' }, h('h2', {}, 'Done on this visit'), h('ul', { class: 'people ordered' }, also)), await app.photos.section(v, again), actions), { message, back: () => back(), narrow: true });
  }

  // A treatment or feed inside the visit form, there only if asked for.
  function extra(noun, title, hive, screens) {
    const el = h('div', { class: 'extra' });
    let q = null;
    const off = () => { q = null; const add = button(`Add ${noun}`, on); el.replaceChildren(add); };
    const on = async () => {
      q = await screens.questions(hive, null);
      el.replaceChildren(h('fieldset', { class: 'part' }, h('legend', {}, title), ...q.els.filter(Boolean), button(`Leave out ${noun}`, () => { off(); el.firstChild.focus(); }, 'plain')));
      el.querySelector('input').focus();
    };
    off();
    return { el, read: (day) => q?.read(day) };
  }

  async function edit(site, hive, v, back, hasMore) {
    const day = field('Date', { type: 'date', max: isoDay() });
    day.input.value = v?.visited_on || isoDay();
    const checked = !hive && field('Hives checked', { inputmode: 'numeric', autocomplete: 'off', maxlength: '5' });
    if (checked) checked.input.value = v?.hives_checked ?? '';
    const notes = field('Notes', { maxlength: '5000', rows: '3' }, 'textarea');
    notes.input.value = v?.notes || '';
    // A name that has since left the list stays on the visits that used it.
    const had = v?.problems || [];
    const names = await app.lists.names('problem');
    const warning = h('div', {});
    const warn = () => warning.replaceChildren(...(problems.value().some(isAfb) ? [afbNote()] : []));
    const problems = choices('Problems', [...names, ...had.filter((n) => !names.includes(n))].map((n) => [n, n]), had, { many: true, onchange: warn });
    warn();
    const questions = hive ? QUESTIONS.map(([key, question, answers]) => [key, choices(question, answers, known(v?.[key]) ? [v[key]] : [])]) : [];
    const treated = !v && extra('treatment', 'Treatment put in', hive, app.treatments);
    const fed = !v && extra('feed', 'Feed given', hive, app.feeds);
    const go = submit('Save visit');
    let say;

    const save = (pressed, photosNext) => working(pressed, say, async () => {
      if (!day.input.value) { say('Enter the date of the visit.'); return; }
      if (day.input.value > isoDay()) { say("The date can't be in the future."); return; }
      const typed = checked ? checked.input.value.trim() : '';
      if (typed && (!/^\d+$/.test(typed) || Number(typed) > 2000)) { say('Hives checked must be a whole number from 0 to 2000.'); return; }
      const more = v ? [] : [['hive_treatments', treated.read(day.input.value)], ['hive_feeds', fed.read(day.input.value)]].filter(([, r]) => r);
      const wrong = more.find(([, r]) => r.error);
      if (wrong) { say(wrong[1].error); return; }
      const where = { apiary_id: site.id, hive_id: hive?.id || null };
      const id = v?.id || crypto.randomUUID();
      const [saved] = await app.store().saveAll([[VISITS, { id, ...(!v && where), visited_on: day.input.value,
        hives_checked: typed ? Number(typed) : null, problems: problems.value(), notes: blank(notes.input.value),
        ...Object.fromEntries(questions.map(([key, c]) => [key, c.value()[0] ?? null])) }], ...more.map(([table, r]) => [table, { ...where, visit_id: id, ...r.row }])]);
      const done = { text: hasMore && v.visited_on !== saved.visited_on ? 'Saved. The treatment or feed recorded with it keeps its own date.' : 'Saved.', good: true };
      // Straight to the visit when AFB is suspected, where its find is started.
      if (v || photosNext || saved.problems.some(isAfb)) await open(saved, back, done); else await back(done);
    });
    // Saved first, because phones can shut the app while the camera is open.
    const goPhotos = button('Save and add photos', () => save(goPhotos, true));
    const content = form(() => save(go), h('p', { class: 'hint' }, hive ? `${app.hiveName(hive)}, ${site.site_name}` : site.site_name), day.el, checked && checked.el, ...questions.map(([, c]) => c.el), problems.el, warning,
    // Goes to another screen and comes back to this one as it was left.
    !hive && !v && button('Watch a hive', () => app.watch(site, (message) => show(message, touched))), treated && treated.el, fed && fed.el, notes.el, go, !v && goPhotos);
    let touched = false;
    content.addEventListener('input', () => { touched = true; });
    const show = (message, changed) => {
      say = screen(v ? 'Correct visit' : 'Record visit', content, { message, back: () => (v ? open(v, back) : back()), narrow: true, typing: true, touched: changed });
    };
    show();
  }

  return { section };
}
