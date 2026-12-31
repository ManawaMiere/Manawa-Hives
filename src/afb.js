// AFB finds. The law gives 7 days from knowing it is AFB to report it to NZBB
// and to destroy the hives. The app counts the days and says who should act.
// It never reports anything itself.
import { blank, known, makeParts } from './parts.js';
import { byDay, daysBetween, isoDay, sayDay } from './sites.js';

const FINDS = 'hive_afb';
const DAYS = 7;
const YEAR = 365;
// As on NZBB's report form.
const HOW_BAD = [['light', 'Light: 1 or 2 cells'], ['moderate', 'Moderate: 1 to 4 frames'], ['heavy', 'Heavy: 5 or more frames']];
const NAMES = { suspected: 'AFB suspected', confirmed: 'AFB confirmed', ruled_out: 'Not AFB' };

// Days left to act on a confirmed find: 0 on the last day, below 0 once late.
export const left = (f, today = isoDay()) => DAYS - daysBetween(f.known_on, today);
const sayLeft = (n) => (n < 0 ? `Overdue by ${n === -1 ? '1 day' : `${-n} days`}` : n === 0 ? 'due today' : n === 1 ? '1 day left' : `${n} days left`);
const isOpen = (f) => !f.archived_at && (f.stage === 'suspected' || (f.stage === 'confirmed' && !(f.destroyed_on && f.reported_on)));

// app: { store, me, hiveName(hive), hiveHub(), report(find, back) }
export function afbScreens(ui, app) {
  const { h, button, field, form, submit, screen, working } = ui;
  const parts = makeParts(ui, app);
  const all = async () => (await app.store().list(FINDS)).filter((f) => !f.archived_at);
  const openAt = async (siteId) => (await all()).filter((f) => f.apiary_id === siteId && isOpen(f));

  // What still has to be done, as lines of text.
  function status(f) {
    if (f.stage === 'suspected') {
      const ago = daysBetween(f.suspected_on, isoDay());
      return [`Suspected ${ago < 1 ? 'today' : ago === 1 ? 'yesterday' : `${ago} days ago`}. A manager needs to confirm it or rule it out.`];
    }
    if (f.stage === 'ruled_out') return ['It was not AFB.'];
    return [!f.destroyed_on && `Destroy: ${sayLeft(left(f))}`, !f.reported_on && `Report to NZBB: ${sayLeft(left(f))}`].filter(Boolean);
  }
  const urgent = (f) => f.stage === 'confirmed' && isOpen(f) && left(f) <= 2;
  const row = async (f, back) => {
    const { words, hive, site } = await parts.place(f);
    return parts.line(NAMES[f.stage], [`${words}. `, ...status(f).map((t) => h('span', { class: `need${urgent(f) ? ' late' : ''}` }, `${t} `))],
      [NAMES[f.stage], hive && app.hiveName(hive), site?.site_name].filter(Boolean).join(', '), () => open(f, back));
  };

  // For Home: everything open, the nearest deadline first. Nothing is ever
  // dropped for being old.
  async function due(back) {
    const list = (await all()).filter(isOpen).sort((a, b) => (a.stage === 'confirmed' ? left(a) : 9999) - (b.stage === 'confirmed' ? left(b) : 9999) || a.suspected_on.localeCompare(b.suspected_on));
    return list.length ? h('div', { class: 'card alarm afb-due' }, h('h2', {}, 'AFB'), h('ul', { class: 'people' }, await Promise.all(list.map((f) => row(f, back))))) : null;
  }

  // At the top of a site's page, and of each hive there: gear moves between
  // hives, so one find concerns them all.
  async function banner(site, hive, back) {
    const list = await openAt(site.id);
    return list.length ? h('div', { class: 'card alarm afb' }, h('p', {}, h('b', {}, "Don't move hives or gear away from this site")), h('ul', { class: 'people' }, await Promise.all(list.map((f) => row(f, back))))) : null;
  }
  // Before moving a hive, or harvesting.
  async function warning(site) {
    return (await openAt(site.id)).length ? h('div', { class: 'card alarm' }, h('p', {}, h('b', {}, `There is an open AFB find at ${site.site_name}`)), h('p', {}, 'Ask a manager before you move any hives, honey or gear.')) : null;
  }
  // Whether honey from here needs someone to think about quarantine.
  const recent = async (site) => (await all()).some((f) => f.apiary_id === site.id && f.stage !== 'ruled_out' && (isOpen(f) || daysBetween(f.known_on || f.suspected_on, isoDay()) <= YEAR));

  async function section(site, back) {
    const here = (await all()).filter((f) => f.apiary_id === site.id);
    const past = here.filter((f) => !isOpen(f)).sort(byDay('suspected_on'));
    const start = parts.canRecord(site) && !here.some(isOpen) && button('AFB suspected here', () => edit(site, null, null, back));
    if (!past.length && !start) return null;
    return h('div', { class: 'card' }, h('h2', {}, 'AFB'), past.length > 0 && h('details', {}, h('summary', {}, `Past AFB finds (${past.length})`), h('ul', { class: 'people' }, await Promise.all(past.map((f) => row(f, back))))), start);
  }

  // On a visit where AFB was suspected: its find, or a way to start one.
  async function offer(site, hive, visit, back) {
    const here = (await all()).filter((f) => f.apiary_id === site.id);
    const f = here.find(isOpen) || here.find((x) => x.suspected_on === visit.visited_on);
    if (f) return button('See the AFB find', () => open(f, back), 'gold');
    return parts.canRecord(site) && button('Start an AFB find', () => edit(site, hive, null, back, { suspected_on: visit.visited_on }), 'gold');
  }

  // "stage" is what the find becomes when saved.
  async function edit(site, hive, f, back, { suspected_on: from, stage = f?.stage || 'suspected' } = {}) {
    const sure = stage === 'confirmed';
    const date = (label, value) => parts.box(label, value, { type: 'date', max: isoDay() });
    const suspected = date('Date suspected', f?.suspected_on || from || isoDay());
    // Left blank on purpose: the deadlines run from it.
    const knew = sure && date('Date you knew it was AFB', f?.known_on);
    const hives = parts.box(sure ? 'Hives with AFB' : 'Hives you suspect', f?.hives ?? (hive ? 1 : ''), { inputmode: 'numeric', maxlength: '4' });
    const bad = sure && parts.choices('How bad', HOW_BAD, f?.severity ? [f.severity] : []);
    const robbed = sure && parts.choices('Robbed out', [[true, 'Yes'], [false, 'No']], known(f?.robbed_out) ? [f.robbed_out] : []);
    const source = sure && parts.box('Possible source', f?.source_note, { maxlength: '2000' });
    const destroyed = f?.destroyed_on && date('Date destroyed', f.destroyed_on);
    const reported = f?.reported_on && date('Date reported', f.reported_on);
    const who = f?.reported_on && parts.box('Reported by', f.reported_by, { maxlength: '100' });
    const notes = field('Notes', { maxlength: '5000', rows: '3' }, 'textarea');
    notes.input.value = f?.notes || '';
    const go = submit('Save find');
    const say = screen(f && sure && f.stage !== 'confirmed' ? 'Confirm AFB' : f ? 'Change find' : 'AFB suspected', form(() => working(go, say, async () => {
      const today = isoDay();
      const n = parts.hiveCount(hives.input);
      const [s, k, d, r] = [suspected, knew, destroyed, reported].map((x) => (x ? x.input.value : null));
      const error = !s ? 'Enter the date it was suspected.' : knew && !k ? 'Enter the date you knew it was AFB.'
        : [s, k, d, r].some((x) => x && x > today) ? "A date can't be in the future."
        : k && k < s ? 'The date you knew is before the date suspected.'
        : (sure && !n) || n === 0 || Number.isNaN(n) ? 'Hives must be a whole number from 1 to 2000.'
        : destroyed && (!d || d < s) ? 'The date destroyed is blank or before the date suspected.'
        : reported && (!r || r < k) ? 'The date reported is blank or before the date you knew.'
        : who && !who.input.value.trim() ? 'Enter who reported it.' : null;
      if (error) { say(error); return; }
      const saved = await app.store().save(FINDS, { ...(f ? { id: f.id } : { apiary_id: site.id, hive_id: hive?.id || null, known_on: null, destroyed_on: null, reported_on: null, reported_by: null }), stage, suspected_on: s, hives: n, notes: blank(notes.input.value),
        ...(sure && { known_on: k, severity: bad.value()[0] ?? null, robbed_out: robbed.value()[0] ?? null, source_note: blank(source.input.value) }),
        ...(d && { destroyed_on: d }), ...(r && { reported_on: r, reported_by: who.input.value.trim() }) });
      const done = { text: 'Saved.', good: true };
      if (f) await open(saved, back, done); else await back({ text: 'Saved. Tell a manager today.', good: true });
    }), h('p', { class: 'hint' }, [hive && app.hiveName(hive), site.site_name].filter(Boolean).join(', ')), suspected.el,
    knew && knew.el, knew && h('p', { class: 'hint tight' }, 'The 7 days to report it and to destroy the hives count from this day.'),
    hives.el, bad && bad.el, robbed && robbed.el, source && source.el, destroyed && destroyed.el, reported && reported.el, who && who.el, notes.el, go),
    { back: () => (f ? open(f, back) : back()), narrow: true, typing: true });
  }

  // One date, and for reporting, who did it.
  function record(f, back, reporting) {
    const day = parts.box(reporting ? 'Date reported' : 'Date destroyed', isoDay(), { type: 'date', max: isoDay() });
    const who = reporting && parts.box('Reported by', app.me().display_name, { maxlength: '100' });
    const go = submit('Save');
    const say = screen(reporting ? 'Record reported' : 'Record destroyed', h('div', {},
      reporting && h('div', { class: 'card tip' }, h('p', {}, h('b', {}, 'Report it in HiveHub first')), h('p', {}, "This app doesn't send anything. Come back here once NZBB has it."), app.hiveHub()),
      form(() => working(go, say, async () => {
        const d = day.input.value;
        const error = !d ? 'Enter the date.' : d > isoDay() ? "The date can't be in the future."
          : reporting && d < f.known_on ? 'That is before the date you knew.' : !reporting && d < f.suspected_on ? 'That is before the date suspected.'
          : who && !who.input.value.trim() ? 'Enter who reported it.' : null;
        if (error) { say(error); return; }
        await open(await app.store().save(FINDS, { id: f.id, ...(reporting ? { reported_on: d, reported_by: who.input.value.trim() } : { destroyed_on: d }) }), back, { text: 'Saved.', good: true });
      }), day.el, who && who.el, !reporting && h('p', { class: 'hint' }, 'Also mark the hive as dead if it has its own record, and add a new count for the site.'), go)),
    { back: () => open(f, back), narrow: true, typing: true });
  }

  async function open(old, back, message) {
    const f = await app.store().get(FINDS, old.id);
    const { site, hive, words } = await parts.place(f);
    const manager = parts.manager();
    const set = async (change, text) => { await app.store().save(FINDS, { id: f.id, ...change }); await open(f, back, { text, good: true }); };
    let say;
    const asking = h('div', {});
    const ruleOut = () => {
      const yes = button('Yes, it is not AFB', () => working(yes, say, () => set({ stage: 'ruled_out' }, 'Marked as not AFB.')));
      asking.replaceChildren(h('div', { class: 'card ask' }, h('p', {}, 'The warnings for this site will stop.'), yes, button('Cancel', () => asking.replaceChildren(), 'plain')));
      yes.focus();
    };
    const mine = manager || (parts.mine(f) && f.stage === 'suspected');
    const actions = parts.actions(f, FINDS, 'find', [
      manager && f.stage === 'suspected' && button('Confirm AFB', () => edit(site, hive, f, back, { stage: 'confirmed' }), 'gold'),
      manager && f.stage === 'confirmed' && !f.destroyed_on && button('Record destroyed', () => record(f, back, false), 'gold'),
      manager && f.stage === 'confirmed' && !f.reported_on && button('Record reported', () => record(f, back, true), 'gold'),
      manager && f.stage === 'confirmed' && button('HiveHub report sheet', () => app.report(f, () => open(f, back))),
      manager && f.stage !== 'ruled_out' && button('Not AFB', ruleOut),
      manager && f.stage === 'ruled_out' && button('Open it again', () => set({ stage: f.known_on ? 'confirmed' : 'suspected' }, 'Open again.')),
      mine && f.stage !== 'ruled_out' && button('Change find', () => edit(site, hive, f, back)),
    ], { say: () => say, back });
    const todo = status(f);
    say = screen(NAMES[f.stage], h('div', {}, h('p', { class: 'under' }, words),
      h('div', { class: `card${isOpen(f) ? ' alarm' : ''}` }, todo.length ? todo.map((t) => h('p', { class: urgent(f) ? 'late' : '' }, h('b', {}, t))) : h('p', { class: 'big' }, 'Closed'), isOpen(f) && f.stage === 'confirmed' && app.hiveHub()),
      parts.facts([['Suspected', sayDay(f.suspected_on)], ['Knew it was AFB', f.known_on && sayDay(f.known_on)], ['Hives', known(f.hives) && String(f.hives)], ['How bad', HOW_BAD.find(([v]) => v === f.severity)?.[1]], ['Robbed out', known(f.robbed_out) && (f.robbed_out ? 'Yes' : 'No')],
        ['Possible source', f.source_note], ['Destroyed', f.destroyed_on && sayDay(f.destroyed_on)], ['Reported to NZBB', f.reported_on && `${sayDay(f.reported_on)}, by ${f.reported_by}`], ['Notes', f.notes], ['Recorded by', await parts.by(f)]]), asking, actions),
    { message, back: () => back(), narrow: true });
  }

  // Rows for another screen. Not reported yet first, then the newest.
  const list = async (keep, back) => Promise.all((await all()).filter(keep).sort((a, b) => Number(Boolean(a.reported_on)) - Number(Boolean(b.reported_on)) || byDay('suspected_on')(a, b)).map((f) => row(f, back)));
  return { list, due, banner, warning, recent, section, offer };
}
