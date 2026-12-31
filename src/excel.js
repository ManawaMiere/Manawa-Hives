// Reads one sheet of an Excel file (.xlsx) as rows of text, and writes new files. An .xlsx is
// a zip of XML files, and this looks at only the few it needs.
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';

const NOT_EXCEL = "That isn't an Excel file (.xlsx). Open it in Excel and save it as an Excel Workbook.";
const number = (letters) => [...letters].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;

// Returns [{ number: the row number Excel shows, cells: [text, ...] }].
// The first sheet, unless given another's name.
export function readSheet(bytes, Parser = globalThis.DOMParser, name = null) {
  let files;
  try { files = unzipSync(bytes, { filter: (f) => /^xl\/(workbook|sharedStrings|_rels\/workbook|worksheets\/[^/]+)\.xml/.test(f.name) }); } catch { throw new Error(NOT_EXCEL); }
  const xml = (name) => files[name] && new Parser().parseFromString(strFromU8(files[name]), 'application/xml');
  const all = (node, tag) => [...node.getElementsByTagNameNS('*', tag)];
  // Text can be split into differently styled pieces.
  const text = (node) => all(node, 't').map((t) => t.textContent).join('');

  const book = xml('xl/workbook.xml');
  const links = xml('xl/_rels/workbook.xml.rels');
  const first = book && all(book, 'sheet').find((s) => !name || s.getAttribute('name') === name);
  if (!first || !links) throw new Error(NOT_EXCEL);
  const id = [...first.attributes].find((a) => a.localName === 'id').value;
  const target = all(links, 'Relationship').find((r) => r.getAttribute('Id') === id).getAttribute('Target');
  const sheet = xml(target.startsWith('/') ? target.slice(1) : `xl/${target}`);
  if (!sheet) throw new Error(NOT_EXCEL);
  const strings = xml('xl/sharedStrings.xml');
  const shared = strings ? all(strings, 'si').map(text) : [];

  return all(sheet, 'row').map((row, i) => {
    const cells = [];
    for (const c of all(row, 'c')) {
      const at = number(c.getAttribute('r').replace(/\d/g, ''));
      const value = all(c, 'v')[0]?.textContent ?? '';
      const kind = c.getAttribute('t');
      cells[at] = kind === 's' ? shared[Number(value)] : kind === 'inlineStr' ? text(c) : value;
    }
    return { number: Number(row.getAttribute('r')) || i + 1, cells: Array.from(cells, (v) => v ?? '') };
  });
}

/* ---- Writing ---- */

const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const LINKS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PACKAGE = 'http://schemas.openxmlformats.org/package/2006';
// Control characters aren't allowed in XML at all, and Excel won't open a
// file that has one.
const safe = (text) => String(text).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const column = (i) => (i < 26 ? '' : String.fromCharCode(64 + Math.floor(i / 26))) + String.fromCharCode(65 + (i % 26));

// sheets: [[name, rows]], each row a list of text, numbers and blanks. Text
// is written as text, so a date stays as typed and "=1+1" isn't a formula.
export function writeSheets(sheets) {
  const cell = (value, at) => (value === null || value === undefined || value === '' ? ''
    : typeof value === 'number' ? `<c r="${at}"><v>${value}</v></c>` : `<c r="${at}" t="inlineStr"><is><t xml:space="preserve">${safe(value)}</t></is></c>`);
  const rows = (list) => list.map((cells, y) => `<row r="${y + 1}">${cells.map((v, x) => cell(v, `${column(x)}${y + 1}`)).join('')}</row>`).join('');
  const files = {
    '[Content_Types].xml': `<Types xmlns="${PACKAGE}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`,
    '_rels/.rels': `<Relationships xmlns="${PACKAGE}/relationships"><Relationship Id="rId1" Type="${LINKS}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    'xl/workbook.xml': `<workbook xmlns="${MAIN}" xmlns:r="${LINKS}"><sheets>${sheets.map(([name], i) => `<sheet name="${safe(name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': `<Relationships xmlns="${PACKAGE}/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${LINKS}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}</Relationships>`,
  };
  sheets.forEach(([, list], i) => { files[`xl/worksheets/sheet${i + 1}.xml`] = `<worksheet xmlns="${MAIN}"><sheetFormatPr defaultRowHeight="15"/><cols><col min="1" max="15" width="18" customWidth="1"/></cols><sheetData>${rows(list)}</sheetData></worksheet>`; });
  return zipSync(Object.fromEntries(Object.entries(files).map(([name, xml]) => [name, strToU8(HEAD + xml)])));
}
