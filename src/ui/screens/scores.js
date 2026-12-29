// Scores screen: PPR points per player for a week. The server fills these in
// from Sleeper during games; a score typed here wins until it's cleared.
// Only players used in that week's lineups are shown (all that affects scoring).

import { el } from '../dom.js';
import { toast } from '../toast.js';
import { roundStrip } from '../board.js';
import { currentWeek } from '../../core/rounds.js';

export async function renderScores(main, ctx) {
  const [config, players, lineups, scores] = await Promise.all([
    ctx.repo.getLiveConfig(),
    ctx.repo.listPlayers(),
    ctx.repo.listLineups(),
    ctx.repo.getScores(),
  ]);

  main.appendChild(el('h1', { text: 'Scores' }));

  const state = window.__scoreState || (window.__scoreState = {});
  state.week = state.week || currentWeek(config).id;

  // Distinct players used in a week's lineups.
  const usedIn = (weekId) => new Set(lineups.filter((l) => l.week === weekId)
    .flatMap((l) => Object.values(l.slots).filter(Boolean)));
  main.appendChild(roundStrip(config, state.week, (w) => {
    const used = [...usedIn(w.id)];
    return { value: used.length ? `${used.filter((id) => scores[w.id]?.[id] !== undefined).length}/${used.length}` : null, note: 'scored' };
  }, (id) => { state.week = id; return ctx.rerender(); }));

  // Sync from Sleeper (server mode only).
  if (typeof ctx.repo.syncSleeperScores === 'function') {
    const syncWeek = el('button', {
      class: 'btn', text: 'Sync this week from Sleeper',
      onClick: () => runSync(state.week),
    });
    const syncAll = el('button', { class: 'btn', text: 'Sync all weeks', onClick: () => runSync(null) });
    main.appendChild(el('div', { class: 'row' }, [syncWeek, syncAll]));
    async function runSync(week) {
      syncWeek.disabled = syncAll.disabled = true;
      try {
        const r = await ctx.repo.syncSleeperScores(week);
        const total = r.results.reduce((n, x) => n + (x.updated || 0), 0);
        const noData = r.results.filter((x) => x.error).map((x) => x.week);
        toast(`Synced ${total} scores${noData.length ? ` (no data: ${noData.join(', ')})` : ''}.`);
        ctx.rerender();
      } catch (e) {
        toast('Sync failed: ' + e.message);
        syncWeek.disabled = syncAll.disabled = false;
      }
    }
  }
  main.appendChild(el('p', { class: 'muted', text: 'Scores update from Sleeper by themselves during games. A score you type here stays until you clear the box, and then Sleeper’s is used again. Blank counts as 0.' }));

  const playersById = Object.fromEntries(players.map((p) => [p.id, p]));

  const usedIds = usedIn(state.week);
  if (!usedIds.size) {
    main.appendChild(el('p', { class: 'muted', text: 'No players used in this week yet. Build lineups first.' }));
    return;
  }

  const weekScores = scores[state.week] || {};
  const rows = [...usedIds].map((pid) => {
    const p = playersById[pid] || { name: pid, position: '?' };
    const input = el('input', {
      class: 'input sm', type: 'number', step: '0.1', inputmode: 'decimal', 'aria-label': `Points for ${p.name}`,
      value: weekScores[pid] ?? '',
      onChange: async (e) => {
        await ctx.repo.setPlayerScore(state.week, pid, e.target.value);
      },
    });
    return el('tr', {}, [
      el('td', { text: p.name }),
      el('td', { class: 'mono', text: p.position }),
      el('td', {}, input),
    ]);
  });

  main.appendChild(el('table', { class: 'table' }, [
    el('thead', {}, el('tr', {}, [
      el('th', { text: 'Player' }), el('th', { text: 'Pos' }), el('th', { text: 'PPR pts' }),
    ])),
    el('tbody', {}, rows),
  ]));
}
