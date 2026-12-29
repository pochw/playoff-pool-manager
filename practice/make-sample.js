// Run node practice/make-sample.js to rebuild the fictional practice season.
import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { DEMO_PLAYERS } from '../src/ui/participant/demoData.js';

// Winner first. The last Wild Card game looks tied without extra points.
const rounds = [
  [['01-10', 'BUF', 'MIA'], ['01-10', 'CIN', 'IND'], ['01-11', 'LAC', 'NYJ'],
    ['01-11', 'ATL', 'DAL'], ['01-11', 'DET', 'ARI'], ['01-12', 'SEA', 'CAR']],
  [['01-17', 'BAL', 'LAC'], ['01-17', 'ATL', 'DET'], ['01-18', 'BUF', 'CIN'], ['01-18', 'MIN', 'SEA']],
  [['01-25', 'BAL', 'BUF'], ['01-25', 'MIN', 'ATL']],
  [['02-08', 'MIN', 'BAL']],
];
// Every last name is different, because the card shows only last names.
const names = DEMO_PLAYERS.map(([name]) => name);
const roster = ['QB', 'RB', 'RB', 'RB', 'WR', 'WR', 'WR', 'TE', 'TE'];
const typical = [20, 15, 9, 4, 17, 11, 6, 10, 4];

export function makeSample() {
  let seed = 2025;
  const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  const schedule = [], players = {}, averages = {}, stats = {};
  const teams = new Set(rounds.flat().flatMap(([, home, away]) => [home, away]));
  let i = 0;
  for (const team of teams) {
    for (const [slot, position] of roster.entries()) {
      const player_id = String(1001 + i);
      players[player_id] = { player_id, full_name: names[i], position, team };
      averages[player_id] = Math.round(typical[slot] * (8 + random() * 4)) / 10;
      i++;
    }
  }

  for (const [index, games] of rounds.entries()) {
    const week = index + 1;
    const scores = stats[week] = {};
    for (const [day, home, away] of games) {
      schedule.push({ week, home, away, date: '2026-' + day, status: 'complete' });
      const td = 1 + Math.floor(random() * 3);
      const fgm = Math.floor(random() * 4);
      scores['TEAM_' + away] = { td, fgm };
      scores['TEAM_' + home] = away === 'CAR' ? { td, fgm } : { td: td + 1, fgm: Math.max(fgm - 1, td) };
      for (const { player_id, team } of Object.values(players)) {
        if (team !== home && team !== away) continue;
        const points = averages[player_id] * (random() + random());
        scores[player_id] = { pts_ppr: Math.round(points * 100) / 100 };
      }
    }
    schedule.push({ week, home: 'TBD', away: 'TBD', date: '2026-' + games[0][0], status: 'canceled' });
  }
  return JSON.stringify({ season: '2025', schedule, players, averages, stats });
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  writeFileSync(new URL('./season-sample.json', import.meta.url), makeSample());
}
