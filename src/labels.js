// QR labels for hives. A label holds the app's address and the number printed
// beside the code, nothing else, so a lost one says nothing about where the
// hive is. The number is after a "#", which browsers never send anywhere.
import qrcode from 'qrcode-generator';
import { same } from './sites.js';

const ADDRESS = 'https://manawamiere.github.io/Manawa-Hives/';
const HIVES = 'hive_hives';
// Avery L4776: A4, two across and six down, 99.1 x 42.3 mm each.
const PER_SHEET = 12;
const [WIDE, HIGH] = [99.1, 42.3];
const CODE = 34; // mm
const LAST = 99999;

export const linkFor = (label) => `${ADDRESS}#hive=${encodeURIComponent(label)}`;

// The label in a link's "#hive=..." part, or null.
export function labelInHash(hash) {
  const found = /^#hive=(.+)$/.exec(hash);
  if (!found) return null;
  try { const label = decodeURIComponent(found[1]).trim(); return label && label.length <= 50 ? label : null; } catch { return null; }
}
export const labelIn = (text) => (text.startsWith(`${ADDRESS}#`) ? labelInHash(text.slice(ADDRESS.length)) : null);

// The code's squares, true for black. "Q" still reads with a quarter of it
// dirty or torn.
export function modules(label) {
  const qr = qrcode(0, 'Q');
  qr.addData(linkFor(label));
  qr.make();
  return Array.from({ length: qr.getModuleCount() }, (_, y) => Array.from({ length: qr.getModuleCount() }, (__, x) => qr.isDark(y, x)));
}

// app: { store, me, home(message), device, window, openLabel(label) }
export function labelScreens(ui, app) {
  const { h, button, field, form, submit, screen, working } = ui;

  async function scan() {
    let stop = null;
    let done = false;
    let last = '';
    const finish = () => { done = true; stop?.(); };
    const open = async (label) => { if (done) return; finish(); await app.openLabel(label); };
    const video = h('video', { muted: true, playsinline: true, 'aria-label': 'Camera' });
    video.muted = true; // the attribute alone isn't enough on every phone
    const label = field('Label number', { autocomplete: 'off', maxlength: '50' });
    const view = h('div', { class: 'scan' }, video, h('p', { class: 'hint' }, 'Point the camera at the label.'));
    const say = screen('Scan hive', h('div', {}, view, form(async () => {
      const typed = label.input.value.trim();
      if (typed) await open(typed); else say('Enter the label number.');
    }, label.el, submit('Open hive'))), { back: () => { finish(); app.home(); }, narrow: true });
    try {
      if (!app.device.scan) throw new Error('No camera support');
      stop = await app.device.scan(video, (text) => {
        if (done || text === last) return;
        last = text;
        const read = labelIn(text);
        if (read) open(read); else say("That isn't one of our hive labels.");
      });
      if (done) stop();
    } catch (e) {
      view.remove();
      if (!done) say(e.name === 'NotAllowedError' ? "The app isn't allowed to use the camera. Allow it in the phone's settings, or type the number." : "The app couldn't start the camera. Type the number instead.");
    }
  }

  /* ---- Printing ---- */

  const text = (words, props) => h('text', props, words);
  function sticker(label) {
    const squares = modules(label);
    const s = CODE / squares.length;
    const at = (HIGH - CODE) / 2;
    const d = squares.flatMap((row, y) => row.map((on, x) => on && `M${x} ${y}h1v1h-1z`)).filter(Boolean).join('');
    return h('svg', { viewBox: `0 0 ${WIDE} ${HIGH}`, role: 'img', 'aria-label': `Label ${label}` },
      h('path', { d, transform: `translate(${at + 1} ${at}) scale(${s})`, 'shape-rendering': 'crispEdges' }),
      text('HIVE', { x: 45, y: 13, 'font-size': 6 }), text(label, { x: 45, y: 30, 'font-size': label.length > 4 ? 15 : 19, 'font-weight': 600 }),
      text('Manawa Hives', { x: 45, y: 37.5, 'font-size': 4 }));
  }

  // Numbers follow on from the highest one on a hive or printed here.
  async function print() {
    const store = app.store();
    const used = (await store.list(HIVES)).filter((x) => !x.archived_at && x.label_number).map((x) => x.label_number);
    const top = Math.max(0, (await store.meta('lastLabel')) || 0, ...used.filter((l) => /^\d{1,5}$/.test(l)).map(Number));
    const first = field('First number', { inputmode: 'numeric', autocomplete: 'off', maxlength: '5' });
    first.input.value = Math.min(top + 1, LAST);
    const sheets = field('Sheets', { inputmode: 'numeric', autocomplete: 'off', maxlength: '2' });
    sheets.input.value = 1;
    const lines = field('Draw outlines (for a test on plain paper)', { type: 'checkbox' });
    const go = submit('Show labels');
    const say = screen('Print labels', form(() => working(go, say, async () => {
      const [from, n] = [first, sheets].map((f) => (/^\d+$/.test(f.input.value.trim()) ? Number(f.input.value) : 0));
      if (!n || n > 20) { say('Sheets must be from 1 to 20.'); return; }
      if (!from || from + n * PER_SHEET - 1 > LAST) { say(`The numbers must be from 1 to ${LAST}.`); return; }
      const labels = Array.from({ length: n * PER_SHEET }, (_, i) => String(from + i));
      show(labels, labels.filter((l) => used.some((u) => same(u, l))), lines.input.checked);
    }), h('p', { class: 'hint' }, `${PER_SHEET} labels to an A4 sheet, for Avery L4776 (99.1 x 42.3 mm).`), first.el, sheets.el, lines.el, go), { back: () => app.home(), narrow: true });
  }

  function show(labels, taken, lines) {
    const pages = [];
    for (let i = 0; i < labels.length; i += PER_SHEET) pages.push(h('div', { class: `sheet${lines ? ' lines' : ''}` }, labels.slice(i, i + PER_SHEET).map(sticker)));
    screen(`Labels ${labels[0]} to ${labels.at(-1)}`, h('div', {},
      taken.length > 0 && h('div', { class: 'card tip' }, h('p', {}, `These numbers are already on a hive: ${taken.join(', ')}. Only use them to replace a lost label.`)),
      h('p', { class: 'hint' }, 'In the print window choose A4, actual size (100%) and no margins. Try plain paper first, and hold it against a sticker sheet to check it lines up.'),
      button('Print', async () => {
        const store = app.store();
        await store.setMeta('lastLabel', Math.max(Number(labels.at(-1)), (await store.meta('lastLabel')) || 0));
        app.window.print();
      }, 'gold'), h('div', { class: 'sheets' }, pages)), { back: () => print() });
  }
  return { scan, print };
}
