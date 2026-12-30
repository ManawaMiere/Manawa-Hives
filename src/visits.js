// Visits: what was found at a site, or in one hive. Only the date is needed,
// so a quick look can be recorded in a few seconds.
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
const isAfb = (name) => /\bafb\b|foul ?brood/i.test(name);
const sayChecked = (n) => (n === 1 ? '1 hive checked' : `${n} hives checked`);
const known = (x) => x !== null && x !== undefined;

// app: { store, me, hiveHub(), names(kind), hiveName(hive), watch(site, done) }
export function visitScreens(ui, app) {
  const { h, button, field, form, submit, screen, working } = ui;
  const blank = (text) => text.trim() || null;
  const canAdd = () => app.me().role !== 'viewer';
  const mine = (v) => app.me().role === 'manager' || (canAdd() && (!v.created_by || v.created_by === app.me().user_id));
  const found = (v) => QUESTIONS.filter(([key]) => known(v[key])).map(([key, , answers, say]) => say(answers.find(([value]) => value === v[key])?.[1] ?? String(v[key])));
  const summary = (v) => [known(v.hives_checked) && sayChecked(v.hives_checked), v.problems?.join(', '), ...found(v)].filter(Boolean).join(' · ');

  const afbNote = () => h('div', { class: 'card tip' }, h('p', {}, h('b', {}, 'Tell a manager today')),
    h('p', {}, 'If it is AFB, the AFB Management Agency must be told in writing within 7 days of finding it.'), app.hiveHub());

  // A question answered by tapping. "many" allows several answers; a second
  // tap clears one.
  function choices(question, answers, start, { many, onchange } = {}) {
    let picked = [...start];
    const buttons = answers.map(([value, label]) => {
      const b = button(label, () => {
        const on = picked.includes(value);
        picked = many ? (on ? picked.filter((x) => x !== value) : [...picked, value]) : (on ? [] : [value]);
        show();
        b.dispatchEvent(new b.ownerDocument.defaultView.Event('input', { bubbles: true }));
        onchange?.();
      }, 'chip');
      return b;
    });
    const show = () => buttons.forEach((b, i) => b.setAttribute('aria-pressed', String(picked.includes(answers[i][0]))));
    show();
    return { el: h('fieldset', { class: 'choices' }, h('legend', {}, question), h('div', { class: 'chips' }, buttons)), value: () => answers.map(([v]) => v).filter((v) => picked.includes(v)) };
  }

  // The visits part of a site's page, or of one hive's page. "back" returns
  // to that page, with a message to show.
  async function section(site, hive, back) {
    const hives = new Map((await app.store().list('hive_hives')).map((x) => [x.id, x]));
    const all = (await app.store().list(VISITS)).filter((v) => !v.archived_at && (hive ? v.hive_id === hive.id : v.apiary_id === site.id)).sort(byDay('visited_on'));
    const list = h('ul', { class: 'people visits' });
    const fill = (some) => list.replaceChildren(...some.map((v) => {
      const day = sayDay(v.visited_on);
      const one = !hive && v.hive_id && hives.has(v.hive_id) && app.hiveName(hives.get(v.hive_id));
      return h('li', {}, h('button', { type: 'button', class: 'person visit', 'aria-label': `Visit ${day}${one ? `, ${one}` : ''}`, onclick: () => open(v, back) },
        h('span', {}, h('span', { class: 'name' }, day), h('small', {}, [one, summary(v) || (v.notes ? 'Notes only' : 'Nothing noted')].filter(Boolean).join(' · ')))));
    }));
    fill(all.slice(0, FEW));
    const more = all.length > FEW && button(`Show all ${all.length} visits`, () => { fill(all); more.remove(); list.children[FEW].firstChild.focus(); }, 'plain');
    const record = canAdd() && !site.archived_at && (!hive || hive.status === 'alive');
    return h('div', { class: 'card' }, h('h2', {}, all.length ? 'Visits' : 'No visits yet'), record && button('Record visit', () => edit(site, hive, null, back), 'gold'), all.length > 0 && list, more);
  }

  // One visit in full.
  async function open(v, back, message) {
    const site = await app.store().get('hive_apiaries', v.apiary_id);
    const hive = v.hive_id && await app.store().get('hive_hives', v.hive_id);
    const team = new Map(((await app.store().meta('members')) || []).map((m) => [m.user_id, m.display_name]));
    const fact = (label, value) => value && [h('dt', {}, label), h('dd', {}, value)];
    const facts = [fact('Hives checked', known(v.hives_checked) && String(v.hives_checked)), fact('Problems', v.problems?.join(', ')),
      ...QUESTIONS.map(([key, question, answers]) => fact(question, known(v[key]) && `${answers.find(([value]) => value === v[key])?.[1] ?? v[key]}${key === 'strength' ? ' of 5' : ''}`)),
      fact('Notes', v.notes), fact('Recorded by', v.created_by ? team.get(v.created_by) : app.me().display_name)].filter(Boolean).flat();
    const actions = h('div', { class: 'stack' });
    const show = () => actions.replaceChildren(...[
      mine(v) && button('Correct visit', () => edit(site, hive, v, back)),
      app.me().role === 'manager' && button('Remove visit', () => {
        const yes = button('Yes, remove it', () => working(yes, say, async () => {
          await app.store().save(VISITS, { id: v.id, archived_at: new Date().toISOString() });
          await back({ text: 'Visit removed.', good: true });
        }), 'danger');
        actions.replaceChildren(h('div', { class: 'card ask' }, h('p', {}, 'Only for a visit entered by mistake. It will be hidden from everyone.'), yes, button('Cancel', show, 'plain')));
        yes.focus();
      }, 'danger')].filter(Boolean));
    const say = screen(`Visit, ${sayDay(v.visited_on)}`, h('div', {}, h('p', { class: 'under' }, [hive && app.hiveName(hive), site.site_name].filter(Boolean).join(' · ')),
      v.problems?.some(isAfb) && afbNote(), h('dl', { class: 'card' }, facts), actions), { message, back: () => back(), narrow: true });
    show();
  }

  async function edit(site, hive, v, back) {
    const day = field('Date', { type: 'date', max: isoDay() });
    day.input.value = v?.visited_on || isoDay();
    const checked = !hive && field('Hives checked', { inputmode: 'numeric', autocomplete: 'off', maxlength: '5' });
    if (checked) checked.input.value = v?.hives_checked ?? '';
    const notes = field('Notes', { maxlength: '5000', rows: '3' }, 'textarea');
    notes.input.value = v?.notes || '';
    // A name that has since left the list stays on the visits that used it.
    const had = v?.problems || [];
    const names = await app.names('problem');
    const warning = h('div', {});
    const warn = () => warning.replaceChildren(...(problems.value().some(isAfb) ? [afbNote()] : []));
    const problems = choices('Problems', [...names, ...had.filter((n) => !names.includes(n))].map((n) => [n, n]), had, { many: true, onchange: warn });
    warn();
    const questions = hive ? QUESTIONS.map(([key, question, answers]) => [key, choices(question, answers, known(v?.[key]) ? [v[key]] : [])]) : [];
    const go = submit('Save visit');
    let say;

    const content = form(() => working(go, say, async () => {
      if (!day.input.value) { say('Enter the date of the visit.'); return; }
      if (day.input.value > isoDay()) { say("The date can't be in the future."); return; }
      const typed = checked ? checked.input.value.trim() : '';
      if (typed && (!/^\d+$/.test(typed) || Number(typed) > 2000)) { say('Hives checked must be a whole number from 0 to 2000.'); return; }
      const saved = await app.store().save(VISITS, { ...(v ? { id: v.id } : { apiary_id: site.id, hive_id: hive?.id || null }), visited_on: day.input.value,
        hives_checked: typed ? Number(typed) : null, problems: problems.value(), notes: blank(notes.input.value),
        ...Object.fromEntries(questions.map(([key, c]) => [key, c.value()[0] ?? null])) });
      const done = { text: 'Saved.', good: true };
      if (v) await open(saved, back, done); else await back(done);
    }), h('p', { class: 'hint' }, hive ? `${app.hiveName(hive)}, ${site.site_name}` : site.site_name), day.el, checked && checked.el, ...questions.map(([, c]) => c.el), problems.el, warning,
    // Goes to another screen and comes back to this one as it was left.
    !hive && !v && button('Watch a hive', () => app.watch(site, (message) => show(message, touched))), notes.el, go);
    let touched = false;
    content.addEventListener('input', () => { touched = true; });
    const show = (message, changed) => {
      say = screen(v ? 'Correct visit' : 'Record visit', content, { message, back: () => (v ? open(v, back) : back()), narrow: true, typing: true, touched: changed });
    };
    show();
  }

  return { section };
}
