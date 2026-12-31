// Sheets to copy into HiveHub, our own details, and the yearly dates.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { openApp } = require('./helpers/screens');
const S = 'hive_settings', F = 'hive_afb';
const ID = '5f0a1c00-0000-4000-8000-0000000009e7';
const SITES = [{ id: '1', site_name: 'Bee Hill', active: true, source: 'Valley', apiary_number: 'X1', lat: -38.5, lng: 177.1, address: '1 Test Road', landowner_name: 'Pat', landowner_phone: '021', access_notes: 'Gate' }, { id: '2', site_name: 'Creek', active: true, source: 'V', apiary_number: 'X2', lat: null, lng: null }, { id: '3', site_name: 'Old Yard', active: false, source: 'V', apiary_number: 'X3' }, { id: '4', site_name: 'Gone', active: true, archived_at: 'x', source: 'V', apiary_number: 'X4' }];
const OURS = { id: ID, beekeeper_name: 'Mia Test', registration_number: 'T123', company: 'Test Honey', address: '9 Shed Lane', phone: '07', email: 'mia@example.com', deca: true, dates: {}, done: {}, dates_checked: null };
const find = (id, x) => ({ id, apiary_id: '1', hive_id: null, stage: 'confirmed', suspected_on: '2027-02-01', known_on: '2027-02-02', hives: 2, destroyed_on: '2027-02-03', reported_on: null, reported_by: null, severity: 'heavy', robbed_out: false, source_note: 'Bought hive', notes: 'private note', created_by: 'u1', ...x });
const count = (id, site, n, on, x) => ({ id, apiary_id: site, hive_count: n, counted_on: on, ...x });
async function start({ role = 'manager', ours = OURS, finds = [], counts = [], today } = {}) {
  const copied = []; const s = await openApp({ role, rows: { hive_apiaries: SITES, [F]: finds, hive_counts: counts, ...(ours && { [S]: [ours] }) }, device: { copy: async (t) => { copied.push(t); }, ...(today && { today: () => today }) } }); await s.settle(); s.copied = copied;
  s.rows = () => Object.fromEntries([...s.doc.querySelectorAll('.sheet-line')].map((l) => [l.querySelector('.label').textContent, l.querySelector('.value').textContent])); return s;
}

/* ---- Our details ---- */

test('only managers get HiveHub sheets and our details', async () => { for (const role of ['beekeeper', 'viewer']) { const s = await start({ role }); assert.equal(s.button('HiveHub'), undefined, role); await s.press('Apiaries'); await s.press('Bee Hill'); assert.equal(s.button('HiveHub sheet'), undefined, role); } });
test('our details are saved in one record, whoever saves first', async () => {
  const s = await start({ ours: null }); await s.press('HiveHub'); await s.press('Our details'); s.type('Registration number', ' T9 '); s.pick('Do you have a DECA?', 'No'); await s.press('Save details'); const r = s.last(S); assert.deepEqual([r.id, r.registration_number, r.deca, r.company], [ID, 'T9', false, null]);
  await s.press('Our details'); assert.equal(s.field('Registration number').value, 'T9'); s.type('Company', 'New'); await s.press('Save details'); assert.deepEqual([s.last(S).id, s.last(S).registration_number, s.last(S).company, s.last(S).deca], [ID, 'T9', 'New', false]);
});

/* ---- Sheets ---- */

test('a site sheet has its details, marks blanks, and copies one line or all', async () => {
  const s = await start({ counts: [count('c1', '1', 40, '2027-01-01'), count('c2', '1', 38, '2027-02-01')] }); await s.press('Apiaries'); await s.press('Bee Hill'); await s.press('HiveHub sheet'); const r = s.rows();
  assert.deepEqual([r['Beekeeper registration number'], r['Apiary number'], r['Site name'], r.Address, r.Latitude, r.Longitude, r['Owner or occupier'], r['Colonies']], ['T123', 'X1', 'Bee Hill', '1 Test Road', '-38.5', '177.1', 'Pat', '38']); assert.match(s.text(), /counted 1 Feb 2027/); assert.match(s.text(), /Nothing has been sent/); assert.ok(s.link('Open HiveHub'));
  await s.press('Copy Apiary number'); assert.deepEqual(s.copied, ['X1']); assert.match(s.text(), /Copied/); await s.press('Copy everything'); assert.match(s.copied[1], /Apiary number: X1\n/); assert.doesNotMatch(s.copied[1], /Gate/, 'access notes are not for HiveHub');
  await s.press('Back'); assert.equal(s.title(), 'Bee Hill'); await s.press('Back'); await s.press('Creek'); await s.press('HiveHub sheet'); assert.equal(s.rows().Latitude, 'Blank'); assert.equal(s.rows().Colonies, 'Blank'); assert.equal(s.button('Copy Latitude'), undefined); assert.match(s.text(), /7 blanks/);
});
test('copying refused by the phone is said plainly', async () => { const s = await start(); s.dom.window.console.error = () => {}; await s.press('HiveHub'); await s.press('Yearly return'); const bad = await openApp({ role: 'manager', rows: { hive_apiaries: SITES }, device: { copy: async () => { throw new Error('no'); } } }); await bad.press('Apiaries'); await bad.press('Bee Hill'); await bad.press('HiveHub sheet'); await bad.press('Copy Apiary number'); assert.match(bad.text(), /couldn't be copied/); });
test('an AFB report follows the published form, without our private notes', async () => {
  const s = await start({ finds: [find('f')] }); await s.press('HiveHub'); await s.press('AFB confirmed, Bee Hill'); await s.press('HiveHub report sheet'); const r = s.rows();
  assert.deepEqual(Object.keys(r), ['Beekeeper name', 'Beekeeper registration number', 'Company name', 'Address', 'Contact phone number', 'Email address', 'Date found', 'Date destroyed', 'Apiary number', 'Number of hives found with AFB', 'Robbed out hive', 'Owner or occupier', 'Property name', 'Address of property', 'Latitude', 'Longitude', 'Level of infection', 'Possible source of infection']);
  assert.deepEqual([r['Date found'], r['Date destroyed'], r['Number of hives found with AFB'], r['Robbed out hive'], r['Level of infection'], r['Possible source of infection'], r['Beekeeper name']], ['2 Feb 2027', '3 Feb 2027', '2', 'No', 'Heavy', 'Bought hive', 'Mia Test']); assert.doesNotMatch(s.text(), /private note/);
  const b = await start({ role: 'beekeeper', finds: [find('f')] }); await b.press('AFB confirmed, Bee Hill'); assert.equal(b.button('HiveHub report sheet'), undefined); const u = await start({ finds: [find('f', { stage: 'suspected', known_on: null, destroyed_on: null })] }); await u.press('AFB suspected, Bee Hill'); assert.equal(u.button('HiveHub report sheet'), undefined, 'not until it is confirmed');
});
test('the yearly return uses the last count on or before 31 March and finds since last June', async () => {
  const s = await start({ today: '2027-04-20', counts: [count('a', '1', 40, '2027-03-31'), count('b', '1', 99, '2027-04-01'), count('c', '1', 10, '2027-01-01'), count('d', '1', 7, '2027-03-31', { archived_at: 'x' })], finds: [find('f'), find('old', { suspected_on: '2026-05-01', known_on: '2026-05-31', reported_on: '2026-06-02', reported_by: 'M' }), find('edge', { apiary_id: '2', suspected_on: '2026-06-01', known_on: '2026-06-01', reported_on: '2026-06-02', reported_by: 'M' }), find('no', { stage: 'ruled_out' }), find('may', { stage: 'suspected', known_on: null, destroyed_on: null })] });
  await s.press('HiveHub'); await s.press('Yearly return'); assert.match(s.title(), /2027/); const t = s.text(); assert.match(t, /X1.*Bee Hill.*40 hives/); assert.match(t, /X2.*Creek.*Not counted/); assert.doesNotMatch(t, /99/); assert.match(t, /40 in all/); assert.match(t, /1 site has no count/); assert.match(t, /Not in use \(1\).*Old Yard/); assert.doesNotMatch(t, /Gone/);
  const found = s.doc.querySelector('.finds').textContent; assert.match(found, /2 Feb 2027.*Bee Hill.*2 hives/); assert.match(found, /1 Jun 2026.*Creek/); assert.doesNotMatch(found, /May 2026/); assert.match(t, /1 find is still only suspected/); assert.match(t, /bought, sold or given away/i);
});
test('before 31 March it says the counts are only the latest so far', async () => { const s = await start({ today: '2027-02-10', counts: [count('a', '1', 40, '2027-02-01')] }); await s.press('HiveHub'); await s.press('Yearly return'); assert.match(s.text(), /31 March 2027 hasn't come yet/); });

/* ---- Yearly dates ---- */

const yearly = (s) => [...s.doc.querySelectorAll('.yearly .name')].map((x) => x.textContent);
test('reminders run from the opening date until marked as done for that year', async () => {
  assert.deepEqual(yearly(await start({ today: '2027-03-31' })), []); const s = await start({ today: '2027-04-01' }); assert.deepEqual(yearly(s), ['Annual Disease Return', 'Levy and Colony Return']); assert.match(s.text(), /Due in 61 days/);
  await s.press('Done Annual Disease Return'); assert.match(s.text(), /Only press Yes if/); await s.press('Yes, it is done'); assert.deepEqual(s.last(S).done, { adr: 2027 }); assert.deepEqual(yearly(s), ['Levy and Colony Return']); assert.equal(s.last(S).registration_number, 'T123');
  const late = await start({ today: '2027-07-01' }); assert.match(late.text(), /Overdue by 30 days/); const next = await start({ today: '2028-02-01', ours: { ...OURS, done: { adr: 2027 } } }); assert.deepEqual(yearly(next), ['Levy and Colony Return'], "last year's, still not done"); const again = await start({ today: '2028-04-01', ours: { ...OURS, done: { adr: 2027, levy: 2027 } } }); assert.equal(yearly(again).length, 2);
});
test('nothing from before the app was in use', async () => { assert.deepEqual(yearly(await start({ today: '2027-01-01' })), []); });
test('crew are not shown yearly dates', async () => { assert.deepEqual(yearly(await start({ role: 'beekeeper', today: '2027-05-01' })), []); });
test('Certificate of Inspection: only without a DECA, and asked about when not known', async () => {
  const at = (deca) => start({ today: '2027-08-02', ours: { ...OURS, deca, done: { adr: 2027, levy: 2027 } } }); assert.deepEqual(yearly(await at(true)), []); const no = await at(false); assert.deepEqual(yearly(no), ['Certificate of Inspection']); assert.match(no.text(), /within 15 days.*15 December/); assert.match((await at(null)).text(), /Not needed if you have a DECA/);
});
test('a manager can change the dates, undo a done, and record that they were checked', async () => {
  const s = await start({ today: '2027-04-02', ours: { ...OURS, done: { adr: 2027 } } }); await s.press('HiveHub'); await s.press('Yearly dates'); assert.match(s.text(), /31 Dec 2026/); await s.press('Change Annual Disease Return'); s.type('Due', '2027-03-01'); await s.press('Save dates'); assert.match(s.text(), /after it opens/); s.type('Due', '2028-02-29'); s.type('Opens', '2028-02-01'); await s.press('Save dates'); assert.match(s.text(), /29 February/); s.type('Opens', '2027-05-01'); s.type('Due', '2027-07-15'); await s.press('Save dates'); assert.deepEqual(s.last(S).dates, { adr: { open: '05-01', due: '07-15' } });
  assert.match(s.text(), /1 May to 15 July/); await s.press('Not done after all'); assert.deepEqual(s.last(S).done, {}); await s.press('I have checked these with NZBB'); assert.equal(s.last(S).dates_checked, '2027-04-02'); assert.match(s.text(), /2 Apr 2027/); assert.deepEqual(s.last(S).dates, { adr: { open: '05-01', due: '07-15' } });
});
test('two managers changing different things keep both, and crew never receive it', async () => {
  const { field } = require('./helpers/field'); const f = await field(); const a = await f.phone('manager'); const b = await f.phone('manager'); const k = await f.phone('beekeeper'); await a.store.save(S, { id: ID, company: 'One' }); await a.sync.run(); await b.sync.run(); await a.store.save(S, { id: ID, phone: '07' }); await new Promise((r) => setTimeout(r, 5)); await b.store.save(S, { id: ID, done: { adr: 2027 } }); for (const p of [a, b, a, k]) await p.sync.run();
  for (const p of [a, b]) { const r = await p.store.get(S, ID); assert.deepEqual([r.company, r.phone, r.done], ['One', '07', { adr: 2027 }]); assert.equal(p.sync.status.state, 'saved'); } assert.equal((await k.store.list(S)).length, 0);
});
