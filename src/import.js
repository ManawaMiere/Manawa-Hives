// Turns the rows of the site list into sites, and says what is wrong with any
// it can't use. Changes nothing itself.
import { readGps, same } from './sites.js';

// Heading in the sheet, column in the database, longest allowed.
const COLUMNS = [
  ['Source', 'source', 200, true], ['Apiary number', 'apiary_number', 50, true], ['Site name', 'site_name', 200, true],
  ['Access notes', 'access_notes', 5000], ['Landowner', 'landowner_name', 200], ['Landowner phone', 'landowner_phone', 50],
  ['Address', 'address', 500], ['HiveHub reference', 'hivehub_ref', 100],
];
const KEYS = ['source', 'apiary_number', 'site_name'];
const sameSite = (a, b) => KEYS.every((k) => same(a[k], b[k]));

// have: every site already in the app, archived ones too.
// Returns { add: [site], here: how many are already in the app, skip: [{row, name, why}] }.
export function planImport(rows, have) {
  const top = rows.findIndex((r) => r.cells.some((c) => same(c, 'Site name')));
  const headings = top < 0 ? [] : rows[top].cells;
  const at = (name) => headings.findIndex((h) => same(h, name));
  const missing = ['Source', 'Apiary number', 'Site name', 'In use'].filter((n) => at(n) < 0);
  if (missing.length) throw new Error(`The sheet needs these column headings: ${missing.join(', ')}.`);

  const plan = { add: [], here: 0, skip: [] };
  const seen = [];
  for (const { number, cells } of rows.slice(top + 1)) {
    const get = (name) => (at(name) < 0 ? '' : String(cells[at(name)] ?? '').trim());
    if (COLUMNS.every(([name]) => !get(name))) continue;
    const site = Object.fromEntries(COLUMNS.map(([name, key]) => [key, get(name) || null]));
    const gps = readGps(get('GPS'));
    const inUse = get('In use').toLowerCase();
    const twin = seen.find((s) => sameSite(s.site, site));
    const lacking = COLUMNS.filter(([, key, , needed]) => needed && !site[key]).map(([name]) => name);
    const long = COLUMNS.find(([, key, most]) => site[key]?.length > most);
    const why = (lacking.length && `${lacking.join(' and ')} ${lacking.length > 1 ? 'are' : 'is'} missing.`)
      || (long && `${long[0]} is too long.`) || (!['yes', 'no'].includes(inUse) && '"In use" must be Yes or No.') || gps.error
      || (twin && `Same site as row ${twin.number}.`);
    if (why) { plan.skip.push({ row: number, name: site.site_name || '', why }); continue; }
    seen.push({ number, site });
    if (have.some((s) => sameSite(s, site))) plan.here += 1;
    else plan.add.push({ ...site, lat: gps.lat, lng: gps.lng, active: inUse === 'yes' });
  }
  return plan;
}
