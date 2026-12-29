// Standings screen: leaderboard across all weeks + weekly high-score winners.
// Click an entry to expand its per-week lineups with per-player points.

import { el } from '../dom.js';
import { standingsTable } from '../board.js';
import { computeStandings } from '../../core/standings.js';
import { playerScore } from '../../core/scoring.js';

export async function renderStandings(main, ctx) {
  const [config, entries, players, lineups, scores] = await Promise.all([
    ctx.repo.getConfig(),
    ctx.repo.listEntries(),
    ctx.repo.listPlayers(),
    ctx.repo.listLineups(),
    ctx.repo.getScores(),
  ]);

  main.appendChild(el('h1', { text: config.poolName || 'Standings' }));

  if (!entries.length) {
    main.appendChild(el('p', { class: 'muted', text: 'No entries yet. Add some in the Entries tab.' }));
    return;
  }

  const playersById = Object.fromEntries(players.map((p) => [p.id, p]));
  const lineupsByKey = new Map(lineups.map((l) => [`${l.entryId}::${l.week}`, l]));
  const { rows, weeklyWinners } = computeStandings(config, entries, lineups, scores);

  const state = window.__standingsState || (window.__standingsState = { expanded: {} });

  main.appendChild(el('p', { class: 'muted', text: 'Select an entry to see its lineups and points. A white outline marks the high score of each round.' }));
  main.appendChild(standingsTable({ config, rows, weeklyWinners,
    nameCell: (r) => el('button', { class: 'expand', type: 'button', text: r.name,
      'aria-expanded': String(!!state.expanded[r.entryId]),
      onClick: () => { state.expanded[r.entryId] = !state.expanded[r.entryId]; ctx.rerender(); } }),
    onRow: (r) => (state.expanded[r.entryId]
      ? el('tr', { class: 'detail-row' }, el('td', { colspan: String(config.weeks.length + 3) },
        lineupDetail(config, r.entryId, lineupsByKey, playersById, scores)))
      : null),
  }));

  // Weekly winners
  main.appendChild(el('h2', { text: 'Weekly high scores' }));
  const winnerRows = config.weeks.map((w) => {
    const win = weeklyWinners[w.id];
    return el('tr', {}, [
      el('td', { text: w.name }),
      el('td', { text: win ? win.entries.map((e) => e.name).join(' and ') : '–' }),
      el('td', { class: 'num', text: win ? fmtPts(win.points) : '–' }),
    ]);
  });
  main.appendChild(el('table', { class: 'table' }, [
    el('thead', {}, el('tr', {}, [
      el('th', { text: 'Week' }), el('th', { text: 'Winner' }), el('th', { class: 'num', text: 'Points' }),
    ])),
    el('tbody', {}, winnerRows),
  ]));
}

function lineupDetail(config, entryId, lineupsByKey, playersById, scores) {
  const cols = config.weeks.map((week) => {
    const lineup = lineupsByKey.get(`${entryId}::${week.id}`);
    const items = [];
    if (lineup) {
      for (const slot of config.rosterSlots) {
        const pid = lineup.slots[slot.id];
        const player = pid ? playersById[pid] : null;
        const pts = pid ? playerScore(scores, week.id, pid) : 0;
        items.push(el('div', { class: 'lineup-line' }, [
          el('span', { class: 'slot-tag', text: slot.label }),
          el('span', { class: 'lineup-name', text: player ? player.name : (pid || '–') }),
          el('span', { class: 'num lineup-pts', text: pid ? fmtPts(pts) : '' }),
        ]));
      }
    } else {
      items.push(el('span', { class: 'muted', text: 'No lineup' }));
    }
    return el('div', { class: 'week-col' }, [
      el('span', { class: 'field-label', text: week.name }),
      ...items,
    ]);
  });
  return el('div', { class: 'lineup-detail' }, cols);
}

function fmtPts(n) {
  if (!n) return '0';
  return Number(n).toFixed(1);
}
