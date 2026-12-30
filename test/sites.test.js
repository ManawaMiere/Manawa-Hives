// Working out what to show for each site. Places are invented.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const load = () => import('../src/sites.js');

test('the current count is the newest date, then the newest entry, ignoring archived ones', async () => {
  const { currentCounts } = await load();
  const c = (id, apiary_id, hive_count, counted_on, created_at, archived_at) => ({ id, apiary_id, hive_count, counted_on, created_at, archived_at });
  const now = currentCounts([c(1, 'a', 10, '2026-01-01', '5'), c(2, 'a', 12, '2026-02-01', '1'), c(3, 'a', 13, '2026-02-01', '2'), c(4, 'a', 99, '2026-03-01', '3', 'x'), c(5, 'b', 7, '2025-01-01', '1')]);
  assert.equal(now.get('a').hive_count, 13); assert.equal(now.get('b').hive_count, 7); assert.equal(now.get('z'), undefined);
});
test('distance is right to within a few percent, and reads naturally', async () => {
  const { distanceKm, sayDistance } = await load();
  const d = distanceKm({ lat: -41.2865, lng: 174.7762 }, { lat: -36.8485, lng: 174.7633 }); // Wellington to Auckland
  assert.ok(d > 480 && d < 505, String(d));
  assert.deepEqual([sayDistance(0.04), sayDistance(0.42), sayDistance(3.21), sayDistance(42.6)], ['here', '420 m', '3.2 km', '43 km']);
});
test('sorting: by name, or nearest first with unplaced sites last', async () => {
  const { sortSites } = await load();
  const s = [{ site_name: 'Zed', lat: -38, lng: 177 }, { site_name: 'ānau' }, { site_name: 'Bee 10', lat: -38.5, lng: 177 }, { site_name: 'Bee 2' }];
  assert.deepEqual(sortSites(s).map((x) => x.site_name), ['ānau', 'Bee 2', 'Bee 10', 'Zed']);
  assert.deepEqual(sortSites(s, { lat: -38.4, lng: 177 }).map((x) => x.site_name), ['Bee 10', 'Zed', 'ānau', 'Bee 2']);
});
test('search ignores macrons and capitals, and looks at name, number and source', async () => {
  const { matches } = await load();
  const s = { site_name: 'Ngā Pī', apiary_number: 'X12', source: 'Valley Farm' };
  for (const q of ['nga pi', 'x12', 'valley', 'pi x12', '']) assert.ok(matches(s, q), q);
  assert.ok(!matches(s, 'hill'));
});
test('GPS is read from what people paste, and checked to be in New Zealand', async () => {
  const { readGps } = await load();
  assert.deepEqual(readGps('-38.5012, 177.1034'), { lat: -38.5012, lng: 177.1034 });
  assert.deepEqual(readGps(' -38.5012 177.1034 '), { lat: -38.5012, lng: 177.1034 });
  assert.deepEqual(readGps('-43.95, -176.55'), { lat: -43.95, lng: -176.55 }); // Chatham Islands
  assert.deepEqual(readGps(''), { lat: null, lng: null });
  assert.match(readGps('38.5012, 177.1034').error, /minus/);
  assert.match(readGps('177.1, -38.5').error, /other way/);
  for (const bad of ['hill', '-38.5', '-33.8, 151.2']) assert.ok(readGps(bad).error, bad);
});
test('today is the date here, not in London', async () => {
  const { isoDay, sayDay } = await load();
  assert.equal(isoDay(new Date(2026, 0, 5, 1, 0)), '2026-01-05');
  assert.equal(sayDay('2026-12-05'), '5 Dec 2026');
});
