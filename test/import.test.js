// Bringing sites in from the Excel list. Places are invented. The files are
// made by openpyxl-style and Excel-style writers, which store text differently.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { JSDOM } = require('jsdom');
const { zipSync, strToU8 } = require('fflate');

const esc = (t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;');
const col = (i) => String.fromCharCode(65 + i);
// rows: array of arrays. Numbers stay numbers; text is shared (as Excel
// writes it) or inline.
function xlsx(rows, { shared = true, extra = {} } = {}) {
  const list = [];
  const cell = (v, r, c) => {
    if (v === null || v === undefined) return '';
    const ref = `${col(c)}${r + 1}`;
    if (typeof v === 'number') return `<c r="${ref}"><v>${v}</v></c>`;
    if (!shared) return `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${esc(v)}</t></is></c>`;
    list.push(v); return `<c r="${ref}" t="s"><v>${list.length - 1}</v></c>`;
  };
  const sheet = `<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rows.map((row, r) => `<row r="${r + 1}">${row.map((v, c) => cell(v, r, c)).join('')}</row>`).join('')}</sheetData></worksheet>`;
  const strings = `<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${list.map((v) => `<si><r><t>${esc(String(v).slice(0, 1))}</t></r><r><t xml:space="preserve">${esc(String(v).slice(1))}</t></r></si>`).join('')}</sst>`;
  return zipSync({
    'xl/workbook.xml': strToU8('<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Sites" sheetId="1" r:id="rId7"/></sheets></workbook>'),
    'xl/_rels/workbook.xml.rels': strToU8('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId7" Target="worksheets/sheet3.xml"/></Relationships>'),
    'xl/worksheets/sheet3.xml': strToU8(sheet), ...(shared && { 'xl/sharedStrings.xml': strToU8(strings) }), ...extra,
  });
}
const HEAD = ['In use', 'Source', 'Apiary number', 'Site name', 'GPS', 'Access notes', 'Landowner', 'Landowner phone', 'Address', 'HiveHub reference', 'Last harvest'];
const file = (rows, o) => xlsx([['Title'], ['Help text'], [], [], HEAD, ...rows], o);
const { DOMParser } = new JSDOM('').window;
const load = async () => ({ ...(await import('../src/excel.js')), ...(await import('../src/import.js')) });

test('reads both ways of storing text, numbers as typed, macrons and gaps', async () => {
  const { readSheet } = await load();
  for (const shared of [true, false]) {
    const rows = readSheet(file([['Yes', 'Valley & Co', 10, 'Ngā <Pī>', null, 'Gate']], { shared }), DOMParser);
    assert.deepEqual(rows.at(-1).cells.slice(0, 6), ['Yes', 'Valley & Co', '10', 'Ngā <Pī>', '', 'Gate']); assert.equal(rows.at(-1).number, 6);
  }
});
test('files that are not Excel are refused plainly', async () => {
  const { readSheet } = await load();
  for (const bad of [strToU8('Source,Site'), new Uint8Array(), zipSync({ 'a.txt': strToU8('x') })]) assert.throws(() => readSheet(bad, DOMParser), /isn't an Excel file/);
});
async function plan(rows, have = []) { const { readSheet, planImport } = await load(); return planImport(readSheet(file(rows), DOMParser), have); }

test('good rows become sites, with every column carried over', async () => {
  const p = await plan([[' yes ', ' Valley ', 12, 'Bee Hill', '-38.5012, 177.1034', 'Gate', 'Pat', '021 000', '1 Road', 'HH1', 46000], ['No', 'Valley', '9', 'Creek']]);
  assert.deepEqual(p.add[0], { source: 'Valley', apiary_number: '12', site_name: 'Bee Hill', lat: -38.5012, lng: 177.1034, access_notes: 'Gate', landowner_name: 'Pat', landowner_phone: '021 000', address: '1 Road', hivehub_ref: 'HH1', active: true });
  assert.deepEqual([p.add[1].active, p.add[1].lat, p.add[1].access_notes], [false, null, null]); assert.deepEqual([p.skip, p.here], [[], 0]);
});
test('each bad row says what is wrong and where; blank rows are ignored', async () => {
  const p = await plan([['Yes', '', '1', 'A'], ['Maybe', 'V', '2', 'B'], ['Yes', 'V', '3', 'C', '38.5, 177'], [], ['Yes', 'V', '4', 'D'], ['No', 'v', ' 4', 'd '], ['Yes', 'V', '5', 'x'.repeat(201)], [null, null, null, null, null, null, null, null, null, null, 5]]);
  assert.equal(p.add.length, 1);
  assert.deepEqual(p.skip.map((s) => s.row), [6, 7, 8, 11, 12]);
  for (const [i, w] of [/Source is missing/, /Yes or No/, /minus/, /Same site as row 10/, /Site name is too long/].entries()) assert.match(p.skip[i].why, w);
});
test('sites already in the app are left alone, including archived ones', async () => {
  const p = await plan([['Yes', 'valley', 'x1', 'bee hill'], ['Yes', 'Valley', 'X2', 'Gone'], ['Yes', 'Valley', 'X1', 'Bee Hill West']], [
    { source: 'Valley', apiary_number: 'X1', site_name: 'Bee Hill' }, { source: 'Valley', apiary_number: 'X2', site_name: 'Gone', archived_at: 'x' }]);
  assert.deepEqual([p.here, p.add.map((s) => s.site_name)], [2, ['Bee Hill West']]);
});
test('columns can be in any order; a missing one is named', async () => {
  const { readSheet, planImport } = await load();
  const p = planImport(readSheet(xlsx([['Site name', 'In use', 'Source', 'Apiary number'], ['A', 'Yes', 'V', '1']]), DOMParser), []); assert.equal(p.add[0].site_name, 'A');
  assert.throws(() => planImport(readSheet(xlsx([['Site name', 'Source'], ['A', 'V']]), DOMParser), []), /Apiary number, In use/);
});

/* ---- The screen ---- */

async function open(role) {
  const { startApp } = await import('../src/app.js'); const { openStore } = await import('../src/store.js'); const { IDBFactory } = await import('fake-indexeddb'); const indexedDB = new IDBFactory();
  const me = { user_id: 'u1', display_name: 'Mia', role, active: true }; const store = await openStore('u1', { indexedDB }); await store.setMeta('me', me);
  const sent = []; const api = { savedUser: async () => 'u1', savedEmail: async () => '', getMe: async () => me, listMembers: async () => [me], fetchPage: async () => [], send: async (t, r) => { sent.push(r); return r; } };
  const dom = new JSDOM('<!doctype html><body><div id="app"></div></body>', { url: 'https://example.com/' }); const doc = dom.window.document;
  await startApp({ root: doc.getElementById('app'), api, version: 'v', openStore: (id) => openStore(id, { indexedDB }) });
  const settle = (ms = 80) => new Promise((r) => setTimeout(r, ms)); await settle();
  const button = (n) => [...doc.querySelectorAll('button')].find((b) => b.textContent.trim() === n); const press = async (n) => { assert.ok(button(n), `no "${n}" in ${doc.body.textContent}`); button(n).click(); await settle(); };
  const choose = async (bytes) => { const i = doc.querySelector('input[type=file]'); Object.defineProperty(i, 'files', { configurable: true, value: [{ size: bytes.length, arrayBuffer: async () => bytes.slice().buffer }] }); i.dispatchEvent(new dom.window.Event('change', { bubbles: true })); await settle(); };
  await press('Apiaries'); return { button, press, choose, sent, store, settle, text: () => doc.querySelector('main').textContent };
}
test('only managers can bring in a list', async () => {
  assert.equal((await open('beekeeper')).button('Bring in sites from Excel'), undefined); assert.ok((await open('manager')).button('Bring in sites from Excel'));
});
test('shows what will happen before saving, then saves; a second time adds nothing', async () => {
  const s = await open('manager'); const bytes = file([['Yes', 'V', '1', 'Bee Hill'], ['No', 'V', '2', 'Creek'], ['Yes', '', '3', 'Bad']]);
  await s.press('Bring in sites from Excel'); await s.choose(bytes);
  assert.match(s.text(), /2 sites to add/); assert.match(s.text(), /1 in use, 1 not in use/); assert.match(s.text(), /Row 8.*Source is missing/); assert.equal(s.sent.length, 0);
  await s.press('Add 2 sites'); await s.settle(200); assert.match(s.text(), /2 sites added/); assert.match(s.text(), /Bee Hill/); assert.deepEqual(s.sent.map((r) => r.site_name).sort(), ['Bee Hill', 'Creek']);
  await s.press('Bring in sites from Excel'); await s.choose(bytes); assert.match(s.text(), /Nothing new to add/); assert.match(s.text(), /2 are already in the app/);
});
test('a wrong file explains itself and lets you choose again', async () => {
  const s = await open('manager'); await s.press('Bring in sites from Excel'); await s.choose(strToU8('hello')); assert.match(s.text(), /isn't an Excel file/); await s.choose(file([['Yes', 'V', '1', 'A']])); assert.match(s.text(), /1 site to add/);
});
