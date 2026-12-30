// Pieces the visit, treatment and feed screens share.
import { sayDay } from './sites.js';

export const known = (x) => x !== null && x !== undefined;
export const blank = (text) => text.trim() || null;

export function makeParts(ui, app) {
  const { h, button, field, working } = ui;
  const manager = () => app.me().role === 'manager';
  const canAdd = () => app.me().role !== 'viewer';
  const changed = (el) => el.dispatchEvent(new el.ownerDocument.defaultView.Event('input', { bubbles: true }));

  // A question answered by tapping. "many" allows several answers; a second
  // tap clears one.
  function choices(question, answers, start, { many, onchange } = {}) {
    let picked = [...start];
    const buttons = answers.map(([value, label]) => {
      const b = button(label, () => {
        const on = picked.includes(value);
        picked = many ? (on ? picked.filter((x) => x !== value) : [...picked, value]) : (on ? [] : [value]);
        show();
        changed(b);
        onchange?.();
      }, 'chip');
      return b;
    });
    const show = () => buttons.forEach((b, i) => b.setAttribute('aria-pressed', String(picked.includes(answers[i][0]))));
    show();
    return { el: h('fieldset', { class: 'choices' }, h('legend', {}, question), h('div', { class: 'chips' }, buttons)), value: () => answers.map(([v]) => v).filter((v) => picked.includes(v)) };
  }

  // A name to type, with the team's list as tap buttons to fill it in.
  function nameField(label, names, value) {
    const f = field(label, { autocomplete: 'off', maxlength: '100' });
    f.input.value = value || '';
    const chips = names.length > 0 && h('div', { class: 'chips' }, names.map((n) => button(n, () => { f.input.value = n; changed(f.input); }, 'chip')));
    return { input: f.input, els: [f.el, chips] };
  }
  const box = (label, value, props = {}) => { const f = field(label, { autocomplete: 'off', ...props }); f.input.value = value ?? ''; return f; };
  // A number of hives: null if blank, NaN if it isn't one.
  const hiveCount = (input) => { const t = input.value.trim(); return !t ? null : /^\d+$/.test(t) && Number(t) <= 2000 ? Number(t) : NaN; };

  const mine = (row) => manager() || (canAdd() && (!row.created_by || row.created_by === app.me().user_id));
  const by = async (row) => (row.created_by ? ((await app.store().meta('members')) || []).find((m) => m.user_id === row.created_by)?.display_name : app.me().display_name);
  const facts = (pairs) => h('dl', { class: 'card' }, pairs.filter(([, value]) => value).flatMap(([label, value]) => [h('dt', {}, label), h('dd', {}, value)]));

  // The buttons under a record. Removing hides it for everyone; only managers can.
  function actions(row, table, noun, buttons, { say, back, warning = '' }) {
    const box2 = h('div', { class: 'stack' });
    const show = () => box2.replaceChildren(...[...buttons, manager() && button(`Remove ${noun}`, () => {
      const yes = button('Yes, remove it', () => working(yes, say(), async () => {
        await app.store().save(table, { id: row.id, archived_at: new Date().toISOString() });
        await back({ text: `${noun[0].toUpperCase()}${noun.slice(1)} removed.`, good: true });
      }), 'danger');
      box2.replaceChildren(h('div', { class: 'card ask' }, h('p', {}, `Only for a ${noun} entered by mistake. It will be hidden from everyone.${warning}`), yes, button('Cancel', show, 'plain')));
      yes.focus();
    }, 'danger')].filter(Boolean));
    show();
    return box2;
  }

  // One line in a list of records, opening the record.
  const line = (name, small, label, onclick, extra) => h('li', {}, h('button', { type: 'button', class: 'person visit', 'aria-label': label, onclick },
    h('span', {}, h('span', { class: 'name' }, name), h('small', {}, small))), extra);

  // The site and hive a record is about, and the words for them.
  async function place(row) {
    const hive = row.hive_id ? await app.store().get('hive_hives', row.hive_id) : null;
    const site = await app.store().get('hive_apiaries', row.apiary_id);
    return { hive, site, words: [hive && app.hiveName(hive), site?.site_name].filter(Boolean).join(' · ') };
  }
  const canRecord = (site, hive) => canAdd() && !site.archived_at && (!hive || hive.status === 'alive');
  return { choices, nameField, box, hiveCount, mine, by, facts, actions, line, place, canRecord, canAdd, manager, sayDay };
}
