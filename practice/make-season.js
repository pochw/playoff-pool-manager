// The output is for personal use only, is ignored by Git and must not be published.
// Turns Sleeper's files for a finished season into one small file to practice with.
//   node practice/make-season.js 2025
// Rosters come from the playoff weeks themselves, because players change teams afterwards.
import fs from 'node:fs';
import { poolPosition } from '../server/sleeper.js';

const season = process.argv[2];
if (!/^\d{4}$/.test(season || '')) throw new Error('Which season? For example: node practice/make-season.js 2025');
const get = async (path) => {
  const res = await fetch('https://api.sleeper.app' + path, { signal: AbortSignal.timeout(60_000) });
  if (!res.ok) throw new Error(`Sleeper ${res.status} for ${path}`);
  return res.json();
};
const rounds = [1, 2, 3, 4];
const [schedule, regular, ...weeks] = await Promise.all([
  get(`/schedule/nfl/post/${season}`),
  get(`/v1/stats/nfl/regular/${season}`),
  ...rounds.map((w) => get(`/v1/stats/nfl/post/${season}/${w}`)),
  ...rounds.map((w) => get(`/stats/nfl/${season}/${w}?season_type=post&position[]=QB&position[]=RB&position[]=WR&position[]=TE`)),
]);
const stats = weeks.slice(0, 4), rosters = weeks.slice(4);

const players = {};
for (const { player_id: id, team, player } of rosters.flat()) {
  if (team && !players[id]) players[id] = { player_id: id, full_name: `${player.first_name} ${player.last_name}`, position: poolPosition(player), team };
}
const teams = new Set(schedule.filter((g) => g.status === 'complete').flatMap((g) => [g.home, g.away]));
const out = {
  season,
  schedule: schedule.map(({ week, home, away, date, status }) => ({ week, home, away, date, status })),
  players,
  averages: Object.fromEntries(Object.keys(players).filter((id) => regular[id]?.gp > 0 && typeof regular[id].pts_ppr === 'number')
    .map((id) => [id, Math.round((regular[id].pts_ppr / regular[id].gp) * 10) / 10])),
  stats: Object.fromEntries(rounds.map((w, i) => [w, Object.fromEntries(Object.entries(stats[i])
    .filter(([id]) => players[id] || teams.has(id.replace('TEAM_', '')))
    .map(([id, { pts_ppr, td, fgm, pass_2pt, rush_2pt, safe }]) => [id, id.startsWith('TEAM_') ? { td, fgm, pass_2pt, rush_2pt } : teams.has(id) ? { safe } : { pts_ppr }])
    .filter(([, s]) => Object.values(s).some((v) => v !== undefined)))])),
};
fs.writeFileSync(new URL(`./season-${season}.json`, import.meta.url), JSON.stringify(out));
console.log(`${Object.keys(players).length} players, ${teams.size} teams, ${out.schedule.length} games`);
