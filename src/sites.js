// Working things out about sites. No screens and no storage in here.

// Newest date first; for the same day, the one entered last.
export const byDay = (day) => (a, b) => b[day].localeCompare(a[day]) || b.created_at.localeCompare(a.created_at);
export const byNewest = byDay('counted_on');

export function currentCounts(counts) {
  const now = new Map();
  for (const c of counts) {
    if (c.archived_at) continue;
    const best = now.get(c.apiary_id);
    if (!best || byNewest(c, best) < 0) now.set(c.apiary_id, c);
  }
  return now;
}

const RAD = Math.PI / 180;
export function distanceKm(a, b) {
  const x = Math.sin(((b.lat - a.lat) * RAD) / 2) ** 2
    + Math.cos(a.lat * RAD) * Math.cos(b.lat * RAD) * Math.sin(((b.lng - a.lng) * RAD) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(x));
}
export function sayDistance(km) {
  if (km < 0.05) return 'here';
  if (km < 0.995) return `${Math.round(km * 100) * 10} m`;
  return km < 10 ? `${km.toFixed(1)} km` : `${Math.round(km)} km`;
}

export const placed = (s) => s.lat !== null && s.lat !== undefined;
const names = new Intl.Collator('mi', { sensitivity: 'base', numeric: true });
export function sortSites(sites, from) {
  const far = (s) => (from && placed(s) ? distanceKm(from, s) : Infinity);
  return [...sites].sort((a, b) => {
    const [x, y] = [far(a), far(b)];
    return x === y ? names.compare(a.site_name, b.site_name) : x - y;
  });
}

// So "nga" finds "Ngā".
const plain = (t) => String(t ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
export const same = (a, b) => String(a ?? '').trim().toLowerCase() === String(b ?? '').trim().toLowerCase();
export function matches(site, search) {
  const text = plain(`${site.site_name} ${site.apiary_number} ${site.source}`);
  return plain(search).split(/\s+/).every((word) => text.includes(word));
}

// "-38.5012, 177.1034", as copied from a map. Returns {lat, lng}, both null if
// blank, or {error}.
export function readGps(text) {
  if (!text.trim()) return { lat: null, lng: null };
  const parts = text.trim().split(/[\s,]+/).map(Number);
  if (parts.length !== 2 || parts.some((n) => !Number.isFinite(n))) return { error: 'Enter GPS as two numbers, like -38.5012, 177.1034.' };
  const [lat, lng] = parts;
  const inNz = (a, b) => a > -53 && a < -33.5 && (b > 165 || b < -175) && Math.abs(b) <= 180;
  if (inNz(lat, lng)) return { lat, lng };
  if (inNz(-lat, lng)) return { error: 'The first GPS number needs a minus in front for New Zealand.' };
  if (inNz(lng, lat)) return { error: 'Those GPS numbers look the other way round. Put the one with the minus first.' };
  return { error: "That GPS position isn't in New Zealand. Check the numbers." };
}

export const isoDay = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
// Whole days from one date to another, unaffected by daylight saving.
export const daysBetween = (from, to) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000);
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export function sayDay(iso) { const [y, m, d] = iso.split('-').map(Number); return `${d} ${MONTHS[m - 1]} ${y}`; }
export const sayHives = (n) => (n === 1 ? '1 hive' : `${n} hives`);
