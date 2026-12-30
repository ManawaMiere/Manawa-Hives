// Reads the first sheet of an Excel file (.xlsx) as rows of text. An .xlsx is
// a zip of XML files, and this looks at only the few it needs.
import { strFromU8, unzipSync } from 'fflate';

const NOT_EXCEL = "That isn't an Excel file (.xlsx). Open it in Excel and save it as an Excel Workbook.";
const number = (letters) => [...letters].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;

// Returns [{ number: the row number Excel shows, cells: [text, ...] }].
export function readSheet(bytes, Parser = globalThis.DOMParser) {
  let files;
  try { files = unzipSync(bytes, { filter: (f) => /^xl\/(workbook|sharedStrings|_rels\/workbook|worksheets\/[^/]+)\.xml/.test(f.name) }); } catch { throw new Error(NOT_EXCEL); }
  const xml = (name) => files[name] && new Parser().parseFromString(strFromU8(files[name]), 'application/xml');
  const all = (node, tag) => [...node.getElementsByTagNameNS('*', tag)];
  // Text can be split into differently styled pieces.
  const text = (node) => all(node, 't').map((t) => t.textContent).join('');

  const book = xml('xl/workbook.xml');
  const links = xml('xl/_rels/workbook.xml.rels');
  const first = book && all(book, 'sheet')[0];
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
