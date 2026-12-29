// Scoreboard pieces shared by the participant app and the admin console.

import { el } from './dom.js';
import { isLineupLocked } from '../core/rules.js';

// A number on a dark plate. null shows as a dash (nothing to show yet).
export function plate(pts, high = false) {
  return el('span', { class: 'plate' + (pts === null ? ' off' : high ? ' high' : ''),
    text: pts === null ? '–' : typeof pts === 'number' ? pts.toFixed(1) : pts });
}

// Points for one round, or null while it's still open with nothing scored.
export function roundPts(row, week) {
  return row.byWeek[week.id] || (isLineupLocked({}, week.deadline) ? 0 : null);
}

// Round picker. `cellFor(week)` returns { value, note } for each round;
// `total` adds a last, non-clickable cell.
export function roundStrip(config, current, cellFor, onPick, total = null) {
  const cell = (id, { value, note }) => [
    el('span', { class: 'round-id', text: id }), plate(value), el('span', { class: 'round-state', text: note })];
  return el('div', { class: 'rounds' + (total ? ' has-total' : ''), role: 'group', 'aria-label': 'Playoff rounds' }, [
    ...config.weeks.map((w) => el('button', { class: 'round', type: 'button', title: w.name,
      'aria-current': w.id === current ? 'true' : null,
      onClick: async () => {
        await onPick(w.id);
        document.querySelector('.round[aria-current]')?.focus({ preventScroll: true });
      } }, cell(w.id, cellFor(w)))),
    total ? el('div', { class: 'round' }, cell('Total', total)) : null,
  ]);
}

// Standings table header and rows. `onRow(row)` may return extra rows to
// place under an entry; `nameCell(row)` overrides the plain name.
export function standingsTable({ config, rows, weeklyWinners, meId = null, nameCell, onRow }) {
  const isHigh = (r, w) => r.byWeek[w.id] > 0 && weeklyWinners?.[w.id]?.points === r.byWeek[w.id];
  const head = el('tr', {}, [
    el('th', { class: 'rank', text: '#' }), el('th', { class: 'entry', text: 'Entry' }),
    // Phones show the short round id (WC/DIV/CONF/SB) so Total fits on screen.
    ...config.weeks.map((w) => el('th', { title: w.name }, [
      el('span', { class: 'wk-long', text: w.name.replace(' Championships', '') }),
      el('span', { class: 'wk-short', text: w.id }),
    ])),
    el('th', { text: 'Total' }),
  ]);
  const body = rows.flatMap((r) => [
    el('tr', meId !== null && r.entryId === meId ? { class: 'me' } : {}, [
      el('td', { class: 'rank', text: String(r.rank) }),
      el('td', { class: 'entry' }, nameCell ? nameCell(r) : r.name),
      ...config.weeks.map((w) => el('td', {}, plate(roundPts(r, w), isHigh(r, w)))),
      el('td', { class: 'total' }, plate(r.total)),
    ]),
    ...(onRow ? [].concat(onRow(r) || []) : []),
  ]);
  return el('table', { class: 'board' }, [el('thead', {}, head), el('tbody', {}, body)]);
}

export function fmtDate(iso) {
  const d = new Date(iso || NaN);
  return isNaN(d) ? '' : d.toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}
