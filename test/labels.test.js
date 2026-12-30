// QR labels: reading them, printing them, and what happens after a scan.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { openApp } = require('./helpers/screens');
const H = 'hive_hives', BASE = 'https://manawamiere.github.io/Manawa-Hives/';
const SITES = [['1', 'Bee Hill'], ['2', 'Creek']].map(([id, site_name]) => ({ id, site_name, active: true, source: 'V', apiary_number: `X${id}` }));
const hive = (x) => ({ id: 'h1', apiary_id: '1', label_number: '14', watching: true, watch_reason: 'Weak', status: 'alive', ...x });
const rows = (hives = [hive()]) => ({ hive_apiaries: SITES, [H]: hives });
// A camera that reads whatever the test holds up to it.
function camera(fail) { const c = { stopped: false, async scan(video, found) { if (fail) throw Object.assign(new Error('x'), { name: fail }); c.show = found; return () => { c.stopped = true; }; } }; return c; }
async function scanning({ role, hives, fail } = {}) { const c = camera(fail); const s = await openApp({ role, rows: rows(hives), device: c }); await s.press('Scan hive'); s.hold = async (text) => { c.show(text); await s.settle(); }; s.camera = c; return s; }

test('only our own labels are read', async () => {
  const { labelIn, linkFor } = await import('../src/labels.js');
  assert.equal(linkFor('14'), `${BASE}#hive=14`); for (const l of ['14', 'A 7/b', 'Whā#1']) assert.equal(labelIn(linkFor(l)), l);
  for (const bad of ['14', 'https://example.com/#hive=14', `${BASE}`, `${BASE}#hive=`, `${BASE}#hive=%`, `${BASE}#hive=${'9'.repeat(51)}`, `https://manawamiere.github.io/Other/#hive=14`, `https://manawamiere.github.io/Manawa-Shed1/#hive=14`, `https://manawamiere.github.io.example.com/Manawa-Hives/#hive=14`, 'javascript:alert(1)', '']) assert.equal(labelIn(bad), null, bad);
});
test('a known label opens its hive and turns the camera off', async () => { const s = await scanning(); await s.hold(`${BASE}#hive=14`); assert.equal(s.title(), 'Hive 14'); assert.equal(s.camera.stopped, true); });
test('an unused label offers to watch a hive, with the label filled in', async () => {
  const s = await scanning(); await s.hold(`${BASE}#hive=77`); assert.match(s.title(), /Label 77/); assert.match(s.text(), /No hive has this label yet/); await s.press('Creek'); assert.equal(s.title(), 'Watch a hive'); assert.equal(s.field('Label').value, '77');
  await s.press('Weak'); await s.press('Save hive'); assert.deepEqual([s.last(H).label_number, s.last(H).apiary_id], ['77', '2']);
});
test('viewers are told an unused label has no hive, and nothing more', async () => { const s = await scanning({ role: 'viewer' }); await s.hold(`${BASE}#hive=77`); assert.match(s.text(), /No hive has label 77/); assert.equal(s.button('Creek'), undefined); });
test('another QR code is refused plainly, and scanning carries on', async () => { const s = await scanning(); await s.hold('https://example.com/menu'); assert.match(s.text(), /isn't one of our hive labels/); assert.equal(s.camera.stopped, false); await s.hold(`${BASE}#hive=14`); assert.equal(s.title(), 'Hive 14'); });
test('a label seen twice in a row opens one screen', async () => { const s = await scanning(); s.camera.show(`${BASE}#hive=14`); s.camera.show(`${BASE}#hive=14`); await s.settle(); assert.equal(s.title(), 'Hive 14'); });
test('leaving turns the camera off', async () => { const s = await scanning(); await s.press('Back'); assert.equal(s.camera.stopped, true); });
test('typing the number does the same as scanning', async () => { const s = await scanning(); await s.press('Open hive'); assert.match(s.text(), /Enter the label number/); s.type('Label number', ' 14 '); await s.press('Open hive'); assert.equal(s.title(), 'Hive 14'); assert.equal(s.camera.stopped, true); });
test('no camera, or not allowed: said plainly, and typing still works', async () => {
  for (const [fail, words] of [['NotAllowedError', /isn't allowed to use the camera/], ['NotFoundError', /couldn't start the camera/]]) { const s = await scanning({ fail }); assert.match(s.text(), words); s.type('Label number', '14'); await s.press('Open hive'); assert.equal(s.title(), 'Hive 14'); }
});
test('a removed hive\'s label can be used again', async () => { const s = await scanning({ hives: [hive({ archived_at: 'x' })] }); await s.hold(`${BASE}#hive=14`); assert.match(s.title(), /Label 14/); });
test('a dead hive\'s label can be freed for another hive', async () => {
  const s = await scanning({ hives: [hive({ status: 'dead', watching: false })] }); await s.hold(`${BASE}#hive=14`); assert.match(s.text(), /Dead/); await s.press('Free label 14'); assert.deepEqual([s.last(H).label_number, s.last(H).description], [null, 'Was Hive 14']); assert.equal(s.title(), 'Was Hive 14'); assert.equal(s.button('Free label 14'), undefined);
  const w = await scanning({ hives: [hive({ status: 'dead', description: 'Gate end' })] }); await w.hold(`${BASE}#hive=14`); await w.press('Free label 14'); assert.equal(w.last(H).description, 'Gate end. Was Hive 14'); const a = await scanning(); await a.hold(`${BASE}#hive=14`); assert.equal(a.button('Free label 14'), undefined, 'not while it is alive');
});
test('a label scanned with the phone\'s own camera opens the hive once', async () => {
  const s = await openApp({ rows: rows(), hash: '#hive=14' }); await s.settle(); assert.equal(s.title(), 'Hive 14'); assert.equal(s.dom.window.location.hash, ''); await s.press('Back'); await s.press('Back'); await s.press('Back'); assert.match(s.title(), /Kia ora/);
  const bad = await openApp({ rows: rows(), hash: '#hive=%' }); assert.match(bad.title(), /Kia ora/);
});
test('and when the app is already open, but never over something unsaved', async () => {
  const s = await openApp({ rows: rows() }); s.dom.window.location.hash = '#hive=14'; await s.settle(150); assert.equal(s.title(), 'Hive 14');
  await s.press('Record visit'); s.type('Notes', 'keep'); s.dom.window.location.hash = '#hive=77'; await s.settle(150); assert.equal(s.title(), 'Record visit'); assert.equal(s.field('Notes').value, 'keep'); assert.match(s.text(), /Save this first/);
});

/* ---- Printing ---- */

const printed = (s) => [...s.doc.querySelectorAll('.sheet svg')].map((x) => x.getAttribute('aria-label'));
test('only managers print labels', async () => { for (const role of ['beekeeper', 'viewer']) assert.equal((await openApp({ role })).button('Print labels'), undefined); });
test('labels run on from the last one used, twelve to a sheet', async () => {
  const s = await openApp({ role: 'manager', rows: rows([hive(), hive({ id: 'h2', label_number: '9' }), hive({ id: 'h3', label_number: 'B200' })]) }); await s.press('Print labels'); assert.equal(s.field('First number').value, '15'); s.type('Sheets', '2'); await s.press('Show labels');
  assert.deepEqual([printed(s).length, printed(s)[0], printed(s).at(-1)], [24, 'Label 15', 'Label 38']); assert.equal(s.doc.querySelectorAll('.sheet').length, 2);
  let asked = 0; s.dom.window.print = () => { asked += 1; }; await s.press('Print'); assert.equal(asked, 1); await s.press('Back'); assert.equal(s.field('First number').value, '39', 'the next run follows on');
});
test('wrong numbers are refused; numbers already on hives are pointed out', async () => {
  const s = await openApp({ role: 'manager', rows: rows() }); await s.press('Print labels'); for (const [first, sheets] of [['0', '1'], ['x', '1'], ['99999', '1'], ['1', '0'], ['1', '21']]) { s.type('First number', first); s.type('Sheets', sheets); await s.press('Show labels'); assert.equal(s.doc.querySelector('.sheet'), null, first + sheets); assert.ok(s.doc.querySelector('.note.on')); }
  s.type('First number', '10'); s.type('Sheets', '1'); await s.press('Show labels'); assert.match(s.text(), /already on a hive: 14/);
});
test('every printed code reads back as its own label', async () => {
  const jsQR = require('jsqr').default || require('jsqr'); const { modules, labelIn } = await import('../src/labels.js');
  for (const l of ['1', '14', '99999']) { const m = modules(l); const k = 4; const q = 4; const size = (m.length + 2 * q) * k; const px = new Uint8ClampedArray(size * size * 4).fill(255);
    m.forEach((r, y) => r.forEach((on, x) => { if (on) for (let a = 0; a < k; a += 1) for (let b = 0; b < k; b += 1) { const i = (((y + q) * k + a) * size + (x + q) * k + b) * 4; px[i] = px[i + 1] = px[i + 2] = 0; } })); assert.equal(labelIn(jsQR(px, size, size).data), l); }
});
