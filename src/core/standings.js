// Pure standings computation. Aggregates weekly lineup scores into a
// leaderboard plus per-week high-score winners.

import { rosterPicks } from './models.js';
import { scoreLineup, round2 } from './scoring.js';

// Returns:
// {
//   rows: [{ entryId, name, total, byWeek: { [weekId]: points }, rank }],
//   weeklyWinners: { [weekId]: { points, entries: [{ entryId, name }] } | null }
//                  (more than one entry when the high score is tied)
// }
export function computeStandings(config, entries, lineups, scoresByWeek) {
  const lineupsByEntryWeek = new Map();
  for (const l of lineups) {
    lineupsByEntryWeek.set(`${l.entryId}::${l.week}`, l);
  }

  const rows = entries.map((entry) => {
    const byWeek = {};
    let total = 0;
    for (const week of config.weeks) {
      const lineup = lineupsByEntryWeek.get(`${entry.id}::${week.id}`);
      const pts = lineup ? scoreLineup({ ...lineup, slots: rosterPicks(config, lineup.slots) }, scoresByWeek) : 0;
      byWeek[week.id] = pts;
      total += pts;
    }
    return { entryId: entry.id, name: entry.name, total: round2(total), byWeek };
  });

  // Rank by total, descending. Ties share a rank.
  const sorted = [...rows].sort((a, b) => b.total - a.total);
  let lastTotal = null;
  let lastRank = 0;
  sorted.forEach((row, i) => {
    if (row.total !== lastTotal) {
      lastRank = i + 1;
      lastTotal = row.total;
    }
    row.rank = lastRank;
  });

  // Weekly high-score winner.
  const weeklyWinners = {};
  for (const week of config.weeks) {
    const points = Math.max(0, ...rows.map((row) => row.byWeek[week.id]));
    weeklyWinners[week.id] = points > 0 ? {
      points,
      entries: rows.filter((row) => row.byWeek[week.id] === points)
        .map(({ entryId, name }) => ({ entryId, name })),
    } : null;
  }

  return { rows: sorted, weeklyWinners };
}
