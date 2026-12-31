// The season's harvests, and the file that takes them to Harvest Decs.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { JSDOM } = require('jsdom');
const { openApp } = require('./helpers/screens');
const X = 'hive_harvests', E = 'hive_exports';
const Parser = new JSDOM('').window.DOMParser;
const SITES = [['1', 'Bee Hill', 'X1'], ['2', 'Creek', 'X2']].map(([id, site_name, apiary_number]) => ({ id, site_name, active: true, source: 'Valley', apiary_number }));
const uid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const line = (n, x) => ({ id: uid(n), apiary_id: '1', harvested_on: '2026-01-05', honey_type: 'Manuka', blend: null, box_type: 'FD', boxes: n, hives: null, pallet: `N${n}`, quarantine: false, rmp_id: 'MNZ01', note: null, created_by: 'u1', ...x });
async function start({ role = 'manager', harvests = [], exports = [], today, ...rest } = {}) {
  const saved = []; const s = await openApp({ role, rows: { hive_apiaries: SITES, [X]: harvests, [E]: exports, ...rest.rows }, device: { save: async (name, bytes) => { saved.push({ name, bytes }); } } }); s.files = saved;
  s.go = async () => { await s.press('Harvests'); await s.press('File for Harvest Decs'); }; s.part = (c) => s.doc.querySelector(`.${c}`)?.textContent || ''; return s;
}
const sheet = async (bytes, n) => { const { readSheet } = await import('../src/excel.js'); return readSheet(bytes, Parser, n); };

/* ---- The season ---- */

test('a season runs from 1 July to 30 June', async () => { const { seasonOf } = await import('../src/harvests.js'); assert.deepEqual(['2026-06-30', '2026-07-01', '2026-12-31', '2027-01-01'].map(seasonOf), ['2025/26', '2026/27', '2026/27', '2026/27']); });
test('boxes are totalled by honey type and site, with box types apart, one season at a time', async () => {
  const s = await start({ role: 'viewer', harvests: [line(5), line(3, { box_type: '3/4' }), line(4, { honey_type: 'Tawari', apiary_id: '2' }), line(9, { harvested_on: '2024-12-01' }), line(8, { archived_at: 'x' })] }); await s.press('Harvests'); const pick = s.field('Season'); assert.deepEqual([...pick.options].map((o) => o.value).slice(-2), ['2025/26', '2024/25']);
  pick.value = '2025/26'; pick.dispatchEvent(new s.dom.window.Event('change', { bubbles: true })); await s.settle(); assert.match(s.part('totals'), /12 boxes/); assert.match(s.part('totals'), /9 FD, 3 3\/4/); assert.match(s.part('by-honey'), /Manuka8 boxes.*Tawari4 boxes/); assert.match(s.part('by-site'), /Bee Hill8 boxes.*Creek4 boxes/); assert.equal(s.button('File for Harvest Decs'), undefined, 'managers only');
  s.field('Season').value = '2024/25'; s.field('Season').dispatchEvent(new s.dom.window.Event('change', { bubbles: true })); await s.settle(); assert.match(s.part('totals'), /9 boxes/);
});
test('lines with no pallet come first, and the pallet can be filled in there', async () => {
  const s = await start({ role: 'beekeeper', harvests: [line(5, { pallet: null }), line(6, { pallet: null, created_by: 'u2' }), line(7)] }); await s.press('Harvests'); assert.match(s.part('no-pallet'), /No pallet yet \(2\)/); assert.equal(s.doc.querySelectorAll('.no-pallet .add-pallet').length, 1, 'only on their own');
  s.type('Pallet for 5 boxes Manuka, Bee Hill', ' n44 '); await s.press('Save pallet'); assert.deepEqual([s.last(X).id, s.last(X).pallet, s.last(X).boxes], [uid(5), 'N44', 5]); assert.match(s.part('no-pallet'), /\(1\)/);
});

/* ---- Making the file ---- */

test('the file has the three sheets Harvest Decs looks for, headings on row 3, and values it reads', async () => {
  const s = await start({ harvests: [line(5, { hives: 12, blend: 'Tawari', quarantine: true, note: 'wet & "cold" <x>\n=1+1', harvested_on: '2026-02-03' }), line(3, { box_type: '3/4' })] }); await s.go(); await s.press('Make file (2 lines)');
  assert.equal(s.files.length, 1); assert.match(s.files[0].name, /^Manawa-Hives-Harvests_\d{4}-\d\d-\d\d_\d{4}\.xlsx$/); const { bytes } = s.files[0];
  const [a, b, c] = [await sheet(bytes, 'Harvest Data'), await sheet(bytes, 'Extraction Data'), await sheet(bytes, 'Weight Data')]; const at = (rows, n) => rows.find((r) => r.number === n)?.cells;
  assert.deepEqual(at(a, 3), ['Harvest Row #', 'Pallet ID', 'Harvest Date', 'Source', 'Apiary Number', 'Site Name', 'Honey Type', 'Blend Honey Type', 'Box Type', 'Number of Boxes', 'Number of Hives', 'Quarantine', 'RMP Identifier', 'Hive Harvest ID', 'Notes']);
  assert.deepEqual(at(a, 4), ['1', 'N3', '2026-01-05', 'Valley', 'X1', 'Bee Hill', 'Manuka', '', '3/4', '3', '', 'No', 'MNZ01', uid(3)]); assert.deepEqual(at(a, 5), ['2', 'N5', '2026-02-03', 'Valley', 'X1', 'Bee Hill', 'Manuka', 'Tawari', 'FD', '5', '12', 'Yes', 'MNZ01', uid(5), 'wet & "cold" <x>\n=1+1']); assert.equal(at(a, 6), undefined);
  assert.equal(at(b, 3)[0], 'Extraction Row #'); assert.equal(at(b, 4), undefined); assert.equal(at(c, 3)[0], 'Linked Extraction Row #');
  const e = s.last(E); assert.equal(e.file_name, s.files[0].name); assert.deepEqual(e.lines.map((l) => [l.id, l.boxes, l.site]), [[uid(3), 3, 'Bee Hill'], [uid(5), 5, 'Bee Hill']]);
});
test('lines that are not ready say why and stay out', async () => {
  const s = await start({ harvests: [line(1), line(2, { pallet: null }), line(3, { honey_type: 'Manooka' }), line(4, { blend: 'Nope' }), line(5, { archived_at: 'x' })] }); await s.go(); assert.match(s.part('ready'), /Ready \(1\)/); const f = s.part('fixing'); assert.match(f, /Needs fixing \(3\)/); assert.match(f, /No pallet ID/); assert.match(f, /"Manooka" isn't in the honey types list/); assert.match(f, /"Nope" isn't in the blends list/);
  await s.press('Make file (1 line)'); assert.equal(s.last(E).lines.length, 1);
});
test('a line already in a file is left out of the next one', async () => { const s = await start({ harvests: [line(1), line(2)] }); await s.go(); await s.press('Make file (2 lines)'); assert.match(s.text(), /Nothing new to send/); assert.equal(s.doc.querySelector('.ready .btn'), null); assert.match(s.part('files'), /2 lines/); });
test('dates narrow it down', async () => {
  const s = await start({ harvests: [line(1, { harvested_on: '2026-01-01' }), line(2, { harvested_on: '2026-01-02' }), line(3, { harvested_on: '2026-01-03' })] }); await s.go(); s.type('From', '2026-01-02'); s.type('To', '2026-01-02'); await s.settle(); await s.press('Make file (1 line)'); assert.deepEqual(s.last(E).lines.map((l) => l.boxes), [2]);
});
test('sites going to Harvest Decs for the first time are listed to check; a renamed one again', async () => {
  const s = await start({ harvests: [line(1), line(2, { apiary_id: '2' })] }); await s.go(); assert.match(s.part('check-sites'), /Valley · X1 · Bee Hill.*Valley · X2 · Creek/); await s.press('Make file (2 lines)'); assert.equal(s.part('check-sites'), '');
  await s.store.saveAll([[X, line(3, { id: undefined })], ['hive_apiaries', { id: '2', site_name: 'Creek North' }], [X, line(4, { id: undefined, apiary_id: '2' })]]); await s.press('Back'); await s.press('File for Harvest Decs'); assert.match(s.part('check-sites'), /Creek North/); assert.doesNotMatch(s.part('check-sites'), /Bee Hill/);
});

/* ---- After the file ---- */

test('a line corrected after its file shows what changed, until it is marked as done in Harvest Decs', async () => {
  const s = await start({ harvests: [line(5), line(6)] }); await s.go(); await s.press('Make file (2 lines)'); assert.equal(s.part('changed'), '');
  await s.store.saveAll([[X, { id: uid(5), boxes: 7, pallet: 'N9' }], [X, { id: uid(6), archived_at: '2026-01-06T00:00:00Z' }]]); await s.press('Back'); await s.press('File for Harvest Decs'); const c = s.part('changed'); assert.match(c, /Changed since the file \(2\)/); assert.match(c, /Boxes: 5 is now 7/); assert.match(c, /Pallet ID: N5 is now N9/); assert.match(c, /Removed here/); assert.equal(s.doc.querySelector('.ready .btn'), null, 'not sent again by itself');
  for (let i = 0; i < 2; i += 1) { [...s.doc.querySelectorAll('.changed .btn')][0].click(); await s.settle(); } assert.equal(s.part('changed'), ''); assert.equal(s.last(E).file_name, 'Corrected by hand in Harvest Decs'); assert.equal(s.files.length, 1);
  await s.store.save(X, { id: uid(5), boxes: 8 }); await s.press('Back'); await s.press('File for Harvest Decs'); assert.match(s.part('changed'), /Boxes: 7 is now 8/);
});
test('changing a site\'s name counts as a change to lines already sent', async () => { const s = await start({ harvests: [line(5)] }); await s.go(); await s.press('Make file (1 line)'); await s.store.save('hive_apiaries', { id: '1', site_name: 'Bee Top' }); await s.press('Back'); await s.press('File for Harvest Decs'); assert.match(s.part('changed'), /Site name: Bee Hill is now Bee Top/); });
test('downloading a file again gives the same file, even if a line has changed', async () => {
  const s = await start({ harvests: [line(5)] }); await s.go(); await s.press('Make file (1 line)'); await s.store.save(X, { id: uid(5), boxes: 7 }); await s.press(`File ${s.files[0].name}`); await s.press('Download again'); assert.equal(s.files[1].name, s.files[0].name); assert.deepEqual(await sheet(s.files[1].bytes, 'Harvest Data'), await sheet(s.files[0].bytes, 'Harvest Data')); assert.equal(s.sent.filter(([t]) => t === E).length, 1);
});
test('lines Harvest Decs refused can go in a new file, as they are now', async () => {
  const s = await start({ harvests: [line(5), line(6)] }); await s.go(); await s.press('Make file (2 lines)'); await s.store.save(X, { id: uid(5), boxes: 7 }); await s.press(`File ${s.files[0].name}`); await s.press('Make a new file with the ticked lines'); assert.match(s.text(), /Tick the lines Harvest Decs refused/); assert.match(s.part('again'), /Row 4: 5 boxes Manuka.*Row 5: 6 boxes/); assert.equal(s.files.length, 1);
  s.doc.querySelector('.again input[type=checkbox]').click(); await s.press('Make a new file with the ticked lines'); assert.deepEqual(s.last(E).lines.map((l) => [l.id, l.boxes]), [[uid(5), 7]]); assert.equal(s.files.length, 2); assert.notEqual(s.last(E).id, s.sent.find(([t]) => t === E)[1].id);
});
test('if the download fails, the lines are not lost: the file can be downloaded again', async () => {
  const s = await openApp({ role: 'manager', rows: { hive_apiaries: SITES, [X]: [line(5)] }, device: { save: async () => { throw new Error('no'); } } }); await s.press('Harvests'); await s.press('File for Harvest Decs'); await s.press('Make file (1 line)'); assert.match(s.text(), /couldn't be downloaded.*Files made/s); assert.equal((await s.store.list(E)).length, 1);
});
test('with no signal it says other people\'s harvests may be missing', async () => { const s = await start({ harvests: [line(5)] }); s.api.fetchPage = async () => { throw Object.assign(new Error('x'), { kind: 'offline' }); }; s.dom.window.dispatchEvent(new s.dom.window.Event('online')); await s.settle(200); await s.go(); assert.match(s.text(), /No signal.*may be missing/); });
test('two managers making a file at once: both are kept, and nothing is sent a third time', async () => {
  const { field } = require('./helpers/field'); const { sentLines } = await import('../src/decsfile.js'); const f = await field(); const a = await f.phone('manager'); const b = await f.phone('manager'); const k = await f.phone('beekeeper');
  const l = [{ id: uid(5), boxes: 5 }]; await a.store.save(E, { file_name: 'A.xlsx', lines: l }); await b.store.save(E, { file_name: 'B.xlsx', lines: l }); for (const p of [a, b, a, k]) await p.sync.run(); assert.equal(a.sync.status.state, 'saved'); const all = await a.store.list(E); assert.equal(all.length, 2); assert.equal(sentLines(all).size, 1); assert.equal((await k.store.list(E)).length, 0, 'crew never get the files');
});
