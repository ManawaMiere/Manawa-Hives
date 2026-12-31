// AFB finds: from a suspicion to destroyed and reported.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { openApp } = require('./helpers/screens');
const F = 'hive_afb', V = 'hive_visits', X = 'hive_harvests', H = 'hive_hives';
const SITES = [['1', 'Bee Hill'], ['2', 'Creek']].map(([id, site_name]) => ({ id, site_name, active: true, source: 'V', apiary_number: `X${id}` }));
const HIVES = [{ id: 'h1', apiary_id: '1', label_number: '14', watching: true, watch_reason: 'Weak', status: 'alive' }, { id: 'h2', apiary_id: '2', label_number: '20', watching: true, watch_reason: 'Weak', status: 'alive' }];
const day = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const find = (id, x) => ({ id, apiary_id: '1', hive_id: null, stage: 'suspected', suspected_on: day(-3), known_on: null, hives: null, destroyed_on: null, reported_on: null, reported_by: null, severity: null, robbed_out: null, source_note: null, notes: null, created_by: 'u1', ...x });
const sure = (id, n, x) => find(id, { stage: 'confirmed', suspected_on: day(n), known_on: day(n), hives: 1, ...x });
const open = (role, finds = [], more = {}) => openApp({ role, rows: { hive_apiaries: SITES, [H]: HIVES, [F]: finds, ...more } });
const site = async (role, finds, more, name = 'Bee Hill') => { const s = await open(role, finds, more); await s.press('Apiaries'); await s.press(name); return s; };
const card = (s) => s.doc.querySelector('.afb')?.textContent || '';

test('days left are counted by the calendar, through daylight saving', async () => {
  const { left } = await import('../src/afb.js'); const at = (t) => left({ known_on: '2026-09-25' }, t); // clocks change on 27 Sep 2026
  assert.deepEqual([at('2026-09-25'), at('2026-10-01'), at('2026-10-02'), at('2026-10-03')], [7, 1, 0, -1]); assert.equal(left({ known_on: '2027-04-01' }, '2027-04-05'), 3); // and back on 4 Apr 2027
});
test('saving a visit with AFB suspected goes to the visit and offers a find; other visits go back to the site', async () => {
  const s = await site('beekeeper'); await s.press('Record visit'); s.type('Date', day(-1)); s.pick('Problems', 'AFB suspected'); await s.press('Save visit'); assert.match(s.title(), /^Visit,/); await s.press('Start an AFB find'); assert.equal(s.field('Date suspected').value, day(-1)); s.type('Notes', ' frame 3 '); await s.press('Save find');
  const f = s.last(F); assert.deepEqual([f.apiary_id, f.hive_id, f.stage, f.suspected_on, f.known_on, f.hives, f.notes], ['1', null, 'suspected', day(-1), null, null, 'frame 3']); assert.match(s.title(), /^Visit,/); assert.equal(s.button('Start an AFB find'), undefined); await s.press('See the AFB find'); assert.match(s.text(), /A manager needs to confirm it or rule it out/);
  const t = await site('beekeeper'); await t.press('Record visit'); await t.press('Save visit'); assert.equal(t.title(), 'Bee Hill');
});
test('a visit to one hive starts a find for that hive', async () => { const s = await site('beekeeper'); await s.press('Hive 14'); await s.press('Record visit'); s.pick('Problems', 'AFB suspected'); await s.press('Save visit'); await s.press('Start an AFB find'); await s.press('Save find'); assert.deepEqual([s.last(F).hive_id, s.last(F).hives], ['h1', 1]); });
test('viewers see finds but start none', async () => { const v = { [V]: [{ id: 'v', apiary_id: '1', hive_id: null, visited_on: '2026-01-05', problems: ['AFB suspected'], created_by: 'u1' }] }; const s = await site('viewer', [], v); await s.press('Visit 5 Jan 2026'); assert.equal(s.button('Start an AFB find'), undefined); const t = await site('viewer', [find('f')]); assert.match(card(t), /AFB suspected/); assert.equal(t.button('AFB suspected here'), undefined); });
test('Home shows each deadline apart, most urgent first, and keeps overdue ones however old', async () => {
  const s = await open('viewer', [sure('a', -2), sure('old', -400, { apiary_id: '2' }), sure('b', -7, { destroyed_on: day(-1) }), find('s'), sure('done', -9, { destroyed_on: day(-8), reported_on: day(-8), reported_by: 'M' }), find('no', { stage: 'ruled_out' }), sure('gone', -1, { archived_at: 'x' })]); await s.settle();
  const rows = [...s.doc.querySelectorAll('.afb-due li')].map((x) => x.textContent); assert.equal(rows.length, 4); assert.match(rows[0], /Creek.*Overdue by 393 days/); assert.match(rows[1], /Report to NZBB: due today/i); assert.doesNotMatch(rows[1], /Destroy/); assert.match(rows[2], /Destroy: 5 days left.*Report to NZBB: 5 days left/); assert.match(rows[3], /Suspected 3 days ago/);
});
test('confirming needs the day it was known, which is never filled in for them', async () => {
  const s = await site('manager', [find('f')]); await s.press('AFB suspected, Bee Hill'); await s.press('Confirm AFB'); assert.equal(s.field('Date you knew it was AFB').value, ''); await s.press('Save find'); assert.match(s.text(), /Enter the date you knew/); s.type('Date you knew it was AFB', day(-4)); await s.press('Save find'); assert.match(s.text(), /before the date suspected/); s.type('Date you knew it was AFB', day(1)); await s.press('Save find'); assert.match(s.text(), /future/);
  s.type('Date you knew it was AFB', day(-1)); s.type('Hives with AFB', '0'); await s.press('Save find'); assert.match(s.text(), /1 to 2000/); s.type('Hives with AFB', '2'); s.pick('How bad', 'Heavy: 5 or more frames'); s.pick('Robbed out', 'Yes'); s.type('Possible source', 'Bought hive'); assert.equal(s.sent.length, 0); await s.press('Save find');
  const f = s.last(F); assert.deepEqual([f.stage, f.known_on, f.hives, f.severity, f.robbed_out, f.source_note], ['confirmed', day(-1), 2, 'heavy', true, 'Bought hive']); assert.match(s.text(), /Report to NZBB: 6 days left/);
});
test('destroyed and reported close it; the app says it reports nothing itself', async () => {
  const s = await site('manager', [sure('f', -2)]); await s.press('AFB confirmed, Bee Hill'); await s.press('Record destroyed'); assert.equal(s.field('Date destroyed').value, day(0)); s.type('Date destroyed', day(-3)); await s.press('Save'); assert.match(s.text(), /before the date suspected/); s.type('Date destroyed', day(-1)); await s.press('Save'); assert.equal(s.last(F).destroyed_on, day(-1)); assert.doesNotMatch(s.text(), /Destroy: /); assert.equal(s.button('Record destroyed'), undefined);
  await s.press('Record reported'); assert.match(s.text(), /This app doesn't send anything/); assert.ok(s.link('Open HiveHub')); assert.equal(s.field('Reported by').value, 'Mia'); s.type('Date reported', day(-3)); await s.press('Save'); assert.match(s.text(), /before the date you knew/); s.type('Date reported', day(0)); s.type('Reported by', ''); await s.press('Save'); assert.match(s.text(), /Enter who reported it/); s.type('Reported by', 'Ben'); await s.press('Save');
  assert.deepEqual([s.last(F).reported_on, s.last(F).reported_by], [day(0), 'Ben']); assert.match(s.text(), /Closed/); await s.press('Back'); assert.match(s.text(), /Past AFB finds \(1\)/); await s.press('Back'); await s.press('Back'); await s.settle(); assert.equal(s.doc.querySelector('.afb-due'), null);
});
test('ruling out takes it off every screen; it can be opened again', async () => { const s = await site('manager', [find('f')]); await s.press('AFB suspected, Bee Hill'); await s.press('Not AFB'); assert.equal(s.sent.length, 0); await s.press('Yes, it is not AFB'); assert.equal(s.last(F).stage, 'ruled_out'); await s.press('Open it again'); assert.equal(s.last(F).stage, 'suspected'); });
test('beekeepers change only their own, while it is suspected, and never confirm', async () => {
  const s = await site('beekeeper', [find('f')]); await s.press('AFB suspected, Bee Hill'); for (const b of ['Confirm AFB', 'Not AFB', 'Remove find']) assert.equal(s.button(b), undefined, b); await s.press('Change find'); s.type('Notes', 'more'); await s.press('Save find'); assert.equal(s.last(F).notes, 'more'); assert.equal(s.last(F).stage, 'suspected');
  const t = await site('beekeeper', [find('f', { created_by: 'u2' })]); await t.press('AFB suspected, Bee Hill'); assert.equal(t.button('Change find'), undefined); const c = await site('beekeeper', [sure('f', -1)]); await c.press('AFB confirmed, Bee Hill'); assert.equal(c.button('Change find'), undefined); assert.equal(c.button('Record reported'), undefined);
});
test('an open find warns on its site, its hives, moving a hive in or out, and harvesting', async () => {
  const s = await site('beekeeper', [find('f')]); assert.match(card(s), /Don't move hives or gear/); await s.press('Record harvest'); assert.match(s.text(), /open AFB find/); await s.press('Save harvest'); assert.match(s.text(), /honey type/, 'warned, not blocked'); await s.press('Back'); await s.press('Hive 14'); assert.match(card(s), /Don't move/); await s.press('Move to another site'); assert.match(s.text(), /open AFB find at Bee Hill/);
  const t = await site('beekeeper', [find('f')], {}, 'Creek'); assert.equal(card(t), ''); await t.press('Hive 20'); await t.press('Move to another site'); assert.doesNotMatch(t.text(), /AFB/); await t.press('Bee Hill'); assert.match(t.text(), /open AFB find at Bee Hill/); assert.ok(t.button('Move here'));
});
test('a find with an open harvest question: quarantine must be answered', async () => { const s = await site('beekeeper', [find('f')]); await s.press('Record harvest'); assert.equal(s.choice('Quarantine', 'No').getAttribute('aria-pressed'), 'false'); });
test('a closed find still asks about quarantine for 12 months; one ruled out does not', async () => {
  const ended = (n) => sure('f', n, { destroyed_on: day(n + 1), reported_on: day(n + 1), reported_by: 'M' });
  for (const [f, asks] of [[ended(-100), true], [ended(-400), false], [find('f', { stage: 'ruled_out' }), false]]) { const s = await site('beekeeper', [f]); await s.press('Record harvest'); assert.equal(s.choice('Quarantine', 'No').getAttribute('aria-pressed'), String(!asks)); assert.doesNotMatch(s.text(), /open AFB find/); }
});
test('entered on the wrong site: a manager removes it', async () => { const s = await site('manager', [find('f')]); await s.press('AFB suspected, Bee Hill'); await s.press('Remove find'); await s.press('Yes, remove it'); assert.ok(s.last(F).archived_at); assert.equal(card(s), ''); });
test('started with no signal and sent late: managers count from the day entered', async () => {
  const { field } = require('./helpers/field'); const { left } = await import('../src/afb.js'); const f = await field(); const m = await f.phone('manager'); const a = await f.phone('beekeeper'); const st = await m.store.save('hive_apiaries', f.site('One')); await m.sync.run(); await a.sync.run(); a.net.up = false;
  const { id, created_by, ...rest } = find('x'); const x = await a.store.save(F, { ...rest, apiary_id: st.id }); a.net.up = true; await a.sync.run(); await m.sync.run(); await m.store.save(F, { id: x.id, stage: 'confirmed', known_on: day(-3), hives: 1 }); await m.sync.run(); await a.sync.run();
  assert.equal(a.sync.status.state, 'saved'); const got = await a.store.get(F, x.id); assert.equal(got.stage, 'confirmed'); assert.equal(left(got, day(0)), 4);
});
