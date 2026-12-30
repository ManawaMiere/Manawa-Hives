// Photos on a visit. Each one is saved on this device as soon as it is taken,
// so nothing is lost if the phone shuts the app while the camera is open.
import { makeParts } from './parts.js';
import { sayDay } from './sites.js';

const PHOTOS = 'hive_photos';
const MOST = 10;

// app: { store, me, hiveName(hive), device, getPhoto(id) }
export function photoScreens(ui, app) {
  const { h, button, screen } = ui;
  const parts = makeParts(ui, app);
  const onVisit = async (visit) => (await app.store().list(PHOTOS)).filter((p) => p.visit_id === visit.id && !p.archived_at)
    .sort((a, b) => a.taken_at.localeCompare(b.taken_at) || a.id.localeCompare(b.id));

  // From this device if it is here, or else from the server.
  async function read(id) {
    const store = app.store();
    const kept = await store.file(id);
    if (kept) return kept.bytes;
    const bytes = await app.getPhoto(id);
    // Handy next time there's no signal, but not worth an error if it's full.
    await store.keepFile(id, bytes).catch(() => {});
    return bytes;
  }
  async function picture(id, alt) {
    const { URL } = app.window;
    const url = URL.createObjectURL(new Blob([await read(id)], { type: 'image/jpeg' }));
    const img = h('img', { src: url, alt });
    const done = () => URL.revokeObjectURL(url);
    img.addEventListener('load', done); img.addEventListener('error', done);
    return img;
  }

  // The photos part of a visit's page.
  async function section(visit, back) {
    const card = h('div', { class: 'card' });
    const say = h('p', { class: 'hint', role: 'status' });
    await fill();
    return card;

    async function fill() {
      const photos = await onVisit(visit);
      const grid = h('ul', { class: 'photos' }, photos.map((p, i) => {
        const name = `Photo ${i + 1} of ${photos.length}`;
        const box = h('button', { type: 'button', 'aria-label': name, onclick: async () => { if (box.querySelector('img')) open(p, visit, back); else show(); } });
        const show = async () => {
          box.replaceChildren('…');
          try { box.replaceChildren(await picture(p.id, '')); } catch (e) {
            if (!e.kind) console.error('Could not show photo', e);
            box.replaceChildren(e.kind === 'offline' ? 'Needs signal. Tap to try again.' : "Can't be shown. Tap to try again.");
          }
        };
        show();
        return h('li', {}, box);
      }));
      const room = parts.canAdd() ? MOST - photos.length : 0;
      const pick = (label, props) => {
        const input = h('input', { type: 'file', accept: 'image/*', hidden: true, 'aria-hidden': 'true', ...props });
        const b = button(label, () => input.click());
        input.addEventListener('change', () => add([...input.files], room));
        return [b, input];
      };
      card.replaceChildren(...[h('h2', {}, photos.length ? 'Photos' : 'No photos'), photos.length > 0 && grid, say,
        ...(room > 0 ? [...(app.device.touch ? pick('Take photo', { capture: 'environment' }) : []), ...pick('Choose photos', { multiple: true })] : [])].filter(Boolean));
    }

    async function add(files, room) {
      if (!files.length) return;
      card.querySelectorAll('.btn').forEach((b) => { b.disabled = true; });
      let bad = 0;
      let full = false;
      const wanted = files.slice(0, room);
      for (const [i, file] of wanted.entries()) {
        say.textContent = wanted.length > 1 ? `Saving photo ${i + 1} of ${wanted.length}…` : 'Saving photo…';
        try {
          const bytes = await app.device.shrink(file);
          const id = crypto.randomUUID();
          const taken = Math.min(file.lastModified || Date.now(), Date.now());
          await app.store().saveAll([[PHOTOS, { id, apiary_id: visit.apiary_id, hive_id: visit.hive_id || null, visit_id: visit.id, taken_at: new Date(taken).toISOString(), bytes: bytes.byteLength, caption: null }]], [[id, bytes]]);
        } catch (e) {
          if (e.name === 'QuotaExceededError') { full = true; break; }
          console.error('Could not save photo', e);
          bad += 1;
        }
      }
      const left = files.length - wanted.length;
      say.textContent = [full && 'There is no room left on this device. Free some space, then add the photo again. The visit is saved.',
        bad > 0 && `${bad} ${bad === 1 ? 'file' : 'files'} couldn't be opened as a photo.`,
        left > 0 && `A visit holds ${MOST} photos, so ${left} ${left === 1 ? 'was' : 'were'} left out.`].filter(Boolean).join(' ');
      await fill();
    }
  }

  async function open(p, visit, back) {
    let say;
    const actions = parts.actions(p, PHOTOS, 'photo', [], { say: () => say, back });
    const show = await picture(p.id, `Photo taken ${sayDay(visit.visited_on)}`).catch(() => h('p', {}, 'This photo needs signal.'));
    say = screen('Photo', h('div', {}, h('p', { class: 'under' }, [(await parts.place(visit)).words, sayDay(visit.visited_on), await parts.by(p)].filter(Boolean).join(' · ')), h('div', { class: 'photo' }, show), actions), { back: () => back() });
  }

  const counts = async () => (await app.store().list(PHOTOS)).filter((p) => !p.archived_at).reduce((n, p) => n.set(p.visit_id, (n.get(p.visit_id) || 0) + 1), new Map());
  return { section, counts };
}
