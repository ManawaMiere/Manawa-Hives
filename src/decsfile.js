// The spreadsheet that takes harvests to Harvest Decs, and what has changed
// here since. Harvest Decs refuses a harvest it already has, so a correction
// made after the import has to be put right there by hand. Each file's lines
// are kept as they were sent, which is how the app knows.
import { writeSheets } from './excel.js';
import { makeParts } from './parts.js';
import { isoDay, sayDay } from './sites.js';

const EXPORTS = 'hive_exports';
const BY_HAND = 'Corrected by hand in Harvest Decs';
const MOST = 2000; // the database refuses more in one file

// The headings Harvest Decs looks for, on row 3 of each of three sheets. It
// needs all three to use the import that checks every row.
const COLUMNS = [['Harvest Row #', (l, i) => i + 1], ['Pallet ID', (l) => l.pallet], ['Harvest Date', (l) => l.date], ['Source', (l) => l.source], ['Apiary Number', (l) => l.number], ['Site Name', (l) => l.site],
  ['Honey Type', (l) => l.honey], ['Blend Honey Type', (l) => l.blend], ['Box Type', (l) => l.box], ['Number of Boxes', (l) => l.boxes], ['Number of Hives', (l) => l.hives], ['Quarantine', (l) => (l.quarantine ? 'Yes' : 'No')],
  ['RMP Identifier', (l) => l.rmp], ['Hive Harvest ID', (l) => l.id], ['Notes', (l) => l.note]];
const EXTRACTION = ['Extraction Row #', 'Linked Harvest Row #', 'Tank Number', 'Extraction Date', 'Boxes Extracted', 'Boxes Not Extracted', 'Reason / Notes'];
const WEIGHT = ['Linked Extraction Row #', 'Full Box Weight (kg)', 'Wet Box Weight (kg)'];

export const makeFile = (name, lines) => writeSheets([
  ['Harvest Data', [['Harvests from Manawa Hives'], [name], COLUMNS.map(([heading]) => heading), ...lines.map((l, i) => COLUMNS.map(([, value]) => value(l, i)))]],
  ['Extraction Data', [[], [], EXTRACTION]], ['Weight Data', [[], [], WEIGHT]]]);

// A harvest as a file says it.
const lineOf = (x, site) => ({ id: x.id, date: x.harvested_on, source: site.source, number: site.apiary_number, site: site.site_name, honey: x.honey_type, blend: x.blend || null, box: x.box_type, boxes: x.boxes, hives: x.hives ?? null,
  pallet: x.pallet || null, quarantine: Boolean(x.quarantine), rmp: x.rmp_id, note: x.note || null });
const COMPARED = [['date', 'Date'], ['source', 'Source'], ['number', 'Apiary number'], ['site', 'Site name'], ['honey', 'Honey type'], ['blend', 'Blend'], ['box', 'Box type'], ['boxes', 'Boxes'], ['hives', 'Hives'], ['pallet', 'Pallet ID'], ['quarantine', 'Quarantine'], ['rmp', 'RMP ID'], ['note', 'Note']];
const words = (v) => (v === null || v === undefined || v === '' ? 'blank' : v === true ? 'Yes' : v === false ? 'No' : String(v));
const differences = (was, now) => COMPARED.filter(([k]) => (was[k] ?? null) !== (now[k] ?? null)).map(([k, label]) => `${label}: ${words(was[k])} is now ${words(now[k])}`);

// What Harvest Decs was last told about each harvest: id to line.
export function sentLines(exports) {
  const sent = new Map();
  for (const e of [...exports].sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id))) for (const l of e.lines) sent.set(l.id, l);
  return sent;
}
const sayLines = (n) => (n === 1 ? '1 line' : `${n} lines`);
const order = (a, b) => a.date.localeCompare(b.date) || a.site.localeCompare(b.site, 'mi') || (a.pallet || '').localeCompare(b.pallet || '', 'en', { numeric: true });

// app: { store, me, device, lists, syncState(), openHarvest(x, back) }
export function decsScreens(ui, app) {
  const { h, button, field, form, screen, working } = ui;
  const parts = makeParts(ui, app);
  const title = (l) => `${l.boxes === 1 ? '1 box' : `${l.boxes} boxes`} ${l.honey}`;
  const small = (l) => [sayDay(l.date), l.site, l.box, l.pallet && `Pallet ${l.pallet}`].filter(Boolean).join(' · ');

  // Every harvest as { x, line, why }, where "why" says what stops it going.
  async function gather() {
    const sites = new Map((await app.store().list('hive_apiaries')).map((s) => [s.id, s]));
    return Promise.all((await app.store().list('hive_harvests')).filter((x) => sites.has(x.apiary_id)).map(async (x) => {
      const line = lineOf(x, sites.get(x.apiary_id));
      const why = [!line.pallet && 'No pallet ID.', !await app.lists.has('honey_type', line.honey) && `"${line.honey}" isn't in the honey types list.`,
        line.blend && !await app.lists.has('blend', line.blend) && `"${line.blend}" isn't in the blends list.`].filter(Boolean).join(' ');
      return { x, line, why };
    }));
  }
  const files = async () => (await app.store().list(EXPORTS)).filter((e) => !e.archived_at);

  // Recorded first, then downloaded, so a failed download can be repeated.
  async function send(lines, back) {
    const now = new Date();
    const name = `Manawa-Hives-Harvests_${isoDay(now)}_${String(now.getHours()).padStart(2, '0')}${String(now.getMinutes()).padStart(2, '0')}.xlsx`;
    const sorted = [...lines].sort(order);
    const bytes = makeFile(name, sorted);
    await app.store().save(EXPORTS, { file_name: name, lines: sorted });
    await main(back, await download(name, bytes, `${name} has ${sayLines(sorted.length)}. In Harvest Decs, open the Harvest tab and import it.`));
  }
  async function download(name, bytes, good) {
    try { await app.device.save(name, bytes); return { text: good, good: true }; } catch (e) {
      if (e.name !== 'AbortError') console.error('Could not download', e);
      return { text: "The file couldn't be downloaded. It is safe in the list under Files made. Open it there to try again." };
    }
  }

  async function main(back, message) {
    const all = await gather();
    const made = await files();
    const sent = sentLines(made);
    const again = (said) => main(back, said);
    const fresh = all.filter((a) => !a.x.archived_at && !sent.has(a.x.id));
    const seen = new Set([...sent.values()].map((l) => [l.source, l.number, l.site].join(' · ')));

    const changed = all.filter((a) => sent.has(a.x.id)).map((a) => {
      const was = sent.get(a.x.id);
      if (a.x.archived_at) return was.removed ? null : { was, now: { ...was, removed: true }, what: ['Removed here. Delete it in Harvest Decs too.'] };
      const what = differences(was, a.line);
      return what.length ? { was, now: a.line, what } : null;
    }).filter(Boolean);

    const from = field('From', { type: 'date' });
    const to = field('To', { type: 'date' });
    const body = h('div', {});
    const item = (a, why) => parts.line(title(a.line), [small(a.line), why && h('span', { class: 'late' }, ` ${why}`)], `Harvest ${title(a.line)}, ${small(a.line)}`, () => app.openHarvest(a.x, again));
    function fill() {
      const within = fresh.filter((a) => (!from.input.value || a.line.date >= from.input.value) && (!to.input.value || a.line.date <= to.input.value)).sort((a, b) => order(a.line, b.line));
      const ready = within.filter((a) => !a.why);
      const fixing = within.filter((a) => a.why);
      const places = [...new Set(ready.map(({ line: l }) => [l.source, l.number, l.site].join(' · ')))].filter((p) => !seen.has(p));
      const go = ready.length > 0 && button(`Make file (${sayLines(ready.length)})`, () => working(go, say, async () => {
        if (ready.length > MOST) { say(`A file holds ${MOST} lines. Choose fewer days.`); return; }
        await send(ready.map((a) => a.line), back);
      }), 'gold');
      body.replaceChildren(...[
        fixing.length > 0 && h('div', { class: 'card fixing' }, h('h2', {}, `Needs fixing (${fixing.length})`), h('ul', { class: 'people' }, fixing.map((a) => item(a, a.why)))),
        places.length > 0 && h('div', { class: 'card tip check-sites' }, h('p', {}, h('b', {}, 'Check these sites first')), h('p', {}, 'They have not been in a file before. Harvest Decs must have each one with the same source, number and name. It adds a new site if it does not know the number.'), h('ul', {}, places.map((p) => h('li', {}, p)))),
        h('div', { class: 'card ready' }, h('h2', {}, ready.length ? `Ready (${ready.length})` : 'Nothing new to send'), go, ready.length > 0 && h('ul', { class: 'people' }, ready.map((a) => item(a)))),
      ].filter(Boolean));
    }
    from.input.addEventListener('input', fill); to.input.addEventListener('input', fill);

    const done = (c) => { const b = button('Done in Harvest Decs', () => working(b, say, async () => {
      await app.store().save(EXPORTS, { file_name: BY_HAND, lines: [c.now] });
      await again({ text: 'Marked as done.', good: true });
    })); return b; };
    const mine = made.filter((e) => e.file_name !== BY_HAND).sort((a, b) => b.created_at.localeCompare(a.created_at));
    const team = new Map(((await app.store().meta('members')) || []).map((m) => [m.user_id, m.display_name]));
    const say = screen('File for Harvest Decs', h('div', {},
      app.syncState() === 'offline' && h('div', { class: 'card tip' }, h('p', {}, 'No signal. Harvests other people have saved, and files other managers have made, may be missing here.')),
      changed.length > 0 && h('div', { class: 'card changed' }, h('h2', {}, `Changed since the file (${changed.length})`), h('p', { class: 'hint' }, 'Harvest Decs will not take these again. Correct each one there by hand, then press Done.'),
        changed.map((c) => h('div', { class: 'change' }, h('b', {}, title(c.was)), h('p', { class: 'hint' }, small(c.was)), c.what.map((w) => h('p', {}, w)), done(c)))),
      fresh.length > 0 && h('div', { class: 'card' }, h('p', { class: 'hint' }, 'Harvested between these dates. Leave them blank for everything not sent yet.'), h('div', { class: 'pair' }, from.el, to.el)), body,
      mine.length > 0 && h('div', { class: 'card files' }, h('h2', {}, 'Files made'), h('ul', { class: 'people' }, mine.map((e) => parts.line(e.file_name, [sayDay(isoDay(new Date(e.created_at))), sayLines(e.lines.length), e.created_by ? team.get(e.created_by) : app.me().display_name].filter(Boolean).join(' · '), `File ${e.file_name}`, () => file(e, back)))))),
    { message, back: () => back(), narrow: true });
    fill();
  }

  // Rows are numbered as in the file, where lines start on row 4.
  // One file: the same again, or some of its lines in a new one.
  async function file(e, back) {
    const now = new Map((await gather()).map((a) => [a.x.id, a]));
    const ticks = e.lines.map((l, i) => { const a = now.get(l.id); const t = field(`Row ${i + 4}: ${title(l)}, ${small(l)}`, { type: 'checkbox', disabled: !a || Boolean(a.x.archived_at || a.why) }); return { a, ...t }; });
    const same = button('Download again', () => working(same, say, async () => { const said = await download(e.file_name, makeFile(e.file_name, e.lines), 'Downloaded.'); say(said.text, said.good); }), 'gold');
    const go = button('Make a new file with the ticked lines', () => working(go, say, async () => {
      const lines = ticks.filter((t) => t.input.checked).map((t) => t.a.line);
      if (!lines.length) { say('Tick the lines Harvest Decs refused.'); return; }
      await send(lines, back);
    }));
    const say = screen(e.file_name, h('div', {}, h('div', { class: 'card' }, h('p', { class: 'hint' }, 'The same file, exactly as it was made.'), same),
      h('div', { class: 'card again' }, h('h2', {}, 'If Harvest Decs refused some lines'), h('p', { class: 'hint' }, 'Harvest Decs gives the row number of each. Fix them, tick only those, and make a new file. Lines it already has can only be corrected there.'), ticks.map((t) => t.el), go)), { back: () => main(back), narrow: true });
  }

  return { main };
}
