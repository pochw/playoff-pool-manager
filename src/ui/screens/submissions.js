// Submissions screen: for a chosen week, show each entry's lineup status
// (Not started / Incomplete / Valid / Locked) so the admin sees who's in.

import { el } from '../dom.js';
import { roundStrip, fmtDate as fmt } from '../board.js';
import { validateLineup, isLineupLocked } from '../../core/rules.js';
import { getWeek } from '../../core/config.js';
import { currentWeek } from '../../core/rounds.js';

export async function renderSubmissions(main, ctx) {
  const [config, entries, players, lineups] = await Promise.all([
    ctx.repo.getLiveConfig(),
    ctx.repo.listEntries(),
    ctx.repo.listPlayers(),
    ctx.repo.listLineups(),
  ]);

  main.appendChild(el('h1', { text: 'Submissions' }));

  if (!entries.length) {
    main.appendChild(el('p', { class: 'muted', text: 'Add entries first.' }));
    return;
  }

  const state = window.__subState || (window.__subState = {});
  state.week = state.week || currentWeek(config).id;

  const week = getWeek(config, state.week);
  const playersById = Object.fromEntries(players.map((p) => [p.id, p]));

  // Entries whose lineup is in for a week: complete, or locked with picks.
  const isIn = (entry, w) => ['VALID', 'LOCKED'].includes(statusFor(config, entry,
    lineups.find((l) => l.entryId === entry.id && l.week === w.id), lineups, playersById, w).code);
  main.appendChild(roundStrip(config, state.week, (w) => ({
    value: `${entries.filter((e) => isIn(e, w)).length}/${entries.length}`,
    note: isLineupLocked({}, w.deadline) ? 'Locked' : 'Open',
  }), (id) => { state.week = id; return ctx.rerender(); }));
  const validCount = entries.filter((e) => isIn(e, week)).length;

  const rows = entries.map((entry) => {
    const lineup = lineups.find((l) => l.entryId === entry.id && l.week === state.week);
    const status = statusFor(config, entry, lineup, lineups, playersById, week);
    return el('tr', {}, [
      el('td', { class: 'mono', text: entry.id }),
      el('td', { text: entry.name }),
      el('td', {}, el('span', { class: `badge ${status.cls}`, text: status.label })),
      el('td', { class: 'muted', text: lineup && lineup.submittedAt ? fmt(lineup.submittedAt) : '' }),
    ]);
  });

  main.appendChild(el('h2', { text: week.name }));
  main.appendChild(el('p', { class: 'muted', text: `${validCount} of ${entries.length} entries have a valid lineup for ${week.name}.` }));
  if (week.deadline) {
    const passed = isLineupLocked({}, week.deadline);
    main.appendChild(el('p', { class: passed ? 'error' : 'muted', text: `Deadline: ${fmt(week.deadline)}${passed ? ' (passed, locked)' : ''}` }));
  }

  main.appendChild(el('table', { class: 'table stack' }, [
    el('thead', {}, el('tr', {}, [
      el('th', { text: 'EntryID' }), el('th', { text: 'Name' }),
      el('th', { text: 'Status' }), el('th', { text: 'Submitted' }),
    ])),
    el('tbody', {}, rows),
  ]));
}

function statusFor(config, entry, lineup, allLineups, playersById, week) {
  if (!lineup || !Object.values(lineup.slots).some(Boolean)) {
    return { code: 'NONE', label: 'Not started', cls: 'muted-badge' };
  }
  if (isLineupLocked(lineup, week.deadline)) {
    return { code: 'LOCKED', label: 'Locked', cls: 'locked' };
  }
  const res = validateLineup(config, lineup, allLineups, playersById);
  if (res.valid) return { code: 'VALID', label: 'Valid', cls: 'ok-badge' };
  return { code: 'INCOMPLETE', label: `Incomplete (${res.errors.length})`, cls: 'warn-badge' };
}
